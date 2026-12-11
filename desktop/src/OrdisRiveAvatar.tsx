import {
  Alignment,
  EventType,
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
import cephalonDakloRiv from './assets/cephalon-daklo.riv';
import dafeiyuMaidRiv from './assets/dafeiyu-maid.riv';
import ordisCephalonRiv from './assets/ordis-cephalon.riv';
import ordisSentinelRiv from './assets/ordis-sentinel.riv';
import { reportClientFault } from './clientDiagnostics';
import {
  DEFAULT_COMPANION_APPEARANCE,
  getCompanionPetSpec,
  type OrdisAppearance,
  type RiveCompanionAssetKey,
} from './companionPetRegistryModel';
import type { OrdisBehavior, OrdisDragInertia, OrdisFacing, OrdisMood } from './ordisModel';
import type { OrdisReactionKind } from './ordisReactionModel';
import {
  classifyOrdisBodyZone,
  detectHeadPatStroke,
  inspectRiveCanvasFrameReady,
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
} from './ordisVoiceTelemetry';

RuntimeLoader.setWasmUrl(riveWASMResource);

const RIVE_LAYOUT = new Layout({
  fit: Fit.Contain,
  alignment: Alignment.Center,
});

const RIVE_ASSET_URLS: Readonly<Record<RiveCompanionAssetKey, string>> = {
  'ordis-sentinel': ordisSentinelRiv,
  'cephalon-daklo': cephalonDakloRiv,
  'ordis-cephalon': ordisCephalonRiv,
  'dafeiyu-maid': dafeiyuMaidRiv,
};

const CONVERGE_EPSILON = 0.002;
const POINTER_DRAG_THRESHOLD_PX = 6;
export const ORDIS_RIVE_LOAD_TIMEOUT_MS = 3000;

function isTriggerBehavior(behavior: OrdisBehavior): boolean {
  return (
    behavior === 'startle_wake' ||
    behavior === 'spin_joy' ||
    behavior === 'void_portal_in' ||
    behavior === 'idle_glitch' ||
    behavior === 'prop_juggle' ||
    behavior === 'prop_dunk' ||
    behavior === 'screen_bonk' ||
    behavior === 'relic_crack' ||
    behavior === 'scanner_sweep' ||
    behavior === 'shawzin_jam'
  );
}

export type OrdisRiveAvatarProps = {
  size: number;
  appearance?: OrdisAppearance;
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
  onLoadFailure?: () => void;
  fallback: ReactNode;
};

type ErrorBoundaryProps = {
  fallback: ReactNode;
  onLoadFailure?: () => void;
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
    this.props.onLoadFailure?.();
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
  appearance = DEFAULT_COMPANION_APPEARANCE,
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
  onLoadFailure,
  fallback,
}: OrdisRiveAvatarProps) {
  const [loaded, setLoaded] = useState(false);
  const [firstFrameDrawn, setFirstFrameDrawn] = useState(false);
  const [failed, setFailed] = useState(false);
  const [chatterBobStep, setChatterBobStep] = useState<OrdisChatterBobStep>(0);
  const [headPatWarm, setHeadPatWarm] = useState(false);
  const mountedRef = useRef(true);
  const loadSettledRef = useRef(false);
  const onLoadFailureRef = useRef(onLoadFailure);
  onLoadFailureRef.current = onLoadFailure;
  const headPatTimerRef = useRef(0);
  const headPatSamplesRef = useRef<OrdisPointerSample[]>([]);
  const lastHeadPatAtRef = useRef(0);
  const pointerTrackRef = useRef({
    down: false,
    dragged: false,
    startX: 0,
    startY: 0,
  });
  const lastTapRef = useRef({
    atMs: 0,
    x: 0,
    y: 0,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const petSpec = useMemo(() => getCompanionPetSpec(appearance), [appearance]);
  const riveBinding = petSpec.rive;

  const physiology = useMemo(
    () => resolveOrdisPhysiology(valence ?? 0, energy ?? 0.5, petSpec.id),
    [valence, energy, petSpec.id],
  );

  // 4-beat conversational nod cadence during chatter_bob.
  useEffect(() => {
    if (behavior !== 'chatter_bob' || reduced) {
      setChatterBobStep(0);
      return;
    }
    setChatterBobStep(0);
    const intervalId = window.setInterval(() => {
      setChatterBobStep(prev => ((prev + 1) % 4) as OrdisChatterBobStep);
    }, 600);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [behavior, reduced]);

  const handleLoadError = useCallback((reason: string) => {
    if (!mountedRef.current || loadSettledRef.current) return;
    loadSettledRef.current = true;
    reportClientFault('handled_error', new Error(reason));
    setFailed(true);
    onLoadFailureRef.current?.();
  }, []);

  const { rive, RiveComponent } = useRive({
    src: RIVE_ASSET_URLS[riveBinding.assetKey],
    artboard: riveBinding.artboard,
    stateMachine: riveBinding.stateMachine,
    autoplay: true,
    autoBind: true,
    shouldDisableRiveListeners: true,
    layout: RIVE_LAYOUT,
    onLoad: () => {
      if (!mountedRef.current) return;
      loadSettledRef.current = true;
      setLoaded(true);
      setFailed(false);
    },
    onLoadError: () => {
      handleLoadError(`Companion Rive avatar ${petSpec.id} failed to load`);
    },
  });

  useEffect(() => {
    if (!loaded || firstFrameDrawn) return;
    let cancelled = false;
    let rafId = 0;
    let pollTimer = 0;
    let unreadableFallbackTimer = 0;
    let readyStreak = 0;

    const cleanupProbe = () => {
      if (rive) {
        rive.off(EventType.Advance, scheduleProbe);
      }
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (pollTimer) {
        window.clearInterval(pollTimer);
        pollTimer = 0;
      }
      if (unreadableFallbackTimer) {
        window.clearTimeout(unreadableFallbackTimer);
        unreadableFallbackTimer = 0;
      }
    };

    const scheduleUnreadableFallback = () => {
      if (unreadableFallbackTimer || cancelled) return;
      unreadableFallbackTimer = window.setTimeout(() => {
        unreadableFallbackTimer = 0;
        if (!cancelled && mountedRef.current) {
          cleanupProbe();
          setFirstFrameDrawn(true);
        }
      }, 1800);
    };

    const probeCanvas = () => {
      if (cancelled || !mountedRef.current) return;
      const canvas = canvasWrapRef.current?.querySelector('canvas');
      if (!canvas || canvas.width < 8 || canvas.height < 8) {
        readyStreak = 0;
        return;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        scheduleUnreadableFallback();
        return;
      }
      try {
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const status = inspectRiveCanvasFrameReady(frame.data, canvas.width, canvas.height);
        if (status === 'ready') {
          readyStreak += 1;
          if (readyStreak >= 2) {
            cleanupProbe();
            setFirstFrameDrawn(true);
          }
        } else {
          readyStreak = 0;
        }
      } catch {
        scheduleUnreadableFallback();
      }
    };

    const scheduleProbe = () => {
      if (cancelled || !mountedRef.current || rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        probeCanvas();
      });
    };

    if (rive) {
      rive.on(EventType.Advance, scheduleProbe);
    }
    scheduleUnreadableFallback();
    pollTimer = window.setInterval(scheduleProbe, 60);
    scheduleProbe();
    return () => {
      cancelled = true;
      cleanupProbe();
    };
  }, [loaded, firstFrameDrawn, rive]);

  useEffect(() => {
    if (loaded || failed) return;
    const timer = window.setTimeout(() => {
      handleLoadError(`Companion Rive avatar ${petSpec.id} load timed out after 3000ms`);
    }, ORDIS_RIVE_LOAD_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loaded, failed, handleLoadError, petSpec.id]);

  const fallbackVm = useViewModel(rive?.viewModelInstance ? null : rive, {
    name: riveBinding.viewModel,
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
  const { trigger: triggerRelicCrack } = useViewModelInstanceTrigger('relicCrack', viewModelInstance);
  const { trigger: triggerScannerSweep } = useViewModelInstanceTrigger('scannerSweep', viewModelInstance);
  const { trigger: triggerShawzinJam } = useViewModelInstanceTrigger('shawzinJam', viewModelInstance);

  const targets = useMemo(
    () =>
      resolveOrdisRiveTargets({
        appearance: petSpec.id,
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
      petSpec.id,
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
  const boundVmiRef = useRef<typeof viewModelInstance>(null);

  // Smoothly damp continuous 2.5D axes in a demand-driven rAF loop that halts when converged.
  useEffect(() => {
    if (!viewModelInstance) {
      boundVmiRef.current = null;
      return;
    }

    const tgt = targetsRef.current;
    const cur = currentRef.current;
    const isInitialBind = boundVmiRef.current !== viewModelInstance;
    boundVmiRef.current = viewModelInstance;

    if (reduced || isInitialBind) {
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

    const damperRate = Math.max(2, petSpec.behaviorProfile.damperRate);

    const tick = (now: number) => {
      const dtMs = Math.min(48, Math.max(4, now - lastFrameMsRef.current));
      lastFrameMsRef.current = now;
      const alpha = 1 - Math.exp((-damperRate * dtMs) / 1000);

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
    petSpec.behaviorProfile.damperRate,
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

  // Autonomous micro-blink cadence modulated by continuous valence and energy.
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

  // 60fps local audio-reactive lip-sync and DOM vocal halo with zero React re-renders.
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
          // Optional ViewModel input
        }
        try {
          voiceSettersRef.current.setGlitchVoice(effectiveGlitch);
        } catch {
          // Optional ViewModel input
        }
      }

      const wrap = canvasWrapRef.current;
      if (wrap) {
        if (clamped > 0.005) {
          const bodyScaleGain = petSpec.id === 'daklo' ? 0.012 : 0.045;
          const scale = (1 + clamped * bodyScaleGain).toFixed(4);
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
            ? petSpec.auraTheme.glitchGradient
            : petSpec.auraTheme.voiceGradient;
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
    let localSpeaking = initial.speaking;
    let remoteSpeaking = false;
    const silentCadence =
      petSpec.id === 'daklo'
        ? [0.2, 0.32, 0.5, 0.7, 0.86, 0.96, 0.9, 0.74, 0.52, 0.34, 0.22, 0.3, 0.48, 0.68, 0.56, 0.34]
        : [0.32, 0.62, 0.44, 0.74, 0.36, 0.66, 0.5, 0.4];
    const cadenceIntervalMs = petSpec.id === 'daklo' ? 80 : 95;
    let cadenceIdx = 0;

    if (localSpeaking) {
      applyReactiveVoice(initial.voiceLevel, initial.glitchVoice || targets.glitchVoice);
    } else {
      applyReactiveVoice(silentCadence[0], targets.glitchVoice);
    }

    const cadenceTimer = setInterval(() => {
      if (localSpeaking || remoteSpeaking) return;
      cadenceIdx = (cadenceIdx + 1) % silentCadence.length;
      applyReactiveVoice(silentCadence[cadenceIdx], targets.glitchVoice);
    }, cadenceIntervalMs);

    const unsubLocal = subscribeLocalVoiceLevel(telemetry => {
      localSpeaking = telemetry.speaking;
      if (telemetry.speaking) {
        applyReactiveVoice(
          telemetry.voiceLevel,
          telemetry.glitchVoice || targets.glitchVoice,
        );
      } else if (!remoteSpeaking) {
        applyReactiveVoice(silentCadence[cadenceIdx], targets.glitchVoice);
      }
    });

    let disposed = false;
    const offNative = native
      ? listen<{ speaking?: boolean; voiceLevel?: number; glitchVoice?: boolean }>(
          NATIVE_ORDIS_VOICE_SPEAKING_EVENT,
          event => {
            if (disposed || !event.payload) return;
            const localNow = getLocalVoiceTelemetry();
            localSpeaking = localNow.speaking;
            if (localNow.speaking && event.payload.speaking) return;
            if (typeof event.payload.speaking === 'boolean') {
              remoteSpeaking = event.payload.speaking;
              const remoteLevel =
                typeof event.payload.voiceLevel === 'number' &&
                Number.isFinite(event.payload.voiceLevel)
                  ? Math.max(0, Math.min(1, event.payload.voiceLevel))
                  : 0.42;
              if (remoteSpeaking) {
                applyReactiveVoice(
                  remoteLevel,
                  Boolean(event.payload.glitchVoice) || targets.glitchVoice,
                );
              } else if (!localSpeaking) {
                applyReactiveVoice(silentCadence[cadenceIdx], targets.glitchVoice);
              }
            }
          },
        )
      : null;

    return () => {
      disposed = true;
      clearInterval(cadenceTimer);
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
    petSpec.id,
    petSpec.auraTheme,
  ]);

  // Fire rising-edge triggers without re-triggering active behaviors across pet remounts.
  const prevBlinkingRef = useRef(blinking);
  const prevBehaviorRef = useRef<OrdisBehavior>(behavior);
  const pendingBlinkRef = useRef(false);
  const pendingBehaviorRef = useRef<OrdisBehavior | null>(null);

  useEffect(() => {
    const prevBlink = prevBlinkingRef.current;
    const prevBehavior = prevBehaviorRef.current;
    prevBlinkingRef.current = blinking;
    prevBehaviorRef.current = behavior;

    if (reduced) {
      pendingBlinkRef.current = false;
      pendingBehaviorRef.current = null;
      return;
    }

    if (blinking && !prevBlink) {
      pendingBlinkRef.current = true;
    } else if (!blinking) {
      pendingBlinkRef.current = false;
    }

    if (behavior !== prevBehavior) {
      pendingBehaviorRef.current = isTriggerBehavior(behavior) ? behavior : null;
    }

    if (!viewModelInstance) return;

    if (pendingBlinkRef.current) {
      pendingBlinkRef.current = false;
      triggerBlink();
    }

    const nextTrigger = pendingBehaviorRef.current;
    if (!nextTrigger) return;
    pendingBehaviorRef.current = null;

    if (nextTrigger === 'startle_wake') {
      triggerPoke();
    } else if (nextTrigger === 'spin_joy') {
      triggerSpinJoy();
    } else if (nextTrigger === 'void_portal_in') {
      triggerVoidIn();
    } else if (nextTrigger === 'idle_glitch') {
      triggerIdleGlitch();
    } else if (nextTrigger === 'prop_juggle') {
      setPropKind(targets.propKind);
      triggerPropJuggle();
    } else if (nextTrigger === 'prop_dunk') {
      setPropKind(targets.propKind);
      triggerPropDunk();
    } else if (nextTrigger === 'screen_bonk') {
      triggerScreenBonk();
    } else if (nextTrigger === 'relic_crack') {
      triggerRelicCrack();
    } else if (nextTrigger === 'scanner_sweep') {
      triggerScannerSweep();
    } else if (nextTrigger === 'shawzin_jam') {
      triggerShawzinJam();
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
    triggerRelicCrack,
    triggerScannerSweep,
    triggerShawzinJam,
  ]);

  // Ambient wing pulse and beatOnset bounce when not actively lip-syncing.
  const prevBeatOnsetRef = useRef(Boolean(beatOnset));
  useEffect(() => {
    const risingBeat = Boolean(beatOnset) && !prevBeatOnsetRef.current;
    prevBeatOnsetRef.current = Boolean(beatOnset);
    if (reduced) {
      if (voiceHaloRef.current) {
        voiceHaloRef.current.style.opacity = '0';
        voiceHaloRef.current.style.transform = 'scale(0.86)';
      }
      if (canvasWrapRef.current) {
        canvasWrapRef.current.style.transform = '';
      }
      return;
    }
    if (targets.talking) return;

    const halo = voiceHaloRef.current;
    if (halo) {
      const pulse = Math.min(0.45, physiology.wingPulseBoost * 0.22 + (risingBeat ? 0.2 : 0));
      if (pulse > 0.02) {
        halo.style.opacity = pulse.toFixed(3);
        halo.style.transform = `scale(${(0.86 + pulse * 0.22).toFixed(3)})`;
        halo.style.background = petSpec.auraTheme.ambientGradient;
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
  }, [
    beatOnset,
    reduced,
    targets.talking,
    physiology.wingPulseBoost,
    physiology.hoverAmpScale,
    petSpec.auraTheme,
  ]);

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

      if (e.buttons === 0 && pointerTrackRef.current.down) {
        pointerTrackRef.current.down = false;
        pointerTrackRef.current.dragged = false;
      }

      if (pointerTrackRef.current.down || e.buttons !== 0) {
        const moved = Math.hypot(
          e.clientX - pointerTrackRef.current.startX,
          e.clientY - pointerTrackRef.current.startY,
        );
        if (moved >= POINTER_DRAG_THRESHOLD_PX) {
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
      if (detectHeadPatStroke(buf, petSpec.id)) {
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
    [viewModelInstance, reduced, triggerBlink, onPartInteract, petSpec.id],
  );

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLSpanElement>) => {
      const moved = Math.hypot(
        e.clientX - pointerTrackRef.current.startX,
        e.clientY - pointerTrackRef.current.startY,
      );
      const wasClick =
        pointerTrackRef.current.down &&
        !pointerTrackRef.current.dragged &&
        moved < POINTER_DRAG_THRESHOLD_PX &&
        e.button === 0;
      pointerTrackRef.current.down = false;
      pointerTrackRef.current.dragged = false;
      if (!wasClick) {
        lastTapRef.current.atMs = 0;
        return;
      }
      const nowMs = performance.now();
      const prevTap = lastTapRef.current;
      const isDoubleTap =
        prevTap.atMs > 0 &&
        nowMs - prevTap.atMs <= 340 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) <= 10;
      if (!isDoubleTap) {
        lastTapRef.current = { atMs: nowMs, x: e.clientX, y: e.clientY };
        return;
      }
      lastTapRef.current.atMs = 0;
      if (!onPartInteract) return;

      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const normX = (e.clientX - rect.left) / rect.width;
      const normY = (e.clientY - rect.top) / rect.height;
      onPartInteract(classifyOrdisBodyZone(normX, normY, petSpec.id), 'poke');
    },
    [onPartInteract, petSpec.id],
  );

  const handlePointerReset = useCallback(() => {
    pointerTrackRef.current.down = false;
    pointerTrackRef.current.dragged = false;
    headPatSamplesRef.current = [];
  }, []);

  if (failed) {
    return <>{fallback}</>;
  }

  const interactive = Boolean(onPartInteract);
  const ready = loaded && firstFrameDrawn;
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
      className={interactive ? 'ordisRiveRoot is-interactive' : 'ordisRiveRoot'}
      style={rootStyle}
      onPointerDown={interactive ? handlePointerDown : undefined}
      onPointerMove={interactive ? handlePointerMove : undefined}
      onPointerUp={interactive ? handlePointerUp : undefined}
      onPointerLeave={interactive ? handlePointerReset : undefined}
      onPointerCancel={interactive ? handlePointerReset : undefined}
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
      {!ready && fallback}
      <span
        ref={canvasWrapRef}
        className={`ordisRiveCanvasWrap ${ready ? 'is-ready' : 'is-loading'}`}
        style={{
          opacity: ready ? 1 : 0,
          visibility: ready ? 'visible' : 'hidden',
        }}
        aria-hidden="true"
      >
        <RiveComponent className="ordisRiveCanvas" />
      </span>
    </span>
  );
}

export default function OrdisRiveAvatar(props: OrdisRiveAvatarProps) {
  const petId = props.appearance ?? DEFAULT_COMPANION_APPEARANCE;
  return (
    <RiveErrorBoundary
      key={petId}
      fallback={props.fallback}
      onLoadFailure={props.onLoadFailure}
    >
      <OrdisRiveAvatarInner key={petId} {...props} />
    </RiveErrorBoundary>
  );
}
