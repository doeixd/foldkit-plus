---- MODULE JournalLifecycle ----
EXTENDS Integers, Sequences

\* Bounded protocol model of MetaKit's public `Journal.*` lifecycle (row 301):
\* a journal's state is what its log gives, so a store holds a log and no state.
\*
\* A log is a sequence of segments. A segment holds the count it starts from and
\* what its last entry wrote; an entry adds one. `link` says whether a segment
\* names the segment now before it. `honest` is the start the segment was made
\* with, and `shownByPrev` and `shownByNext` say which neighbour shows that it
\* was replaced: no operation reads the three, and the invariants do.
\*
\* The environment can put another segment in one's place, once. A second server
\* can hold a snapshot while the first one commits. A process can restart, which
\* forgets the state it remembered for the last segment.
\*
\* Not modelled: installs, secrets, retained refused entries, a snapshot held
\* across the tampering.

CONSTANTS MaxRev, MaxSegs

Nil == -7
Invalid == -1
Wrong == 9

VARIABLES
  segs,        \* the retained segments
  rev,         \* the head revision
  floor,       \* the earliest revision retained
  remembered,  \* the state a process remembers for the last segment, or Nil
  held,        \* the second server's snapshot: "none", "current" or "moved"
  tampered,    \* whether the environment has acted
  said,        \* whether the last operation did or found what it was asked: "yes" or "no"
  droppedBad,  \* a compaction dropped a segment the kept log does not follow from
  crossedUnasked, \* a compaction dropped what came before a migration, unasked
  movedCommit  \* a commit went through against a version that had moved

Seg(kind, start, link) ==
  [kind |-> kind, start |-> start, honest |-> start, len |-> 0, last |-> start, link |-> link,
   shownByPrev |-> FALSE, shownByNext |-> FALSE]

Init ==
  /\ segs = <<Seg("Initial", 0, TRUE)>>
  /\ rev = 0
  /\ floor = 0
  /\ remembered = 0
  /\ held = "none"
  /\ tampered = FALSE
  /\ said = "yes"
  /\ droppedBad = FALSE
  /\ crossedUnasked = FALSE
  /\ movedCommit = FALSE

Last == Len(segs)

\* What a segment's start and writes give; Invalid where its start is refused.
Fold(seg) ==
  IF seg.start = Invalid THEN Invalid
  ELSE IF seg.len = 0 THEN seg.start ELSE seg.last

HeadState == Fold(segs[Last])

Moved == IF held = "none" THEN "none" ELSE "moved"

UnchangedFlags == UNCHANGED <<tampered, droppedBad, crossedUnasked, movedCommit>>

log == <<segs, rev, floor, remembered, held, tampered, droppedBad, crossedUnasked, movedCommit>>

Refuse ==
  /\ said' = "no"
  /\ UNCHANGED log

Extended ==
  [segs EXCEPT ![Last] = [@ EXCEPT !.len = @ + 1, !.last = HeadState + 1]]

\* An admitted step extends the last segment, from the state its log gives.
AppendAdmitted ==
  IF HeadState = Invalid THEN Refuse
  ELSE /\ rev < MaxRev
       /\ segs' = Extended
       /\ rev' = rev + 1
       /\ remembered' = HeadState + 1
       /\ held' = Moved
       /\ said' = "yes"
       /\ UNCHANGED floor
       /\ UnchangedFlags

\* A refused step commits nothing (`keepRefused: false`).
AppendRefused ==
  /\ said' = "no"
  /\ UNCHANGED log

Checkpoint ==
  IF HeadState = Invalid THEN Refuse
  ELSE /\ Last < MaxSegs
       /\ segs' = Append(segs, Seg("Checkpoint", HeadState, TRUE))
       /\ remembered' = HeadState
       /\ held' = Moved
       /\ said' = "yes"
       /\ UNCHANGED <<rev, floor>>
       /\ UnchangedFlags

\* A migration is a revision of its own; this one gives the state it was given.
Migrate ==
  IF HeadState = Invalid THEN Refuse
  ELSE /\ Last < MaxSegs
       /\ rev < MaxRev
       /\ segs' = Append(segs, Seg("Migration", HeadState, TRUE))
       /\ rev' = rev + 1
       /\ remembered' = HeadState
       /\ held' = Moved
       /\ said' = "yes"
       /\ UNCHANGED floor
       /\ UnchangedFlags

Migrations == {i \in 2..Last : segs[i].kind = "Migration"}

\* The first segment kept: the last one, or the one before the first migration not accepted.
Kept(accepted) ==
  LET barred == Migrations \ accepted
  IN IF barred = {} THEN Last
     ELSE (CHOOSE i \in barred : \A j \in barred : i <= j) - 1

\* Whether each segment before `kept` gives a state the one after it follows from.
Agrees(kept) ==
  \A i \in 1..(kept - 1) :
    /\ Fold(segs[i]) # Invalid
    /\ segs[i + 1].link
    /\ IF segs[i + 1].kind = "Migration" THEN segs[i + 1].start # Invalid
       ELSE segs[i + 1].start = Fold(segs[i])

RevAt(i) == \* the revision segment `i` starts at, counted back from the head
  LET one == IF i < 2 /\ Last > 1 THEN segs[1].len + (IF segs[2].kind = "Migration" THEN 1 ELSE 0) ELSE 0
      two == IF i < 3 /\ Last > 2 THEN segs[2].len + (IF segs[3].kind = "Migration" THEN 1 ELSE 0) ELSE 0
  IN rev - segs[Last].len - one - two

\* A compaction says "no" where what it would drop does not agree with what it keeps.
DropSays(kept) == IF Agrees(kept) THEN "yes" ELSE "no"

\* What the environment left showing, asked without `Agrees`: a segment replaced
\* among those dropped, or the first one kept, where only one dropped shows it.
Shows(kept) ==
  \/ \E i \in 1..(kept - 1) : segs[i].shownByPrev \/ segs[i].shownByNext
  \/ segs[kept].shownByPrev

Drop(kept, accepted) ==
  IF kept = 1 \/ ~Agrees(kept) THEN UNCHANGED log
  ELSE /\ segs' = SubSeq(segs, kept, Last)
       /\ floor' = RevAt(kept)
       /\ held' = Moved
       /\ droppedBad' = (droppedBad \/ Shows(kept))
       /\ crossedUnasked' =
            (crossedUnasked \/ \E i \in Migrations : i <= kept /\ i \notin accepted)
       /\ UNCHANGED <<rev, remembered, tampered, movedCommit>>

Compact ==
  /\ said' = DropSays(Kept({}))
  /\ Drop(Kept({}), {})

CompactAccepting ==
  /\ said' = DropSays(Kept(Migrations))
  /\ Drop(Kept(Migrations), Migrations)

\* The caller names the later of two migrations and not the earlier.
LaterMigration == {i \in Migrations : \E j \in Migrations : j < i}

CompactAcceptingLater ==
  /\ LaterMigration # {}
  /\ said' = DropSays(Kept(LaterMigration))
  /\ Drop(Kept(LaterMigration), LaterMigration)

\* The last segment is another object after a restart, so nothing is known of it.
Restart ==
  /\ remembered # Nil
  /\ remembered' = Nil
  /\ said' = "yes"
  /\ UNCHANGED <<segs, rev, floor, held, tampered, droppedBad, crossedUnasked, movedCommit>>

\* The second server reads; what it does with it comes later.
Hold ==
  /\ held = "none"
  /\ ~tampered
  /\ held' = "current"
  /\ said' = "yes"
  /\ UNCHANGED <<segs, rev, floor, remembered, tampered, droppedBad, crossedUnasked, movedCommit>>

\* The second server appends from the snapshot it held.
AppendHeld ==
  /\ held # "none"
  /\ held' = "none"
  /\ IF held = "moved"
     THEN /\ said' = "no"
          /\ UNCHANGED <<segs, rev, floor, remembered, tampered, droppedBad, crossedUnasked, movedCommit>>
     ELSE /\ rev < MaxRev
          /\ segs' = Extended
          /\ rev' = rev + 1
          /\ remembered' = HeadState + 1
          /\ said' = "yes"
          /\ movedCommit' = (movedCommit \/ held = "moved")
          /\ UNCHANGED <<floor, tampered, droppedBad, crossedUnasked>>

\* Another segment in the place of segment `i`: the one after it names the old one.
Tamper(i, value) ==
  /\ segs' = [j \in 1..Last |->
       IF j = i
       THEN [segs[j] EXCEPT !.start = value,
               !.shownByPrev = i > 1 /\ (@ \/ segs[j].kind # "Migration" \/ value = Invalid),
               !.shownByNext = i < Last]
       ELSE IF j = i + 1 THEN [segs[j] EXCEPT !.link = FALSE]
       ELSE segs[j]]
  /\ remembered' = IF i = Last THEN Nil ELSE remembered
  /\ tampered' = TRUE
  /\ UNCHANGED <<rev, floor, held, droppedBad, crossedUnasked, movedCommit>>

TamperFirstWrong ==
  /\ ~tampered /\ held = "none" /\ Last >= 1
  /\ said' = "yes"
  /\ Tamper(1, Wrong)

TamperFirstInvalid ==
  /\ ~tampered /\ held = "none" /\ Last >= 1
  /\ said' = "yes"
  /\ Tamper(1, Invalid)

TamperSecondWrong ==
  /\ ~tampered /\ held = "none" /\ Last >= 2
  /\ said' = "yes"
  /\ Tamper(2, Wrong)

TamperSecondInvalid ==
  /\ ~tampered /\ held = "none" /\ Last >= 2
  /\ said' = "yes"
  /\ Tamper(2, Invalid)

\* Every command run again from the state before it, every start compared with
\* what came before it. A migration's start is the log's own word: no pass.
Accepted ==
  /\ \A i \in 1..Last :
       /\ segs[i].start # Invalid
       /\ segs[i].len > 0 => segs[i].last = segs[i].start + segs[i].len
       /\ segs[i].kind # "Migration"
  /\ Agrees(Last)

Verify ==
  /\ said' = IF Accepted THEN "yes" ELSE "no"
  /\ UNCHANGED log

Next ==
  \/ AppendAdmitted
  \/ AppendRefused
  \/ Checkpoint
  \/ Migrate
  \/ Compact
  \/ CompactAccepting
  \/ CompactAcceptingLater
  \/ Restart
  \/ Hold
  \/ AppendHeld
  \/ TamperFirstWrong
  \/ TamperFirstInvalid
  \/ TamperSecondWrong
  \/ TamperSecondInvalid
  \/ Verify

\* No commit drops evidence that disagrees with the log it keeps.
NothingBadIsDropped == ~droppedBad
MigrationsAreCrossedOnlyWhenAsked == ~crossedUnasked
NoCommitAgainstAMovedVersion == ~movedCommit
\* What a process remembers for the last segment is what the segment gives.
RememberedIsTheFold == remembered # Nil => remembered = HeadState
\* Only the first retained start is taken at its word.
VerifyBelievesOnlyTheFirstStart ==
  Accepted => \A i \in 2..Last : segs[i].start = segs[i].honest
====
