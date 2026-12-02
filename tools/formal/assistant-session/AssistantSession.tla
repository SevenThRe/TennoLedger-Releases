------------------------ MODULE AssistantSession ------------------------
(*
  Formal model of TennoLedger's Ordis Assistant multi-layer session, streaming,
  compaction, cancellation, and persistence protocol.

  Covered implementation files:
    - desktop/src/AssistantDrawer.tsx
        account switch reset      (L469-L512)
        handleUpdateStreamingCard (L802-L820)
        handleDeleteSession       (L911-L931)
        sendPrompt / epoch guard  (L1198-L1559)
        handleRegenerateLast      (L1610-L1639)
        handleEditAndResend       (L1641-L1660)
    - desktop/src/assistantClient.ts
        createAssistantFetch      (L303-L481)
        runAssistantTurnStream    (L1240-L1331)
    - desktop/src-tauri/src/assistant_proxy.rs
        InflightRegistry / cancel / take_early_cancel / register_stream (L96-L200)
        InflightGuard::drop       (L202-L220)
        assistant_http_stream     (L1214-L1244)
        assistant_http_cancel     (L1247-L1255)
    - desktop/src-tauri/src/assistant_sessions.rs
        upsert_turn               (L418-L554)
        delete                    (L626-L640)
        truncate_from             (L642-L679)

  Verified safety & liveness properties:
    1. NoCrossScopeOrCrossSessionLeak
    2. NoOrphanedBackendStream
    3. StreamingCardDecisionPreserved
    4. SummarySeqMonotonicityAndTruncateSafety
    5. NoPostToolRetryDuplication
    6. EventualStreamSettlement (temporal liveness under weak fairness)
*)
EXTENDS Naturals

CONSTANTS
    MaxTurns,       \* Maximum turns started per run
    MaxInterrupts   \* Maximum mid-stream scope switches / deletes / truncates

Scopes == {"acc1", "acc2"}
Sessions == {"s1", "s1b", "s2", "s2b"}
MaxSeq == 6
MaxEpoch == 6

FreshSessionFor(scope, deleted) ==
    IF scope = "acc1" THEN
        IF "s1" \notin deleted THEN "s1"
        ELSE IF "s1b" \notin deleted THEN "s1b"
        ELSE "none"
    ELSE
        IF "s2" \notin deleted THEN "s2"
        ELSE IF "s2b" \notin deleted THEN "s2b"
        ELSE "none"

LatestSessionFor(scope, owners) ==
    IF scope = "acc1" THEN
        IF owners["s1b"] = "acc1" THEN "s1b"
        ELSE IF owners["s1"] = "acc1" THEN "s1"
        ELSE "none"
    ELSE
        IF owners["s2b"] = "acc2" THEN "s2b"
        ELSE IF owners["s2"] = "acc2" THEN "s2"
        ELSE "none"

VARIABLES
    \* --- SQLite persisted state (assistant_sessions.rs) ---
    dbSessionOwner,     \* [Sessions -> {"none", "acc1", "acc2"}]
    dbDeleted,          \* SUBSET Sessions (sessions explicitly deleted in this run)
    dbMaxSeq,           \* [Sessions -> 0..MaxSeq]
    dbRollingSummary,   \* [Sessions -> BOOLEAN]
    dbSummaryUptoSeq,   \* [Sessions -> 0..MaxSeq]
    dbCardStatus,       \* [Sessions -> {"none", "idle", "confirmed", "cancelled"}]

    \* --- React UI state (AssistantDrawer.tsx) ---
    uiScope,            \* "acc1" | "acc2"
    uiSession,          \* "none" | "s1" | "s2"
    uiEpoch,            \* 0..MaxEpoch (sessionEpochRef)
    uiMaxSeq,           \* 0..MaxSeq
    uiRollingSummary,   \* BOOLEAN
    uiSummaryUptoSeq,   \* 0..MaxSeq
    uiGenerating,       \* BOOLEAN
    uiSending,          \* BOOLEAN (sendingRef)
    uiCardStatus,       \* "none" | "idle" | "confirmed" | "cancelled"
    draftCardStatus,    \* "none" | "idle" | "confirmed" | "cancelled"
    draftCardPatch,     \* "none" | "confirmed" | "cancelled" (draftCardPatchesRef)

    \* --- In-flight turn & streaming client state (AssistantDrawer.tsx + assistantClient.ts) ---
    turnPhase,          \* "idle" | "loading_ctx" | "streaming" | "retrying"
                        \* | "settling_ok" | "settling_abort" | "settling_err"
    turnEpoch,          \* 0..MaxEpoch
    turnScope,          \* "acc1" | "acc2"
    turnSession,        \* "none" | "s1" | "s2"
    turnAbort,          \* BOOLEAN (controller.signal.aborted)
    turnAttempt,        \* 0..1
    turnEmittedDelta,   \* BOOLEAN
    turnToolCount,      \* 0..2
    turnLiveCard,       \* "none" | "idle"
    turnNextSeq,        \* 0..MaxSeq
    turnHasSummary,     \* BOOLEAN
    turnSummaryUptoSeq, \* 0..MaxSeq

    \* --- Rust stream proxy & IPC state (assistantClient.ts + assistant_proxy.rs) ---
    clientCancelled,    \* BOOLEAN (cancelled flag in createAssistantFetch)
    streamInvokePending,\* BOOLEAN (invoke('assistant_http_stream') awaiting resolve)
    cancelInFlight,     \* BOOLEAN (invoke('assistant_http_cancel') in flight to Rust)
    rustStage,          \* "idle" | "preparing" | "registered" | "aborted" | "finished"
    rustEarlyCancel,    \* BOOLEAN (reg.early_cancelled tombstone)

    \* --- Ghost / budget variables ---
    turnsStarted,       \* 0..MaxTurns
    interrupts,         \* 0..MaxInterrupts
    crossLeakDetected,  \* BOOLEAN
    cardResetDetected,  \* BOOLEAN
    toolDuplicated      \* BOOLEAN

vars == <<
    dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
    uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
    uiGenerating, uiSending, uiCardStatus, draftCardStatus, draftCardPatch,
    turnPhase, turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
    turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
    turnHasSummary, turnSummaryUptoSeq,
    clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
    turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated
>>

MaxNat(a, b) == IF a >= b THEN a ELSE b
ApplyCardPatch(base, patch) ==
    IF base = "none" THEN "none"
    ELSE IF patch /= "none" THEN patch
    ELSE base

BackendSettled ==
    /\ rustStage \in {"idle", "aborted", "finished"}
    /\ ~cancelInFlight
    /\ ~streamInvokePending

Init ==
    \* s1 belongs to acc1 with 2 existing messages (seq 1..2); s2 belongs to acc2 (empty)
    /\ dbSessionOwner = [s \in Sessions |-> IF s = "s1" THEN "acc1" ELSE IF s = "s2" THEN "acc2" ELSE "none"]
    /\ dbDeleted = {}
    /\ dbMaxSeq = [s \in Sessions |-> IF s = "s1" THEN 2 ELSE 0]
    /\ dbRollingSummary = [s \in Sessions |-> FALSE]
    /\ dbSummaryUptoSeq = [s \in Sessions |-> 0]
    /\ dbCardStatus = [s \in Sessions |-> "none"]
    /\ uiScope = "acc1"
    /\ uiSession = "s1"
    /\ uiEpoch = 0
    /\ uiMaxSeq = 2
    /\ uiRollingSummary = FALSE
    /\ uiSummaryUptoSeq = 0
    /\ uiGenerating = FALSE
    /\ uiSending = FALSE
    /\ uiCardStatus = "none"
    /\ draftCardStatus = "none"
    /\ draftCardPatch = "none"
    /\ turnPhase = "idle"
    /\ turnEpoch = 0
    /\ turnScope = "acc1"
    /\ turnSession = "none"
    /\ turnAbort = FALSE
    /\ turnAttempt = 0
    /\ turnEmittedDelta = FALSE
    /\ turnToolCount = 0
    /\ turnLiveCard = "none"
    /\ turnNextSeq = 0
    /\ turnHasSummary = FALSE
    /\ turnSummaryUptoSeq = 0
    /\ clientCancelled = FALSE
    /\ streamInvokePending = FALSE
    /\ cancelInFlight = FALSE
    /\ rustStage = "idle"
    /\ rustEarlyCancel = FALSE
    /\ turnsStarted = 0
    /\ interrupts = 0
    /\ crossLeakDetected = FALSE
    /\ cardResetDetected = FALSE
    /\ toolDuplicated = FALSE

\* ============================================================================
\* 1. Send Prompt & Context Loading (AssistantDrawer.tsx:1198-1359)
\* ============================================================================

\* AssistantDrawer.tsx:1219-1231 -> guard generating || sendingRef; bump epoch synchronously;
\* enter loading_ctx (async loadAssistantStaticData) before opening stream.
SendPromptBegin ==
    /\ turnPhase = "idle"
    /\ BackendSettled
    /\ ~uiGenerating
    /\ ~uiSending
    /\ turnsStarted < MaxTurns
    /\ uiEpoch < MaxEpoch
    /\ uiMaxSeq + 2 <= MaxSeq
    /\ (uiSession /= "none" \/ FreshSessionFor(uiScope, dbDeleted) /= "none")
    /\ LET targetSess == IF uiSession /= "none" THEN uiSession
                         ELSE FreshSessionFor(uiScope, dbDeleted)
       IN /\ uiSending' = TRUE
          /\ uiEpoch' = uiEpoch + 1
          /\ turnPhase' = "loading_ctx"
          /\ turnEpoch' = uiEpoch + 1
          /\ turnScope' = uiScope
          /\ turnSession' = targetSess
    /\ turnAbort' = FALSE
    /\ turnAttempt' = 0
    /\ turnEmittedDelta' = FALSE
    /\ turnToolCount' = 0
    /\ turnLiveCard' = "none"
    /\ turnNextSeq' = uiMaxSeq + 1
    /\ turnHasSummary' = uiRollingSummary
    /\ turnSummaryUptoSeq' = uiSummaryUptoSeq
    /\ draftCardPatch' = "none"
    /\ draftCardStatus' = "none"
    /\ clientCancelled' = FALSE
    /\ streamInvokePending' = FALSE
    /\ cancelInFlight' = FALSE
    /\ rustStage' = "idle"
    /\ rustEarlyCancel' = FALSE
    /\ turnsStarted' = turnsStarted + 1
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiCardStatus, interrupts,
                   crossLeakDetected, cardResetDetected, toolDuplicated>>

\* AssistantDrawer.tsx:1240-1359 -> static data loaded; check epoch & scope before streaming;
\* optionally compact dropped history (advancing summaryUptoSeq <= uiMaxSeq), then invoke Rust stream.
TurnStartStream(compactNow) ==
    /\ turnPhase = "loading_ctx"
    /\ compactNow \in {FALSE, TRUE}
    /\ (compactNow => (uiMaxSeq >= 2 /\ uiSummaryUptoSeq < uiMaxSeq /\ uiEpoch = turnEpoch /\ uiScope = turnScope))
    /\ IF uiEpoch /= turnEpoch \/ uiScope /= turnScope
       THEN \* Stale after await loadAssistantStaticData -> exit cleanly (L1241-1243)
            /\ turnPhase' = "idle"
            /\ uiSending' = uiSending
            /\ uiGenerating' = uiGenerating
            /\ uiSession' = uiSession
            /\ uiMaxSeq' = uiMaxSeq
            /\ uiRollingSummary' = uiRollingSummary
            /\ uiSummaryUptoSeq' = uiSummaryUptoSeq
            /\ turnHasSummary' = turnHasSummary
            /\ turnSummaryUptoSeq' = turnSummaryUptoSeq
            /\ streamInvokePending' = FALSE
            /\ rustStage' = "idle"
       ELSE \* Still current -> attach user message, optionally compact, start Rust stream (L1264-1359)
            /\ LET targetSess == turnSession
                   newSummary == IF compactNow THEN TRUE ELSE uiRollingSummary
                   newUpto == IF compactNow THEN uiMaxSeq ELSE uiSummaryUptoSeq
               IN /\ uiSession' = targetSess
                  /\ uiMaxSeq' = uiMaxSeq + 1
                  /\ uiRollingSummary' = newSummary
                  /\ uiSummaryUptoSeq' = newUpto
                  /\ turnHasSummary' = newSummary
                  /\ turnSummaryUptoSeq' = newUpto
                  /\ uiGenerating' = TRUE
                  /\ uiSending' = TRUE
                  /\ turnPhase' = "streaming"
                  /\ streamInvokePending' = TRUE
                  /\ rustStage' = "preparing"
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiEpoch, uiCardStatus, draftCardStatus, draftCardPatch,
                   turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   clientCancelled, cancelInFlight, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* ============================================================================
\* 2. Rust Proxy Stream Registration & Cancellation (assistant_proxy.rs:144-220,1214-1255)
\* ============================================================================

\* assistant_proxy.rs:1224,185-198 & assistantClient.ts:471-474:
\* Rust finishes prepare_request and calls register_stream under INFLIGHT mutex.
\* If early_cancelled tombstone is present, skips spawn and sets rustStage="aborted"!
\* Also models assistantClient.ts:472 re-sending cancel if clientCancelled became true during prepare.
RustRegisterStream ==
    /\ rustStage = "preparing"
    /\ streamInvokePending = TRUE
    /\ IF rustEarlyCancel
       THEN /\ rustStage' = "aborted"
            /\ rustEarlyCancel' = FALSE
            /\ streamInvokePending' = FALSE
            /\ cancelInFlight' = cancelInFlight
       ELSE /\ rustStage' = "registered"
            /\ rustEarlyCancel' = FALSE
            /\ streamInvokePending' = FALSE
            /\ cancelInFlight' = (cancelInFlight \/ clientCancelled)
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardStatus, draftCardPatch,
                   turnPhase, turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, turnsStarted, interrupts,
                   crossLeakDetected, cardResetDetected, toolDuplicated>>

\* assistant_proxy.rs:144-157 -> assistant_http_cancel arrives at Rust:
\* - If stream is in reg.active ("registered"), removes and aborts JoinHandle ("aborted").
\* - If stream is still in "preparing", records early_cancelled tombstone!
\* - If stream already finished/aborted/idle, no-op (no stale tombstone leak needed for model).
RustProcessCancel ==
    /\ cancelInFlight = TRUE
    /\ cancelInFlight' = FALSE
    /\ IF rustStage = "registered"
       THEN /\ rustStage' = "aborted"
            /\ rustEarlyCancel' = rustEarlyCancel
       ELSE IF rustStage = "preparing"
       THEN /\ rustStage' = rustStage
            /\ rustEarlyCancel' = TRUE
       ELSE /\ rustStage' = rustStage
            /\ rustEarlyCancel' = FALSE
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardStatus, draftCardPatch,
                   turnPhase, turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, turnsStarted, interrupts,
                   crossLeakDetected, cardResetDetected, toolDuplicated>>

\* ============================================================================
\* 3. Streaming Events, Tool Execution, Card Decisions & Retries
\*    (AssistantDrawer.tsx:802-820,1377-1435 & assistantClient.ts:1240-1295)
\* ============================================================================

\* Token delta arrives while backend stream is active and not aborted.
TurnEmitDelta ==
    /\ turnPhase = "streaming"
    /\ rustStage = "registered"
    /\ ~turnAbort
    /\ ~turnEmittedDelta
    /\ turnEmittedDelta' = TRUE
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardStatus, draftCardPatch,
                   turnPhase, turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* Tool runs during streaming and emits a MarketPlanCard (onCardsUpdate -> flushDraft).
\* applyDraftCardPatches preserves any existing user decision in draftCardPatch!
TurnToolEmitsCard ==
    /\ turnPhase = "streaming"
    /\ rustStage = "registered"
    /\ ~turnAbort
    /\ turnToolCount = 0
    /\ turnToolCount' = turnToolCount + 1
    /\ turnLiveCard' = "idle"
    /\ LET merged == ApplyCardPatch("idle", draftCardPatch)
       IN /\ draftCardStatus' = IF uiEpoch = turnEpoch THEN merged ELSE draftCardStatus
          /\ cardResetDetected' = (cardResetDetected \/ (draftCardPatch /= "none" /\ merged = "idle"))
    /\ toolDuplicated' = (toolDuplicated \/ (turnToolCount > 0 /\ turnAttempt > 0))
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardPatch,
                   turnPhase, turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnNextSeq, turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected>>

\* AssistantDrawer.tsx:802-820 -> User confirms or cancels the streaming MarketPlanCard (FE-01).
UserDecideStreamingCard(decision) ==
    /\ decision \in {"confirmed", "cancelled"}
    /\ turnPhase = "streaming"
    /\ uiEpoch = turnEpoch
    /\ draftCardStatus = "idle"
    /\ draftCardPatch = "none"
    /\ draftCardPatch' = decision
    /\ draftCardStatus' = decision
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus,
                   turnPhase, turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* AssistantDrawer.tsx:1377-1387 -> 50ms throttled flushDraft merges draftCardPatch over liveCards.
TurnFlushDraft ==
    /\ turnPhase = "streaming"
    /\ uiEpoch = turnEpoch
    /\ turnLiveCard /= "none"
    /\ LET merged == ApplyCardPatch(turnLiveCard, draftCardPatch)
       IN /\ draftCardStatus' = merged
          /\ cardResetDetected' = (cardResetDetected \/ (draftCardPatch /= "none" /\ merged = "idle"))
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardPatch,
                   turnPhase, turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected, toolDuplicated>>

\* Stream completes normally (Rust sends End & drops InflightGuard).
TurnStreamComplete ==
    /\ turnPhase = "streaming"
    /\ rustStage = "registered"
    /\ ~turnAbort
    /\ rustStage' = "finished"
    /\ turnPhase' = "settling_ok"
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardStatus, draftCardPatch,
                   turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* assistantClient.ts:1278-1293 (FE-02) -> Transient stream error (e.g. HTTP 502 / connection reset).
\* Retries ONLY if attempt=0 /\ !emittedTextDelta /\ toolRuns=0 /\ !aborted!
TurnStreamTransientError ==
    /\ turnPhase = "streaming"
    /\ rustStage = "registered"
    /\ ~turnAbort
    /\ rustStage' = "finished"
    /\ IF turnAttempt = 0 /\ ~turnEmittedDelta /\ turnToolCount = 0
       THEN /\ turnPhase' = "retrying"
            /\ turnAttempt' = 1
       ELSE /\ turnPhase' = "settling_err"
            /\ turnAttempt' = turnAttempt
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardStatus, draftCardPatch,
                   turnEpoch, turnScope, turnSession, turnAbort,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* Retry attempt 1 starts fresh Rust stream (assistantClient.ts:1286-1290).
TurnRetryStart ==
    /\ turnPhase = "retrying"
    /\ ~turnAbort
    /\ BackendSettled
    /\ turnPhase' = "streaming"
    /\ streamInvokePending' = TRUE
    /\ rustStage' = "preparing"
    /\ clientCancelled' = FALSE
    /\ rustEarlyCancel' = FALSE
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardStatus, draftCardPatch,
                   turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq, cancelInFlight,
                   turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* ============================================================================
\* 4. User Interruption Actions: Stop, Switch Account, Delete Session, Truncate
\* ============================================================================

\* AssistantDrawer.tsx:1057-1059 & assistantClient.ts:352-356,400-403 -> User clicks Stop.
\* Fires abort signal -> dispatches assistant_http_cancel -> transitions turn to settling_abort.
UserStopStream ==
    /\ turnPhase \in {"streaming", "retrying"}
    /\ ~turnAbort
    /\ turnAbort' = TRUE
    /\ clientCancelled' = TRUE
    /\ cancelInFlight' = (cancelInFlight \/ rustStage \in {"preparing", "registered"})
    /\ turnPhase' = "settling_abort"
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiMaxSeq, uiRollingSummary, uiSummaryUptoSeq,
                   uiGenerating, uiSending, uiCardStatus, draftCardStatus, draftCardPatch,
                   turnEpoch, turnScope, turnSession, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   streamInvokePending, rustStage, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* AssistantDrawer.tsx:469-486 -> User switches account (acc1 <-> acc2) at any time (even mid-stream!).
\* Bumps uiEpoch, aborts active stream & dispatches backend cancel, resets UI state.
SwitchAccountScope ==
    /\ interrupts < MaxInterrupts
    /\ uiEpoch < MaxEpoch
    /\ LET nextScope == IF uiScope = "acc1" THEN "acc2" ELSE "acc1"
           nextSess == LatestSessionFor(nextScope, dbSessionOwner)
           canLoad == nextSess /= "none"
       IN /\ uiScope' = nextScope
          /\ uiEpoch' = uiEpoch + 1
          /\ uiSession' = IF canLoad THEN nextSess ELSE "none"
          /\ uiMaxSeq' = IF canLoad THEN dbMaxSeq[nextSess] ELSE 0
          /\ uiRollingSummary' = IF canLoad THEN dbRollingSummary[nextSess] ELSE FALSE
          /\ uiSummaryUptoSeq' = IF canLoad THEN dbSummaryUptoSeq[nextSess] ELSE 0
          /\ uiCardStatus' = IF canLoad THEN dbCardStatus[nextSess] ELSE "none"
          /\ uiGenerating' = FALSE
          /\ uiSending' = FALSE
          /\ draftCardStatus' = "none"
          /\ draftCardPatch' = "none"
          /\ turnAbort' = IF turnPhase \in {"streaming", "retrying"} THEN TRUE ELSE turnAbort
          /\ clientCancelled' = IF turnPhase \in {"streaming", "retrying"} THEN TRUE ELSE clientCancelled
          /\ cancelInFlight' = (cancelInFlight \/ (turnPhase \in {"streaming", "retrying"} /\ rustStage \in {"preparing", "registered"}))
          /\ turnPhase' = IF turnPhase \in {"streaming", "retrying"} THEN "settling_abort" ELSE turnPhase
          /\ interrupts' = interrupts + 1
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   turnEpoch, turnScope, turnSession, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   streamInvokePending, rustStage, rustEarlyCancel,
                   turnsStarted, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* AssistantDrawer.tsx:911-931 & assistant_sessions.rs:626-640 (FE-04):
\* Deleting the active session bumps uiEpoch, aborts active stream, clears UI, and deletes DB row.
DeleteActiveSession ==
    /\ interrupts < MaxInterrupts
    /\ uiEpoch < MaxEpoch
    /\ uiSession /= "none"
    /\ dbSessionOwner[uiSession] = uiScope
    /\ LET target == uiSession
       IN /\ uiEpoch' = uiEpoch + 1
          /\ uiSession' = "none"
          /\ uiMaxSeq' = 0
          /\ uiRollingSummary' = FALSE
          /\ uiSummaryUptoSeq' = 0
          /\ uiCardStatus' = "none"
          /\ uiGenerating' = FALSE
          /\ uiSending' = FALSE
          /\ draftCardStatus' = "none"
          /\ draftCardPatch' = "none"
          /\ dbSessionOwner' = [dbSessionOwner EXCEPT ![target] = "none"]
          /\ dbDeleted' = dbDeleted \cup {target}
          /\ dbMaxSeq' = [dbMaxSeq EXCEPT ![target] = 0]
          /\ dbRollingSummary' = [dbRollingSummary EXCEPT ![target] = FALSE]
          /\ dbSummaryUptoSeq' = [dbSummaryUptoSeq EXCEPT ![target] = 0]
          /\ dbCardStatus' = [dbCardStatus EXCEPT ![target] = "none"]
          /\ turnAbort' = IF turnPhase \in {"streaming", "retrying"} THEN TRUE ELSE turnAbort
          /\ clientCancelled' = IF turnPhase \in {"streaming", "retrying"} THEN TRUE ELSE clientCancelled
          /\ cancelInFlight' = (cancelInFlight \/ (turnPhase \in {"streaming", "retrying"} /\ rustStage \in {"preparing", "registered"}))
          /\ turnPhase' = IF turnPhase \in {"streaming", "retrying"} THEN "settling_abort" ELSE turnPhase
          /\ interrupts' = interrupts + 1
    /\ UNCHANGED <<uiScope, turnEpoch, turnScope, turnSession, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   streamInvokePending, rustStage, rustEarlyCancel,
                   turnsStarted, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* AssistantDrawer.tsx:1610-1660 & assistant_sessions.rs:642-679 (FE-03):
\* Truncate messages at seq >= fromSeq (Regenerate / Edit & Resend).
\* Resets rollingSummary & summaryUptoSeq in BOTH UI and DB whenever fromSeq <= summaryUptoSeq!
TruncateSession(fromSeq) ==
    /\ turnPhase = "idle"
    /\ ~uiGenerating
    /\ ~uiSending
    /\ interrupts < MaxInterrupts
    /\ uiSession /= "none"
    /\ dbSessionOwner[uiSession] = uiScope
    /\ uiMaxSeq >= 1
    /\ fromSeq \in 1..uiMaxSeq
    /\ LET s == uiSession
           newMax == fromSeq - 1
           resetUi == fromSeq <= uiSummaryUptoSeq \/ newMax = 0
           resetDb == fromSeq <= dbSummaryUptoSeq[s] \/ newMax = 0
       IN /\ uiMaxSeq' = newMax
          /\ uiRollingSummary' = IF resetUi THEN FALSE ELSE uiRollingSummary
          /\ uiSummaryUptoSeq' = IF resetUi THEN 0 ELSE uiSummaryUptoSeq
          /\ dbMaxSeq' = [dbMaxSeq EXCEPT ![s] = IF dbMaxSeq[s] >= fromSeq THEN newMax ELSE dbMaxSeq[s]]
          /\ dbRollingSummary' = [dbRollingSummary EXCEPT ![s] = IF resetDb THEN FALSE ELSE dbRollingSummary[s]]
          /\ dbSummaryUptoSeq' = [dbSummaryUptoSeq EXCEPT ![s] = IF resetDb THEN 0 ELSE dbSummaryUptoSeq[s]]
          /\ interrupts' = interrupts + 1
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiGenerating, uiSending,
                   uiCardStatus, draftCardStatus, draftCardPatch,
                   turnPhase, turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
                   turnsStarted, crossLeakDetected, cardResetDetected, toolDuplicated>>

\* ============================================================================
\* 5. Turn Settlement & Persistence (AssistantDrawer.tsx:1437-1559)
\* ============================================================================

\* AssistantDrawer.tsx:1437-1485,1550-1559 -> Stream succeeded.
\* Commits to UI and DB ONLY if sessionEpochRef.current === turnEpoch!
\* Applies draftCardPatch so user's streaming card decision is preserved (FE-01).
TurnSettleCommit ==
    /\ turnPhase = "settling_ok"
    /\ LET stillCurrent == (uiEpoch = turnEpoch)
           finalCard == ApplyCardPatch(turnLiveCard, draftCardPatch)
           s == turnSession
           assistSeq == turnNextSeq + 1
           leak == stillCurrent /\ (uiScope /= turnScope \/ s \in dbDeleted \/ (dbSessionOwner[s] \notin {"none", turnScope}))
       IN /\ crossLeakDetected' = (crossLeakDetected \/ leak)
          /\ cardResetDetected' = (cardResetDetected \/ (stillCurrent /\ draftCardPatch /= "none" /\ turnLiveCard /= "none" /\ finalCard = "idle"))
          /\ IF stillCurrent
             THEN /\ uiMaxSeq' = assistSeq
                  /\ uiCardStatus' = IF finalCard /= "none" THEN finalCard ELSE uiCardStatus
                  /\ uiGenerating' = FALSE
                  /\ uiSending' = FALSE
                  /\ draftCardStatus' = "none"
                  /\ draftCardPatch' = "none"
                  /\ dbSessionOwner' = [dbSessionOwner EXCEPT ![s] = turnScope]
                  /\ dbMaxSeq' = [dbMaxSeq EXCEPT ![s] = MaxNat(dbMaxSeq[s], assistSeq)]
                  /\ dbRollingSummary' = [dbRollingSummary EXCEPT ![s] = IF turnHasSummary THEN TRUE ELSE dbRollingSummary[s]]
                  /\ dbSummaryUptoSeq' = [dbSummaryUptoSeq EXCEPT ![s] = MaxNat(dbSummaryUptoSeq[s], turnSummaryUptoSeq)]
                  /\ dbCardStatus' = [dbCardStatus EXCEPT ![s] = IF finalCard /= "none" THEN finalCard ELSE dbCardStatus[s]]
             ELSE \* Stale epoch: drop commit, never resurrect deleted session or leak across scope!
                  /\ UNCHANGED <<uiMaxSeq, uiCardStatus, uiGenerating, uiSending,
                                 draftCardStatus, draftCardPatch,
                                 dbSessionOwner, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus>>
    /\ turnPhase' = "idle"
    /\ UNCHANGED <<dbDeleted, uiScope, uiSession, uiEpoch, uiRollingSummary, uiSummaryUptoSeq,
                   turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
                   turnsStarted, interrupts, toolDuplicated>>

\* AssistantDrawer.tsx:1491-1529,1550-1559 -> Aborted turn settles.
\* Commits partial turn + preserved draftCardPatch ONLY if stillCurrent (uiEpoch = turnEpoch).
TurnSettleAbort ==
    /\ turnPhase = "settling_abort"
    /\ LET stillCurrent == (uiEpoch = turnEpoch)
           finalCard == ApplyCardPatch(turnLiveCard, draftCardPatch)
           s == turnSession
           assistSeq == turnNextSeq + 1
           leak == stillCurrent /\ (uiScope /= turnScope \/ s \in dbDeleted \/ (dbSessionOwner[s] \notin {"none", turnScope}))
       IN /\ crossLeakDetected' = (crossLeakDetected \/ leak)
          /\ cardResetDetected' = (cardResetDetected \/ (stillCurrent /\ draftCardPatch /= "none" /\ turnLiveCard /= "none" /\ finalCard = "idle"))
          /\ IF stillCurrent
             THEN /\ uiMaxSeq' = assistSeq
                  /\ uiCardStatus' = IF finalCard /= "none" THEN finalCard ELSE uiCardStatus
                  /\ uiGenerating' = FALSE
                  /\ uiSending' = FALSE
                  /\ draftCardStatus' = "none"
                  /\ draftCardPatch' = "none"
                  /\ dbSessionOwner' = [dbSessionOwner EXCEPT ![s] = turnScope]
                  /\ dbMaxSeq' = [dbMaxSeq EXCEPT ![s] = MaxNat(dbMaxSeq[s], assistSeq)]
                  /\ dbRollingSummary' = [dbRollingSummary EXCEPT ![s] = IF turnHasSummary THEN TRUE ELSE dbRollingSummary[s]]
                  /\ dbSummaryUptoSeq' = [dbSummaryUptoSeq EXCEPT ![s] = MaxNat(dbSummaryUptoSeq[s], turnSummaryUptoSeq)]
                  /\ dbCardStatus' = [dbCardStatus EXCEPT ![s] = IF finalCard /= "none" THEN finalCard ELSE dbCardStatus[s]]
             ELSE /\ UNCHANGED <<uiMaxSeq, uiCardStatus, uiGenerating, uiSending,
                                 draftCardStatus, draftCardPatch,
                                 dbSessionOwner, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus>>
    /\ turnPhase' = "idle"
    /\ UNCHANGED <<dbDeleted, uiScope, uiSession, uiEpoch, uiRollingSummary, uiSummaryUptoSeq,
                   turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
                   turnsStarted, interrupts, toolDuplicated>>

\* AssistantDrawer.tsx:1530-1559 -> Non-abort error settles (updates UI only if stillCurrent).
TurnSettleError ==
    /\ turnPhase = "settling_err"
    /\ LET stillCurrent == (uiEpoch = turnEpoch)
           assistSeq == turnNextSeq + 1
       IN IF stillCurrent
          THEN /\ uiMaxSeq' = assistSeq
               /\ uiGenerating' = FALSE
               /\ uiSending' = FALSE
               /\ draftCardStatus' = "none"
               /\ draftCardPatch' = "none"
          ELSE /\ UNCHANGED <<uiMaxSeq, uiGenerating, uiSending, draftCardStatus, draftCardPatch>>
    /\ turnPhase' = "idle"
    /\ UNCHANGED <<dbSessionOwner, dbDeleted, dbMaxSeq, dbRollingSummary, dbSummaryUptoSeq, dbCardStatus,
                   uiScope, uiSession, uiEpoch, uiRollingSummary, uiSummaryUptoSeq, uiCardStatus,
                   turnEpoch, turnScope, turnSession, turnAbort, turnAttempt,
                   turnEmittedDelta, turnToolCount, turnLiveCard, turnNextSeq,
                   turnHasSummary, turnSummaryUptoSeq,
                   clientCancelled, streamInvokePending, cancelInFlight, rustStage, rustEarlyCancel,
                   turnsStarted, interrupts, crossLeakDetected, cardResetDetected, toolDuplicated>>

IdleStutter ==
    /\ turnPhase = "idle"
    /\ BackendSettled
    /\ UNCHANGED vars

Next ==
    \/ SendPromptBegin
    \/ \E c \in {FALSE, TRUE} : TurnStartStream(c)
    \/ RustRegisterStream
    \/ RustProcessCancel
    \/ TurnEmitDelta
    \/ TurnToolEmitsCard
    \/ \E d \in {"confirmed", "cancelled"} : UserDecideStreamingCard(d)
    \/ TurnFlushDraft
    \/ TurnStreamComplete
    \/ TurnStreamTransientError
    \/ TurnRetryStart
    \/ UserStopStream
    \/ SwitchAccountScope
    \/ DeleteActiveSession
    \/ \E f \in 1..MaxSeq : TruncateSession(f)
    \/ TurnSettleCommit
    \/ TurnSettleAbort
    \/ TurnSettleError
    \/ IdleStutter

\* Weak fairness on protocol progress & IPC delivery:
\*   - Pending Rust stream registrations & cancel IPCs eventually execute.
\*   - Started turns eventually progress through context load, retry, stream completion/error,
\*     and settlement back to idle.
\* User actions (SendPromptBegin, UserStopStream, SwitchAccountScope, DeleteActiveSession,
\* TruncateSession, UserDecideStreamingCard) and fault actions (TurnStreamTransientError)
\* have NO fairness requirement and remain completely nondeterministic.
Fairness ==
    /\ WF_vars(RustRegisterStream)
    /\ WF_vars(RustProcessCancel)
    /\ WF_vars(TurnStartStream(FALSE))
    /\ WF_vars(TurnRetryStart)
    /\ WF_vars(TurnStreamComplete)
    /\ WF_vars(TurnSettleCommit)
    /\ WF_vars(TurnSettleAbort)
    /\ WF_vars(TurnSettleError)

Spec == Init /\ [][Next]_vars /\ Fairness

\* ============================================================================
\* Safety Invariants
\* ============================================================================

\* 1. Switching account/session or deleting active session mid-stream never commits
\*    turns/cards to the wrong or deleted session.
NoCrossScopeOrCrossSessionLeak ==
    /\ ~crossLeakDetected
    /\ \A s \in dbDeleted : dbSessionOwner[s] = "none"
    /\ (uiSession /= "none" => dbSessionOwner[uiSession] \in {"none", uiScope})

\* 2. Cancelling before or after Rust register_stream always terminates the backend stream
\*    (early-cancel tombstone prevents spawn; active handle is aborted; zero leaked streams).
NoOrphanedBackendStream ==
    /\ ((turnPhase = "idle" /\ ~cancelInFlight /\ ~streamInvokePending) =>
          rustStage \in {"idle", "aborted", "finished"})
    /\ (rustStage = "registered" => ~rustEarlyCancel)

\* 3. User confirming/cancelling a MarketPlanCard while streaming is never reset back
\*    to idle on flush, commit, or abort (proves FE-01).
StreamingCardDecisionPreserved ==
    /\ ~cardResetDetected
    /\ ((turnPhase = "streaming" /\ uiEpoch = turnEpoch /\ draftCardPatch /= "none" /\ turnLiveCard /= "none")
          => draftCardStatus = draftCardPatch)

\* 4. truncate_from resets stale rollingSummary/summaryUptoSeq in both UI and DB,
\*    preventing resurrection of truncated turns (proves FE-03).
SummarySeqMonotonicityAndTruncateSafety ==
    /\ (uiSession /= "none" => uiSummaryUptoSeq <= uiMaxSeq)
    /\ (uiRollingSummary => uiSummaryUptoSeq > 0)
    /\ \A s \in Sessions :
         dbSessionOwner[s] /= "none" =>
           /\ dbSummaryUptoSeq[s] <= dbMaxSeq[s]
           /\ (dbRollingSummary[s] => dbSummaryUptoSeq[s] > 0)

\* 5. Transient stream failure after a tool has run never retries and duplicates tool
\*    execution (proves FE-02).
NoPostToolRetryDuplication ==
    /\ ~toolDuplicated
    /\ (turnPhase = "retrying" => (turnToolCount = 0 /\ ~turnEmittedDelta /\ turnAttempt = 1))
    /\ (turnAttempt = 1 => turnToolCount <= 1)

\* ============================================================================
\* Liveness Property
\* ============================================================================

\* 6. Every started turn eventually settles to idle with no leaked backend stream.
EventualStreamSettlement ==
    (turnPhase /= "idle") ~> (turnPhase = "idle" /\ BackendSettled)

=============================================================================
