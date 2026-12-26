---- MODULE EvidenceCache ----
EXTENDS Naturals

\* Bounded protocol model of MetaKit's proof evidence cache (`prove/fn.ts`,
\* `prove/machine.ts`, `prove/evidence.ts`, `evidenceStore.ts`, `proofKey.ts`).
\* Models single-snapshot `ProofRequest` creation, caller option mutation between
\* effect creation and execution, version bumps, and live refutation precedence.

CONSTANTS None, XGe0

VARIABLES
  configFacts,
  evalVersion,
  pendingBuilt,
  pendingSubjectKey,
  pendingExecFacts,
  pendingVersion,
  cacheNone,
  cacheNoneVer,
  cacheXGe0,
  cacheXGe0Ver,
  servedUnsound,
  servedStale,
  answer

Init ==
  /\ answer = "NoAnswer"
  /\ configFacts = None
  /\ evalVersion = 1
  /\ pendingBuilt = FALSE
  /\ pendingSubjectKey = None
  /\ pendingExecFacts = None
  /\ pendingVersion = 1
  /\ cacheNone = "empty"
  /\ cacheNoneVer = 0
  /\ cacheXGe0 = "empty"
  /\ cacheXGe0Ver = 0
  /\ servedUnsound = FALSE
  /\ servedStale = FALSE

\* Build a deferred Prove.fn / Prove.machine effect by snapshotting options once.
BuildRequest ==
  /\ answer' = "NoAnswer"
  /\ ~pendingBuilt
  /\ pendingBuilt' = TRUE
  /\ pendingSubjectKey' = configFacts
  /\ pendingExecFacts' = configFacts
  /\ pendingVersion' = evalVersion
  /\ UNCHANGED <<configFacts, evalVersion, cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedUnsound, servedStale>>

\* Hostile or concurrent caller mutates the options object after effect creation.
CallerMutatesOptions ==
  /\ answer' = "NoAnswer"
  /\ \E next \in {None, XGe0} :
       /\ next # configFacts
       /\ configFacts' = next
  /\ UNCHANGED <<evalVersion, pendingBuilt, pendingSubjectKey, pendingExecFacts, pendingVersion, cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedUnsound, servedStale>>

\* Evaluator or prover version bumps (bounded to 2 for finite TLC exploration).
VersionBump ==
  /\ answer' = "NoAnswer"
  /\ evalVersion < 2
  /\ evalVersion' = evalVersion + 1
  /\ UNCHANGED <<configFacts, pendingBuilt, pendingSubjectKey, pendingExecFacts, pendingVersion, cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedUnsound, servedStale>>

\* Execute the pending effect against the store, keyed by (pendingSubjectKey, pendingVersion).
RunPending ==
  /\ pendingBuilt
  /\ pendingBuilt' = FALSE
  /\ LET cached == IF pendingSubjectKey = None THEN cacheNone ELSE cacheXGe0
         cachedVer == IF pendingSubjectKey = None THEN cacheNoneVer ELSE cacheXGe0Ver
         hit == (cached = "true") /\ (cachedVer = pendingVersion)
     IN IF hit
        THEN /\ answer' = "ProvedReused"
             /\ servedUnsound' = (servedUnsound \/ pendingSubjectKey = None)
             /\ servedStale' = (servedStale \/ (cachedVer # pendingVersion))
             /\ UNCHANGED <<cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver>>
        ELSE IF pendingExecFacts = XGe0
             THEN /\ answer' = "ProvedFresh"
                  /\ cacheNone' = IF pendingSubjectKey = None THEN "true" ELSE cacheNone
                  /\ cacheNoneVer' = IF pendingSubjectKey = None THEN pendingVersion ELSE cacheNoneVer
                  /\ cacheXGe0' = IF pendingSubjectKey = XGe0 THEN "true" ELSE cacheXGe0
                  /\ cacheXGe0Ver' = IF pendingSubjectKey = XGe0 THEN pendingVersion ELSE cacheXGe0Ver
                  /\ UNCHANGED <<servedUnsound, servedStale>>
             ELSE /\ answer' = "RefutedFresh"
                  /\ UNCHANGED <<cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedUnsound, servedStale>>
  /\ UNCHANGED <<configFacts, evalVersion, pendingSubjectKey, pendingExecFacts, pendingVersion>>

\* A live refutation (rule 46) always supersedes any cached True for the same key.
LiveRefutation ==
  /\ answer' = "NoAnswer"
  /\ cacheXGe0 = "true"
  /\ cacheXGe0' = "refuted"
  /\ cacheXGe0Ver' = evalVersion
  /\ UNCHANGED <<configFacts, evalVersion, pendingBuilt, pendingSubjectKey, pendingExecFacts, pendingVersion, cacheNone, cacheNoneVer, servedUnsound, servedStale>>

\* Subsequent unrestricted query checks whether cacheNone could ever serve True.
QueryUnrestricted ==
  /\ LET hit == cacheNone = "true" /\ cacheNoneVer = evalVersion
     IN /\ answer' = IF hit THEN "ProvedReused" ELSE "RefutedFresh"
        /\ servedUnsound' = (servedUnsound \/ hit)
  /\ UNCHANGED <<configFacts, evalVersion, pendingBuilt, pendingSubjectKey, pendingExecFacts, pendingVersion, cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedStale>>

Next ==
  \/ BuildRequest
  \/ CallerMutatesOptions
  \/ VersionBump
  \/ RunPending
  \/ LiveRefutation
  \/ QueryUnrestricted

NoPoisonedCache == cacheNone # "true"
NoUnsoundProof == ~servedUnsound
NoStaleVersionServed == ~servedStale
====
