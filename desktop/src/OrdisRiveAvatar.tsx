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
  type ErrorInfo,
  type ReactNode,
} from 'react';
import ordisSentinelRiv from './assets/ordis-sentinel.riv';
import { reportClientFault } from './clientDiagnostics';
import type { OrdisBehavior, OrdisDragInertia, OrdisFacing, OrdisMood } from './ordisModel';
import type { OrdisReactionKind } from './ordisReactionModel';
import {
  ORDIS_RIVE_ARTBOARD,
  ORDIS_RIVE_STATE_MACHINE,
  ORDIS_RIVE_VIEW_MODEL,
  resolveOrdisRiveTargets,
  type OrdisPropKind,
} from './ordisRiveModel';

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
  mood: OrdisMood;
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
  propKind?: OrdisPropKind;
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
  propKind = 0,
  fallback,
}: OrdisRiveAvatarProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const loadSettledRef = useRef(false);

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

  const turnXProp = useViewModelInstanceNumber('turnX', viewModelInstance);
  const lookYProp = useViewModelInstanceNumber('lookY', viewModelInstance);
  const diveTiltProp = useViewModelInstanceNumber('diveTilt', viewModelInstance);
  const moodProp = useViewModelInstanceNumber('mood', viewModelInstance);
  const propKindProp = useViewModelInstanceNumber('propKind', viewModelInstance);

  const alertActiveProp = useViewModelInstanceBoolean('alertActive', viewModelInstance);
  const scanActiveProp = useViewModelInstanceBoolean('scanActive', viewModelInstance);
  const voidOutProp = useViewModelInstanceBoolean('voidOut', viewModelInstance);
  const talkingProp = useViewModelInstanceBoolean('talking', viewModelInstance);
  const reducedMotionProp = useViewModelInstanceBoolean('reducedMotion', viewModelInstance);

  const blinkTrigger = useViewModelInstanceTrigger('blink', viewModelInstance);
  const pokeTrigger = useViewModelInstanceTrigger('poke', viewModelInstance);
  const spinJoyTrigger = useViewModelInstanceTrigger('spinJoy', viewModelInstance);
  const voidInTrigger = useViewModelInstanceTrigger('voidIn', viewModelInstance);
  const idleGlitchTrigger = useViewModelInstanceTrigger('idleGlitch', viewModelInstance);
  const propJuggleTrigger = useViewModelInstanceTrigger('propJuggle', viewModelInstance);
  const propDunkTrigger = useViewModelInstanceTrigger('propDunk', viewModelInstance);
  const screenBonkTrigger = useViewModelInstanceTrigger('screenBonk', viewModelInstance);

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
    setTurnX: turnXProp.setValue,
    setLookY: lookYProp.setValue,
    setDiveTilt: diveTiltProp.setValue,
  });
  settersRef.current = {
    setTurnX: turnXProp.setValue,
    setLookY: lookYProp.setValue,
    setDiveTilt: diveTiltProp.setValue,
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

  // Push discrete ViewModel state properties reactively.
  useEffect(() => {
    if (!viewModelInstance) return;
    moodProp.setValue(targets.moodNum);
  }, [viewModelInstance, moodProp, targets.moodNum]);

  useEffect(() => {
    if (!viewModelInstance) return;
    propKindProp.setValue(targets.propKind);
  }, [viewModelInstance, propKindProp, targets.propKind]);

  useEffect(() => {
    if (!viewModelInstance) return;
    alertActiveProp.setValue(targets.alertActive);
  }, [viewModelInstance, alertActiveProp, targets.alertActive]);

  useEffect(() => {
    if (!viewModelInstance) return;
    scanActiveProp.setValue(targets.scanActive);
  }, [viewModelInstance, scanActiveProp, targets.scanActive]);

  useEffect(() => {
    if (!viewModelInstance) return;
    voidOutProp.setValue(targets.voidOut);
  }, [viewModelInstance, voidOutProp, targets.voidOut]);

  useEffect(() => {
    if (!viewModelInstance) return;
    talkingProp.setValue(targets.talking);
  }, [viewModelInstance, talkingProp, targets.talking]);

  useEffect(() => {
    if (!viewModelInstance) return;
    reducedMotionProp.setValue(targets.reducedMotion);
  }, [viewModelInstance, reducedMotionProp, targets.reducedMotion]);

  // Fire rising-edge triggers cleanly.
  const prevBlinkingRef = useRef(false);
  const prevBehaviorRef = useRef<OrdisBehavior>('none');

  useEffect(() => {
    const prevBlink = prevBlinkingRef.current;
    const prevBehavior = prevBehaviorRef.current;
    prevBlinkingRef.current = blinking;
    prevBehaviorRef.current = behavior;

    if (!viewModelInstance || reduced) return;

    if (blinking && !prevBlink) {
      blinkTrigger.trigger();
    }
    if (behavior === 'startle_wake' && prevBehavior !== 'startle_wake') {
      pokeTrigger.trigger();
    }
    if (behavior === 'spin_joy' && prevBehavior !== 'spin_joy') {
      spinJoyTrigger.trigger();
    }
    if (behavior === 'void_portal_in' && prevBehavior !== 'void_portal_in') {
      voidInTrigger.trigger();
    }
    if (behavior === 'idle_glitch' && prevBehavior !== 'idle_glitch') {
      idleGlitchTrigger.trigger();
    }
    if (behavior === 'prop_juggle' && prevBehavior !== 'prop_juggle') {
      propKindProp.setValue(targets.propKind);
      propJuggleTrigger.trigger();
    }
    if (behavior === 'prop_dunk' && prevBehavior !== 'prop_dunk') {
      propKindProp.setValue(targets.propKind);
      propDunkTrigger.trigger();
    }
    if (behavior === 'screen_bonk' && prevBehavior !== 'screen_bonk') {
      screenBonkTrigger.trigger();
    }
  }, [
    viewModelInstance,
    reduced,
    blinking,
    behavior,
    targets.propKind,
    propKindProp,
    blinkTrigger,
    pokeTrigger,
    spinJoyTrigger,
    voidInTrigger,
    idleGlitchTrigger,
    propJuggleTrigger,
    propDunkTrigger,
    screenBonkTrigger,
  ]);

  if (failed) {
    return <>{fallback}</>;
  }

  return (
    <span className="ordisRiveRoot" style={{ width: size, height: size }}>
      {!loaded && fallback}
      <span
        className={`ordisRiveCanvasWrap ${loaded ? 'is-ready' : 'is-loading'}`}
        aria-hidden="true"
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
