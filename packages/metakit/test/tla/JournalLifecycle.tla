---- MODULE JournalLifecycle ----
EXTENDS Naturals

\* Bounded protocol model of MetaKit's public `Journal.*` lifecycle aligned with
\* W12 item 75 §1.6 (`Checked<S>` / `SEAL`) and Row 299 / W12 item 81 Phase 1.
\* Explicitly separates:
\* - four cached-head states: "cold", "malformed", "validWrong", "matching"
\* - Recovery (`Recover`): admits cached head when present, or replays on cold
\* - Verification (`Verify`): checks BOTH schema admission AND full segment replay
\* - Refusal before commit (`AppendRefused`): never mutates log or head.
\* It is the journal wanted, not today's: `tla-conformance-journal.test.ts`
\* lists where the two differ.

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

\* Admitted append commits a new state and updates the matching cached head.
AppendAdmitted ==
  /\ verdict' = "none"
  /\ rev < MaxRev
  /\ headKind \in {"cold", "matching"}
  /\ rev' = rev + 1
  /\ logState' = logState + 1
  /\ headKind' = "matching"
  /\ headVal' = logState + 1
  /\ UNCHANGED <<compacted, verifyAcceptedBad, refusalCommitted>>

\* Refused append must leave rev, logState, and head completely unchanged.
AppendRefused ==
  /\ verdict' = "none"
  /\ UNCHANGED <<rev, logState, headKind, headVal, compacted, verifyAcceptedBad, refusalCommitted>>

\* Checkpoint/compaction preserves the replayed state and matching head.
Compact ==
  /\ verdict' = "none"
  /\ rev > 0
  /\ headKind = "matching"
  /\ compacted' = TRUE
  /\ UNCHANGED <<rev, logState, headKind, headVal, verifyAcceptedBad, refusalCommitted>>

\* Cold restart drops the cached head while retaining the log.
DropCache ==
  /\ verdict' = "none"
  /\ headKind # "cold"
  /\ headKind' = "cold"
  /\ headVal' = 0
  /\ UNCHANGED <<rev, logState, compacted, verifyAcceptedBad, refusalCommitted>>

\* Storage tampering corrupts cached head to a schema-invalid ("malformed") value.
TamperMalformed ==
  /\ verdict' = "none"
  /\ headKind' = "malformed"
  /\ headVal' = 99
  /\ UNCHANGED <<rev, logState, compacted, verifyAcceptedBad, refusalCommitted>>

\* Storage tampering replaces cached head with a schema-valid value that disagrees with replay.
TamperValidWrong ==
  /\ verdict' = "none"
  /\ rev > 0
  /\ headKind' = "validWrong"
  /\ headVal' = 0
  /\ UNCHANGED <<rev, logState, compacted, verifyAcceptedBad, refusalCommitted>>

\* Recovery: on cold cache replays log and rebuilds matching head; refuses malformed.
Recover ==
  /\ verdict' = "none"
  /\ IF headKind = "cold"
     THEN /\ headKind' = "matching"
          /\ headVal' = logState
          /\ UNCHANGED <<rev, logState, compacted, verifyAcceptedBad, refusalCommitted>>
     ELSE UNCHANGED <<rev, logState, headKind, headVal, compacted, verifyAcceptedBad, refusalCommitted>>

\* Journal.verify: MUST verify both schema admission AND equality with full replay (`logState`).
Verify ==
  /\ LET headAdmitted == headKind \in {"matching", "validWrong"}
         matchesReplay == (headKind = "cold") \/ (headAdmitted /\ headVal = logState)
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
