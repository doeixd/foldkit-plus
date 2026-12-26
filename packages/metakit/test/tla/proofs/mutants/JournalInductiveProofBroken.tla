---- MODULE JournalInductiveProofBroken ----
EXTENDS Naturals, TLAPS

\* Planted-fault proof mutant: a compaction does not ask whether the segments
\* agree, so `<2>7` MUST fail.

VARIABLES
  log,
  known,
  remembered,
  version,
  held,
  agrees,
  movedCommit,
  droppedBad

vars == <<log, known, remembered, version, held, agrees, movedCommit, droppedBad>>

Init ==
  /\ log = 0
  /\ known = FALSE
  /\ remembered = 0
  /\ version = 0
  /\ held = 0
  /\ agrees = TRUE
  /\ movedCommit = FALSE
  /\ droppedBad = FALSE

Append ==
  /\ log' = log + 1
  /\ known' = TRUE
  /\ remembered' = log + 1
  /\ version' = version + 1
  /\ UNCHANGED <<held, agrees, movedCommit, droppedBad>>

\* The first use of a segment nothing is known of folds it.
Fold ==
  /\ known = FALSE
  /\ known' = TRUE
  /\ remembered' = log
  /\ UNCHANGED <<log, version, held, agrees, movedCommit, droppedBad>>

Restart ==
  /\ known' = FALSE
  /\ UNCHANGED <<log, remembered, version, held, agrees, movedCommit, droppedBad>>

\* Another segment is another object, of which nothing is known.
Replace ==
  /\ \E n \in Nat : log' = n
  /\ known' = FALSE
  /\ agrees' \in BOOLEAN
  /\ UNCHANGED <<remembered, version, held, movedCommit, droppedBad>>

Hold ==
  /\ held' = version
  /\ UNCHANGED <<log, known, remembered, version, agrees, movedCommit, droppedBad>>

AppendHeld ==
  /\ held = version
  /\ log' = log + 1
  /\ known' = TRUE
  /\ remembered' = log + 1
  /\ version' = version + 1
  /\ movedCommit' = (movedCommit \/ held # version)
  /\ UNCHANGED <<held, agrees, droppedBad>>

\* FAULT: omits `agrees = TRUE`.
Compact ==
  /\ version' = version + 1
  /\ droppedBad' = (droppedBad \/ agrees = FALSE)
  /\ UNCHANGED <<log, known, remembered, held, agrees, movedCommit>>

Next ==
  \/ Append
  \/ Fold
  \/ Restart
  \/ Replace
  \/ Hold
  \/ AppendHeld
  \/ Compact

Spec == Init /\ [][Next]_vars

InductiveInv ==
  /\ log \in Nat
  /\ known \in BOOLEAN
  /\ remembered \in Nat
  /\ version \in Nat
  /\ held \in Nat
  /\ agrees \in BOOLEAN
  /\ (known = TRUE) => (remembered = log)
  /\ movedCommit = FALSE
  /\ droppedBad = FALSE

JournalSound ==
  /\ (known = TRUE) => (remembered = log)
  /\ movedCommit = FALSE
  /\ droppedBad = FALSE

THEOREM Spec => []JournalSound
<1>1. Init => InductiveInv
  BY DEF Init, InductiveInv
<1>2. InductiveInv /\ [Next]_vars => InductiveInv'
  <2>1. CASE Append
    BY <2>1 DEF Append, InductiveInv
  <2>2. CASE Fold
    BY <2>2 DEF Fold, InductiveInv
  <2>3. CASE Restart
    BY <2>3 DEF Restart, InductiveInv
  <2>4. CASE Replace
    BY <2>4 DEF Replace, InductiveInv
  <2>5. CASE Hold
    BY <2>5 DEF Hold, InductiveInv
  <2>6. CASE AppendHeld
    BY <2>6 DEF AppendHeld, InductiveInv
  <2>7. CASE Compact
    BY <2>7 DEF Compact, InductiveInv
  <2>8. CASE UNCHANGED vars
    BY <2>8 DEF vars, InductiveInv
  <2>9. QED
    BY <2>1, <2>2, <2>3, <2>4, <2>5, <2>6, <2>7, <2>8 DEF Next
<1>3. InductiveInv => JournalSound
  BY DEF InductiveInv, JournalSound
<1>4. QED
  BY <1>1, <1>2, <1>3, PTL DEF Spec
====
