import {
  Alignment,
  Fit,
  Layout,
  RuntimeLoader,
  useRive,
  useViewModel,
  useViewModelInstance,
  useViewModelInstanceBoolean,
  useViewModelInstanceNumber,
  useViewModelInstanceTrigger,
} from '@rive-app/react-canvas';
import riveWASMResource from '@rive-app/canvas/rive.wasm?url';
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ErrorInfo,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { listen } from '@tauri-apps/api/event';
import { native } from './api';
import ordisSentinelRiv from './assets/ordis-sentinel.riv';
import { reportClientFault } from './clientDiagnostics';
import type { OrdisBehavior, OrdisDragInertia, OrdisFacing, OrdisMood } from './ordisModel';
import type { OrdisReactionKind } from './ordisReactionModel';
import {
  ORDIS_RIVE_ARTBOARD,
  ORDIS_RIVE_STATE_MACHINE,
  ORDIS_RIVE_VIEW_MODEL,
  classifyOrdisBodyZone,
  detectHeadPatStroke,
  resolveOrdisPhysiology,
  resolveOrdisRiveTargets,
  type OrdisBodyZone,
  type OrdisChatterBobStep,
  type OrdisPointerSample,
  type OrdisPropKind,
} from './ordisRiveModel';

export type { OrdisBodyZone };
import { NATIVE_ORDIS_VOICE_SPEAKING_EVENT } from './ordisVoiceModel';
import {
  getLocalVoiceTelemetry,
  subscribeLocalVoiceLevel,
} from './ordisVoiceRuntime';

RuntimeLoader.setWasmUrl(riveWASMResource);

const RIVE_LAYOUT = new Layout({
  fit: Fit.Contain,
  alignment: Alignment.Center,
});

const SMOOTH_TAU_MS = 72; // ~220-240ms to 95% settle
const CONVERGE_EPSILON = 0.002;
export const ORDIS_RIVE_LOAD_TIMEOUT_MS = 3000;

export type OrdisRiveAvatarProps = {
  size: number;
  mood: OrdisMood | 'doze';
  reactionKind: OrdisReactionKind | null;
  look: { dx: number; dy: number; tiltDeg: number };
  blinking: boolean;
  reduced: boolean;
  facing: OrdisFacing;
  behavior: OrdisBehavior;
  dragInertia: OrdisDragInertia;
  flightVelocity?: { vx: number; vy: number } | null;
  diveTiltOverride?: number | null;
  turnXOverride?: number | null;
  talking?: boolean;
  voiceLevel?: number;
  glitchVoice?: boolean;
  propKind?: OrdisPropKind;
  valence?: number;
  energy?: number;
  beatOnset?: boolean;
  onPartInteract?: (zone: OrdisBodyZone, gesture: 'poke' | 'headpat') => void;
  fallback: ReactNode;
};

type ErrorBoundaryProps = {
  fallback: ReactNode;
  children: ReactNode;
};

type ErrorBoundaryState = {
  hasError: boolean;
};

class RiveErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    reportClientFault('handled_error', error);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function OrdisRiveAvatarInner({
  size,
  mood,
  reactionKind,
  look,
  blinking,
  reduced,
  facing,
  behavior,
  dragInertia,
  flightVelocity,
  diveTiltOverride,
  turnXOverride,
  talking = false,
  voiceLevel,
  glitchVoice,
  propKind = 0,
  valence,
  energy,
  beatOnset = false,
  onPartInteract,
  fallback,
}: OrdisRiveAvatarProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [chatterBobStep, setChatterBobStep] = useState<OrdisChatterBobStep>(0);
  const [headPatWarm, setHeadPatWarm] = useState(false);
  const loadSettledRef = useRef(false);
  const headPatTimerRef = useRef(0);
  const headPatSamplesRef = useRef<OrdisPointerSample[]>([]);
  const lastHeadPatAtRef = useRef(0);
  const pointerTrackRef = useRef({
    down: false,
    dragged: false,
    startX: 0,
    startY: 0,
  });

  const physiology = useMemo(
    () => resolveOrdisPhysiology(valence ?? 0, energy ?? 0.5),
    [valence, energy],
  );

  // Subtle 4-beat conversational nod cadence while `chatter_bob` plays (halted cleanly on settle or reduced motion).
  useEffect(() => {
    if (behavior !== 'chatter_bob' || reduced) {
      setChatterBobStep(0);
      return;
    }
    setChatterBobStep(0);
    const t1 = window.setTimeout(() => setChatterBobStep(1), 600);
    const t2 = window.setTimeout(() => setChatterBobStep(2), 1200);
    const t3 = window.setTimeout(() => setChatterBobStep(3), 1800);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [behavior, reduced]);

  const handleLoadError = useCallback((reason: string) => {
    if (loadSettledRef.current) return;
    loadSettledRef.current = true;
    reportClientFault('handled_error', new Error(reason));
    setFailed(true);
  }, []);

  const { rive, RiveComponent } = useRive({
    src: ordisSentinelRiv,
    artboard: ORDIS_RIVE_ARTBOARD,
    stateMachines: ORDIS_RIVE_STATE_MACHINE,
    autoplay: true,
    autoBind: true,
    shouldDisableRiveListeners: true,
    layout: RIVE_LAYOUT,
    onLoad: () => {
      loadSettledRef.current = true;
      setLoaded(true);
      setFailed(false);
    },
    onLoadError: () => {
      handleLoadError('Ordis Rive avatar failed to load');
    },
  });

  useEffect(() => {
    if (loaded || failed) return;
    const timer = window.setTimeout(() => {
      handleLoadError('Ordis Rive avatar load timed out after 3000ms');
    }, ORDIS_RIVE_LOAD_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loaded, failed, handleLoadError]);

  const fallbackVm = useViewModel(rive?.viewModelInstance ? null : rive, {
    name: ORDIS_RIVE_VIEW_MODEL,
  });
  const fallbackVmi = useViewModelInstance(fallbackVm, {
    useDefault: true,
    rive: rive?.viewModelInstance ? null : rive,
  });
  const viewModelInstance = rive?.viewModelInstance ?? fallbackVmi ?? null;

  const { setValue: setTurnX } = useViewModelInstanceNumber('turnX', viewModelInstance);
  const { setValue: setLookY } = useViewModelInstanceNumber('lookY', viewModelInstance);
  const { setValue: setDiveTilt } = useViewModelInstanceNumber('diveTilt', viewModelInstance);
  const { setValue: setMoodNum } = useViewModelInstanceNumber('mood', viewModelInstance);
  const { setValue: setPropKind } = useViewModelInstanceNumber('propKind', viewModelInstance);
  const { setValue: setVoiceLevel } = useViewModelInstanceNumber('voiceLevel', viewModelInstance);

  const { setValue: setAlertActive } = useViewModelInstanceBoolean('alertActive', viewModelInstance);
  const { setValue: setScanActive } = useViewModelInstanceBoolean('scanActive', viewModelInstance);
  const { setValue: setVoidOut } = useViewModelInstanceBoolean('voidOut', viewModelInstance);
  const { setValue: setTalking } = useViewModelInstanceBoolean('talking', viewModelInstance);
  const { setValue: setGlitchVoice } = useViewModelInstanceBoolean('glitchVoice', viewModelInstance);
  const { setValue: setReducedMotion } = useViewModelInstanceBoolean('reducedMotion', viewModelInstance);

  const { trigger: triggerBlink } = useViewModelInstanceTrigger('blink', viewModelInstance);
  const { trigger: triggerPoke } = useViewModelInstanceTrigger('poke', viewModelInstance);
  const { trigger: triggerSpinJoy } = useViewModelInstanceTrigger('spinJoy', viewModelInstance);
  const { trigger: triggerVoidIn } = useViewModelInstanceTrigger('voidIn', viewModelInstance);
  const { trigger: triggerIdleGlitch } = useViewModelInstanceTrigger('idleGlitch', viewModelInstance);
  const { trigger: triggerPropJuggle } = useViewModelInstanceTrigger('propJuggle', viewModelInstance);
  const { trigger: triggerPropDunk } = useViewModelInstanceTrigger('propDunk', viewModelInstance);
  const { trigger: triggerScreenBonk } = useViewModelInstanceTrigger('screenBonk', viewModelInstance);

  const targets = useMemo(
    () =>
      resolveOrdisRiveTargets({
        mood,
        facing,
        behavior,
        reactionKind,
        look,
        dragInertia,
        flightVelocity,
        diveTiltOverride,
        turnXOverride,
        talking,
        voiceLevel,
        glitchVoice,
        chatterBobStep,
        propKind,
        reduced,
      }),
    [
      mood,
      facing,
      behavior,
      reactionKind,
      look,
      dragInertia,
      flightVelocity,
      diveTiltOverride,
      turnXOverride,
      talking,
      voiceLevel,
      glitchVoice,
      chatterBobStep,
      propKind,
      reduced,
    ],
  );

  const targetsRef = useRef({
    turnX: targets.turnX,
    lookY: targets.lookY,
    diveTilt: targets.diveTilt,
  });
  targetsRef.current = {
    turnX: targets.turnX,
    lookY: targets.lookY,
    diveTilt: targets.diveTilt,
  };

  const currentRef = useRef({
    turnX: targets.turnX,
    lookY: targets.lookY,
    diveTilt: targets.diveTilt,
  });

  const settersRef = useRef({
    setTurnX,
    setLookY,
    setDiveTilt,
  });
  settersRef.current = {
    setTurnX,
    setLookY,
    setDiveTilt,
  };

  const rafIdRef = useRef(0);
  const lastFrameMsRef = useRef(0);

  // Smoothly damp continuous 2.5D axes in a demand-driven rAF loop that halts when converged.
  useEffect(() => {
    if (!viewModelInstance) return;

    const tgt = targetsRef.current;
    const cur = currentRef.current;

    if (reduced) {
      if (rafIdRef.current) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      cur.turnX = tgt.turnX;
      cur.lookY = tgt.lookY;
      cur.diveTilt = tgt.diveTilt;
      settersRef.current.setTurnX(tgt.turnX);
      settersRef.current.setLookY(tgt.lookY);
      settersRef.current.setDiveTilt(tgt.diveTilt);
      return;
    }

    const deltaTurn = Math.abs(tgt.turnX - cur.turnX);
    const deltaLook = Math.abs(tgt.lookY - cur.lookY);
    const deltaTilt = Math.abs(tgt.diveTilt - cur.diveTilt);

    if (
      deltaTurn <= CONVERGE_EPSILON &&
      deltaLook <= CONVERGE_EPSILON &&
      deltaTilt <= CONVERGE_EPSILON
    ) {
      cur.turnX = tgt.turnX;
      cur.lookY = tgt.lookY;
      cur.diveTilt = tgt.diveTilt;
      settersRef.current.setTurnX(tgt.turnX);
      settersRef.current.setLookY(tgt.lookY);
      settersRef.current.setDiveTilt(tgt.diveTilt);
      return;
    }

    if (rafIdRef.current) return;
    lastFrameMsRef.current = performance.now();

    const tick = (now: number) => {
      const dtMs = Math.min(48, Math.max(4, now - lastFrameMsRef.current));
      lastFrameMsRef.current = now;
      const alpha = 1 - Math.exp(-dtMs / SMOOTH_TAU_MS);

      const goal = targetsRef.current;
      const state = currentRef.current;

      state.turnX += (goal.turnX - state.turnX) * alpha;
      state.lookY += (goal.lookY - state.lookY) * alpha;
      state.diveTilt += (goal.diveTilt - state.diveTilt) * alpha;

      const doneTurn = Math.abs(goal.turnX - state.turnX) <= CONVERGE_EPSILON;
      const doneLook = Math.abs(goal.lookY - state.lookY) <= CONVERGE_EPSILON;
      const doneTilt = Math.abs(goal.diveTilt - state.diveTilt) <= CONVERGE_EPSILON;

      if (doneTurn && doneLook && doneTilt) {
        state.turnX = goal.turnX;
        state.lookY = goal.lookY;
        state.diveTilt = goal.diveTilt;
        settersRef.current.setTurnX(goal.turnX);
        settersRef.current.setLookY(goal.lookY);
        settersRef.current.setDiveTilt(goal.diveTilt);
        rafIdRef.current = 0;
        return;
      }

      settersRef.current.setTurnX(state.turnX);
      settersRef.current.setLookY(state.lookY);
      settersRef.current.setDiveTilt(state.diveTilt);
      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    rafIdRef.current = window.requestAnimationFrame(tick);
  }, [
    viewModelInstance,
    reduced,
    targets.turnX,
    targets.lookY,
    targets.diveTilt,
  ]);

  // Cancel any active smoothing loop on unmount or when switching to reduced motion.
  useEffect(() => {
    return () => {
      if (rafIdRef.current) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
    };
  }, []);

  const effectiveMoodNum =
    headPatWarm && !reduced && (targets.moodNum === 0 || targets.moodNum === 1 || targets.moodNum === 9)
      ? 5
      : targets.moodNum;

  // Push discrete ViewModel state properties reactively.
  useEffect(() => {
    if (!viewModelInstance) return;
    setMoodNum(effectiveMoodNum);
  }, [viewModelInstance, setMoodNum, effectiveMoodNum]);

  // Autonomous micro-blink cadence modulated by continuous (valence, energy) physiology.
  useEffect(() => {
    if (!viewModelInstance || reduced || effectiveMoodNum === 7) return;
    const timer = window.setInterval(() => {
      triggerBlink();
    }, physiology.blinkIntervalMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [viewModelInstance, reduced, effectiveMoodNum, physiology.blinkIntervalMs, triggerBlink]);

  useEffect(() => {
    return () => {
      if (headPatTimerRef.current) {
        window.clearTimeout(headPatTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!viewModelInstance) return;
    setPropKind(targets.propKind);
  }, [viewModelInstance, setPropKind, targets.propKind]);

  useEffect(() => {
    if (!viewModelInstance) return;
    setAlertActive(targets.alertActive);
  }, [viewModelInstance, setAlertActive, targets.alertActive]);

  useEffect(() => {
    if (!viewModelInstance) return;
    setScanActive(targets.scanActive);
  }, [viewModelInstance, setScanActive, targets.scanActive]);

  useEffect(() => {
    if (!viewModelInstance) return;
    setVoidOut(targets.voidOut);
  }, [viewModelInstance, setVoidOut, targets.voidOut]);

  useEffect(() => {
    if (!viewModelInstance) return;
    setTalking(targets.talking);
  }, [viewModelInstance, setTalking, targets.talking]);

  useEffect(() => {
    if (!viewModelInstance) return;
    setReducedMotion(targets.reducedMotion);
  }, [viewModelInstance, setReducedMotion, targets.reducedMotion]);

  // 60fps local audio-reactive lip-sync: binds `voiceLevel` + `glitchVoice` to OrdisVM
  // (safely no-oping if the compiled .riv does not expose those properties yet) and updates
  // a smooth reactive vocal halo & subtle scale directly on the DOM with zero React re-renders.
  const canvasWrapRef = useRef<HTMLSpanElement | null>(null);
  const voiceHaloRef = useRef<HTMLSpanElement | null>(null);
  const voiceSettersRef = useRef({ setVoiceLevel, setGlitchVoice });
  voiceSettersRef.current = { setVoiceLevel, setGlitchVoice };

  useEffect(() => {
    const applyReactiveVoice = (level: number, glitch: boolean) => {
      const clamped =
        targets.talking && !reduced && Number.isFinite(level)
          ? Math.min(1, Math.max(0, level))
          : 0;
      const effectiveGlitch = targets.talking && !reduced && Boolean(glitch);

      if (viewModelInstance) {
        try {
          voiceSettersRef.current.setVoiceLevel(clamped);
        } catch {
          // Compiled .riv may not expose voiceLevel yet; DOM halo still reacts smoothly.
        }
        try {
          voiceSettersRef.current.setGlitchVoice(effectiveGlitch);
        } catch {
          // Compiled .riv may not expose glitchVoice yet.
        }
      }

      const wrap = canvasWrapRef.current;
      if (wrap) {
        if (clamped > 0.005) {
          const scale = (1 + clamped * 0.045).toFixed(4);
          wrap.style.transform = `scale(${scale})`;
        } else {
          wrap.style.transform = '';
        }
      }

      const halo = voiceHaloRef.current;
      if (halo) {
        if (clamped > 0.005) {
          halo.style.opacity = Math.min(0.85, 0.16 + clamped * 0.68).toFixed(3);
          const haloScale = (0.88 + clamped * 0.28).toFixed(3);
          halo.style.transform = `scale(${haloScale})`;
          halo.style.background = effectiveGlitch
            ? 'radial-gradient(circle, rgba(244,63,94,0.46) 0%, rgba(56,232,255,0.22) 55%, rgba(0,0,0,0) 75%)'
            : 'radial-gradient(circle, rgba(56,232,255,0.42) 0%, rgba(125,249,255,0.16) 55%, rgba(0,0,0,0) 75%)';
        } else {
          halo.style.opacity = '0';
          halo.style.transform = 'scale(0.86)';
        }
      }
    };

    if (reduced || !targets.talking) {
      applyReactiveVoice(0, false);
      return;
    }

    if (typeof voiceLevel === 'number') {
      applyReactiveVoice(voiceLevel, glitchVoice ?? targets.glitchVoice);
      return;
    }

    const initial = getLocalVoiceTelemetry();
    applyReactiveVoice(initial.voiceLevel, initial.glitchVoice || targets.glitchVoice);

    const unsubLocal = subscribeLocalVoiceLevel(telemetry => {
      applyReactiveVoice(
        telemetry.speaking ? telemetry.voiceLevel : 0,
        (telemetry.speaking && telemetry.glitchVoice) || targets.glitchVoice,
      );
    });

    let disposed = false;
    const offNative = native
      ? listen<{ speaking?: boolean; voiceLevel?: number; glitchVoice?: boolean }>(
          NATIVE_ORDIS_VOICE_SPEAKING_EVENT,
          event => {
            if (disposed || !event.payload) return;
            const localNow = getLocalVoiceTelemetry();
            if (localNow.speaking && event.payload.speaking) return;
            if (typeof event.payload.speaking === 'boolean') {
              const remoteSpeaking = event.payload.speaking;
              const remoteLevel =
                typeof event.payload.voiceLevel === 'number' &&
                Number.isFinite(event.payload.voiceLevel)
                  ? Math.max(0, Math.min(1, event.payload.voiceLevel))
                  : 0.42;
              applyReactiveVoice(
                remoteSpeaking ? remoteLevel : 0,
                (remoteSpeaking && Boolean(event.payload.glitchVoice)) || targets.glitchVoice,
              );
            }
          },
        )
      : null;

    return () => {
      disposed = true;
      unsubLocal();
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [
    viewModelInstance,
    reduced,
    targets.talking,
    targets.glitchVoice,
    voiceLevel,
    glitchVoice,
  ]);

  // Fire rising-edge triggers cleanly.
  const prevBlinkingRef = useRef(false);
  const prevBehaviorRef = useRef<OrdisBehavior>('none');

  useEffect(() => {
    if (!viewModelInstance) return;

    const prevBlink = prevBlinkingRef.current;
    const prevBehavior = prevBehaviorRef.current;
    prevBlinkingRef.current = blinking;
    prevBehaviorRef.current = behavior;

    if (reduced) return;

    if (blinking && !prevBlink) {
      triggerBlink();
    }
    if (behavior === 'startle_wake' && prevBehavior !== 'startle_wake') {
      triggerPoke();
    }
    if (behavior === 'spin_joy' && prevBehavior !== 'spin_joy') {
      triggerSpinJoy();
    }
    if (behavior === 'void_portal_in' && prevBehavior !== 'void_portal_in') {
      triggerVoidIn();
    }
    if (behavior === 'idle_glitch' && prevBehavior !== 'idle_glitch') {
      triggerIdleGlitch();
    }
    if (behavior === 'prop_juggle' && prevBehavior !== 'prop_juggle') {
      setPropKind(targets.propKind);
      triggerPropJuggle();
    }
    if (behavior === 'prop_dunk' && prevBehavior !== 'prop_dunk') {
      setPropKind(targets.propKind);
      triggerPropDunk();
    }
    if (behavior === 'screen_bonk' && prevBehavior !== 'screen_bonk') {
      triggerScreenBonk();
    }
  }, [
    viewModelInstance,
    reduced,
    blinking,
    behavior,
    targets.propKind,
    setPropKind,
    triggerBlink,
    triggerPoke,
    triggerSpinJoy,
    triggerVoidIn,
    triggerIdleGlitch,
    triggerPropJuggle,
    triggerPropDunk,
    triggerScreenBonk,
  ]);

  // Ambient wing pulse & optional rhythmic beatOnset bounce when not actively lip-syncing.
  const prevBeatOnsetRef = useRef(false);
  useEffect(() => {
    const risingBeat = Boolean(beatOnset) && !prevBeatOnsetRef.current;
    prevBeatOnsetRef.current = Boolean(beatOnset);
    if (reduced || targets.talking) return;

    const halo = voiceHaloRef.current;
    if (halo) {
      const pulse = Math.min(0.45, physiology.wingPulseBoost * 0.22 + (risingBeat ? 0.2 : 0));
      if (pulse > 0.02) {
        halo.style.opacity = pulse.toFixed(3);
        halo.style.transform = `scale(${(0.86 + pulse * 0.22).toFixed(3)})`;
        halo.style.background =
          'radial-gradient(circle, rgba(56,232,255,0.34) 0%, rgba(125,249,255,0.12) 55%, rgba(0,0,0,0) 75%)';
      } else {
        halo.style.opacity = '0';
        halo.style.transform = 'scale(0.86)';
      }
    }

    if (!risingBeat) return;
    const wrap = canvasWrapRef.current;
    if (!wrap) return;
    const beatScale = (1 + 0.026 * physiology.hoverAmpScale).toFixed(4);
    wrap.style.transform = `scale(${beatScale})`;
    const settleTimer = window.setTimeout(() => {
      if (!targets.talking && canvasWrapRef.current) {
        canvasWrapRef.current.style.transform = '';
      }
    }, 95);
    return () => {
      window.clearTimeout(settleTimer);
    };
  }, [beatOnset, reduced, targets.talking, physiology.wingPulseBoost, physiology.hoverAmpScale]);

  const handlePointerDown = useCallback((e: ReactPointerEvent<HTMLSpanElement>) => {
    pointerTrackRef.current = {
      down: true,
      dragged: false,
      startX: e.clientX,
      startY: e.clientY,
    };
    headPatSamplesRef.current = [];
  }, []);

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLSpanElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if (pointerTrackRef.current.down || e.buttons !== 0) {
        const moved = Math.hypot(
          e.clientX - pointerTrackRef.current.startX,
          e.clientY - pointerTrackRef.current.startY,
        );
        if (moved > 5) {
          pointerTrackRef.current.dragged = true;
          headPatSamplesRef.current = [];
        }
        return;
      }

      const normX = (e.clientX - rect.left) / rect.width;
      const normY = (e.clientY - rect.top) / rect.height;
      const nowMs = performance.now();
      const buf = headPatSamplesRef.current;
      buf.push({ normX, normY, atMs: nowMs });
      while (buf.length > 0 && nowMs - buf[0].atMs > 1500) {
        buf.shift();
      }
      if (nowMs - lastHeadPatAtRef.current < 1600) return;
      if (detectHeadPatStroke(buf)) {
        lastHeadPatAtRef.current = nowMs;
        headPatSamplesRef.current = [];
        if (viewModelInstance && !reduced) {
          triggerBlink();
          setHeadPatWarm(true);
          if (headPatTimerRef.current) {
            window.clearTimeout(headPatTimerRef.current);
          }
          headPatTimerRef.current = window.setTimeout(() => {
            headPatTimerRef.current = 0;
            setHeadPatWarm(false);
          }, 950);
        }
        onPartInteract?.('crown_headpat', 'headpat');
      }
    },
    [viewModelInstance, reduced, triggerBlink, onPartInteract],
  );

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLSpanElement>) => {
      const wasClick =
        pointerTrackRef.current.down && !pointerTrackRef.current.dragged && e.button === 0;
      pointerTrackRef.current.down = false;
      pointerTrackRef.current.dragged = false;
      if (!wasClick || !onPartInteract) return;

      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const normX = (e.clientX - rect.left) / rect.width;
      const normY = (e.clientY - rect.top) / rect.height;
      onPartInteract(classifyOrdisBodyZone(normX, normY), 'poke');
    },
    [onPartInteract],
  );

  const handlePointerReset = useCallback(() => {
    pointerTrackRef.current.down = false;
    pointerTrackRef.current.dragged = false;
    headPatSamplesRef.current = [];
  }, []);

  if (failed) {
    return <>{fallback}</>;
  }

  const rootStyle: CSSProperties & Record<string, string | number> = {
    width: size,
    height: size,
    position: 'relative',
    '--ordis-hover-speed': physiology.hoverSpeedScale,
    '--ordis-hover-amp': physiology.hoverAmpScale,
    '--ordis-wing-pulse': physiology.wingPulseBoost,
  };

  return (
    <span
      className="ordisRiveRoot"
      style={rootStyle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerReset}
      onPointerCancel={handlePointerReset}
    >
      <span
        ref={voiceHaloRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: '12%',
          borderRadius: '9999px',
          pointerEvents: 'none',
          opacity: 0,
          transform: 'scale(0.86)',
          transition: 'opacity 60ms linear, transform 60ms linear',
          filter: 'blur(6px)',
        }}
      />
      {!loaded && fallback}
      <span
        ref={canvasWrapRef}
        className={`ordisRiveCanvasWrap ${loaded ? 'is-ready' : 'is-loading'}`}
        aria-hidden="true"
        style={{ transition: 'transform 55ms linear' }}
      >
        <RiveComponent className="ordisRiveCanvas" />
      </span>
    </span>
  );
}

export default function OrdisRiveAvatar(props: OrdisRiveAvatarProps) {
  return (
    <RiveErrorBoundary fallback={props.fallback}>
      <OrdisRiveAvatarInner {...props} />
    </RiveErrorBoundary>
  );
}
