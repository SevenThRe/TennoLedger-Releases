export const title = "TennoLedger Ordis Assistant Session, Streaming & Persistence";

export const state = (v) => {
  if (v.crossLeakDetected) return "Cross-scope or deleted-session leak";
  if (v.cardResetDetected) return "Streaming card decision reset to idle";
  if (v.toolDuplicated) return "Post-tool retry duplicated tool execution";
  if (v.turnPhase === "idle" && v.rustStage === "registered" && !v.cancelInFlight) {
    return "Orphaned backend stream";
  }
  if (v.turnPhase === "idle") {
    if (v.rustStage === "preparing" || v.cancelInFlight) {
      return "UI idle, draining backend cancel";
    }
    return `Idle (${v.uiScope}/${v.uiSession})`;
  }
  if (v.turnPhase === "loading_ctx") return "Loading static context";
  if (v.turnPhase === "retrying") return "Retrying pre-tool transient error";
  if (v.turnPhase === "streaming") {
    if (v.rustStage === "preparing") return "Streaming (Rust preparing request)";
    if (v.draftCardPatch !== "none") return `Streaming (card ${v.draftCardPatch})`;
    if (v.turnToolCount > 0) return "Streaming (tool card emitted)";
    return "Streaming tokens";
  }
  if (v.turnPhase === "settling_ok") return "Settling completed turn";
  if (v.turnPhase === "settling_abort") return "Settling aborted turn";
  if (v.turnPhase === "settling_err") return "Settling failed turn";
  return v.turnPhase;
};

export const group = (v) => {
  if (v.crossLeakDetected || v.cardResetDetected || v.toolDuplicated) {
    return "broken";
  }
  if (v.turnPhase === "idle") return "idle";
  if (v.turnPhase === "settling_abort" || v.turnPhase === "settling_err" || v.turnAbort) {
    return "aborting";
  }
  if (v.turnPhase === "retrying") return "retry";
  return "active";
};

export const colors = {
  idle: "teal",
  active: "blue",
  retry: "yellow",
  aborting: "orange",
  broken: "pink",
};

export const step = (action, from, to) => {
  switch (action) {
    case "SendPromptBegin":
      return "sendPrompt claims sendingRef and bumps epoch";
    case "TurnStartStream":
      return to.turnPhase === "idle"
        ? "stale epoch after loadAssistantStaticData aborts cleanly"
        : "context loaded, invoke assistant_http_stream";
    case "RustRegisterStream":
      return to.rustStage === "aborted"
        ? "Rust register_stream consumes early-cancel tombstone (no spawn)"
        : "Rust register_stream spawns backend HTTP stream";
    case "RustProcessCancel":
      return to.rustStage === "aborted"
        ? "Rust cancel aborts active stream JoinHandle"
        : "Rust cancel records early-cancel tombstone";
    case "TurnEmitDelta":
      return "stream emits text delta";
    case "TurnToolEmitsCard":
      return "tool executes and emits MarketPlanCard";
    case "UserDecideStreamingCard":
      return `user marks streaming card ${to.draftCardPatch}`;
    case "TurnFlushDraft":
      return "throttled draft flush preserves card patch";
    case "TurnStreamComplete":
      return "backend stream finishes cleanly";
    case "TurnStreamTransientError":
      return to.turnPhase === "retrying"
        ? "pre-tool transient error schedules retry attempt 1"
        : "post-tool/post-delta error fails without retry";
    case "TurnRetryStart":
      return "retry attempt 1 opens fresh Rust stream";
    case "UserStopStream":
      return "user clicks Stop (abort + assistant_http_cancel)";
    case "SwitchAccountScope":
      return `account switched ${from.uiScope} -> ${to.uiScope} (epoch bump + abort)`;
    case "DeleteActiveSession":
      return "active session deleted (epoch bump + abort + DB delete)";
    case "TruncateSession":
      return "truncate_from removes tail messages and resets stale summary";
    case "TurnSettleCommit":
      return from.uiEpoch === from.turnEpoch
        ? "turn commits to UI and SQLite with patched card"
        : "stale turn commit dropped on epoch mismatch";
    case "TurnSettleAbort":
      return from.uiEpoch === from.turnEpoch
        ? "aborted turn commits partial reply with patched card"
        : "stale aborted turn dropped on epoch mismatch";
    case "TurnSettleError":
      return "error turn settles cleanly to idle";
    case "IdleStutter":
      return null;
    default:
      return action;
  }
};
