---- MODULE EvidenceCacheProof ----
EXTENDS Naturals, TLAPS

\* Unbounded deductive proof over `evalVersion \in Nat` that single-snapshot
\* ProofRequest construction preserves `NoPoisonedCache` and `NoUnsoundProof`
\* across arbitrary option mutations, version increments, and executions.

VARIABLES
  configFacts,
  evalVersion,
  pendingBuilt,
  pendingSubjectKey,
  pendingExecFacts,
  cacheNone,
  servedUnsound

vars == <<configFacts, evalVersion, pendingBuilt, pendingSubjectKey, pendingExecFacts, cacheNone, servedUnsound>>

Facts == {0, 1}

Init ==
  /\ configFacts = 0
  /\ evalVersion = 1
  /\ pendingBuilt = FALSE
  /\ pendingSubjectKey = 0
  /\ pendingExecFacts = 0
  /\ cacheNone = 0
  /\ servedUnsound = FALSE

BuildRequest ==
  /\ ~pendingBuilt
  /\ pendingBuilt' = TRUE
  /\ pendingSubjectKey' = configFacts
  /\ pendingExecFacts' = configFacts
  /\ UNCHANGED <<configFacts, evalVersion, cacheNone, servedUnsound>>

CallerMutatesOptions ==
  /\ \E next \in Facts : configFacts' = next
  /\ UNCHANGED <<evalVersion, pendingBuilt, pendingSubjectKey, pendingExecFacts, cacheNone, servedUnsound>>

VersionBump ==
  /\ evalVersion' = evalVersion + 1
  /\ UNCHANGED <<configFacts, pendingBuilt, pendingSubjectKey, pendingExecFacts, cacheNone, servedUnsound>>

RunPending ==
  /\ pendingBuilt
  /\ pendingBuilt' = FALSE
  /\ IF pendingExecFacts = 1 /\ pendingSubjectKey = 0
     THEN /\ cacheNone' = 1
          /\ UNCHANGED servedUnsound
     ELSE IF cacheNone = 1 /\ pendingSubjectKey = 0
          THEN /\ servedUnsound' = TRUE
               /\ UNCHANGED cacheNone
          ELSE UNCHANGED <<cacheNone, servedUnsound>>
  /\ UNCHANGED <<configFacts, evalVersion, pendingSubjectKey, pendingExecFacts>>

Next ==
  \/ BuildRequest
  \/ CallerMutatesOptions
  \/ VersionBump
  \/ RunPending

Spec == Init /\ [][Next]_vars

InductiveInv ==
  /\ configFacts \in Facts
  /\ evalVersion \in Nat
  /\ pendingBuilt \in BOOLEAN
  /\ pendingSubjectKey \in Facts
  /\ pendingExecFacts \in Facts
  /\ pendingSubjectKey = pendingExecFacts
  /\ cacheNone = 0
  /\ servedUnsound = FALSE

Safety == cacheNone = 0 /\ ~servedUnsound

THEOREM Spec => []Safety
<1>1. Init => InductiveInv
  BY DEF Init, InductiveInv, Facts
<1>2. InductiveInv /\ [Next]_vars => InductiveInv'
  <2>1. CASE BuildRequest
    BY <2>1 DEF BuildRequest, InductiveInv, Facts
  <2>2. CASE CallerMutatesOptions
    BY <2>2 DEF CallerMutatesOptions, InductiveInv, Facts
  <2>3. CASE VersionBump
    BY <2>3 DEF VersionBump, InductiveInv, Facts
  <2>4. CASE RunPending
    BY <2>4 DEF RunPending, InductiveInv, Facts
  <2>5. CASE UNCHANGED vars
    BY <2>5 DEF vars, InductiveInv
  <2>6. QED
    BY <2>1, <2>2, <2>3, <2>4, <2>5 DEF Next
<1>3. InductiveInv => Safety
  BY DEF InductiveInv, Safety
<1>4. QED
  BY <1>1, <1>2, <1>3, PTL DEF Spec
====
