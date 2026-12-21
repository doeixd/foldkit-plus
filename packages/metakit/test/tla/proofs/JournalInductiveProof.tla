---- MODULE JournalInductiveProof ----
EXTENDS Naturals, TLAPS

\* Unbounded deductive proof over `rev \in Nat` separating Journal.verify
\* (admission + replay equality) from recovery across all four head kinds:
\* 0 = cold, 1 = matching, 2 = validWrong, 3 = malformed.

VARIABLES
  rev,
  logState,
  headKind,
  headVal,
  verifyAcceptedBad

vars == <<rev, logState, headKind, headVal, verifyAcceptedBad>>

Init ==
  /\ rev = 0
  /\ logState = 0
  /\ headKind = 0
  /\ headVal = 0
  /\ verifyAcceptedBad = FALSE

AppendAdmitted ==
  /\ headKind \in {0, 1}
  /\ rev' = rev + 1
  /\ logState' = logState + 1
  /\ headKind' = 1
  /\ headVal' = logState + 1
  /\ UNCHANGED verifyAcceptedBad

DropCache ==
  /\ headKind' = 0
  /\ headVal' = 0
  /\ UNCHANGED <<rev, logState, verifyAcceptedBad>>

TamperMalformed ==
  /\ headKind' = 3
  /\ headVal' = logState + 1
  /\ UNCHANGED <<rev, logState, verifyAcceptedBad>>

TamperValidWrong ==
  /\ headKind' = 2
  /\ headVal' = logState + 1
  /\ UNCHANGED <<rev, logState, verifyAcceptedBad>>

Recover ==
  /\ headKind = 0
  /\ headKind' = 1
  /\ headVal' = logState
  /\ UNCHANGED <<rev, logState, verifyAcceptedBad>>

Verify ==
  /\ IF headKind = 0 \/ (headKind \in {1, 2} /\ headVal = logState)
     THEN verifyAcceptedBad' = (verifyAcceptedBad \/ headKind \in {2, 3})
     ELSE UNCHANGED verifyAcceptedBad
  /\ UNCHANGED <<rev, logState, headKind, headVal>>

Next ==
  \/ AppendAdmitted
  \/ DropCache
  \/ TamperMalformed
  \/ TamperValidWrong
  \/ Recover
  \/ Verify

Spec == Init /\ [][Next]_vars

InductiveInv ==
  /\ rev \in Nat
  /\ logState \in Nat
  /\ headKind \in {0, 1, 2, 3}
  /\ headVal \in Nat
  /\ (headKind = 1) => (headVal = logState)
  /\ (headKind = 2) => (headVal # logState)
  /\ verifyAcceptedBad = FALSE

VerifySound == ~verifyAcceptedBad

THEOREM Spec => []VerifySound
<1>1. Init => InductiveInv
  BY DEF Init, InductiveInv
<1>2. InductiveInv /\ [Next]_vars => InductiveInv'
  <2>1. CASE AppendAdmitted
    BY <2>1 DEF AppendAdmitted, InductiveInv
  <2>2. CASE DropCache
    BY <2>2 DEF DropCache, InductiveInv
  <2>3. CASE TamperMalformed
    BY <2>3 DEF TamperMalformed, InductiveInv
  <2>4. CASE TamperValidWrong
    BY <2>4 DEF TamperValidWrong, InductiveInv
  <2>5. CASE Recover
    BY <2>5 DEF Recover, InductiveInv
  <2>6. CASE Verify
    BY <2>6 DEF Verify, InductiveInv
  <2>7. CASE UNCHANGED vars
    BY <2>7 DEF vars, InductiveInv
  <2>8. QED
    BY <2>1, <2>2, <2>3, <2>4, <2>5, <2>6, <2>7 DEF Next
<1>3. InductiveInv => VerifySound
  BY DEF InductiveInv, VerifySound
<1>4. QED
  BY <1>1, <1>2, <1>3, PTL DEF Spec
====
