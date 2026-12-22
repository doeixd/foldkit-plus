# The 36 findings of the journal's code reviews, by class

Row 301, #928 and #930. Four Codex reviews of the code rejected it: 10, 9, 8 and 9 findings, all accepted and fixed. The last nine fixes have not been reviewed again. The reports are `code-review-journal-head-1` to `-4-codex-2026-12-21.md`; `r2-3` is the third finding of the second, and each report gives the severity and the evidence of its own.

What a fix did to its class is one of three things, strongest first: **construction** (the fault cannot be written), **one answer** (every reader asks the same function), **a guard** (a test that fails on every instance it can enumerate).

| Class | Findings | How many | What holds it |
| --- | --- | --- | --- |
| 1. A value of the caller's or the store's is read twice, or used before it was checked | r1-3, r1-4, r1-5, r2-3, r2-4, r2-6, r2-8, r2-9, r3-4, r3-5, r3-6, r3-8, r4-4, r4-5, r4-6 | 15 | a guard |
| 2. Something is written that the reader refuses | r1-7, r2-5, r3-1, r3-7 | 4 | construction |
| 3. Code of the caller's is given a value the log or the answer is made from | r1-1, r2-7, r3-3 | 3 | one answer |
| 4. Two recorded values are compared by a rule of the journal's own | r3-2, r4-2 | 2 | one answer |
| 5. What ran is not wholly identified | r1-2, r1-8, r2-1, r2-2, r4-1 | 5 | one answer |
| 6. A name from a text is looked up as if it were the program's own | r4-3 | 1 | a guard |
| 7. A count goes past what a number holds | r1-6, r4-7 | 2 | construction |
| 8. A model or a test shows less than it says | r1-9, r1-10, r4-8, r4-9 | 4 | a guard |

## 1. Read twice, or used before it was checked

The reviews' fixes were by instance. TypeScript cannot forbid a second read of a property, so construction is not to be had, and a copy of every argument at the door is not one function: a store, a machine and a runner are called and cannot be copied. `test/journal-ingress.test.ts` is typed by the functions `Journal` exports, so a new one without a case does not compile. Its records count each read of each field, and a secret is put in the place of each field in turn and looked for in every error, answer and log. It found seven that four reviews had not. Three were read twice: `migrations[0]` and `options.supplied` in `replayAcross`, and `options.budget` in `verify`. Four came back in an error or a report: the arm of a pending command and of one being migrated, the fidelity of a runner, and the path of an installed write.

What it cannot see: a field its records do not hold; a function's own answer changing between calls; and a field checked by its property descriptor and then used by reading it, which differ only for a `Proxy` (the list of accepted migrations has a case of its own for that).

## 2. Written, and then refused

A segment the operations commit comes from one function, which asks the same check of its shape that `restore` asks. An entry and a write are held to theirs when they are read back. The early checks of a mode and of an identity are gone, since the shape says both. A pending command's id and arm are each checked by one function both ways.

## 3. Handed to the caller's code

Whatever the caller's code is given is a copy the log is not made from (`lent`). JavaScript has no way to freeze a `Date` or a `Set`, so a value that cannot be changed is not to be had. The mutations take the copy out at each place.

## 4. The journal's own rule for the same

There are two questions here, and each has one function. Whether two *recorded* values are one is `recordedDifference`: both as the log encodes them. A compaction, an install, a crossing and both comparisons of `verify` ask it, and it says where they differ too, so the answer and the place cannot disagree. Whether a value *survives its text* is `liveDifference`, before anything is recorded. That one cannot be asked of the encoding: it is there to catch what the encoding loses.

## 5. What ran

One walk collects the foreign operations a term runs, for every reader in the package. One comparison of two pins gives same, changed, missing or unknown. A runner's own hashes go through it.

## 6. A name from a text

Every lookup by a name a log holds asks for an own property. History's own runner does not yet (#935).

## 7. Counts

A segment is made only with counts a number holds exactly, and a store's version is a bigint written as text.

## 8. Models and tests

The model's planted faults must each be caught, and the law runs over generated walks. That a test shows what it says is judged by a reader; no check decides it.
