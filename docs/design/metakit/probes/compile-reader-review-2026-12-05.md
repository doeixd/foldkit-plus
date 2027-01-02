# Reader review of `Compile`'s lowered step, 2026-12-05

The **reader review** owed in [reviews.md](../reviews.md) ("Owed", W12 item 13): the step `Compile` lowers to plain code (its printed module, imported from a file as a page imports it), read against the reference `Transition.step` (through `evaluateStep`, for the reported writes), `Machine.dispatch` and `evalNode`. Compile's own in-process step was not taken as the reference. One reader, one run, at commit `7dce6b05d`. Another agent was building item 55 in the working tree (`schemaAdmits.ts`, `domain/*`, new `key*.ts`); none of the files this review reads (`compile*.ts`, `lowered*.ts`, `keyedTable.ts`, `transitionStep.ts`, `transitionRun.ts`, `writeHoldsOf.ts`, `valueCheck.ts`) was modified.

The probes are in `packages/metakit/.rcompile/` (untracked, as the brief asks). Each was written to a file before it ran, and each result is in `.rcompile/log.txt`. To rerun one, from `packages/metakit`: `npx tsx .rcompile/<file>`. `h.ts` is the shared harness. It prints the module, imports it, reads the reference directly and compares state, refusal (tag, place and words), emitted records, reported writes and identity on a no-op. About 390,000 comparisons ran in all.

## Findings

### High

**H1. A write whose target is the whole state overflows the stack, so no `Machine.states` arm that changes state runs on a page.**
Probes: `p6-machines.ts`, `p6b-checkout-overflow.ts`, `p7-keyed-held-elsewhere.ts` (case 3).

- `Machine.states` writes the whole state when it enters a state, and the printed module shows that write as `const w1=[]`. `Transition.set(state, Rec.make(…))` builds the same write.
- `put(state, [], value)` (`loweredStep.ts:48`) reads `target[-1]`. It then calls `store`, whose base case `index === target.length - 1` compares 0 with -1 and is never true. `store` recurses on `undefined` keys until `RangeError: Maximum call stack size exceeded`.
- The step's `catch` hands the error to `refused`, whose `refusalOf` rethrows anything that is not a `Refusal`. So the page gets the `RangeError` itself, not an outcome.
- Every arm of the design's `Checkout` fails this way (`Pay`, `Settled`, `Refused`), and so do the states `Cart`'s `AddLine`, `Rename` and `Clear`, wherever the guard and input pass. `Machine.dispatch` and Compile's in-process step both answer: `{ _tag: 'Paying', orderId: 'o1' }`, with writes `[[]]`.
- **Fix:** in `put`, take an empty target as "the state is the value": give back `state` where `Object.is(state, value)`, and `value` otherwise, as `setAt` does for no segments. Add a `Machine.states` machine (the `Checkout` and the states `Cart` of `test/support/statesCart.ts`) to `lower.test.ts`'s walks.

**H2. A keyed list the written value holds below its target, or one reached through a union, is not held by its key.**
Probes: `p7-keyed-held-elsewhere.ts` (cases 1, 2, 4), `p7b-union-keyed-reads.ts`, `p7c-states-keyed-member.ts`.

The reference holds every list the state Schema declares keyed inside the written value. `writeHoldsOf.ts` walks records, unions and variants (`Fields`, `Variants`, `Keyed`). The lowering rebuilds a list only where the write's target is itself a keyed list reached through records (`keyedTarget`, `compileLower.ts:52`). It decides whether a fold or an append reads a table from the path's own Schema (`declaredKeyOfNode`). Measured:

- **A record holding a keyed list, written whole** (`Transition.set(state.box, Rec.make(Box, { lines: input.rows, … }))`). The printed step stores `lines` as a plain array. It accepts rows with a duplicate key and a NUL key, where `Transition.step` refuses `duplicate-key` and `unportable`.
- **A keyed list under a union member, written whole** (`Transition.set(state.phase.lines, input.rows)`, typed as `state.phase.draft` is). The same: an array is stored, and duplicates and NUL keys are accepted.
- **The same list read or written in place.** A fold (`count`, a pinned `any`, a `patch` at a key) and an append over `state.phase.lines` are printed as plain-array code (`rows`, `append`). Given the page's table, every one refuses `ill-typed` (`rows.count: expected a list, got object`; a guard's `any` becomes `GuardRefused`), where the reference answers. Given the array an earlier printed step left there, the append accepts a duplicate key the reference refuses.
- **Entering a state that holds a keyed list.** `Machine.states` builds the entered record with `rec.make`. The states `Cart`'s `AddLine` writes `lines` as a hoisted literal (`k1`), and a `Fill` arm writes `input.rows`. Once H1 is fixed, both store an array where the reference holds a `Keyed`.
- Through the states API (`from(state.Open).when(any over state.lines)`) the path's Schema does say keyed, and that case agrees (`p7c`). The failure needs a path through a union field, or a value that holds the list below its target.
- **Fix:** carry the reference's reading into the printed step instead of a second one. At build, compute `holdsOf(stateAst, target)`'s plan (the `Holds` tree of `writeHolds.ts`: `Keyed`, `Fields`, `Variants`) and print it as data. Give the runtime a `hold(value, plan)` that rebuilds with `keyed(field, rows)` at each `Keyed` leaf. Where the path's Schema cannot say whether a list is keyed (a union field), either print the run-time choice (`keyedRows`, and `appendKeyed` or `append` by `isTable`), or refuse with `Unlowerable` ("a list under a union whose members disagree"). Never print plain-array code there. Compile's in-process step has the same blind spot (`keyedPlaces` walks records only, `compileStep.ts:83`), so `p7b` fails there too. Walk unions in `keyedPlaces`, or read the page's tables by `isTable` wherever they are.

**H3. An input array with holes passes the printed check, where `Transition.step` and `Schema.is` refuse it.**
Probe: `p3-input-checks.ts`.

- `Schema.Array(Schema.Int)` given `[, 1]` or `new Array(2)`: the printed check answers true. `admits` and `Schema.is` both answer false. The same holds with `isMinLength(1)` and for a nested `Schema.Array(Schema.Array(Schema.Int))`.
- Cause: `compileCheck.ts:91` writes the element test as `value.every(…)`, and `Array.prototype.every` skips holes. `admitsList` walks every index, so it reads a hole as `undefined`.
- Reach: JSON cannot carry a hole, but `structuredClone`, `postMessage` and code can.
- **Fix:** print an index loop, or a runtime `each(list, test)` that reads `list[i]` for every `i < length`. Add a sparse array to `lower.test.ts`'s edge values.

### Medium

**M1. A `Match` with no fallback words its `unmatched` refusal with the subject made well formed.**
Probe: `p2-transitions.ts` (15 cases).

- Subject `'\uD800'`: the printed step refuses with `no case names "�"`. The reference says `no case names "\ud800"`. The reason and the place agree; the words do not.
- Cause: the printed code runs `subject()` (which makes text well formed) and passes its result to `unmatched`. `matchArm` formats the raw target.
- **Fix:** keep the raw subject for `unmatched`'s words. Compare the well-formed copy against the cases only: `t = read(...)`, then `subject(t)` for the comparisons and `unmatched(t)` for the refusal.

### Low

**L1. Compile's in-process machine step disagrees with `Machine.dispatch` on a tag that is not a string.**
Probe: `p6-machines.ts`.

- `{ _tag: 1 }` against an arm named `"1"`: `compileStep.ts:221` keeps the arms in a `Map`, and `Map.get(1)` misses, so the step answers `UnknownMessage`. `Machine.dispatch` and the printed step use `Object.hasOwn`, which coerces the tag, and both step the arm.
- The types forbid such a tag, but the step in the process is meant to be the definition stepped as it is.
- **Fix:** look the arm up as `dispatch` does (`Object.hasOwn(definition.transitions, tag)`), or call `Machine.dispatch`.

**L2. Item 13's Built note names parts that no longer exist.**

- `item-13.md` ("What lowers") says a placed row machine lowers "through the new `Node.Opaque.stands` (`SteppedField`…)". Neither name exists in `packages/metakit/src`. `Machine.each` now substitutes a patch (`machineEachSubstitute.ts`), and `compileNode.ts` refuses every `Opaque`.
- The note also says `lower.test.ts` covers `Machine.each`'s placed `LineMachine`, which is true. It does not say that no `Machine.states` machine is covered, and that gap is where H1 hid.
- **Fix:** reword the "What lowers" paragraph (placement lowers as the substituted patch, with no opaque term), and list what the agreement walks do not reach.

### Outside `Compile` (for `Machine.each`'s own review)

- The child's write is unwritable where `meta` is null or the row holds the `Final` variant. There the placed arm answers `Guard` (false), both printed and interpreted, and the child stepped on the row answers `Unwritable` (`p8-each-vs-child.ts`). Substitution moves those conditions into the guard, so the placed machine says less about why than the child would.
- Where both succeed, the placed row equals the child's step on the row.

## What agrees

- **Every operator lowered as a call** (`p1`, 65,502 cases, 0 disagree). Covers `bool.*`, `eq.*`, `ord.*`, `num.add/sub/mul/neg`, `str.*`, `null.coalesce` and `null.isNull`, over 57 edge operands pairwise: ±0, NaN, ±Infinity, MAX±1 and MAX+2, 1.5, NUL, lone surrogates against U+FFFD, emoji, nbsp, a bigint, and nested arrays and records holding -0, NUL, surrogates and `undefined`. Also `eq.in` and `eq.among` against literal candidate lists.
- **Input checks** (`p3`, 10,140 cases, all but H3 agree, each against `Schema.is` too):
  - bounds, including exclusive ones, against NaN, ±0, ±Infinity and MAX±1; `Int` against 2^53;
  - lengths in UTF-16 units (emoji, a lone surrogate, a combining mark);
  - patterns with the `g`, `y` and `u` flags, each tested twice;
  - `optional` against `optionalKey` with `undefined`; prototype-named fields (`name`, `toString`, `constructor`);
  - a null-prototype record, a class instance, boxed primitives, tagged unions, `Enum`, `Struct({})`.
- **Transitions over plain records** (`p2`, 73,188 cases, all but M1 agree):
  - guards: `and(false, refusal)` and `or(true, refusal)` refuse as `Bool` does; a null guard; a non-boolean guard;
  - writes: simultaneous writes read from the pre-state; writes onto absent, null and `undefined` optional keys; writes under null, primitive and missing parents (target and words); -0 over 0;
  - identity: a no-op keeps the given state;
  - emits: a refusing condition or field, in order after a refusing write;
  - variants: a field of the other variant, and a tag written alone (words);
  - supplied values that are `undefined`, null or invalid.
- **Folds and list writes over arrays** (`p4`, 78,000 cases, 0 disagree).
  - Folds: `any`, `every`, `count`, `find` (with and without a value), `keep`, `patch`, `patchWhere`.
  - List writes: `insert`, `append`, `remove`, `removeWhere`.
  - Sources: empty, null or not a list. Rows: null, scalars, rows without a key, NUL and surrogate keys, `q` holding null, -0, NaN, Infinity or 1.5.
  - The given state is never mutated, and list identity is kept on a no-op.
- **Keyed lists declared through records** (`p5`, 153,287 cases, 0 disagree).
  - Pinned and unpinned folds and writes.
  - A pin value that is null, or a lone surrogate (which collides with U+FFFD in both).
  - Renames onto another row's key and onto the row's own key; duplicate inserts, appends and whole-list writes.
  - The printed step handed the interpreter's own `Keyed`.
  - A walk that steps from earlier states: every one reads unchanged at the end.
- **Machines** (`p6c`, `p8`). The states `Cart`'s placed arms (the child `Checkout` under `Open.checkout`, and `Machine.each` over `Open.lines`), `Machine.each` with nested, variant and optional writes, and unknown and prototype-named tags all agree with `Machine.dispatch`.
- **What is refused** (`Unlowerable`, nothing interpreted in its place):
  - input checks: `isBetweenCodePoints`, `isUUID`, `Trimmed`, `NonEmptyArray`, `Tuple`, `TemplateLiteral`, `Record`, `isMultipleOf`, `BigInt`;
  - list writes: `setAt` (`arr.with`), `move`, `include`.
  - The one thing written wrongly rather than refused is H2's list under a union.

## Why the generated test missed these

`lower.test.ts`'s walks never write the whole state, never step a `Machine.states` machine, hold their keyed lists only directly under records, never put a keyed list inside a written value, never send a sparse array, and never `Match` over text holding a lone surrogate. Each finding above sits in one of those gaps. Add each to the walks with the fix, as a case that fails before it.

## Probes

All in `packages/metakit/.rcompile/`, results in `log.txt`:

- `h.ts`: the harness (prints and imports the module, reads the reference directly, compares).
- `p1-operators.ts`: every call-lowered operator over pairwise edge operands.
- `p2-transitions.ts`: guards, writes, emits, variants, Match, supplied values over random plain states (M1).
- `p3-input-checks.ts`: 51 input Schemas against `Transition.step` and `Schema.is` (H3).
- `p4-folds-arrays.ts`: folds and list writes over arrays.
- `p5-keyed.ts`: keyed lists, pins, duplicates, renames, a walk over shared tables.
- `p6-machines.ts`: `Checkout`, the states `Cart`, and message shapes (H1, L1).
- `p6b-checkout-overflow.ts`: H1's cause, with the printed module.
- `p6c-machines-placed.ts`: the states `Cart`'s placed arms without the whole-state ones.
- `p7-keyed-held-elsewhere.ts`: keyed lists inside a written value, under a union, and whole-state writes (H1, H2).
- `p7b-union-keyed-reads.ts`: folds and appends over a keyed list under a union (H2).
- `p7c-states-keyed-member.ts`: the same through the states API (agrees), and the states `Cart`'s entered record.
- `p8-each-vs-child.ts`: `Machine.each`'s placed arms against `dispatch` and against the child stepped on its row.

The review found Highs, so a fresh reader review runs after the fixes. It should be a new run, not a replay of these probes (reviews.md, "Two rules hold for every kind").
