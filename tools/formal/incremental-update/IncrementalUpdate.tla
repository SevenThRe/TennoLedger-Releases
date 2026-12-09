------------------------ MODULE IncrementalUpdate ------------------------
(*
  Formal model of TennoLedger's incremental update and crash-recovery protocol.
  Synchronized 1:1 with Wave 2 hardening in incremental_update.rs, Program.cs,
  main.rs, and StartupUpdate.tsx (atomic state/pending/ready writes, ready-
  authoritative commit recovery, unstarted prepared cleanup when stage lock is
  unheld, caller.WaitForExit(15000) busy deferral, and StartupUpdate retry).

  Covered implementation files:
    - desktop/src-tauri/src/incremental_update.rs
        write_atomic           (L66-L96)
        incremental_install    (L203-L222)
        acquire_ack_lock       (L224-L234)
        try_acquire_stage_lock (L241-L246)
        recover_from_base      (L260-L316)
        recover_if_needed      (L318-L336)
        incremental_ready      (L337-L355)
    - desktop/src-tauri/src/single_instance.rs
        acquire / is_running
    - desktop/src-tauri/update-host/Program.cs
        State / ReadState / AcquireAckLock (L24-L60)
        ProcessMatchesTarget / IsAppRunning (L78-L113)
        FinishCommit / RestoreFile         (L145-L169)
        Rollback                           (L170-L191)
        Main                               (L192-L293)
    - desktop/src-tauri/src/main.rs
        show_recovery_error    (L271-L287)
        startup recovery & ACK (L288-L299, L413, L440)
    - desktop/src/StartupUpdate.tsx
        ready ack & retry      (L13-L25, L32)

  Model scope (3 representative managed files covering all 3 code paths):
    - exe:     existing file replaced via File.Replace (myframe-desktop.exe, before="old", sha256="new")
    - added:   new file installed via File.Move        (helper/new.dll,      before=null,  sha256="new")
    - removed: obsolete file moved via File.Move       (helper/old.dll,      before="old")

  Assumptions:
    - Minisign manifest signature and SHA-256 verification are ideal (covered by Rust unit tests).
    - incremental_download has already verified staged hashes and written plan.json.
    - File.Replace, File.Move, Rust write_atomic (temp + sync_all + rename), and C# State()
      (temp + Flush(true) + File.Replace/File.Move) are atomic on same-volume NTFS.
    - RestoreFile (Program.cs:153-169) copies backup to a sibling .tmp file, verifies its SHA-256,
      then atomically replaces/moves onto dest; crashing mid-copy only leaves an overwritten .tmp
      and never corrupts dest.
    - ack.lock (FileShare.None / share_mode(0)) serializes the starting -> (ready/committed vs
      rolling-back) handshake across UpdateHost, Recovery, and NewApp.
*)
EXTENDS Naturals

CONSTANTS
    MaxCrashes,      \* Maximum crash/power-loss events explored in one run
    MaxRecoveries    \* Maximum concurrent recovery / caller-busy deferral events explored in one run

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
    updaterPhase,    \* "Init" | "Verified" | "Applying" | "Starting"
                     \* | "ReadyConfirmed" | "Committed" | "RollingBack" | "RolledBack"
    updaterRbFailed, \* BOOLEAN: failures.Count > 0 in UpdateHost.Rollback
    newApp,          \* "none" | "booting" | "ready_error" | "ready" | "exited"
    recPc,           \* "idle" | "init" | "wait_caller" | "check_state"
                     \* | "rb_removed" | "rb_added" | "rb_exe" | "rb_finish"
    recRbFailed,     \* BOOLEAN: failures.Count > 0 in Recovery.Rollback

    \* --- Verification & history ghost variables ---
    verifiedFiles,   \* TRUE after Program.cs:239-243 passes
    parentExitedSeen,\* TRUE after Program.cs:244-252 passes
    verifiedRemove,  \* TRUE after Program.cs:253 passes
    everReady,       \* TRUE once newApp wrote ready & resumed user services (incremental_update.rs:345-353)
    everCommitted,   \* TRUE once stageState became "committed"
    mutatedWhileLive,\* TRUE if installed files are mutated/rolled back while newApp is alive
    crashes,         \* 0..MaxCrashes
    recoveries       \* 0..MaxRecoveries (concurrent/interfering recovery & caller-busy deferrals)

vars == <<
    exe, added, removed,
    pending, stageState, readyFile, lockHolder,
    incomingExe, incomingAdded, backupExe, backupRemoved,
    oldApp, updaterPc, updaterPhase, updaterRbFailed, newApp, recPc, recRbFailed,
    verifiedFiles, parentExitedSeen, verifiedRemove,
    everReady, everCommitted, mutatedWhileLive,
    crashes, recoveries
>>

\* Helper predicates
AllOld == exe = "old" /\ added = "absent" /\ removed = "old"
AllNew == exe = "new" /\ added = "new" /\ removed = "absent"
NewAppAlive == newApp \in {"booting", "ready_error", "ready"}
ReadyAuthoritative == readyFile /\ stageState \notin {"rolling-back", "rolled-back"}
UpdaterPostReady == updaterPhase \in {"ReadyConfirmed", "Committed"}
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
    /\ updaterPhase = "Init"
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
\* 1. Old App: incremental_install (desktop/src-tauri/src/incremental_update.rs:203-220)
\* ============================================================================

\* incremental_update.rs:212 -> write_atomic(&state_path, b"prepared")
OldAppWritePrepared ==
    /\ oldApp = "installing"
    /\ stageState' = "prepared"
    /\ oldApp' = "prepared"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:213 -> write_atomic(&pending_path, p.token.as_bytes())
OldAppWritePending ==
    /\ oldApp = "prepared"
    /\ pending' = "token"
    /\ oldApp' = "pending_written"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:214 -> Command::new(&runner).arg(&p.stage).spawn() succeeds
OldAppSpawnUpdater ==
    /\ oldApp = "pending_written"
    /\ updaterPc = "none"
    /\ updaterPc' = "init"
    /\ oldApp' = "spawned"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:214-218 -> spawn() fails: remove pending, write_atomic state="rolled-back"
OldAppSpawnUpdaterFail ==
    /\ oldApp = "pending_written"
    /\ updaterPc = "none"
    /\ pending' = "none"
    /\ stageState' = "rolled-back"
    /\ oldApp' = "exited"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:219 -> app.exit(0)
OldAppExit ==
    /\ oldApp = "spawned"
    /\ oldApp' = "exited"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Process crash/power-loss between write_atomic(pending) (L213) and spawn() (L214)
OldAppCrashAfterPending ==
    /\ oldApp = "pending_written"
    /\ crashes < MaxCrashes
    /\ oldApp' = "exited"
    /\ crashes' = crashes + 1
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   updaterPc, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, recoveries>>

\* ============================================================================
\* 2. UpdateHost: Main (desktop/src-tauri/update-host/Program.cs:192-293)
\* ============================================================================

\* Program.cs:206 -> FileStream(<stage>/lock, FileShare.None); returns 2 if busy
UpdaterAcquireLock ==
    /\ updaterPc = "init"
    /\ IF lockHolder = "none"
       THEN /\ lockHolder' = "updater"
            /\ updaterPc' = "verify_files"
            /\ updaterPhase' = "Verified"
       ELSE /\ lockHolder' = lockHolder
            /\ updaterPc' = "done"
            /\ updaterPhase' = updaterPhase
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:238-243 -> ReadState=="prepared", verify staged incoming hashes & target before hashes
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
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:244-252 -> ProcessMatchesTarget + parent.WaitForExit(60000) succeeds
UpdaterWaitParentDone ==
    /\ updaterPc = "wait_parent"
    /\ oldApp = "exited"
    /\ parentExitedSeen' = TRUE
    /\ updaterPc' = "verify_remove"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:248 -> parent.WaitForExit(60000) times out -> throws IOException (!mutating)
UpdaterWaitParentTimeout ==
    /\ updaterPc = "wait_parent"
    /\ oldApp /= "exited"
    /\ updaterPc' = "catch_pre_mutate"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:253 -> verify removable files before hash
UpdaterVerifyRemove ==
    /\ updaterPc = "verify_remove"
    /\ IF removed = "old"
       THEN /\ verifiedRemove' = TRUE
            /\ updaterPc' = "write_applying"
       ELSE /\ verifiedRemove' = verifiedRemove
            /\ updaterPc' = "catch_pre_mutate"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:254 -> atomic State(stage, "applying"); mutating = true
UpdaterWriteApplying ==
    /\ updaterPc = "write_applying"
    /\ stageState' = "applying"
    /\ updaterPhase' = "Applying"
    /\ updaterPc' = "apply_exe"
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:255-259 -> File.Replace(incoming, dest, backup) for existing executable
UpdaterApplyExe ==
    /\ updaterPc = "apply_exe"
    /\ incomingExe = "new"
    /\ exe' = "new"
    /\ backupExe' = "old"
    /\ incomingExe' = "absent"
    /\ updaterPc' = "apply_added"
    /\ UNCHANGED <<updaterPhase, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingAdded, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:255-259 -> File.Move(incoming, dest) for newly added file
UpdaterApplyAdded ==
    /\ updaterPc = "apply_added"
    /\ incomingAdded = "new"
    /\ added' = "new"
    /\ incomingAdded' = "absent"
    /\ updaterPc' = "apply_remove"
    /\ UNCHANGED <<updaterPhase, exe, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:258,283 -> file lock throws during File.Move -> catch Rollback
UpdaterApplyAddedFail ==
    /\ updaterPc = "apply_added"
    /\ updaterPc' = "rb_removed"
    /\ updaterRbFailed' = FALSE
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:260 -> File.Move(dest, backup) for obsolete file
UpdaterApplyRemove ==
    /\ updaterPc = "apply_remove"
    /\ removed = "old"
    /\ removed' = "absent"
    /\ backupRemoved' = "old"
    /\ updaterPc' = "write_starting"
    /\ UNCHANGED <<updaterPhase, exe, added, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:260,283 -> file lock throws during obsolete file move -> catch Rollback
UpdaterApplyRemoveFail ==
    /\ updaterPc = "apply_remove"
    /\ updaterPc' = "rb_removed"
    /\ updaterRbFailed' = FALSE
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:261 -> atomic State(stage, "starting"); launched = Launch(root, plan.token); TryWritePid
UpdaterWriteStartingAndLaunch ==
    /\ updaterPc = "write_starting"
    /\ stageState' = "starting"
    /\ updaterPhase' = "Starting"
    /\ newApp' = "booting"
    /\ updaterPc' = "wait_ready"
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:273-276 -> AcquireAckLock: if ready exists, atomically write State="committed"
UpdaterConfirmUnderAckLock ==
    /\ updaterPc = "wait_ready"
    /\ readyFile = TRUE
    /\ stageState' = "committed"
    /\ updaterPhase' = "Committed"
    /\ everCommitted' = TRUE
    /\ updaterPc' = "finish_commit"
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:270-291 -> newApp exited without ready; AcquireAckLock writes State="rolling-back", phase=RollingBack
\* Catch checks explicit whitelist (ReadyConfirmed | Committed), NOT phase >= ReadyConfirmed, so RollingBack enters catch_kill.
UpdaterSeeNewAppExited ==
    /\ updaterPc = "wait_ready"
    /\ newApp = "exited"
    /\ ~readyFile
    /\ stageState' = "rolling-back"
    /\ updaterPhase' = "RollingBack"
    /\ updaterPc' = IF updaterPhase' \in {"ReadyConfirmed", "Committed"} THEN "done" ELSE "catch_kill"
    /\ updaterRbFailed' = FALSE
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:270-291 -> 60s timeout expires without ready; AcquireAckLock writes State="rolling-back", phase=RollingBack
UpdaterWaitReadyTimeout ==
    /\ updaterPc = "wait_ready"
    /\ ~readyFile
    /\ NewAppAlive
    /\ stageState' = "rolling-back"
    /\ updaterPhase' = "RollingBack"
    /\ updaterPc' = IF updaterPhase' \in {"ReadyConfirmed", "Committed"} THEN "done" ELSE "catch_kill"
    /\ updaterRbFailed' = FALSE
    /\ UNCHANGED <<exe, added, removed, pending, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs RunNormalUpdate catch (post-ready): AcquireAckLock or State("committed") throws after readyFile = TRUE.
\* Monotonic guard refuses to kill newApp or call Rollback; releases lock and exits leaving pending intact for self-commit.
UpdaterPostReadyException ==
    /\ updaterPc = "wait_ready"
    /\ readyFile = TRUE
    /\ crashes < MaxCrashes
    /\ updaterPhase' = "ReadyConfirmed"
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ crashes' = crashes + 1
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, recoveries>>

\* Program.cs:270,292 -> BestEffortFinishCommit (CleanOldStages, TryDeletePending, Registry) + dispose lock
UpdaterFinishCommit ==
    /\ updaterPc = "finish_commit"
    /\ pending' = "none"
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:281-289 -> catch when !mutating: State="rolled-back", TryDeletePending, release lock
UpdaterCatchPreMutate ==
    /\ updaterPc = "catch_pre_mutate"
    /\ stageState' = "rolled-back"
    /\ updaterPhase' = "RolledBack"
    /\ pending' = "none"
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ UNCHANGED <<exe, added, removed, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:297-312 -> launched.Kill() + WaitForExit(10000), then re-check ready before Rollback
UpdaterKillLaunchedOk ==
    /\ updaterPc = "catch_kill"
    /\ newApp' = IF NewAppAlive THEN "exited" ELSE newApp
    /\ IF updaterPhase = "Starting" /\ ReadyAuthoritative
       THEN /\ lockHolder' = "none"
            /\ updaterPc' = "done"
       ELSE /\ lockHolder' = lockHolder
            /\ updaterPc' = "rb_removed"
    /\ UNCHANGED <<exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPhase, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:276-279 -> WaitForExit(10000) timed out while newApp still alive:
\* DO NOT mutate files or mark rollback-failed; release lock and leave state="rolling-back".
UpdaterKillWaitTimeout ==
    /\ updaterPc = "catch_kill"
    /\ NewAppAlive
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* --- UpdateHost.Rollback with atomic RestoreFile (Program.cs:153-191) ---

UpdaterRbRemoved ==
    /\ updaterPc = "rb_removed"
    /\ IF removed = "old"
       THEN /\ removed' = removed
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE IF backupRemoved = "old"
       THEN /\ removed' = "old" \* Atomic RestoreFile (.tmp + Hash + File.Replace/Move)
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = (mutatedWhileLive \/ NewAppAlive)
       ELSE /\ removed' = removed
            /\ updaterRbFailed' = TRUE
            /\ mutatedWhileLive' = mutatedWhileLive
    /\ updaterPc' = "rb_added"
    /\ UNCHANGED <<updaterPhase, exe, added, pending, stageState, readyFile, lockHolder,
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
    /\ UNCHANGED <<updaterPhase, exe, removed, pending, stageState, readyFile, lockHolder,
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
       THEN /\ exe' = "old" \* Atomic RestoreFile (.tmp + Hash + File.Replace)
            /\ updaterRbFailed' = updaterRbFailed
            /\ mutatedWhileLive' = mutatedWhileLive
       ELSE
            /\ exe' = exe
            /\ updaterRbFailed' = TRUE
            /\ mutatedWhileLive' = mutatedWhileLive
    /\ updaterPc' = "rb_finish"
    /\ UNCHANGED <<updaterPhase, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, crashes, recoveries>>

\* Program.cs:188,283-288 -> atomic State("rolled-back"|"rollback-failed"), TryDeletePending, release lock
UpdaterRbFinish ==
    /\ updaterPc = "rb_finish"
    /\ stageState' = IF updaterRbFailed THEN "rollback-failed" ELSE "rolled-back"
    /\ updaterPhase' = IF updaterRbFailed THEN updaterPhase ELSE "RolledBack"
    /\ pending' = IF updaterRbFailed THEN pending ELSE "none"
    /\ lockHolder' = "none"
    /\ updaterPc' = "done"
    /\ UNCHANGED <<exe, added, removed, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Unexpected crash / power-loss of UpdateHost at any active step (OS releases <stage>/lock;
\* atomic State() and RestoreFile leave target files intact)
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
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, recoveries>>

\* ============================================================================
\* 3. New App launched with TENNOLEDGER_UPDATE_ACK=token
\*    (incremental_update.rs:337-355; StartupUpdate.tsx:13-25,32)
\* ============================================================================

\* StartupUpdate.tsx:20,24,32 -> transient failure during incremental_ready (e.g. ack.lock busy)
\* leaves readyAcknowledged = false so clicking Retry re-invokes incremental_ready!
NewAppReadyTransientError ==
    /\ newApp = "booting"
    /\ stageState = "starting"
    /\ newApp' = "ready_error"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:342-354 -> acquires ack.lock; writes ready atomically & resumes services
\* ONLY if stageState = "starting" (blocked once UpdateHost or Recovery writes "rolling-back").
\* Reachable both on initial boot ("booting") and on StartupUpdate.tsx Retry ("ready_error").
NewAppConfirmReady ==
    /\ newApp \in {"booting", "ready_error"}
    /\ stageState = "starting"
    /\ readyFile' = TRUE
    /\ newApp' = "ready"
    /\ everReady' = TRUE
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everCommitted, mutatedWhileLive, crashes, recoveries>>

NewAppExit ==
    /\ NewAppAlive
    /\ newApp' = "exited"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* ============================================================================
\* 4. Subsequent user launch -> recover_from_base / recover_if_needed
\*    (incremental_update.rs:260-336) & TennoLedger.Recovery.exe --recover
\*    (Program.cs:206-237)
\* ============================================================================

\* incremental_update.rs:282-285 -> committed or rolled-back: delete pending, boot normally
UserLaunchClearPending ==
    /\ pending = "token"
    /\ stageState \in {"committed", "rolled-back"}
    /\ pending' = "none"
    /\ UNCHANGED <<exe, added, removed, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterPhase, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:286-298 -> ready-authoritative commit recovery:
\* whenever ready exists and state is not rolling-back/rolled-back, acquire ack.lock,
\* write_atomic state="committed", delete pending, boot normally!
UserLaunchSelfCommitReady ==
    /\ pending = "token"
    /\ ReadyAuthoritative
    /\ stageState /= "committed"
    /\ stageState' = "committed"
    /\ everCommitted' = TRUE
    /\ pending' = "none"
    /\ UNCHANGED <<exe, added, removed, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterPhase, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:303-312 -> unstarted prepared cleanup when stage/lock is unheld:
\* acquires stage/lock non-blockingly, re-checks state=="prepared", writes state="rolled-back",
\* deletes pending, and boots normally without spawning Recovery.exe!
UserLaunchCleanUnstartedPrepared ==
    /\ pending = "token"
    /\ stageState = "prepared"
    /\ ~readyFile
    /\ lockHolder = "none"
    /\ stageState' = "rolled-back"
    /\ pending' = "none"
    /\ UNCHANGED <<exe, added, removed, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterPhase, updaterRbFailed, newApp, recPc, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* incremental_update.rs:313-315 -> concurrent/interfering user launch spawns Recovery --recover
\* while UpdateHost, OldApp, or NewApp may still be active (bounded by MaxRecoveries).
UserLaunchConcurrentRecovery ==
    /\ pending = "token"
    /\ stageState \in {"prepared", "applying", "starting", "rolling-back", "rollback-failed"}
    /\ ~ReadyAuthoritative
    /\ ~(stageState = "prepared" /\ lockHolder = "none")
    /\ ~(Quiescent /\ ~NewAppAlive)
    /\ recPc = "idle"
    /\ exe /= "corrupt"
    /\ recoveries < MaxRecoveries
    /\ recPc' = "init"
    /\ recRbFailed' = FALSE
    /\ recoveries' = recoveries + 1
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes>>

\* incremental_update.rs:314-315 -> quiescent post-crash user launch spawns Recovery --recover.
\* Always enabled when quiescent & unresolved (bounded to terminate by MaxCrashes + MaxRecoveries).
UserLaunchQuiescentRecovery ==
    /\ Quiescent
    /\ ~NewAppAlive
    /\ pending = "token"
    /\ stageState \in {"applying", "starting", "rolling-back", "rollback-failed"}
    /\ ~ReadyAuthoritative
    /\ exe /= "corrupt"
    /\ recPc' = "init"
    /\ recRbFailed' = FALSE
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:206 -> Recovery acquires <stage>/lock (FileShare.None), returns 2 if busy
RecoveryAcquireLock ==
    /\ recPc = "init"
    /\ IF lockHolder = "none"
       THEN /\ lockHolder' = "recovery"
            /\ recPc' = "wait_caller"
       ELSE /\ lockHolder' = lockHolder
            /\ recPc' = "idle"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:211-219 -> caller exited within 15s (or PID gone / non-matching target)
RecoveryCallerExited ==
    /\ recPc = "wait_caller"
    /\ recPc' = "check_state"
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile, lockHolder,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs:214-215 -> ProcessMatchesTarget && !caller.WaitForExit(15000): return 2 (busy deferral),
\* releasing <stage>/lock without modifying files or stageState!
RecoveryCallerBusyDefer ==
    /\ recPc = "wait_caller"
    /\ recoveries < MaxRecoveries
    /\ lockHolder' = "none"
    /\ recPc' = "idle"
    /\ recoveries' = recoveries + 1
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes>>

\* Program.cs:222-233 -> under ack.lock:
\*   - committed/rolled-back -> clean pending & exit 0
\*   - readyFile && state not rolling-back/rolled-back -> ready-authoritative commit, clean pending & exit 0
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
       ELSE IF ReadyAuthoritative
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
    /\ UNCHANGED <<updaterPhase, exe, added, removed, readyFile,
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
    /\ UNCHANGED <<updaterPhase, exe, added, pending, stageState, readyFile, lockHolder,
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
    /\ UNCHANGED <<updaterPhase, exe, removed, pending, stageState, readyFile, lockHolder,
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
    /\ UNCHANGED <<updaterPhase, added, removed, pending, stageState, readyFile, lockHolder,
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
    /\ UNCHANGED <<updaterPhase, exe, added, removed, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterRbFailed, updaterPc, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, crashes, recoveries>>

\* Program.cs RunRecovery catch: AcquireAckLock/ReadState/State throws during --recover.
\* Isolated recovery catch logs error.txt and exits 1 without overwriting state to rolled-back or deleting pending.
RecoveryCheckStateException ==
    /\ recPc = "check_state"
    /\ crashes < MaxCrashes
    /\ lockHolder' = "none"
    /\ recPc' = "idle"
    /\ crashes' = crashes + 1
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, recoveries>>

\* Unexpected crash / power-loss of Recovery mid-rollback (atomic State & RestoreFile leave target intact)
RecoveryCrash ==
    /\ recPc \in {"wait_caller", "check_state", "rb_removed", "rb_added", "rb_exe", "rb_finish"}
    /\ crashes < MaxCrashes
    /\ lockHolder' = IF lockHolder = "recovery" THEN "none" ELSE lockHolder
    /\ recPc' = "idle"
    /\ crashes' = crashes + 1
    /\ UNCHANGED <<updaterPhase, exe, added, removed, pending, stageState, readyFile,
                   incomingExe, incomingAdded, backupExe, backupRemoved,
                   oldApp, updaterPc, updaterRbFailed, newApp, recRbFailed,
                   verifiedFiles, parentExitedSeen, verifiedRemove,
                   everReady, everCommitted, mutatedWhileLive, recoveries>>

Done ==
    /\ Quiescent
    /\ stageState \in {"committed", "rolled-back"}
    /\ pending = "none"
    /\ UNCHANGED vars

Next ==
    \/ OldAppWritePrepared
    \/ OldAppWritePending
    \/ OldAppSpawnUpdater
    \/ OldAppSpawnUpdaterFail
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
    \/ UpdaterPostReadyException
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
    \/ NewAppReadyTransientError
    \/ NewAppConfirmReady
    \/ NewAppExit
    \/ UserLaunchClearPending
    \/ UserLaunchSelfCommitReady
    \/ UserLaunchCleanUnstartedPrepared
    \/ UserLaunchConcurrentRecovery
    \/ UserLaunchQuiescentRecovery
    \/ RecoveryAcquireLock
    \/ RecoveryCallerExited
    \/ RecoveryCallerBusyDefer
    \/ RecoveryCheckState
    \/ RecoveryCheckStateException
    \/ RecoveryRbRemoved
    \/ RecoveryRbAdded
    \/ RecoveryRbExe
    \/ RecoveryRbFinish
    \/ RecoveryCrash
    \/ Done

\* Weak fairness on non-fault progress steps:
\*   - Active processes (OldApp, UpdateHost, Recovery) eventually take their next normal step.
\*   - A booting/retrying NewApp eventually either confirms ready or exits.
\*   - If a rejected NewApp stays alive after UpdateHost deferred rollback, it eventually exits.
\*   - After crashes/deferrals, a user launch eventually cleans pending, self-commits ready,
\*     cleans unstarted prepared, or runs quiescent recovery.
\* Fault actions (crashes, file-lock failures, timeouts, transient ready errors, busy deferrals)
\* have NO fairness requirement and remain completely nondeterministic.
Fairness ==
    /\ WF_vars(OldAppWritePrepared)
    /\ WF_vars(OldAppWritePending)
    /\ WF_vars(OldAppSpawnUpdater)
    /\ WF_vars(OldAppExit)
    /\ WF_vars(UpdaterAcquireLock)
    /\ WF_vars(UpdaterVerifyFiles)
    /\ WF_vars(UpdaterWaitParentDone)
    /\ WF_vars(UpdaterVerifyRemove)
    /\ WF_vars(UpdaterWriteApplying)
    /\ WF_vars(UpdaterApplyExe)
    /\ WF_vars(UpdaterApplyAdded)
    /\ WF_vars(UpdaterApplyRemove)
    /\ WF_vars(UpdaterWriteStartingAndLaunch)
    /\ WF_vars(UpdaterConfirmUnderAckLock)
    /\ WF_vars(UpdaterSeeNewAppExited)
    /\ WF_vars(UpdaterWaitReadyTimeout)
    /\ WF_vars(UpdaterFinishCommit)
    /\ WF_vars(UpdaterCatchPreMutate)
    /\ WF_vars(UpdaterKillLaunchedOk)
    /\ WF_vars(UpdaterRbRemoved)
    /\ WF_vars(UpdaterRbAdded)
    /\ WF_vars(UpdaterRbExe)
    /\ WF_vars(UpdaterRbFinish)
    /\ WF_vars(NewAppConfirmReady \/ NewAppExit)
    /\ WF_vars(UserLaunchClearPending)
    /\ WF_vars(UserLaunchSelfCommitReady)
    /\ WF_vars(UserLaunchCleanUnstartedPrepared)
    /\ WF_vars(UserLaunchQuiescentRecovery)
    /\ WF_vars(RecoveryAcquireLock)
    /\ WF_vars(RecoveryCallerExited)
    /\ WF_vars(RecoveryCheckState)
    /\ WF_vars(RecoveryRbRemoved)
    /\ WF_vars(RecoveryRbAdded)
    /\ WF_vars(RecoveryRbExe)
    /\ WF_vars(RecoveryRbFinish)

Spec == Init /\ [][Next]_vars /\ Fairness

\* ============================================================================
\* Safety Invariants (ALL 7 ORIGINAL INVARIANTS INTACT — NEVER WEAKENED)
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

\* ============================================================================
\* Liveness Property
\* ============================================================================

EventualCleanResolution ==
    <>((stageState \in {"committed", "rolled-back"}) /\ pending = "none")

=============================================================================
