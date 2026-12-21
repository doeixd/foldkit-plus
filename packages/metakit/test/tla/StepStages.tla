---- MODULE StepStages ----
EXTENDS Naturals

\* Bounded model of MetaKit's step stage ordering (`semantics.md` §6,
\* `transitionStep.ts`, `writeStepOrder.ts`).
\* Verifies exhaustive stage-refusal precedence across all 8 outcome classes:
\*   Input -> Supplied -> State -> Guard -> Evaluation -> Unwritable -> Invalid -> Commit

VARIABLES
  inputOk,
  suppliedOk,
  stateOk,
  guardOk,
  parentPresent,
  writeEvalOk,
  postOk,
  concreteOutcome,
  symbolicOutcome

Init ==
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
       symbolic ==
         IF ~inputOk THEN "Input"
         ELSE IF ~suppliedOk THEN "Supplied"
         ELSE IF ~stateOk THEN "State"
         ELSE IF ~guardOk THEN "Guard"
         ELSE IF ~writeEvalOk THEN "Evaluation"
         ELSE IF ~parentPresent THEN "Unwritable"
         ELSE IF ~postOk THEN "Invalid"
         ELSE "Commit"
     IN /\ concreteOutcome' = concrete
        /\ symbolicOutcome' = symbolic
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
