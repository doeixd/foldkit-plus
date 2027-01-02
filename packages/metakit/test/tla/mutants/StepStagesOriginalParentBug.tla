---- MODULE StepStagesOriginalParentBug ----
EXTENDS Naturals

\* Planted-fault mutant of StepStages: symbolic model omits the MissingParent
\* check (`Unwritable`), reproducing a prover/mutant-goal stage mismatch.
\* Must violate `PrefixModelMatchesConcrete`.

VARIABLES
  inputOk,
  suppliedOk,
  stateOk,
  guardOk,
  parentPresent,
  writeEvalOk,
  postOk,
  concreteOutcome,
  symbolicOutcome,
  parentX, post, emitted

\* The fixture writes 10 % 2 to parent.x and posts 1. A refusal exposes
\* neither partial writes nor an emission.

Init ==
  /\ parentX = 1
  /\ post = 0
  /\ emitted = "none"
  /\ inputOk \in BOOLEAN
  /\ suppliedOk \in BOOLEAN
  /\ stateOk \in BOOLEAN
  /\ guardOk \in BOOLEAN
  /\ parentPresent \in BOOLEAN
  /\ writeEvalOk \in BOOLEAN
  /\ postOk \in BOOLEAN
  /\ concreteOutcome = "pending"
  /\ symbolicOutcome = "pending"

Step ==
  /\ concreteOutcome = "pending"
  /\ LET
       concrete ==
         IF ~inputOk THEN "Input"
         ELSE IF ~suppliedOk THEN "Supplied"
         ELSE IF ~stateOk THEN "State"
         ELSE IF ~guardOk THEN "Guard"
         ELSE IF ~writeEvalOk THEN "Evaluation"
         ELSE IF ~parentPresent THEN "Unwritable"
         ELSE IF ~postOk THEN "Invalid"
         ELSE "Commit"
       \* FAULT: omits MissingParent (`Unwritable`) check.
       admitted == inputOk /\ suppliedOk
       valid == admitted /\ stateOk
       enabled == valid /\ guardOk
       evaluated == enabled /\ writeEvalOk
       writable == evaluated
       \* The longest satisfied prefix determines which check is next.
       symbolic ==
         IF writable /\ postOk THEN "Commit"
         ELSE IF writable THEN "Invalid"
         ELSE IF evaluated THEN "Unwritable"
         ELSE IF enabled THEN "Evaluation"
         ELSE IF valid THEN "Guard"
         ELSE IF admitted THEN "State"
         ELSE IF inputOk THEN "Supplied"
         ELSE "Input"
     IN /\ concreteOutcome' = concrete
        /\ symbolicOutcome' = symbolic
        /\ parentX' = IF concrete = "Commit" THEN 10 % 2 ELSE parentX
        /\ post' = IF concrete = "Commit" THEN 1 ELSE post
        /\ emitted' = IF concrete = "Commit" THEN 1 ELSE emitted
  /\ UNCHANGED <<inputOk, suppliedOk, stateOk, guardOk, parentPresent, writeEvalOk, postOk>>

Next == Step

PrefixModelMatchesConcrete ==
  (concreteOutcome # "pending") => (symbolicOutcome = concreteOutcome)

StagePrecedenceSound ==
  (concreteOutcome # "pending") =>
    /\ (~inputOk => concreteOutcome = "Input")
    /\ ((inputOk /\ ~suppliedOk) => concreteOutcome = "Supplied")
    /\ ((inputOk /\ suppliedOk /\ ~stateOk) => concreteOutcome = "State")
    /\ ((inputOk /\ suppliedOk /\ stateOk /\ ~guardOk) => concreteOutcome = "Guard")
    /\ ((inputOk /\ suppliedOk /\ stateOk /\ guardOk /\ ~writeEvalOk) => concreteOutcome = "Evaluation")
    /\ ((inputOk /\ suppliedOk /\ stateOk /\ guardOk /\ writeEvalOk /\ ~parentPresent) => concreteOutcome = "Unwritable")
    /\ ((inputOk /\ suppliedOk /\ stateOk /\ guardOk /\ writeEvalOk /\ parentPresent /\ ~postOk) => concreteOutcome = "Invalid")
====
