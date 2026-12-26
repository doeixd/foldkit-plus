---- MODULE EvidenceCacheStaleKey ----
EXTENDS Naturals

\* Planted-fault mutant of EvidenceCache: RunPending reads live `configFacts`
\* instead of snapshotted `pendingExecFacts`, reproducing Prove.fn H2.
\* Must violate the manifest-designated invariant `NoPoisonedCache`.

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

BuildRequest ==
  /\ answer' = "NoAnswer"
  /\ ~pendingBuilt
  /\ pendingBuilt' = TRUE
  /\ pendingSubjectKey' = configFacts
  /\ pendingExecFacts' = configFacts
  /\ pendingVersion' = evalVersion
  /\ UNCHANGED <<configFacts, evalVersion, cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedUnsound, servedStale>>

CallerMutatesOptions ==
  /\ answer' = "NoAnswer"
  /\ \E next \in {None, XGe0} :
       /\ next # configFacts
       /\ configFacts' = next
  /\ UNCHANGED <<evalVersion, pendingBuilt, pendingSubjectKey, pendingExecFacts, pendingVersion, cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedUnsound, servedStale>>

VersionBump ==
  /\ answer' = "NoAnswer"
  /\ evalVersion < 2
  /\ evalVersion' = evalVersion + 1
  /\ UNCHANGED <<configFacts, pendingBuilt, pendingSubjectKey, pendingExecFacts, pendingVersion, cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedUnsound, servedStale>>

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
        \* FAULT: reads live `configFacts` instead of snapshotted `pendingExecFacts`.
        ELSE IF configFacts = XGe0
             THEN /\ answer' = "ProvedFresh"
                  /\ cacheNone' = IF pendingSubjectKey = None THEN "true" ELSE cacheNone
                  /\ cacheNoneVer' = IF pendingSubjectKey = None THEN pendingVersion ELSE cacheNoneVer
                  /\ cacheXGe0' = IF pendingSubjectKey = XGe0 THEN "true" ELSE cacheXGe0
                  /\ cacheXGe0Ver' = IF pendingSubjectKey = XGe0 THEN pendingVersion ELSE cacheXGe0Ver
                  /\ UNCHANGED <<servedUnsound, servedStale>>
             ELSE /\ answer' = "RefutedFresh"
                  /\ UNCHANGED <<cacheNone, cacheNoneVer, cacheXGe0, cacheXGe0Ver, servedUnsound, servedStale>>
  /\ UNCHANGED <<configFacts, evalVersion, pendingSubjectKey, pendingExecFacts, pendingVersion>>

LiveRefutation ==
  /\ answer' = "NoAnswer"
  /\ cacheXGe0 = "true"
  /\ cacheXGe0' = "refuted"
  /\ cacheXGe0Ver' = evalVersion
  /\ UNCHANGED <<configFacts, evalVersion, pendingBuilt, pendingSubjectKey, pendingExecFacts, pendingVersion, cacheNone, cacheNoneVer, servedUnsound, servedStale>>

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
