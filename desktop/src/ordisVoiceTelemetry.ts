export type LocalVoiceTelemetry = {
  speaking: boolean;
  voiceLevel: number;
  glitchVoice: boolean;
};

let currentTelemetry: LocalVoiceTelemetry = {
  speaking: false,
  voiceLevel: 0,
  glitchVoice: false,
};

const voiceLevelListeners = new Set<(telemetry: LocalVoiceTelemetry) => void>();

export function getLocalVoiceTelemetry(): LocalVoiceTelemetry {
  return currentTelemetry;
}

export function subscribeLocalVoiceLevel(
  listener: (telemetry: LocalVoiceTelemetry) => void,
): () => void {
  voiceLevelListeners.add(listener);
  try {
    listener(currentTelemetry);
  } catch {
    // isolate subscriber errors
  }
  return () => {
    voiceLevelListeners.delete(listener);
  };
}

export function publishLocalVoiceTelemetry(next: LocalVoiceTelemetry): void {
  currentTelemetry = next;
  for (const listener of voiceLevelListeners) {
    try {
      listener(next);
    } catch {
      // isolate subscriber errors
    }
  }
}
