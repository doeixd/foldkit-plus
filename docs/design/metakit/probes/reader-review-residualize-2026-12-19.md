# Reader review: `Expr.residualize` (partial evaluation), 2026-12-19

- **Kind:** reader review (`docs/design/metakit/reviews.md`, row 79), one reader, fresh reader (did not build it).
- **Commit reviewed:** `5ebba25f6` (HEAD moved to `1db91fb95` during the run; the three commits between are docs only). The reader's files (`src/ops/residualize.ts`, `src/ops/partial.ts`, `src/ops/partialRows.ts`, `src/ops/eval.ts`, `src/ops/folds.ts`, `src/ops/rows.ts`, `src/nodeKey.ts`, `src/readOnce.ts`, `src/copyWalk.ts`, `src/heldRead.ts`, `src/writeHoldsJoin.ts`) had no uncommitted edits; every finding below rests on committed code. Other agents had uncommitted edits in `src/node.ts`, `src/nodeTree.ts`, `src/path.ts` (`formsJoined`), `src/writeHolds*.ts`, `src/ops/arrIndex.ts`; the probes ran against that working tree. Only aside A1 may depend on them (said there).
- **Reference:** `Expr.evalResult` / `evalNode` (`src/ops/eval.ts`), `docs/semantics.md`.
- **The law held to:** for a full environment and any known part of it, evaluating `Expr.residualize(expr, known)` on the full environment gives evaluation's outcome: the same value, null, or a refusal with the same reason.
- **Probes:** ten files, `packages/metakit/test/zz-rr-1.test.ts` … `zz-rr-10.test.ts`, each written before it was run, run one at a time from the repo root (`npx vitest run packages/metakit/test/zz-rr-<n>.test.ts`), results appended to a log as they ran; all deleted at the end. Sources in the appendix.
- **Summary:** 5 High, 1 Medium, 2 Low, plus one aside against evaluation itself. All 13 Highs of the 2026-12-06 review still hold.

## The previous review's Highs

`packages/metakit/test/residualize-review.test.ts` holds a test for each; run at this commit, 21 of 21 pass (`--reporter=verbose`: H1 keep/patch Keyed and duplicate key; H2 struct portability; H3 `admitted` in records and `Option`; H4 and M1 `isWhole` through `Option`, `Keyed`, `Set`, sparse lists; H5 `whole: false`; H6 partial related rows; H7 `holdsRead` on `Related`; H8 opaque `undefined` and untaken branches; H9 `optionalKey`; H10 and H11 foreign rewrites; H12 `Sets.of` read vs raw read; H13 `Keyed` segment). Probes 5 and 6 redraw the shapes behind H2, H3, H4, H12 and H13 more widely and found no regression (390 and 9,720 agreeing cases).

What the review missed, by class:

- H12 was fixed for `set` only. The same fault lives on for a path's **forms** (1e0399f07): finding H4 below.
- H8 fixed the opaque term in an untaken `If`/`Match`. The fold kernel also leaves rows unread (`any` stops at its first pass), and `partialRows` reads every row; an opaque term in a fold body is refused where a body is built (`Arr.*`'s `checkBody`), so this is not reachable through the public builders (Low L2).
- H1/H6 fixed what a fold *returns*; nothing checked the **order** in which `partialRows` reports a refusal, which it computes in its own loops rather than through the fold (finding H1 below).

## High findings

### H1. `partialRows` reports a known row's refusal ahead of an earlier unknown row's refusal (`count`, `the`, `countDistinct`)

- **Source:** `src/ops/partialRows.ts:255-299`. When the elements are known but some tests are not, the `the` branch and the `count`/`countDistinct` branch loop over the *known* tests and return the first refusal they meet (`if (Node.isRefusal(p)) return reader.value(p)`), and `the` returns `ambiguous` once two known tests pass. The fold kernel (`src/ops/folds.ts`, `eachPassing`, `theFold`, `countDistinctFold`) returns the first refusal in **row order**, and `the` and `countDistinct` read every test before they decide `ambiguous` or read a value. A row whose test is unknown in the partial environment may refuse first in the full one.
- **Probe:** `zz-rr-1.test.ts`. `Row = Struct({ useK: Boolean, n: Number, s: String })`, `Env = Struct({ list: Array(Row), k: Number, t: String })`, test `when(each.useK, then: is($.k, 1), else: is(each.s, "x"))`. All inputs Schema-valid.
  1. `list = [{useK:true,…}, {useK:false, s:"a\u0000b"}]`, known `{ list }`, full `k: NaN`. `Arr.count`, `Arr.the`, `Arr.countDistinct`: **reference** `non-finite` at `eq.is` (row 0); **residual** is the literal refusal `unportable` at `eq.is` (row 1). `Arr.find` and `Arr.sum` agree (they go to `decidedBy`/`keptOpen`).
  2. `the`, `list` = two rows passing on `s == "x"`, then a `useK` row; full `k: NaN`: **reference** `non-finite` (row 2's test, read before the count of passes is judged); **residual** literal `ambiguous` at `rows.the`.
  3. `countDistinct(list, each.n, when(each.useK, is($.t,"x"), true))`, `list = [{n: NaN}, {useK: true}]`, full `t: "a\u0000"`: **reference** `unportable` at `eq.is` (row 1's test, all tests before any value); **residual** `non-finite` at `rows.countDistinct` (row 0's value).
- **Rule:** 3 (one documented refusal order, with its reason); row 267 F (a reader is derived from the fold kernel, never a parallel implementation). **Class:** boundaryShapes `refusalOrder`, a second implementation of fold semantics. The law's `refusalOrder` family (`test/support/holdLawCases.ts:590`) residualizes over nothing, one field, or everything, and its environment has one field, so a known list beside an unknown outer read is never drawn.
- **Same fault elsewhere:** `Expr.judge` reads through the same `partialRows`. Probe 10: `when(the(…) > 0, true, false)` judged over `{ list }` gives `False`, where evaluation refuses `non-finite` (the judge's `False` carries the `ambiguous` reason, not evaluation's).

### H2. `isWhole` recurses without bound on a value that holds itself and that the read-once walk reads in place (a `Map`, a class instance)

- **Source:** `src/ops/partial.ts:214-246` (`isWhole`, `classInstanceWhole`, the `Map` and `Set` branches) has no cycle guard. `lookupPartial` walks the value with `copyRead` first, which refuses a *plain* record or list that holds itself, but `readOnce.ts` reads every other kind of object in place (`readWalk = walkWith((_s, _g, value) => value)`), so a `Map` or class instance that holds itself reaches `isWhole` and recurses until the stack overflows.
- **Probe:** `zz-rr-2.test.ts` (2b), `zz-rr-3.test.ts`. `Env = Struct({ m: Unknown })`, known = full.
  - `m = new Map([["self", m]])`, `$.m`: **reference** the `Map`; **residualize** throws (`TypeError: undefined is not a function` at `partial.ts:216`, the stack overflowing inside `Path.readable`, 2,000+ frames of `isWhole` at `partial.ts:231`).
  - `m = new Box(); m.self = m` (a class instance), `$.m`: **reference** the instance; **residualize** throws `RangeError: Maximum call stack size exceeded`.
  - `Eq.is($.m, $.m)` over the `Map`: **reference** refuses `unsupported` at `eq.is` ("a value of no kind equality compares"); **residualize** throws.
  - A `Map` that holds a different `Map` residualizes (probe 3), so the cycle is the cause.
- **Rule:** 1 (a reader that cannot answer declines by name; it never throws where the reference answers); 30-31 (a caller's value is read once and a value that holds itself is refused, `#867`). **Class:** `#867` (cycles) not carried to the second walk: `copyWalk.ts` refuses a value that holds itself, `isWhole` walks again without the walk's `open` marks. Boundary shape `opaqueEquality` draws a `Map` but never one that holds itself.
- **Same fault elsewhere:** `Expr.judge` throws `RangeError` on the `Map` (probe 10). The judge calls `lookupRead(env, path)` and `lookupPartial(env, segments, …)` without `reads` (`src/ops/judge.ts:276, 400, 467`), so a plain record holding itself also reaches `isWhole` there; probe 10's plain-record case returned `Unknown` without throwing only because the judged term did not decide on `$.m` alone; it was not drawn further.

### H3. A fold source is looked up without its path's forms, so a fold over a held list or a related row under an Effect `Option` answers where evaluation refuses

- **Source:** `src/ops/residualize.ts:495` hands `partialRows` the lookup `segments => lookupPartial(env, segments, Option.none(), true, reads)`, with no `forms`. `partialRows` uses it for a list held in part (`partialListAt`, `partialRows.ts:81`) and for the row related rows hang from (`partialRows.ts:161-173`). `lookupPartial` then reads every position as `storage`, which opens an Effect `Option`; evaluation reads the source through `readPath` with the path's forms (`eval.ts:209-216`), and a `'value'` or `'exact'` position refuses or keeps the `Option` (`heldRead.ts`). The reader's own `Path` case does pass the forms (`readPartial`, `partial.ts:314`), so the two lookups of one source disagree.
- **Probe:** `zz-rr-2.test.ts` (2c).
  1. `Env = Struct({ lines: Arr.keyed(Line, id) })`, `any(lines where qty == 5)`. Full `{ lines: Option.some(whole keyed) }`, known `{ lines: Option.some(Keyed.partial(Lines, [b])) }`: **reference** `unsupported` at `path` ("an Effect Option where its Schema declares none"); **residual** literal `true`. The plain control agrees.
  2. `Parent = Struct({ id: optionalKey(Int) })` (form `["exact","value"]`), `Relation.any(row, Follows, n == 1)` and `Relation.count(row, Follows)` with `row = Option.some(withRows({}, Follows, [{n:1}], whole))`, **known = full**: **reference** `unsupported` at `path`; **residual** literal `true` and `1`. Even with the whole environment known the residual is wrong.
- **Rule:** 2 (the declared form is the only authority, row 267 B); rule 1. **Class:** boundaryShapes `undeclaredShape` (an Effect `Option` where a `Struct` with no required field is declared, which `Schema.is` admits) and `partialKeyedUnderOption`. A second path walker beside `readPartial` that drops forms (census below).

### H4. `nodeView.same` is blind to a path's forms, so the reflexive and idempotent laws fold two reads evaluation reads differently

- **Source:** `src/ops/residualize.ts:112-113`: `same = Node.key(left) === Node.key(right) && keyWithin(left, [], true) === keyWithin(right, [], true)`. `keyWithin` (`src/nodeKey.ts:114-118`) keys a `Path` by its segments, binder and (with `distinguishSet`) its `set`; it does not read `forms`. `nodeTree.ts` says of `forms`: "It is part of what the path means, so its key and its hash hold it." The hash does since 1e0399f07; the key does not.
- **Probe:** `zz-rr-8.test.ts`. `typed = Path.forSchema(Struct({ x: S })).x`, `raw = Path.of<{x: unknown}>().x`; their keys are equal in every case. Known `{}`.
  - `S = Struct({})`, `Struct({ a: optionalKey(Int) })` or `Unknown` (typed forms `["exact","value"]`), `x = Option.none()` (admitted by each): `coalesce(raw, typed)` folds to `raw` by idempotence. **Reference** `unsupported` at `path` ("an Effect Option where its Schema declares none": `raw` reads null, so `typed` is read and refuses); **residual** `null`.
  - `S = Int` or `Boolean` with `x = Option.some(1)` / `Option.some(true)` (not admitted; drawn as the `value`/`exact` contrast): `is(typed, raw)` folds to `true` by reflexivity, reference `false`; `and(typed, raw)` folds to `raw`, reference `ill-typed`, residual `Option.some(true)`.
- **Rule:** 22 and 36 (one key for one meaning); row 267 B. **Class:** H12 of 2026-12-06, fixed for `set` only: a part of a `Path` that changes what it reads is missing from `Node.key`. **Same fault elsewhere:** `Node.key`/`keyWithin` has 127 call sites outside `nodeKey.ts` (`grep -rn "Node\.key(\|keyWithin(" src`), among them `ops/factQuery.ts` (facts keyed by term), `ops/judge.ts`, `abstract/*` (fact tables), `changePlan.ts`, `footprintWalk.ts`, `mutantEquivalence.ts`. Each that keys facts or equivalence by `Node.key` treats a storage read and a typed read of one place as one term. Not probed per site.

### H5. `keepReadOperand` restores the list's Schema only for a direct literal operand; a residual operand that still holds a literal list (`If`, `Match`, `arr.at`, a kept `keep`) loses it, and the write that follows drops its refusal or its held form

- **Source:** `src/ops/residualize.ts:76-87` keeps `args[0]` only where the visited operand is itself a `Lit`. `nodeListAst` (`src/writeHoldsJoin.ts:54-127`) answers none for a `Lit`, so a residual `If(c, Lit, Lit)`, `arr.at(Lit, $.i)` or `rows.keep(Lit …)` carries no list Schema, and `arr.with`/`arr.append` (`evaluateWith`, `evaluateAppend`) then write without the element's hold plan.
- **Probe:** `zz-rr-4.test.ts`. Known: the lists; unknown: `c`, `i`, `k` and the value.
  - `Arr.with(when($.c, $.ta, $.tb), 0, $.t)` with `ta, tb: Array(Text)`, `t = null`: **reference** `ill-typed` at `write` ("null written where the Schema holds no absence"); **residual** `[null]`. The same through `Arr.at($.tl, $.i)` and `Arr.keep($.ta, each == $.k)`.
  - `Arr.with(when($.c, $.oa, $.ob), 0, $.t)` with `Array(Option(Int))`, `t = null`: **reference** `[Option.none()]`; **residual** `[null]`.
  - `Arr.append` / `Arr.with` into `when($.c, $.sa, $.sb)` with `Array(Sets.of(Text))`, element `["b","a"]`: **reference** the element as a `Set`; **residual** a plain list.
  - The direct `Path` operand agrees in every case (5b3de98f6 holds).
- **Rule:** 2; row 267 A/D (a write goes through the plan). **Class:** the list's Schema carried on the node read, not on the value: any rewrite that replaces a Path inside an operand drops it. A patch kept open over a known list was checked and agrees (probe 9: the residual keeps the source path).

## Medium findings

### M1. The inventory's answering-readers row for `Expr.residualize` names none of row 267 H's boundary shapes, and the generated tests that draw them do not split the environment where these findings live

- **Source:** `packages/metakit/docs/inventory.md:979` lists the shapes `reader-agreement.test.ts` draws and leaves out `targetColumn` and `refusedReadBack`; it does not mention `undeclaredShape`, `refusalOrder`, `opaqueEquality`, `changingGetter`, `foldReadsOwnList` or the others of `boundaryShapes`. `test/support/shapes.ts:137-154` marks every boundary shape `notYetDrawn` for evaluation-boundary draws. `item67-law.test.ts` does draw them for `Expr.residualize`, but over three known parts only (nothing, one top-level field, everything; `test/support/holdLaw.ts:210-289`), which reaches none of H1 to H5.
- **Rule:** 24 and row 78 (each reader's row names the shapes it draws and those it leaves out, with the reason). **Class:** count not kept per reader.

## Low findings

- **L1.** `partialRows`' `lookupBound` (`partialRows.ts:59-71`) walks a fold element by plain property access (`current[segment]`, `env[bound.slot]`), and `readRelatedSlot` reads the slot by `row[key]`, both outside the read-once walk, so a getter there would run. Probe 7a did not reach it: the outer list is read whole first, and a getter anywhere in it leaves the source unknown, so the residual agrees and the getter ran 0 times. A third walker to fold into the census, not a wrong answer found.
- **L2.** `partialRows` judges every row's body (`answer` over all elements, `partialRows.ts:201-214`), where the fold kernel stops early (`any`, `every`, `find`). An opaque term in a body would run where evaluation never reaches it (H8's class), but `Arr.*` refuses an opaque body at definition (`ops/arr.ts:155-177`); reachable only by building `Node.Rows` by hand. Not probed further.

## Aside: evaluation itself (not this reader)

- **A1.** Probe 4, control rows: `Arr.append(when($.c, $.oa, $.ob), $.n)` with `n = 5` and `Arr.with(…, 0, $.n)` **evaluate** to a bare `5` in a list declared `Array(Option(Int))`, where the plain path operand gives `Option.some(5)`. `oa` and `ob` are two separately allocated `Schema.Option(Schema.Int)` lists: boundaryShapes `twinSchemas` (`joinBranches` in `writeHoldsJoin.ts`). This is a reference-side write-half fault, for the evaluation reader's review; `src/writeHolds.ts`, `writeHoldsOf.ts` and `writeHoldsCodec.ts` had uncommitted edits by another agent when it ran, so it may depend on them.

## What agrees

- Equality laws (`is(x,x)`, `in(x,[])`, `and(false, is(x,x))`, `or(true, is(x,y))`, `equals(null, x)`) over a read left unknown, across `Unknown`, `Struct` with extra keys, `Struct({})` with an `Option`, records holding `NaN`, a NUL, a lone surrogate, `Option` and the plain `Option` form, `Array` vs a `Set` where an array is declared, `Sets.of`, `Record`, `DateTimeUtc`, `BigDecimal`, `ReadonlyMap`, `Text`: 390 of 390 (probe 5). The one equality kernel and the reflexive fold agree.
- A seeded differential (seed 20261219) over 27 expressions and three full environments (absent ancestors as null, `none` and a missing `optionalKey`; `NaN`, `Infinity`, NUL and lone surrogates in records; a `Keyed` list held whole and as `Keyed.partial`; a `Set`; `Option` of a list), each split 120 ways by dropping keys at every depth: 9,720 of 9,720 (probe 6).
- Folds reading their own list (`#803`, `foldReadsOwnList`), with the list known, known in part (rows missing fields), or not at all: 20 of 20 (probe 7b).
- Related rows under a fold element, held plainly or behind a getter: agree, and the getter does not run (probe 7a).
- The write half of `patch` over a known list with an unknown test or value, writing null into text, a value into an absent `optionalKey(Option)`, a list into a `Sets.of` field: 15 of 15 (probe 9).
- `keepReadOperand` for a direct path operand: every case (probe 4).

## Census (rule 36)

Each concept the reader touches, and who else answers it. "Two" is a finding where the answers can disagree.

| Concept | Answers found | One or two |
| --- | --- | --- |
| Walking a path through a value | `readSegments`/`readSegment` (`ops/eval.ts:60,90`), `lookupPartial` (`ops/partial.ts:253`), `readHeldPath` (`nodeText.ts:104`), `lookupBound` (`ops/partialRows.ts:59`), `readAt` (`pathStore.ts:126`, `path.ts:271`, `loweredObserved.ts:67`, `bundleDecode.ts:176`). Search: `grep -rn "const readSegments\|const lookupPartial\|const readHeldPath\|const lookupBound\|const readAt\b\|export const readAt" src`. | Several. `lookupPartial` mirrors `readSegments` with forms when given them (H13's fix holds), but its fold-source caller drops the forms (H3) and `lookupBound` bypasses both (L1). |
| Whether a held value is all of its Schema | `isWhole`/`listWhole`/`structWhole`/`relatedWhole`/`classInstanceWhole` (`ops/partial.ts`), `isAtomic` (`ops/partialRows.ts:45`). Search: `grep -rn "const isWhole\|const isAtomic\|const listWhole\|const relatedWhole" src`. | Two walks of one value, neither guarded against a value that holds itself (H2); `isAtomic` is guarded by being reached only from data the read-once walk already read. |
| A value that holds itself | `copyWalk.ts:189` (`state.open`), `nodeText.ts:309,346`, `ops/kind.ts:88`, `ops/foreignCall.ts:27`, `ops/eval.ts:120` (`matchHoldsNul`), `loweredBase.ts:304`; none in `ops/partial.ts`. Search: `grep -rn "seen.has(\|open.has(" src/ops src/copyWalk.ts src/nodeText.ts src/loweredBase.ts`. | Many guards, one missing (H2). |
| How a fold combines rows, and its refusal order | `ops/folds.ts` (the kernel: `quantifier`, `eachPassing`, `theFold`, `countDistinctFold`) and `ops/partialRows.ts:255-299` (its own pass loops for `the`, `count`, `countDistinct`). Search: `grep -rn "passing(k.value)\|passingCount\|eachPassing(" src`. | Two (H1). |
| Whether two terms are the same | `Node.key`/`keyWithin` (`nodeKey.ts`), used by `nodeView.same` and 127 other call sites; the content hash (with forms, 1e0399f07). | Two answers on one question, one blind to forms (H4). |
| A list's Schema for a write | `nodeListAst` (`writeHoldsJoin.ts:54`), read by `arr.with`, `arr.append`, `patchFold`; `keepReadOperand` (`ops/residualize.ts:76`) restores it for one shape of operand. | One answer, which a residual node can lose (H5). |
| Equality and its refusal | `isOp`/`inOp`/`equalsOp`/`amongOp` (`ops/eq.ts`) through the kernel; the reflexive law reads `isPortableRead` (`ops/kind.ts`). | One; probe 5 found no disagreement. |
| Reading once | `reading()` (`copyWalk.ts:69`) created once per run (`residualize.ts:179`) and handed to every lookup but `lookupBound`. | One, with the gap of L1. |

## Not covered

- `specializeNode` with `FactSource` facts and its `Receipt` (facts keyed by `Node.key`, H4's class, not probed); foreign operations and `ForeignRewritePolicy` beyond the previous review's regression tests; `Interpreter.residualize`; two-stage residualization; `Time` and calendar operators; `Match` on unknown subjects with partial arms; `reduce` and `min`/`max` refusal order (only `count`, `the`, `countDistinct`, `find`, `sum` were drawn for H1); a getter inside a `Keyed.partial` row (L1); per-site checks of H4 in the 127 `Node.key` callers; the composition table (`test/support/compositionShapes.ts`) beyond what probe 5 draws of `effectDataInStep` (`DateTimeUtc`, `BigDecimal`) and `recordThroughCombinator` (a record through `Expr.when` into a write, probe 4); `redactedMigration`, `redactedCheckpoint`, `refinedRootSchema` and the `Machine.each` rows touch steps, not this reader.

## Appendix: probe sources

Each was `packages/metakit/test/zz-rr-<n>.test.ts`, run with `npx vitest run packages/metakit/test/zz-rr-<n>.test.ts` from the repo root; `LOG` was a file in the session scratchpad. Replay one by restoring it under that name.

### `zz-rr-1.test.ts`

```ts
// Reader review probe 1 (2026-12-19): refusal order of a fold whose elements are known and
// whose tests are known for some rows only (partialRows' `the`/`count`/`countDistinct` branches,
// and count's lower bound).
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'
import { Arr, Eq, Expr, Ord, Path } from '@doeixd/metakit'
import { sameAnswer } from '@doeixd/metakit/build'

const Row = Schema.Struct({ useK: Schema.Boolean, n: Schema.Number, s: Schema.String })
const Env = Schema.Struct({ list: Schema.Array(Row), k: Schema.Number, t: Schema.String })
const $ = Path.forSchema(Env)
type E = typeof Env.Type

const answer = (expr: Expr.Expr<E, unknown>, env: E): unknown => Result.merge(Expr.evalResult(expr, env))
const show = (v: unknown): string =>
  JSON.stringify(v, (_, x) => (typeof x === 'number' && !Number.isFinite(x) ? String(x) : x))

const log: Array<string> = []
const check = (name: string, expr: Expr.Expr<E, unknown>, partial: unknown, env: E): boolean => {
  const ref = answer(expr, env)
  const residual = Expr.residualize(expr, partial as Expr.PartialEnv<E>)
  const got = answer(residual, env)
  const same = sameAnswer(ref, got)
  log.push(`${same ? 'AGREE' : 'DIFFER'} ${name}\n  ref=${show(ref)}\n  res=${show(got)}\n  residual=${Expr.show(residual)}`)
  return same
}

// Row 0's test reads $.k (unknown in the partial env); row 1's test is known and refuses.
const testK = (each: Path.Each<typeof Row.Type>) =>
  Expr.when(each.useK, { then: Eq.is($.k, 1), else: Eq.is(each.s, 'x') })

it('probe 1: refusal order across known and unknown row tests', () => {
  const list1 = [
    { useK: true, n: 0, s: 'ok' },
    { useK: false, n: 1, s: 'a\u0000b' },
  ]
  const full1: E = { list: list1, k: NaN, t: 'x' }
  const results = [
    check('count: unknown row 0 refuses non-finite, known row 1 unportable', Arr.count($.list, testK), { list: list1 }, full1),
    check('the: same rows', Arr.the($.list, each => each.n, testK), { list: list1 }, full1),
    check('countDistinct: same rows', Arr.countDistinct($.list, each => each.n, testK), { list: list1 }, full1),
    check('find: same rows', Arr.find($.list, testK), { list: list1 }, full1),
    check('sum: same rows', Arr.sum($.list, each => each.n, testK), { list: list1 }, full1),
  ]
  // `the`: two known passing rows, then a row whose test is unknown and refuses.
  const list2 = [
    { useK: false, n: 1, s: 'x' },
    { useK: false, n: 2, s: 'x' },
    { useK: true, n: 3, s: 'x' },
  ]
  results.push(
    check('the: two known passes then an unknown refusal', Arr.the($.list, each => each.n, testK), { list: list2 }, { list: list2, k: NaN, t: 'x' }),
  )
  // countDistinct: a known passing row whose value refuses (NaN), then an unknown test refusing (NUL).
  const list3 = [
    { useK: false, n: NaN, s: 'x' },
    { useK: true, n: 2, s: 'x' },
  ]
  const tNul = (each: Path.Each<typeof Row.Type>) =>
    Expr.when(each.useK, { then: Eq.is($.t, 'x'), else: true })
  results.push(
    check('countDistinct: known value refuses, later unknown test refuses', Arr.countDistinct($.list, each => each.n, tNul), { list: list3 }, { list: list3, k: 1, t: 'a\u0000' }),
  )
  // count's lower bound: a known pass, then an unknown test that refuses.
  const list4 = [
    { useK: false, n: 0, s: 'x' },
    { useK: true, n: 0, s: 'x' },
  ]
  results.push(
    check('count >= 1 with a later unknown refusal', Ord.gte(Arr.count($.list, testK), 1), { list: list4 }, { list: list4, k: NaN, t: 'x' }),
  )
  appendFileSync(LOG, `=== probe 1\n${log.join('\n')}\n`)
  expect(results.length).toBeGreaterThan(0)
})
```

### `zz-rr-2.test.ts`

```ts
// Reader review probe 2 (2026-12-19): an opaque term in a fold row evaluation never reaches;
// a value that holds itself that the read-once walk reads in place (Map, class instance);
// a held list or related row reached through a position whose declared form refuses an Option.
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Arr, Eq, Expr, Path } from '@doeixd/metakit'
import { sameAnswer } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Relation from '@doeixd/metakit/relation'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'
const log: Array<string> = []
const show = (v: unknown): string => {
  try {
    return JSON.stringify(v, (_, x) =>
      typeof x === 'number' && !Number.isFinite(x)
        ? String(x)
        : x instanceof Map
          ? `Map(${x.size})`
          : x,
    )
  } catch (e) {
    return `<unshowable ${String(e)}>`
  }
}
const run = (f: () => unknown): unknown => {
  try {
    return f()
  } catch (e) {
    return `THROWS ${String(e).slice(0, 80)}`
  }
}
const check = <E,>(name: string, expr: Expr.Expr<E, unknown>, partial: unknown, env: E): void => {
  const ref = run(() => Result.merge(Expr.evalResult(expr, env)))
  const residual = run(() => Expr.residualize(expr, partial as Expr.PartialEnv<E>))
  const got =
    typeof residual === 'string'
      ? residual
      : run(() => Result.merge(Expr.evalResult(residual as Expr.Expr<E, unknown>, env)))
  const same =
    typeof ref === 'string' || typeof got === 'string' ? ref === got : sameAnswer(ref, got)
  log.push(
    `${same ? 'AGREE' : 'DIFFER'} ${name}\n  ref=${show(ref)}\n  res=${show(got)}${
      typeof residual === 'string' ? '' : `\n  residual=${run(() => Expr.show(residual as Expr.Expr<E, unknown>))}`
    }`,
  )
}

it('probe 2a: opaque in a row past the deciding one', () => {
  const Row = Schema.Struct({ flag: Schema.Boolean })
  const Env = Schema.Struct({ list: Schema.Array(Row), x: Schema.Int })
  const $ = Path.forSchema(Env)
  type E = typeof Env.Type
  const boom = Expr.opaque<E, boolean>({ name: 'boom', reads: [$.x] }, () => {
    throw new Error('opaque ran')
  })
  const list = [{ flag: true }, { flag: false }]
  const env: E = { list, x: 1 }
  check('any: row 1 reaches opaque, row 0 decides', Arr.any($.list, each => Expr.when(each.flag, { then: true, else: boom })), { list, x: 1 }, env)
  check('find: row 1 reaches opaque, row 0 found', Arr.find($.list, each => Expr.when(each.flag, { then: true, else: boom })), { list, x: 1 }, env)
  check('every: row 1 reaches opaque, row 0 decides false', Arr.every($.list, each => Expr.when(each.flag, { then: false, else: boom })), { list, x: 1 }, env)
})

it('probe 2b: a value that holds itself, read in place', () => {
  const Env = Schema.Struct({ m: Schema.Unknown })
  const $ = Path.forSchema(Env)
  type E = typeof Env.Type
  const m = new Map<string, unknown>()
  m.set('self', m)
  check('Map holding itself at an Unknown place', $.m, { m }, { m })
  class Box {
    self: unknown
  }
  const b = new Box()
  b.self = b
  check('class instance holding itself at an Unknown place', $.m, { m: b }, { m: b })
  check('Eq.is over the cyclic Map, read twice', Eq.is($.m, $.m), { m }, { m })
})

it('probe 2c: a held list or a related row under an Option at a place declaring none', () => {
  const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
  const Lines = Arr.keyed(Line, each => each.id)
  const Env = Schema.Struct({ lines: Lines })
  const $ = Path.forSchema(Env)
  type E = typeof Env.Type
  const whole = Keyed.make(Lines, [
    { id: 'a', qty: 1 },
    { id: 'b', qty: 5 },
  ])
  const part = Keyed.partial(Lines, [{ id: 'b', qty: 5 }])
  const anyBig = Arr.any($.lines, each => Eq.is(each.qty, 5))
  // Full env: the whole keyed list held under Option.some, where the Schema declares a list.
  const full = { lines: Option.some(whole) } as unknown as E
  check('any over Option.some(keyed) at a list place; partial holds Option.some(partial keyed)', anyBig, { lines: Option.some(part) }, full)
  check('same, full env plain (control)', anyBig, { lines: part }, { lines: whole })

  const Parent = Schema.Struct({ id: Schema.optionalKey(Schema.Int) })
  const Child = Schema.Struct({ n: Schema.Int })
  const Follows = Relation.make('follows', Child, { cardinality: 'many' })
  const P = Schema.Struct({ row: Parent })
  const { row } = Path.forSchema(P)
  type PE = typeof P.Type
  const held = Relation.withRows({}, Follows, [{ n: 1 }], { whole: true })
  const penv = { row: Option.some(held) } as unknown as PE
  const anyOne = Relation.any(row, Follows, each => Eq.is(each.n, 1))
  check('Relation.any through Option.some at a Struct place (form value)', anyOne, penv, penv)
  check('Relation.count through Option.some at a Struct place', Relation.count(row, Follows), penv, penv)
  check('Relation.any plain (control)', anyOne, { row: held }, { row: held })
})

it('flush', () => {
  appendFileSync(LOG, `=== probe 2\n${log.join('\n')}\n`)
  expect(log.length).toBeGreaterThan(0)
})
```

### `zz-rr-3.test.ts`

```ts
// Reader review probe 3 (2026-12-19): where the cyclic-Map residualize throws, and whether a
// Map that does not hold itself (or a Map at a ReadonlyMap place) residualizes.
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Expr, Path } from '@doeixd/metakit'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'

it('probe 3', () => {
  const out: Array<string> = []
  const Env = Schema.Struct({ m: Schema.Unknown })
  const $ = Path.forSchema(Env)
  const attempt = (name: string, m: unknown): void => {
    try {
      const residual = Expr.residualize($.m, { m })
      out.push(`${name}: residual=${Expr.show(residual).slice(0, 60)} ref=${String(Result.merge(Expr.evalResult($.m, { m })))}`)
    } catch (e) {
      const stack = String((e as Error).stack).split('\n').slice(0, 8).join(' | ')
      out.push(`${name}: THROWS ${stack}`)
    }
  }
  attempt('flat Map', new Map([['a', 1]]))
  const cyc = new Map<string, unknown>()
  cyc.set('self', cyc)
  attempt('Map holding itself', cyc)
  const nested = new Map<string, unknown>([['inner', new Map([['x', 1]])]])
  attempt('Map holding a Map', nested)
  appendFileSync(LOG, `=== probe 3\n${out.join('\n')}\n`)
  expect(out.length).toBe(3)
})
```

### `zz-rr-4.test.ts`

```ts
// Reader review probe 4 (2026-12-19): arr.with / arr.append whose list operand is a residual
// node that still holds a literal list (If, arr.at, keep) rather than a literal itself:
// keepReadOperand (5b3de98f6) restores only a direct literal operand.
import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Arr, Eq, Expr, Node, Path, Sets } from '@doeixd/metakit'
import { evalNode, residualizeNode, sameAnswer } from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'

const show = (v: unknown): string =>
  JSON.stringify(v, (_, x) =>
    x instanceof Set ? `Set(${[...x].join(',')})` : Option.isOption(x) ? `Option(${String(x)})` : x,
  )

it('probe 4', () => {
  const out: Array<string> = []
  const Env = Schema.Struct({
    ta: Schema.Array(Text.schema),
    tb: Schema.Array(Text.schema),
    tl: Schema.Array(Schema.Array(Text.schema)),
    oa: Schema.Array(Schema.Option(Schema.Int)),
    ob: Schema.Array(Schema.Option(Schema.Int)),
    sa: Schema.Array(Sets.of(Text.schema)),
    sb: Schema.Array(Sets.of(Text.schema)),
    c: Schema.Boolean,
    i: Schema.Int,
    k: Schema.String,
    t: Schema.NullOr(Text.schema),
    n: Schema.NullOr(Schema.Int),
    el: Schema.Array(Text.schema),
  })
  const $ = Path.forSchema(Env)
  const known = {
    ta: ['x'],
    tb: ['y'],
    tl: [['x']],
    oa: [Option.some(1)],
    ob: [Option.none()],
    sa: [new Set(['q'])],
    sb: [new Set(['r'])],
    el: ['b', 'a'],
  }
  const full = { ...known, c: true, i: 0, k: 'x', t: null, n: 5 }
  const when = <A,>(a: Expr.Expr<never, A>, b: Expr.Expr<never, A>) =>
    Expr.when($.c, { then: a as never, else: b as never }).node
  const operands: ReadonlyArray<readonly [string, string, Node.Node]> = [
    ['text', 'Path (control)', $.ta.node],
    ['text', 'If(c, ta, tb)', when($.ta as never, $.tb as never)],
    ['text', 'arr.at(tl, i)', Arr.at($.tl, $.i).node],
    ['text', 'keep(ta where e == k)', Arr.keep($.ta, each => Eq.is(each, $.k)).node],
    ['option', 'Path (control)', $.oa.node],
    ['option', 'If(c, oa, ob)', when($.oa as never, $.ob as never)],
    ['set', 'Path (control)', $.sa.node],
    ['set', 'If(c, sa, sb)', when($.sa as never, $.sb as never)],
  ]
  const values: Record<string, ReadonlyArray<readonly [string, Node.Node]>> = {
    text: [['t (null)', $.t.node]],
    option: [
      ['n (5)', $.n.node],
      ['t-as-null', $.t.node],
    ],
    set: [['el ([b,a])', $.el.node]],
  }
  for (const [kind, name, list] of operands) {
    for (const [vname, value] of values[kind]!) {
      for (const [opName, node] of [
        ['append', Node.Call({ op: Arr.appendOp, args: [list, value] })],
        ['with 0', Node.Call({ op: Arr.withOp, args: [list, Node.Lit({ value: 0 }), value] })],
      ] as const) {
        const ref = evalNode(node, full)
        const residual = residualizeNode(node, known)
        const got = evalNode(residual, full)
        const same = sameAnswer(ref, got)
        out.push(
          `${same ? 'AGREE' : 'DIFFER'} ${opName}(${name}, ${vname})\n  ref=${show(ref)}\n  res=${show(got)}`,
        )
      }
    }
  }
  appendFileSync(LOG, `=== probe 4\n${out.join('\n')}\n`)
  expect(out.length).toBeGreaterThan(0)
})
```

### `zz-rr-5.test.ts`

```ts
// Reader review probe 5 (2026-12-19): the equality laws (reflexive is, in [], and(false, _),
// equals(null, _)) over a read left unknown, across Schemas a value can hold in a shape the
// equality kernel refuses (row 267 C; boundaryShapes awkwardInRecord, extraKeys, opaqueEquality,
// plainOption, undeclaredShape).
import { BigDecimal, DateTime, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Bool, Eq, Node, Path, Sets } from '@doeixd/metakit'
import { evalNode, residualizeNode, sameAnswer } from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'
import * as Arr from '@doeixd/metakit'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'

class Pt {
  constructor(readonly x: number) {}
}

const show = (v: unknown): string => {
  try {
    return JSON.stringify(v, (_, x) => (typeof x === 'number' && !Number.isFinite(x) ? String(x) : x))
  } catch {
    return String(v)
  }
}

it('probe 5', () => {
  const out: Array<string> = []
  let agree = 0
  const cases: ReadonlyArray<readonly [string, Schema.Top, ReadonlyArray<readonly [string, unknown]>]> = [
    ['Unknown', Schema.Unknown, [
      ['Map', new Map([['a', 1]])],
      ['class', new Pt(1)],
      ['NaN', NaN],
      ['{a:NaN}', { a: NaN }],
      ['Option.some(NaN)', Option.some(NaN)],
      ['typed array', new Uint8Array([1])],
      ['symbol-keyed', { [Symbol('s')]: 1 }],
    ]],
    ['Struct({a:Number})', Schema.Struct({ a: Schema.Number }), [
      ['{a:NaN}', { a: NaN }],
      ['{a:1, extra:NaN}', { a: 1, extra: NaN }],
      ['{a:1, extra:"\\0"}', { a: 1, extra: '\u0000' }],
      ['class Pt-like {a:1} with proto', Object.assign(Object.create({ z: 1 }), { a: 1 })],
    ]],
    ['Struct({})', Schema.Struct({}), [
      ['Option.some(NaN)', Option.some(NaN)],
      ['Option.none()', Option.none()],
      ['{x:NaN}', { x: NaN }],
    ]],
    ['Struct({s:String})', Schema.Struct({ s: Schema.String }), [
      ['{s:"\\uD800"}', { s: '\uD800' }],
      ['{s:"a\\0"}', { s: 'a\u0000' }],
    ]],
    ['Option(Struct({a:Number}))', Schema.Option(Schema.Struct({ a: Schema.Number })), [
      ['some({a:NaN})', Option.some({ a: NaN })],
      ['plain {_tag:Some,value:{a:NaN}}', { _tag: 'Some', value: { a: NaN } }],
    ]],
    ['Array(Number)', Schema.Array(Schema.Number), [
      ['[NaN]', [NaN]],
      ['Set([NaN]) where array declared', new Set([NaN])],
    ]],
    ['Sets.of(Number)', Sets.of(Schema.Number), [['Set([1])', new Set([1])]]],
    ['Record(String,Number)', Schema.Record(Schema.String, Schema.Number), [['{k:NaN}', { k: NaN }]]],
    ['DateTimeUtc', Schema.DateTimeUtc, [['epoch', DateTime.makeUnsafe(0)]]],
    ['BigDecimal', Schema.BigDecimal, [['1.50', BigDecimal.make(150n, 2)]]],
    ['ReadonlyMap', Schema.ReadonlyMap(Schema.String, Schema.Number), [['Map', new Map([['a', 1]])]]],
    ['Text', Text.schema, [['"ok"', 'ok']]],
    ['Redacted(String)', Schema.Redacted(Schema.String), []],
  ]
  for (const [sname, schema, values] of cases) {
    const Env = Schema.Struct({ x: schema, y: Schema.Int })
    const $ = Path.forSchema(Env) as unknown as { x: { node: Node.Node }; y: { node: Node.Node } }
    const x = $.x.node
    const nodes: ReadonlyArray<readonly [string, Node.Node]> = [
      ['is(x,x)', Node.Call({ op: Eq.isOp, args: [x, x] })],
      ['in(x,[])', Node.Call({ op: Eq.inOp, args: [x, Node.Lit({ value: [] })] })],
      ['and(false, is(x,x))', Node.Call({ op: Bool.andOp, args: [Node.Lit({ value: false }), Node.Call({ op: Eq.isOp, args: [x, x] })] })],
      ['or(true, is(x,y))', Node.Call({ op: Bool.orOp, args: [Node.Lit({ value: true }), Node.Call({ op: Eq.isOp, args: [x, $.y.node] })] })],
      ['equals(null-y, x)', Node.Call({ op: Eq.equalsOp, args: [Node.Lit({ value: null }), x] })],
    ]
    for (const [vname, value] of values) {
      const full = { x: value, y: 1 }
      for (const [nname, node] of nodes) {
        for (const partial of [{}, { y: 1 }, full]) {
          let line: string
          try {
            const ref = evalNode(node, full)
            const residual = residualizeNode(node, partial)
            const got = evalNode(residual, full)
            const same = sameAnswer(ref, got)
            if (same) {
              agree++
              continue
            }
            line = `DIFFER ${sname} x=${vname} ${nname} partial=${Object.keys(partial).join(',') || '{}'}\n  ref=${show(ref)}\n  res=${show(got)}`
          } catch (e) {
            line = `THROWS ${sname} x=${vname} ${nname} partial=${Object.keys(partial).join(',') || '{}'}: ${String(e).slice(0, 120)}`
          }
          out.push(line)
        }
      }
    }
  }
  void Arr
  appendFileSync(LOG, `=== probe 5 (agree ${agree})\n${out.join('\n')}\n`)
  expect(agree).toBeGreaterThan(0)
})
```

### `zz-rr-6.test.ts`

```ts
// Reader review probe 6 (2026-12-19): a seeded differential over every way a full environment
// splits into a known part: fields dropped at each depth, a struct inside an Option or a list
// held in part, a keyed list held in part (`Keyed.partial`), absent ancestors of each form
// (null, none, missing key), awkward values in records (NaN, NUL, lone surrogate).
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Rec, Sets, Str } from '@doeixd/metakit'
import { sameAnswer } from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'
import * as Keyed from '@doeixd/metakit/keyed'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'

const Inner = Schema.Struct({ p: Schema.Int, q: Schema.String })
const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Lines = Arr.keyed(Line, each => each.id)
const Item = Schema.Struct({ n: Schema.Number, s: Schema.String })
const Env = Schema.Struct({
  r: Schema.Struct({ a: Schema.Int, b: Schema.NullOr(Text.schema), o: Schema.Option(Inner) }),
  nr: Schema.NullOr(Schema.Struct({ a: Schema.Int, s: Schema.String })),
  ok: Schema.optionalKey(Schema.Struct({ a: Schema.Int })),
  lines: Lines,
  xs: Schema.Array(Item),
  ol: Schema.Option(Schema.Array(Item)),
  tags: Sets.of(Text.schema),
  k: Schema.Int,
})
type E = typeof Env.Type
const $ = Path.forSchema(Env)

const mk = (rows: ReadonlyArray<typeof Line.Type>) => Keyed.make(Lines, rows)

const fulls: ReadonlyArray<E> = [
  {
    r: { a: 1, b: 'x', o: Option.some({ p: 2, q: 'y' }) },
    nr: { a: 3, s: 'ok' },
    ok: { a: 4 },
    lines: mk([{ id: 'a', qty: 1 }, { id: 'b', qty: 5 }]),
    xs: [{ n: 1, s: 'x' }, { n: 2, s: 'y' }],
    ol: Option.some([{ n: 3, s: 'z' }]),
    tags: new Set(['t']),
    k: 2,
  },
  {
    r: { a: 0, b: null, o: Option.none() },
    nr: null,
    lines: mk([]),
    xs: [],
    ol: Option.none(),
    tags: new Set(),
    k: 0,
  },
  {
    r: { a: -1, b: '\uD800', o: Option.some({ p: 0, q: 'a\u0000' }) },
    nr: { a: 1, s: 'a\u0000b' },
    ok: { a: 0 },
    lines: mk([{ id: 'b', qty: 2 }, { id: 'c', qty: 0 }]),
    xs: [{ n: NaN, s: 'x' }, { n: 1, s: 'a\u0000' }],
    ol: Option.some([{ n: Infinity, s: '' }]),
    tags: new Set(['\uDC00', 'a']),
    k: 1,
  },
]

const exprs: ReadonlyArray<readonly [string, Expr.Expr<E, unknown>]> = [
  ['r.a + k', Num.add($.r.a, $.k)],
  ['r.o.p', $.r.o.p],
  ['r.o (Option struct)', $.r.o],
  ['is(r, r)', Eq.is($.r, $.r)],
  ['nr.a', $.nr.a],
  ['is(nr.s, "ok")', Eq.is($.nr.s, 'ok')],
  ['ok.a', $.ok.a],
  ['getOrElse(nr.a, k)', Opt.getOrElse($.nr.a, $.k)],
  ['b len', Str.len($.r.b)],
  ['sum xs.n', Arr.sum($.xs, each => each.n)],
  ['any xs.s == "x"', Arr.any($.xs, each => Eq.is(each.s, 'x'))],
  ['every xs.n > k', Arr.every($.xs, each => Ord.gt(each.n, $.k))],
  ['find xs.n > k', Arr.find($.xs, each => Ord.gt(each.n, $.k))],
  ['keep xs.n >= k', Arr.keep($.xs, each => Ord.gte(each.n, $.k))],
  ['count lines.qty > k', Arr.count($.lines, each => Ord.gt(each.qty, $.k))],
  ['any lines.id == "b"', Arr.any($.lines, each => Eq.is(each.id, 'b'))],
  ['every lines.id == "b"', Arr.every($.lines, each => Eq.is(each.id, 'b'))],
  ['find lines.id == "b"', Arr.find($.lines, each => Eq.is(each.id, 'b'))],
  ['sum lines.qty where id == "b"', Arr.sum($.lines, each => each.qty, each => Eq.is(each.id, 'b'))],
  ['the lines.qty where id == "c"', Arr.the($.lines, each => each.qty, each => Eq.is(each.id, 'c'))],
  ['keep lines.id == "b"', Arr.keep($.lines, each => Eq.is(each.id, 'b'))],
  ['keep lines.id != "b"', Arr.keep($.lines, each => Bool.not(Eq.is(each.id, 'b')))],
  ['byKey lines "b"', Arr.byKey($.lines, 'b')],
  ['sum ol.n', Arr.sum($.ol, each => each.n)],
  ['tags', $.tags],
  ['is(tags, tags)', Eq.is($.tags, $.tags)],
  ['rec.get r.o', Rec.get($.r, each => each.o)],
]

// Seeded.
let seed = 20261219
const rand = (): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return seed / 0x7fffffff
}

/** One random known part of `value`: each key kept, dropped, or known in part. */
const partOf = (value: unknown, depth: number): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (Keyed.isKeyed(value as never)) {
    const rows = (value as { toArray: () => ReadonlyArray<typeof Line.Type> }).toArray()
    const r = rand()
    if (r < 0.4) return value
    return Keyed.partial(Lines, rows.filter(() => rand() < 0.5))
  }
  if (Option.isOption(value)) {
    return Option.isSome(value) && rand() < 0.5 ? Option.some(partOf(value.value, depth + 1)) : value
  }
  if (Array.isArray(value)) {
    return rand() < 0.6 ? value : value.map(each => partOf(each, depth + 1))
  }
  if (value instanceof Set) return value
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value)) {
    const r = rand()
    if (r < 0.3) continue
    out[key] = r < 0.6 ? field : partOf(field, depth + 1)
  }
  return out
}

it('probe 6', () => {
  const out: Array<string> = []
  let agree = 0
  for (const full of fulls) {
    for (let trial = 0; trial < 120; trial++) {
      const partial = trial === 0 ? {} : trial === 1 ? full : partOf(full, 0)
      for (const [name, expr] of exprs) {
        try {
          const ref = Result.merge(Expr.evalResult(expr, full))
          const residual = Expr.residualize(expr, partial as Expr.PartialEnv<E>)
          const got = Result.merge(Expr.evalResult(residual, full))
          if (sameAnswer(ref, got)) {
            agree++
            continue
          }
          out.push(
            `DIFFER ${name} full#${fulls.indexOf(full)} trial ${trial}\n  ref=${String(JSON.stringify(ref))}\n  res=${String(JSON.stringify(got))}\n  residual=${Expr.show(residual)}`,
          )
        } catch (e) {
          out.push(`THROWS ${name} full#${fulls.indexOf(full)} trial ${trial}: ${String(e).slice(0, 160)}`)
        }
      }
    }
  }
  appendFileSync(LOG, `=== probe 6 (agree ${agree}, other ${out.length})\n${out.slice(0, 60).join('\n')}\n`)
  expect(agree).toBeGreaterThan(0)
})
```

### `zz-rr-7.test.ts`

```ts
// Reader review probe 7 (2026-12-19): related rows under a fold's element (`lookupBound`, which
// reads the element by plain property access), a related slot held through a getter
// (boundaryShapes changingGetter), and folds whose body reads the list they fold (#803,
// boundaryShapes foldReadsOwnList) with the list known in part.
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Arr, Eq, Expr, Ord, Path } from '@doeixd/metakit'
import { sameAnswer } from '@doeixd/metakit/build'
import * as Relation from '@doeixd/metakit/relation'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'
const out: Array<string> = []
const check = <E,>(name: string, expr: Expr.Expr<E, unknown>, partial: unknown, env: E): void => {
  try {
    const ref = Result.merge(Expr.evalResult(expr, env))
    const residual = Expr.residualize(expr, partial as Expr.PartialEnv<E>)
    const got = Result.merge(Expr.evalResult(residual, env))
    out.push(
      `${sameAnswer(ref, got) ? 'AGREE' : 'DIFFER'} ${name}\n  ref=${JSON.stringify(ref)}\n  res=${JSON.stringify(got)}\n  residual=${Expr.show(residual).slice(0, 200)}`,
    )
  } catch (e) {
    out.push(`THROWS ${name}: ${String(e).slice(0, 160)}`)
  }
}

it('probe 7a: related rows under a fold element, the slot behind a getter', () => {
  const Parent = Schema.Struct({ id: Schema.Int })
  const Child = Schema.Struct({ n: Schema.Int })
  const Follows = Relation.make('follows', Child, { cardinality: 'many' })
  const Env = Schema.Struct({ parents: Schema.Array(Parent), k: Schema.Int })
  const $ = Path.forSchema(Env)
  type E = typeof Env.Type
  const plain = Relation.withRows({ id: 1 }, Follows, [{ n: 1 }], { whole: true })
  const slotKey = Reflect.ownKeys(plain).find(key => key !== 'id')!
  let calls = 0
  const getter = { id: 1 }
  Object.defineProperty(getter, slotKey, {
    enumerable: true,
    get: () => {
      calls++
      return { rows: [{ n: calls === 1 ? 1 : 2 }], whole: true }
    },
  })
  const expr = Arr.any($.parents, p => Relation.any(p, Follows, c => Eq.is(c.n, 1)))
  check('plain slot (control)', expr, { parents: [plain] }, { parents: [plain], k: 0 })
  const env = { parents: [getter], k: 0 } as unknown as E
  check('getter slot, parents known', expr, { parents: [getter] }, env)
  out.push(`  getter ran ${calls} time(s)`)
  check('getter slot, nothing known', expr, {}, env)
  const top = Relation.any($.parents as never, Follows, (c: never) => Eq.is((c as { n: never }).n, 1))
  void top
})

it('probe 7b: a fold body reading the list it folds, list known in part', () => {
  const Item = Schema.Struct({ n: Schema.Int, s: Schema.String })
  const Env = Schema.Struct({ xs: Schema.Array(Item), k: Schema.Int })
  const $ = Path.forSchema(Env)
  type E = typeof Env.Type
  const xs = [
    { n: 1, s: 'a' },
    { n: 3, s: 'b' },
    { n: 3, s: 'a\u0000' },
  ]
  const env: E = { xs, k: 2 }
  const exprs: ReadonlyArray<readonly [string, Expr.Expr<E, unknown>]> = [
    ['count n > sum xs', Arr.count($.xs, e => Ord.gt(e.n, Arr.sum($.xs, f => f.n)))],
    ['any: some other row equal n', Arr.any($.xs, e => Ord.gt(Arr.count($.xs, f => Eq.is(f.n, e.n)), 1))],
    ['every: s == first s', Arr.every($.xs, e => Eq.is(e.s, Arr.find($.xs, f => Ord.gt(f.n, $.k), f => f.s)))],
    ['sum of count of own list', Arr.sum($.xs, e => Arr.count($.xs, f => Ord.lt(f.n, e.n)))],
  ]
  const partials: ReadonlyArray<readonly [string, unknown]> = [
    ['xs only', { xs }],
    ['k only', { k: 2 }],
    ['xs rows in part', { xs: [{ n: 1 }, { s: 'b' }, { n: 3, s: 'a\u0000' }], k: 2 }],
    ['all', env],
    ['nothing', {}],
  ]
  for (const [name, expr] of exprs)
    for (const [pname, partial] of partials) check(`${name} [${pname}]`, expr, partial, env)
})

it('flush', () => {
  appendFileSync(LOG, `=== probe 7\n${out.join('\n')}\n`)
  expect(out.length).toBeGreaterThan(0)
})
```

### `zz-rr-8.test.ts`

```ts
// Reader review probe 8 (2026-12-19): two reads of one place that differ only in their forms
// (1e0399f07): is the residualizer's `same` (Node.key + keyWithin) blind to the forms, so the
// reflexive and idempotent laws fold reads evaluation reads differently?
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Bool, Eq, Expr, Node, Num, Opt, Path } from '@doeixd/metakit'
import { evalNode, residualizeNode, sameAnswer } from '@doeixd/metakit/build'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'

it('probe 8', () => {
  const out: Array<string> = []
  const places: ReadonlyArray<readonly [string, Schema.Top, ReadonlyArray<unknown>]> = [
    ['Struct({a?:Int})', Schema.Struct({ a: Schema.optionalKey(Schema.Int) }), [Option.some({ a: 1 }), Option.none(), { a: 1 }]],
    ['Struct({})', Schema.Struct({}), [Option.some(1), Option.none(), {}]],
    ['Unknown', Schema.Unknown, [Option.some(1), Option.none(), 1]],
    ['Int', Schema.Int, [Option.some(1), 1]],
    ['Option(Int)', Schema.Option(Schema.Int), [Option.some(1), 1, Option.none()]],
    ['Boolean', Schema.Boolean, [Option.some(true), true]],
  ]
  for (const [name, schema, values] of places) {
    const Env = Schema.Struct({ x: schema })
    const typed = (Path.forSchema(Env) as unknown as { x: { node: Node.PathNode } }).x.node
    const raw = (Path.of<{ x: unknown }>() as unknown as { x: { node: Node.PathNode } }).x.node
    out.push(`${name}: typed forms=${JSON.stringify(typed.forms)} raw forms=${JSON.stringify(raw.forms)} key same=${Node.key(typed) === Node.key(raw)}`)
    const nodes: ReadonlyArray<readonly [string, Node.Node]> = [
      ['is(typed, raw)', Node.Call({ op: Eq.isOp, args: [typed, raw] })],
      ['is(raw, typed)', Node.Call({ op: Eq.isOp, args: [raw, typed] })],
      ['and(typed, raw)', Node.Call({ op: Bool.andOp, args: [typed, raw] })],
      ['or(raw, typed)', Node.Call({ op: Bool.orOp, args: [raw, typed] })],
      ['coalesce(typed, raw)', Node.Call({ op: Opt.coalesceOp, args: [typed, raw] })],
      ['coalesce(raw, typed)', Node.Call({ op: Opt.coalesceOp, args: [raw, typed] })],
    ]
    void Expr
    for (const value of values) {
      const env = { x: value }
      for (const [nname, node] of nodes) {
        try {
          const ref = evalNode(node, env)
          const residual = residualizeNode(node, {})
          const got = evalNode(residual, env)
          if (!sameAnswer(ref, got))
            out.push(`  DIFFER ${nname} x=${String(value)}\n    ref=${JSON.stringify(ref)}\n    res=${JSON.stringify(got)}\n    residual=${JSON.stringify(Node.key(residual))}`)
        } catch (e) {
          out.push(`  THROWS ${nname} x=${String(value)}: ${String(e).slice(0, 120)}`)
        }
      }
    }
  }
  void Num
  void Result
  appendFileSync(LOG, `=== probe 8\n${out.join('\n')}\n`)
  expect(out.length).toBeGreaterThan(0)
})
```

### `zz-rr-9.test.ts`

```ts
// Reader review probe 9 (2026-12-19): the write half of a fold. A `patch` whose source list is
// known but whose test or written value is not is kept with its source baked as a literal
// (partialRows `kept`), and patchFold's hold plan reads the row Schema off its source node
// (`nodeListAst(rowsSource)`), which a literal does not carry.
import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Eq, Expr, Node, Path, Sets, patchFold } from '@doeixd/metakit'
import { evalNode, residualizeNode, sameAnswer } from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'
const show = (v: unknown): string =>
  JSON.stringify(v, (_, x) =>
    x instanceof Set ? `Set(${[...x].join(',')})` : Option.isOption(x) ? `Option(${String(x)})` : x,
  )

it('probe 9', () => {
  const out: Array<string> = []
  const Row = Schema.Struct({
    id: Schema.String,
    t: Text.schema,
    o: Schema.optionalKey(Schema.Option(Schema.Int)),
    s: Sets.of(Text.schema),
  })
  const Env = Schema.Struct({
    xs: Schema.Array(Row),
    k: Schema.String,
    v: Schema.NullOr(Text.schema),
    n: Schema.NullOr(Schema.Int),
    el: Schema.Array(Text.schema),
  })
  const $ = Path.forSchema(Env)
  type E = typeof Env.Type
  const xs = [{ id: 'a', t: 'x', s: new Set(['q']) }]
  const full = { xs, k: 'a', v: null, n: 5, el: ['b', 'a'] }
  const patch = (field: string, value: Node.Node): Node.Node => {
    const b = Node.binder()
    return Node.Rows({
      fold: patchFold,
      over: Node.RowsOver.List({ list: $.xs.node }),
      where: Option.some(Eq.is(Path.make<E, string>(['id'], Option.some(Schema.String.ast), b), $.k).node),
      value: Option.none(),
      set: [[field, value]],
      binder: b,
    })
  }
  const cases: ReadonlyArray<readonly [string, Node.Node]> = [
    ['t := v (null into text)', patch('t', $.v.node)],
    ['o := n (5 into absent optionalKey Option)', patch('o', $.n.node)],
    ['s := el (list into a set field)', patch('s', $.el.node)],
  ]
  for (const [name, node] of cases) {
    for (const [pname, partial] of [
      ['xs known, k and value unknown', { xs }],
      ['xs and k known, value unknown', { xs, k: 'a' }],
      ['xs and value known, k unknown', { xs, v: null, n: 5, el: ['b', 'a'] }],
      ['nothing known', {}],
      ['all known', full],
    ] as const) {
      const ref = evalNode(node, full)
      const residual = residualizeNode(node, partial)
      const got = evalNode(residual, full)
      out.push(`${sameAnswer(ref, got) ? 'AGREE' : 'DIFFER'} ${name} [${pname}]\n  ref=${show(ref)}\n  res=${show(got)}\n  residual=${Node.key(residual).slice(0, 160)}`)
    }
  }
  void Expr
  appendFileSync(LOG, `=== probe 9\n${out.join('\n')}\n`)
  expect(out.length).toBeGreaterThan(0)
})
```

### `zz-rr-10.test.ts`

```ts
// Reader review probe 10 (2026-12-19): the sibling reader that shares partial.ts and
// partialRows.ts (`Expr.judge`), on the shapes of probes 1-3: where else the faults live.
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { Arr, Eq, Expr, Ord, Path, Verdict } from '@doeixd/metakit'

const LOG =
  'C:/Users/Patrick/AppData/Local/Temp/claude/3ca5b5f332104bb5/0c5ef91d-388a-4059-b1ed-4b16c473c94c/scratchpad/rr.log'

const verdict = (f: () => unknown): string => {
  try {
    const v = f() as Verdict.Verdict
    return Verdict.match(v, {
      True: () => 'True',
      False: () => 'False',
      Unknown: () => 'Unknown',
    })
  } catch (e) {
    return `THROWS ${String(e).slice(0, 100)}`
  }
}

it('probe 10', () => {
  const out: Array<string> = []
  // Cycles: a plain record holding itself (judge reads without the read-once walk), a Map.
  const Env = Schema.Struct({ m: Schema.Unknown, k: Schema.Int })
  const $ = Path.forSchema(Env)
  type E = typeof Env.Type
  const plain: Record<string, unknown> = {}
  plain['self'] = plain
  const map = new Map<string, unknown>()
  map.set('self', map)
  for (const [name, m] of [['plain record holding itself', plain], ['Map holding itself', map]] as const) {
    const expr = Eq.is($.k, 1)
    const env = { m, k: 1 } as E
    const pred = Expr.when(Eq.is($.m, $.m) as never, { then: true, else: Eq.is($.k, 1) })
    out.push(`${name}: ref(is k 1)=${String(Result.merge(Expr.evalResult(expr, env)))} judge(is k 1)=${verdict(() => Expr.judge(expr, env))} judge(is(m,m)?..)=${verdict(() => Expr.judge(pred as never, env))}`)
    try {
      Expr.residualize(Eq.is($.m, $.m) as never, env)
      out.push(`  residualize is(m,m): ok`)
    } catch (e) {
      out.push(`  residualize is(m,m): THROWS ${String(e).slice(0, 80)}`)
    }
  }

  // Refusal order (probe 1's `the`): two known passes, then an unknown row that refuses.
  const Row = Schema.Struct({ useK: Schema.Boolean, n: Schema.Number, s: Schema.String })
  const E2 = Schema.Struct({ list: Schema.Array(Row), k: Schema.Number })
  const p = Path.forSchema(E2)
  const list = [
    { useK: false, n: 1, s: 'x' },
    { useK: false, n: 2, s: 'x' },
    { useK: true, n: 3, s: 'x' },
  ]
  const theIsNull = Expr.when(
    Ord.gt(Arr.the(p.list, each => each.n, each => Expr.when(each.useK, { then: Eq.is(p.k, 1), else: Eq.is(each.s, 'x') })), 0) as never,
    { then: true, else: false },
  )
  out.push(`the-ambiguous: ref=${JSON.stringify(Result.merge(Expr.evalResult(theIsNull as never, { list, k: NaN })))} judge over {list}=${verdict(() => Expr.judge(theIsNull as never, { list } as never))}`)

  // Forms not applied at a fold source (probe 2c): the keyed list under Option.some at a list place.
  const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
  const Lines = Arr.keyed(Line, each => each.id)
  void Lines
  void Option
  appendFileSync(LOG, `=== probe 10\n${out.join('\n')}\n`)
  expect(out.length).toBeGreaterThan(0)
})
```
