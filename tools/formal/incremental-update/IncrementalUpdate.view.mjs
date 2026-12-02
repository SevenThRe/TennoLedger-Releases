export const title = "TennoLedger Incremental Update and Crash Recovery";

export const state = (v) => {
  if (v.exe === "corrupt" || v.removed === "corrupt") {
    return "Corrupt file on disk";
  }
  if (v.stageState === "rollback-failed") {
    return "Rollback failed (bricked)";
  }
  if (v.everReady && (v.mutatedWhileLive || v.stageState === "rolled-back" || v.exe !== "new" || v.added !== "new" || v.removed !== "absent")) {
    return "Ready new app rolled back or mutated";
  }
  if (v.mutatedWhileLive) {
    return "Files mutated while new app booting";
  }
  if (v.stageState === "committed" && v.pending === "none") {
    return "Committed (clean)";
  }
  if (v.stageState === "committed") {
    return "Committed (pending marker)";
  }
  if (v.stageState === "rolled-back" && v.pending === "none") {
    return "Rolled back (clean)";
  }
  if (v.stageState === "rolled-back") {
    return "Rolled back (pending marker)";
  }
  if (v.recPc === "rb_removed" || v.recPc === "rb_added" || v.recPc === "rb_exe" || v.recPc === "rb_finish") {
    if (v.readyFile) return "Recovery rolling back ready app";
    return "Recovery rolling back";
  }
  if (v.recPc === "wait_caller") {
    return "Recovery waiting for caller exit";
  }
  if (v.recPc !== "idle") {
    return "Recovery checking state";
  }
  if (v.updaterPc.startsWith("rb_") || v.updaterPc === "catch_kill") {
    if (v.everReady) return "Updater rolling back ready app";
    return "Updater rolling back";
  }
  if (v.stageState === "rolling-back") {
    return "Awaiting safe rollback";
  }
  if (v.stageState === "starting") {
    if (v.everReady && v.updaterPc === "done") return "Ready app, updater crashed";
    if (v.everReady) return "New app confirmed ready";
    if (v.newApp === "ready_error") return "New app ready check transient error (retryable)";
    if (v.updaterPc === "done" && (v.newApp === "booting" || v.newApp === "ready")) {
      return "New app booting, updater crashed";
    }
    if (v.updaterPc === "done") return "Starting interrupted";
    return "Waiting for new app ready";
  }
  if (v.stageState === "applying") {
    if (v.updaterPc === "done") return "Apply interrupted";
    return "Applying files";
  }
  if (v.stageState === "prepared") {
    if (v.pending === "token" && v.updaterPc === "none") return "Prepared, pending (updater not started)";
    if (v.pending === "token") return "Prepared, updater verifying";
    return "Prepared";
  }
  return "Installing (old app)";
};

export const group = (v) => {
  if (
    v.exe === "corrupt" ||
    v.removed === "corrupt" ||
    v.stageState === "rollback-failed" ||
    v.mutatedWhileLive ||
    (v.readyFile && (v.recPc === "rb_removed" || v.recPc === "rb_added" || v.recPc === "rb_exe" || v.recPc === "rb_finish")) ||
    (v.everReady && (v.stageState === "rolled-back" || v.exe !== "new" || v.added !== "new" || v.removed !== "absent"))
  ) {
    return "broken";
  }
  if (v.stageState === "committed") return "committed";
  if (v.stageState === "rolled-back") return "rolled_back";
  if (v.stageState === "rolling-back" || v.recPc !== "idle" || v.updaterPc.startsWith("rb_") || v.updaterPc === "catch_kill") {
    return "rollback";
  }
  return "active";
};

export const colors = {
  active: "blue",
  committed: "teal",
  rolled_back: "yellow",
  rollback: "orange",
  broken: "pink",
};

export const step = (action, from, to) => {
  switch (action) {
    case "OldAppWritePrepared":
      return "old app atomically writes prepared";
    case "OldAppWritePending":
      return "old app atomically writes pending marker";
    case "OldAppSpawnUpdater":
      return "old app spawns UpdateHost";
    case "OldAppSpawnUpdaterFail":
      return "UpdateHost spawn fails; old app cleans pending and marks rolled-back";
    case "OldAppExit":
      return "old app exits";
    case "OldAppCrashAfterPending":
      return "old app crashes before spawning UpdateHost";
    case "UpdaterAcquireLock":
      return to.lockHolder === "updater" ? "UpdateHost locks stage" : "UpdateHost sees lock busy";
    case "UpdaterVerifyFiles":
      if (to.updaterPc === "done") return "UpdateHost exits (stage already recovered)";
      return to.updaterPc === "wait_parent"
        ? "UpdateHost verifies staged and target files"
        : "UpdateHost rejects file mismatch";
    case "UpdaterWaitParentDone":
      return "UpdateHost observes old app exited";
    case "UpdaterWaitParentTimeout":
      return "UpdateHost times out waiting for old app";
    case "UpdaterVerifyRemove":
      return to.updaterPc === "write_applying"
        ? "UpdateHost verifies removable files"
        : "UpdateHost rejects removed-file mismatch";
    case "UpdaterWriteApplying":
      return "UpdateHost atomically writes applying";
    case "UpdaterApplyExe":
      return "UpdateHost replaces executable";
    case "UpdaterApplyAdded":
      return "UpdateHost moves new file into place";
    case "UpdaterApplyAddedFail":
      return "file lock blocks adding new file";
    case "UpdaterApplyRemove":
      return "UpdateHost moves obsolete file to backup";
    case "UpdaterApplyRemoveFail":
      return "file lock blocks removing obsolete file";
    case "UpdaterWriteStartingAndLaunch":
      return "UpdateHost atomically writes starting and launches new app";
    case "UpdaterConfirmUnderAckLock":
      return "UpdateHost commits under ack.lock";
    case "UpdaterSeeNewAppExited":
      return "new app exits without ready, UpdateHost marks rolling-back";
    case "UpdaterWaitReadyTimeout":
      return "60s ready wait times out, UpdateHost marks rolling-back";
    case "UpdaterFinishCommit":
      return "UpdateHost clears pending and exits";
    case "UpdaterCatchPreMutate":
      return "UpdateHost aborts before mutating files";
    case "UpdaterKillLaunchedOk":
      return "UpdateHost kills new app";
    case "UpdaterKillWaitTimeout":
      return "Kill WaitForExit(10s) times out, UpdateHost defers rollback";
    case "UpdaterRbRemoved":
      return "UpdateHost atomically restores removed file";
    case "UpdaterRbAdded":
      return "UpdateHost deletes newly added file";
    case "UpdaterRbExe":
      return "UpdateHost atomically restores executable";
    case "UpdaterRbFinish":
      return to.stageState === "rolled-back"
        ? "UpdateHost finishes rollback"
        : "UpdateHost marks rollback-failed";
    case "UpdaterCrash":
      return "UpdateHost crashes";
    case "NewAppReadyTransientError":
      return "StartupUpdate incremental_ready fails transiently (retryable)";
    case "NewAppConfirmReady":
      return from.newApp === "ready_error"
        ? "StartupUpdate retry writes ready under ack.lock and resumes collector"
        : "new app atomically writes ready under ack.lock and resumes collector";
    case "NewAppExit":
      return "new app exits";
    case "UserLaunchClearPending":
      return "next launch clears pending marker";
    case "UserLaunchSelfCommitReady":
      return "next launch sees authoritative ready and self-commits";
    case "UserLaunchCleanUnstartedPrepared":
      return "next launch cleans unstarted prepared stage (lock unheld)";
    case "UserLaunchConcurrentRecovery":
      return "concurrent launch spawns Recovery --recover";
    case "UserLaunchQuiescentRecovery":
      return "post-crash launch spawns Recovery --recover";
    case "RecoveryAcquireLock":
      return to.lockHolder === "recovery" ? "Recovery locks stage" : "Recovery sees lock busy";
    case "RecoveryCallerExited":
      return "Recovery observes caller exited";
    case "RecoveryCallerBusyDefer":
      return "Recovery caller WaitForExit(15s) times out, defers cleanly";
    case "RecoveryCheckState":
      if (to.stageState === "committed" && from.stageState !== "committed") {
        return "Recovery sees authoritative ready and commits";
      }
      if (to.recPc === "rb_removed") {
        return "Recovery starts atomic rollback";
      }
      return "Recovery defers while app live or terminal";
    case "RecoveryRbRemoved":
      return "Recovery atomically restores removed file";
    case "RecoveryRbAdded":
      return "Recovery deletes newly added file";
    case "RecoveryRbExe":
      return "Recovery atomically restores executable";
    case "RecoveryRbFinish":
      return to.stageState === "rolled-back"
        ? "Recovery finishes rollback"
        : "Recovery marks rollback-failed";
    case "RecoveryCrash":
      return "Recovery crashes";
    case "Done":
      return null;
    default:
      return action;
  }
};
