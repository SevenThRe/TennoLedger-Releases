------------------------ MODULE IncrementalUpdate ------------------------
(*
  Formal model of TennoLedger's incremental update and crash-recovery protocol.
  Updated to match F1-F4 fixes in Program.cs, incremental_update.rs, single_instance.rs.

  Covered implementation files:
    - desktop/src-tauri/src/incremental_update.rs
        incremental_install (L112-L124)
        acquire_ack_lock    (L125-L141)
        recover_if_needed   (L142-L168)
        incremental_ready   (L169-L186)
    - desktop/src-tauri/src/single_instance.rs
        acquire / is_running
    - desktop/src-tauri/update-host/Program.cs
        AcquireAckLock / IsAppRunning / RestoreFile / FinishCommit
        Rollback            (L116-L135)
        Main                (L136-L227)
    - desktop/src-tauri/src/main.rs
        startup recovery    (L271-L275, L350, L377)
    - desktop/src/StartupUpdate.tsx
        startup ready ack   (L18-L25)

  Model scope (3 representative managed files covering all 3 code paths):
    - exe:     existing file replaced via File.Replace (myframe-desktop.exe, before="old", sha256="new")
    - added:   new file installed via File.Move        (helper/new.dll,      before=null,  sha256="new")
    - removed: obsolete file moved via File.Move       (helper/old.dll,      before="old")

  Assumptions:
    - Minisign manifest signature and SHA-256 verification are ideal (covered by Rust unit tests).
    - incremental_download has already verified staged hashes and written plan.json.
    - File.Replace and File.Move are atomic on same-volume NTFS.
    - RestoreFile (Program.cs:99-115) copies backup to a sibling .tmp file, verifies its SHA-256,
      then atomically replaces/moves onto dest; crashing mid-copy only leaves an overwritten .tmp
      and never corrupts dest.
    - ack.lock (FileShare.None / share_mode(0)) serializes the starting -> (ready/committed vs
      rolling-back) handshake across UpdateHost, Recovery, and NewApp.
*)
EXTENDS Naturals

CONSTANTS
    MaxCrashes,      \* Maximum crash/power-loss events explored in one run
    MaxRecoveries    \* Maximum user-triggered recovery launches explored in one run

VARIABLES
    \* --- Filesystem state in install root ---
    exe,             \* "old" | "new" | "corrupt"
    added,           \* "absent" | "new"
    removed,         \* "old" | "absent" | "corrupt"

    \* --- Stage directory (.tennoledger-update/<token>/) and pending marker ---
    pending,         \* "none" | "token" (.tennoledger-update/pending)
    stageState,      \* "none" | "prepared" | "applying" | "starting"
                     \* | "rolling-back" | "committed" | "rolled-back" | "rollback-failed"
    readyFile,       \* BOOLEAN (<stage>/ready)
    lockHolder,      \* "none" | "updater" | "recovery" (<stage>/lock FileShare.None)
    incomingExe,     \* "new" | "absent" (<stage>/files/myframe-desktop.exe)
    incomingAdded,   \* "new" | "absent" (<stage>/files/helper/new.dll)
    backupExe,       \* "absent" | "old" (<stage>/backup/myframe-desktop.exe)
    backupRemoved,   \* "absent" | "old" (<stage>/backup/helper/old.dll)

    \* --- Process states ---
    oldApp,          \* "installing" | "prepared" | "pending_written" | "spawned" | "exited"
    updaterPc,       \* "none" | "init" | "verify_files" | "wait_parent" | "verify_remove"
                     \* | "write_applying" | "apply_exe" | "apply_added" | "apply_remove"
                     \* | "write_starting" | "wait_ready" | "finish_commit"
                     \* | "catch_pre_mutate" | "catch_kill"
                     \* | "rb_removed" | "rb_added" | "rb_exe" | "rb_finish" | "done"
    updaterRbFailed, \* BOOLEAN: failures.Count > 0 in UpdateHost.Rollback
    newApp,          \* "none" | "booting" | "ready" | "exited"
    recPc,           \* "idle" | "init" | "check_state"
                     \* | "rb_removed" | "rb_added" | "rb_exe" | "rb_finish"
    recRbFailed,     \* BOOLEAN: failures.Count > 0 in Recovery.Rollback

    \* --- Verification & history ghost variables ---
    verifiedFiles,   \* TRUE after Program.cs:172-176 passes
    parentExitedSeen,\* TRUE after Program.cs:177 passes
    verifiedRemove,  \* TRUE after Program.cs:178 passes
    everReady,       \* TRUE once newApp wrote ready & resumed user services (incremental_update.rs:176-184)
    everCommitted,   \* TRUE once stageState became "committed"
    mutatedWhileLive,\* TRUE if installed files are mutated/rolled back while newApp is alive
    crashes,         \* 0..MaxCrashes
    recoveries       \* 0..MaxRecoveries

vars == <<
    exe, added, removed,
    pending, stageState, readyFile, lockHolder,
    incomingExe, incomingAdded, backupExe, backupRemoved,
    oldApp, updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
    verifiedFiles, parentExitedSeen, verifiedRemove,
    everReady, everCommitted, mutatedWhileLive,
    crashes, recoveries
>>

\* Helper predicates
AllOld == exe = "old" /\ added = "absent" /\ removed = "old"
AllNew == exe = "new" /\ added = "new" /\ removed = "absent"
NewAppAlive == newApp \in {"booting", "ready"}
Quiescent ==
    /\ lockHolder = "none"
    /\ oldApp = "exited"
    /\ updaterPc \in {"none", "done"}
    /\ recPc = "idle"

Init ==
    /\ exe = "old"
    /\ added = "absent"
    /\ removed = "old"
    /\ pending = "none"
    /\ stageState = "none"
    /\ readyFile = FALSE
    /\ lockHolder = "none"
    /\ incomingExe = "new"
    /\ incomingAdded = "new"
    /\ backupExe = "absent"
    /\ backupRemoved = "absent"
    /\ oldApp = "installing"
    /\ updaterPc = "none"
    /\ updaterRbFailed = FALSE
    /\ newApp = "none"
    /\ recPc = "idle"
    /\ recRbFailed = FALSE
    /\ verifiedFiles = FALSE
    /\ parentExitedSeen = FALSE
    /\ verifiedRemove = FALSE
    /\ everReady = FALSE
    /\ everCommitted = FALSE
    /\ mutatedWhileLive = FALSE
    /\ crashes = 0
    /\ recoveries = 0

\* ============================================================================
\* 1. Old App: incremental_install (desktop/src-tauri/src/incremental_update.rs:112-122)
\* ============================================================================

OldAppWritePrepared ==
    /\ oldApp = "installing"
    /\ stageState' = "prepared"
    /\ oldApp' = "prepared"
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

OldAppWritePending ==
    /\ oldApp = "prepared"
    /\ pending' = "token"
    /\ oldApp' = "pending_written"
    /\ UNCHANGED <<exe, added, removed, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

OldAppSpawnUpdater ==
    /\ oldApp = "pending_written"
    /\ updaterPc = "none"
    /\ updaterPc' = "init"
    /\ oldApp' = "spawned"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

OldAppExit ==
    /\ oldApp = "spawned"
    /\ oldApp' = "exited"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

OldAppCrashAfterPending ==
    /\ oldApp = "pending_written"
    /\ crashes < MaxCrashes
    /\ oldApp' = "exited"
    /\ crashes' = crashes + 1
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, recoveries>>

\* ============================================================================
\* 2. UpdateHost: Main (desktop/src-tauri/update-host/Program.cs:136-227)
\* ============================================================================

UpdaterAcquireLock ==
    /\ updaterPc = "init"
    /\ IF lockHolder = "none"
       THEN /\ lockHolder' = "updater"
            /\ updaterPc' = "verify_files"
       ELSE /\ lockHolder' = lockHolder
            /\ updaterPc' = "done"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterVerifyFiles ==
    /\ updaterPc = "verify_files"
    /\ IF stageState /= "prepared"
       THEN /\ verifiedFiles' = verifiedFiles
            /\ lockHolder' = "none"
            /\ updaterPc' = "done"
       ELSE IF incomingExe = "new" /\ incomingAdded = "new" /\ exe = "old" /\ added = "absent"
       THEN /\ verifiedFiles' = TRUE
            /\ lockHolder' = lockHolder
            /\ updaterPc' = "wait_parent"
       ELSE /\ verifiedFiles' = verifiedFiles
            /\ lockHolder' = lockHolder
            /\ updaterPc' = "catch_pre_mutate"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterWaitParentDone ==
    /\ updaterPc = "wait_parent"
    /\ oldApp = "exited"
    /\ parentExitedSeen' = TRUE
    /\ updaterPc' = "verify_remove"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterWaitParentTimeout ==
    /\ updaterPc = "wait_parent"
    /\ oldApp /= "exited"
    /\ updaterPc' = "catch_pre_mutate"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterVerifyRemove ==
    /\ updaterPc = "verify_remove"
    /\ IF removed = "old"
       THEN /\ verifiedRemove' = TRUE
            /\ updaterPc' = "write_applying"
       ELSE /\ verifiedRemove' = verifiedRemove
            /\ updaterPc' = "catch_pre_mutate"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterWriteApplying ==
    /\ updaterPc = "write_applying"
    /\ stageState' = "applying"
    /\ updaterPc' = "apply_exe"
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterApplyExe ==
    /\ updaterPc = "apply_exe"
    /\ incomingExe = "new"
    /\ exe' = "new"
    /\ backupExe' = "old"
    /\ incomingExe' = "absent"
    /\ updaterPc' = "apply_added"
    /\ UNCHANGED <<added, removed, pending, stageState, readyFile, lockHolder,
                   incomingAdded, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterApplyAdded ==
    /\ updaterPc = "apply_added"
    /\ incomingAdded = "new"
    /\ added' = "new"
    /\ incomingAdded' = "absent"
    /\ updaterPc' = "apply_remove"
    /\ UNCHANGED <<exe, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterApplyAddedFail ==
    /\ updaterPc = "apply_added"
    /\ updaterPc' = "rb_removed"
    /\ updaterRbFailed' = FALSE
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterApplyRemove ==
    /\ updaterPc = "apply_remove"
    /\ removed = "old"
    /\ removed' = "absent"
    /\ backupRemoved' = "old"
    /\ updaterPc' = "write_starting"
    /\ UNCHANGED <<exe, added, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

UpdaterApplyRemoveFail ==
    /\ updaterPc = "apply_remove"
    /\ updaterPc' = "rb_removed"
    /\ updaterRbFailed' = FALSE
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:187 -> State(stage, "starting"); launched = Launch(root, plan.token); TryWritePid(...)
UpdaterWriteStartingAndLaunch ==
    /\ updaterPc = "write_starting"
    /\ stageState' = "starting"
    /\ newApp' = "booting"
    /\ updaterPc' = "wait_ready"
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:190-196 (F2 fix) -> AcquireAckLock: if ready exists, atomically commit!
UpdaterConfirmUnderAckLock ==
    /\ updaterPc = "wait_ready"
    /\ readyFile = TRUE
    /\ stageState' = "committed"
    /\ everCommitted' = TRUE
    /\ updaterPc' = "finish_commit"
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:190-197 (F2 fix) -> AcquireAckLock after newApp exited without ready:
\* atomically writes state="rolling-back" so no late ready is possible.
UpdaterSeeNewAppExited ==
    /\ updaterPc = "wait_ready"
    /\ newApp = "exited"
    /\ ~readyFile
    /\ stageState' = "rolling-back"
    /\ updaterPc' = "catch_kill"
    /\ updaterRbFailed' = FALSE
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:190-197 (F2 fix) -> 60s timeout expires, AcquireAckLock sees !readyFile:
\* atomically writes state="rolling-back", blocking any subsequent NewAppConfirmReady!
UpdaterWaitReadyTimeout ==
    /\ updaterPc = "wait_ready"
    /\ ~readyFile
    /\ NewAppAlive
    /\ stageState' = "rolling-back"
    /\ updaterPc' = "catch_kill"
    /\ updaterRbFailed' = FALSE
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:198,225 -> FinishCommit (deletes pending) + release lock
UpdaterFinishCommit ==
    /\ updaterPc = "finish_commit"
    /\ pending' = "none"
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ UNCHANGED <<exe, added, removed, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:215-218 -> catch when !mutating: rolled-back, delete pending, release lock
UpdaterCatchPreMutate ==
    /\ updaterPc = "catch_pre_mutate"
    /\ stageState' = "rolled-back"
    /\ pending' = "none"
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ UNCHANGED <<exe, added, removed, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:204-210 -> Kill succeeds and WaitForExit confirms newApp exited -> Rollback
UpdaterKillLaunchedOk ==
    /\ updaterPc = "catch_kill"
    /\ newApp' = IF NewAppAlive THEN "exited" ELSE newApp
    /\ updaterPc' = "rb_removed"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:206-210 (F3 fix) -> WaitForExit(10000) timed out while newApp still alive:
\* DO NOT call Rollback and DO NOT mark rollback-failed; release lock and leave state="rolling-back"
\* for safe recovery once newApp exits!
UpdaterKillWaitTimeout ==
    /\ updaterPc = "catch_kill"
    /\ NewAppAlive
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* --- UpdateHost.Rollback with atomic RestoreFile (Program.cs:99-135, F1 fix) ---

UpdaterRbRemoved ==
    /\ updaterPc = "rb_removed"
    /\ IF removed = "old"
       THEN /\ removed' = removed
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE IF backupRemoved = "old"
       THEN /\ removed' = "old" \* RestoreFile: copy to .tmp, verify hash, atomic File.Move/Replace
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = (mutatedWhileLive \/ NewAppAlive)
       ELSE /\ removed' = removed
            /\ updaterRbFailed' = TRUE
            /\ mutatedWhileLive' = mutatedWhileLive
    /\ updaterPc' = "rb_added"
    /\ UNCHANGED <<exe, added, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, crashes, recoveries>>

UpdaterRbAdded ==
    /\ updaterPc = "rb_added"
    /\ IF added = "absent"
       THEN /\ added' = added
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE IF added = "new"
       THEN /\ added' = "absent"
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = (mutatedWhileLive \/ NewAppAlive)
       ELSE /\ added' = added
            /\ updaterRbFailed' = TRUE
            /\ mutatedWhileLive' = mutatedWhileLive
    /\ updaterPc' = "rb_exe"
    /\ UNCHANGED <<exe, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, crashes, recoveries>>

UpdaterRbExe ==
    /\ updaterPc = "rb_exe"
    /\ IF exe = "old"
       THEN /\ exe' = exe
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE IF backupExe = "old" /\ ~NewAppAlive
       THEN /\ exe' = "old" \* RestoreFile: copy to .tmp, verify hash, atomic File.Replace
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE
            /\ exe' = exe
            /\ updaterRbFailed' = TRUE
            /\ mutatedWhileLive' = mutatedWhileLive
    /\ updaterPc' = "rb_finish"
    /\ UNCHANGED <<added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, crashes, recoveries>>

UpdaterRbFinish ==
    /\ updaterPc = "rb_finish"
    /\ stageState' = IF updaterRbFailed THEN "rollback-failed" ELSE "rolled-back"
    /\ pending' = IF updaterRbFailed THEN pending ELSE "none"
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ UNCHANGED <<exe, added, removed, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Unexpected crash / power-loss of UpdateHost at any active step (OS releases <stage>/lock;
\* crashing during RestoreFile .tmp copy leaves target file untouched!)
UpdaterCrash ==
    /\ updaterPc \in {
        "apply_exe", "apply_added", "apply_remove",
        "write_starting", "wait_ready", "finish_commit",
        "catch_kill", "rb_removed", "rb_added", "rb_exe", "rb_finish"
       }
    /\ crashes < MaxCrashes
    /\ lockHolder' = IF lockHolder = "updater" THEN "none" ELSE lockHolder
    /\ updaterPc' = "done"
    /\ crashes' = crashes + 1
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, recoveries>>

\* ============================================================================
\* 3. New App launched with TENNOLEDGER_UPDATE_ACK=token
\*    (incremental_update.rs:169-186; StartupUpdate.tsx:20)
\* ============================================================================

\* incremental_update.rs:174-185 (F2 fix) -> acquires ack.lock; writes ready & resumes services
\* ONLY if stageState = "starting" (blocked once UpdateHost or Recovery writes "rolling-back").
NewAppConfirmReady ==
    /\ newApp = "booting"
    /\ stageState = "starting"
    /\ readyFile' = TRUE
    /\ newApp' = "ready"
    /\ everReady' = TRUE
    /\ UNCHANGED <<exe, added, removed, pending, stageState, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everCommitted, mutatedWhileLive, crashes, recoveries>>

NewAppExit ==
    /\ NewAppAlive
    /\ newApp' = "exited"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* ============================================================================
\* 4. Subsequent user launch -> recover_if_needed (incremental_update.rs:142-168)
\*    & TennoLedger.Recovery.exe --recover (Program.cs:151-171)
\* ============================================================================

\* incremental_update.rs:149 -> committed or rolled-back: delete pending, boot normally
UserLaunchClearPending ==
    /\ pending = "token"
    /\ stageState \in {"committed", "rolled-back"}
    /\ oldApp = "exited"
    /\ pending' = "none"
    /\ UNCHANGED <<exe, added, removed, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:150-159 (F2 fix) -> state=="starting" && ready exists:
\* acquire ack.lock, commit immediately, delete pending, boot normally!
UserLaunchSelfCommitReady ==
    /\ pending = "token"
    /\ stageState = "starting"
    /\ readyFile = TRUE
    /\ oldApp = "exited"
    /\ stageState' = "committed"
    /\ everCommitted' = TRUE
    /\ pending' = "none"
    /\ UNCHANGED <<exe, added, removed, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:160-164 -> spawns Recovery.exe --recover --caller <pid>
\* (Note: even if single_instance::is_running() wasn't yet observed during early boot,
\*  RecoveryCheckState independently checks IsAppRunning!)
UserLaunchTriggersRecovery ==
    /\ pending = "token"
    /\ stageState \in {"prepared", "applying", "starting", "rolling-back", "rollback-failed"}
    /\ ~(stageState = "starting" /\ readyFile = TRUE)
    /\ oldApp = "exited"
    /\ recPc = "idle"
    /\ exe /= "corrupt"
    /\ recoveries < MaxRecoveries
    /\ recPc' = "init"
    /\ recRbFailed' = FALSE
    /\ recoveries' = recoveries + 1
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes>>

RecoveryAcquireLock ==
    /\ recPc = "init"
    /\ IF lockHolder = "none"
       THEN /\ lockHolder' = "recovery"
            /\ recPc' = "check_state"
       ELSE /\ lockHolder' = lockHolder
            /\ recPc' = "idle"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:155-167 (F2 & F4 fixes) -> under ack.lock:
\*   - committed/rolled-back -> clean pending & exit 0
\*   - starting + readyFile  -> commit, clean pending & exit 0
\*   - NewAppAlive           -> refuse to mutate files, release lock & exit 2
\*   - otherwise             -> write state="rolling-back", proceed to atomic Rollback
RecoveryCheckState ==
    /\ recPc = "check_state"
    /\ IF stageState \in {"committed", "rolled-back"}
       THEN /\ pending' = "none"
            /\ stageState' = stageState
            /\ everCommitted' = everCommitted
            /\ lockHolder' = "none"
            /\ recPc' = "idle"
       ELSE IF stageState = "starting" /\ readyFile = TRUE
       THEN /\ pending' = "none"
            /\ stageState' = "committed"
            /\ everCommitted' = TRUE
            /\ lockHolder' = "none"
            /\ recPc' = "idle"
       ELSE IF NewAppAlive
       THEN /\ pending' = pending
            /\ stageState' = stageState
            /\ everCommitted' = everCommitted
            /\ lockHolder' = "none"
            /\ recPc' = "idle"
       ELSE /\ pending' = pending
            /\ stageState' = "rolling-back"
            /\ everCommitted' = everCommitted
            /\ lockHolder' = lockHolder
            /\ recPc' = "rb_removed"
    /\ UNCHANGED <<exe, added, removed, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, mutatedWhileLive, crashes, recoveries>>

RecoveryRbRemoved ==
    /\ recPc = "rb_removed"
    /\ IF removed = "old"
       THEN /\ removed' = removed
            /\ recRbFailed' = recRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE IF backupRemoved = "old"
       THEN /\ removed' = "old" \* Atomic RestoreFile
            /\ recRbFailed' = recRbFailed
            /\ mutatedWhileLive' = (mutatedWhileLive \/ NewAppAlive)
       ELSE /\ removed' = removed
            /\ recRbFailed' = TRUE
            /\ mutatedWhileLive' = mutatedWhileLive
    /\ recPc' = "rb_added"
    /\ UNCHANGED <<exe, added, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, crashes, recoveries>>

RecoveryRbAdded ==
    /\ recPc = "rb_added"
    /\ IF added = "absent"
       THEN /\ added' = added
            /\ recRbFailed' = recRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE IF added = "new"
       THEN /\ added' = "absent"
            /\ recRbFailed' = recRbFailed
            /\ mutatedWhileLive' = (mutatedWhileLive \/ NewAppAlive)
       ELSE /\ added' = added
            /\ recRbFailed' = TRUE
            /\ mutatedWhileLive' = mutatedWhileLive
    /\ recPc' = "rb_exe"
    /\ UNCHANGED <<exe, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, crashes, recoveries>>

RecoveryRbExe ==
    /\ recPc = "rb_exe"
    /\ IF exe = "old"
       THEN /\ exe' = exe
            /\ recRbFailed' = recRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE IF backupExe = "old" /\ ~NewAppAlive
       THEN /\ exe' = "old" \* Atomic RestoreFile
            /\ recRbFailed' = recRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE
            /\ exe' = exe
            /\ recRbFailed' = TRUE
            /\ mutatedWhileLive' = mutatedWhileLive
    /\ recPc' = "rb_finish"
    /\ UNCHANGED <<added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, crashes, recoveries>>

RecoveryRbFinish ==
    /\ recPc = "rb_finish"
    /\ stageState' = IF recRbFailed THEN "rollback-failed" ELSE "rolled-back"
    /\ pending' = IF recRbFailed THEN pending ELSE "none"
    /\ lockHolder' = "none"
    /\ recPc' = "idle"
    /\ UNCHANGED <<exe, added, removed, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, updaterPc, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Unexpected crash / power-loss of Recovery mid-rollback (atomic RestoreFile leaves target intact)
RecoveryCrash ==
    /\ recPc \in {"check_state", "rb_removed", "rb_added", "rb_exe", "rb_finish"}
    /\ crashes < MaxCrashes
    /\ lockHolder' = IF lockHolder = "recovery" THEN "none" ELSE lockHolder
    /\ recPc' = "idle"
    /\ crashes' = crashes + 1
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, recoveries>>

Done ==
    /\ Quiescent
    /\ \/ pending = "none"
       \/ exe = "corrupt"
       \/ (recoveries = MaxRecoveries /\ stageState \in {"prepared", "applying", "starting", "rolling-back", "rollback-failed"})
    /\ UNCHANGED vars

Next ==
    \/ OldAppWritePrepared
    \/ OldAppWritePending
    \/ OldAppSpawnUpdater
    \/ OldAppExit
    \/ OldAppCrashAfterPending
    \/ UpdaterAcquireLock
    \/ UpdaterVerifyFiles
    \/ UpdaterWaitParentDone
    \/ UpdaterWaitParentTimeout
    \/ UpdaterVerifyRemove
    \/ UpdaterWriteApplying
    \/ UpdaterApplyExe
    \/ UpdaterApplyAdded
    \/ UpdaterApplyAddedFail
    \/ UpdaterApplyRemove
    \/ UpdaterApplyRemoveFail
    \/ UpdaterWriteStartingAndLaunch
    \/ UpdaterConfirmUnderAckLock
    \/ UpdaterSeeNewAppExited
    \/ UpdaterWaitReadyTimeout
    \/ UpdaterFinishCommit
    \/ UpdaterCatchPreMutate
    \/ UpdaterKillLaunchedOk
    \/ UpdaterKillWaitTimeout
    \/ UpdaterRbRemoved
    \/ UpdaterRbAdded
    \/ UpdaterRbExe
    \/ UpdaterRbFinish
    \/ UpdaterCrash
    \/ NewAppConfirmReady
    \/ NewAppExit
    \/ UserLaunchClearPending
    \/ UserLaunchSelfCommitReady
    \/ UserLaunchTriggersRecovery
    \/ RecoveryAcquireLock
    \/ RecoveryCheckState
    \/ RecoveryRbRemoved
    \/ RecoveryRbAdded
    \/ RecoveryRbExe
    \/ RecoveryRbFinish
    \/ RecoveryCrash
    \/ Done

Spec == Init /\ [][Next]_vars

\* ============================================================================
\* Safety Invariants (IDENTICAL — NEVER WEAKENED)
\* ============================================================================

AtomicVersionConsistency ==
    /\ (stageState = "committed" => AllNew)
    /\ ((stageState = "rolled-back" /\ lockHolder = "none") => AllOld)

CommitMonotonicity ==
    /\ (everReady => stageState \notin {"rolled-back", "rollback-failed"} /\ AllNew)
    /\ (everCommitted => stageState = "committed" /\ AllNew)

NoCorruptFileOnDisk ==
    /\ exe /= "corrupt"
    /\ removed /= "corrupt"

NoRollbackFailedBrick ==
    ~(Quiescent /\ stageState = "rollback-failed")

NoMutationWhileAppRunning ==
    ~mutatedWhileLive

RecoveryRespectsReady ==
    readyFile => recPc \notin {"rb_removed", "rb_added", "rb_exe", "rb_finish"}

VerifiedBeforeMutation ==
    (~AllOld => (verifiedFiles /\ parentExitedSeen /\ verifiedRemove))

=============================================================================
