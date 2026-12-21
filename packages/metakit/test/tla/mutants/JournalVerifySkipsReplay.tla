---- MODULE JournalVerifySkipsReplay ----
EXTENDS Naturals

\* Planted-fault mutant of JournalLifecycle: Verify trusts any schema-admitted
\* cached head ("validWrong") without checking replay equality against `logState`.
\* Must violate the manifest-designated invariant `VerifyRejectsWrongOrMalformedHead`.

CONSTANTS MaxRev

VARIABLES
  rev,
  logState,
  headKind,
  headVal,
  compacted,
  verifyAcceptedBad,
  refusalCommitted,
  verdict

Init ==
  /\ rev = 0
  /\ logState = 0
  /\ headKind = "cold"
  /\ headVal = 0
  /\ compacted = FALSE
  /\ verifyAcceptedBad = FALSE
  /\ refusalCommitted = FALSE
  /\ verdict = "none"

AppendAdmitted ==
  /\ verdict' = "none"
  /\ rev < MaxRev
  /\ headKind \in {"cold", "matching"}
  /\ rev' = rev + 1
  /\ logState' = logState + 1
  /\ headKind' = "matching"
  /\ headVal' = logState + 1
  /\ UNCHANGED <<compacted, verifyAcceptedBad, refusalCommitted>>

AppendRefused ==
  /\ verdict' = "none"
  /\ UNCHANGED <<rev, logState, headKind, headVal, compacted, verifyAcceptedBad, refusalCommitted>>

Compact ==
  /\ verdict' = "none"
  /\ rev > 0
  /\ headKind = "matching"
  /\ compacted' = TRUE
  /\ UNCHANGED <<rev, logState, headKind, headVal, verifyAcceptedBad, refusalCommitted>>

DropCache ==
  /\ verdict' = "none"
  /\ headKind # "cold"
  /\ headKind' = "cold"
  /\ headVal' = 0
  /\ UNCHANGED <<rev, logState, compacted, verifyAcceptedBad, refusalCommitted>>

TamperMalformed ==
  /\ verdict' = "none"
  /\ headKind' = "malformed"
  /\ headVal' = 99
  /\ UNCHANGED <<rev, logState, compacted, verifyAcceptedBad, refusalCommitted>>

TamperValidWrong ==
  /\ verdict' = "none"
  /\ rev > 0
  /\ headKind' = "validWrong"
  /\ headVal' = 0
  /\ UNCHANGED <<rev, logState, compacted, verifyAcceptedBad, refusalCommitted>>

Recover ==
  /\ verdict' = "none"
  /\ IF headKind = "cold"
     THEN /\ headKind' = "matching"
          /\ headVal' = logState
          /\ UNCHANGED <<rev, logState, compacted, verifyAcceptedBad, refusalCommitted>>
     ELSE UNCHANGED <<rev, logState, headKind, headVal, compacted, verifyAcceptedBad, refusalCommitted>>

Verify ==
  \* FAULT: trusts schema admission without checking replay equality `headVal = logState`.
  /\ LET headAdmitted == headKind \in {"matching", "validWrong"}
         matchesReplay == (headKind = "cold") \/ headAdmitted
     IN /\ verdict' = IF matchesReplay THEN "accept" ELSE "reject"
        /\ IF matchesReplay
           THEN verifyAcceptedBad' = (verifyAcceptedBad \/ headKind \in {"malformed", "validWrong"})
           ELSE UNCHANGED verifyAcceptedBad
  /\ UNCHANGED <<rev, logState, headKind, headVal, compacted, refusalCommitted>>

Next ==
  \/ AppendAdmitted
  \/ AppendRefused
  \/ Compact
  \/ DropCache
  \/ TamperMalformed
  \/ TamperValidWrong
  \/ Recover
  \/ Verify

VerifyRejectsWrongOrMalformedHead == ~verifyAcceptedBad
RefusalNeverCommits == ~refusalCommitted
MatchingHeadEqualsLog == (headKind = "matching") => (headVal = logState)
====
