# Audit probe: divergences of the K40/K41 classes elsewhere in `src` (2026-12-16)

A coordinator audit, read and grepped at `ac120aff0` to `be63d9227`, run the same day the
31 defects of `#788` to `#818` were classified into rows 267 and 268 (K40 and K41). Method:
search for other places answering a settled kernel question (the census of rule 32 applied by
hand), then probe the one concrete divergence found end to end. **Confirmed** means a
reproduction was run; **candidate** means the copies exist and their disagreement is not yet
probed. Scratch probes were test files run with `npx vitest run` from the repository root and
removed after their output was recorded here; `#819` carries the confirmed one's regression.

## Confirmed: two `holdsNul` walks disagree, and compiled equality answers where the reference refuses

`holdsNul` is exported twice with different signatures and different descents:

- `nodeText.ts:379` (`holdsNul(values)`, via `valueHoldsNul` at `:359`): descends into an
  `Option` (`:364`), a held list, a `Set`, arrays and plain objects by enumerable keys.
- `loweredBase.ts:347` (`holdsNul(value, seen)`, via `hasNul` at `:170`): descends into sets
  (`setItems`), keyed tables (`tableRows`), arrays and plain objects by own names. An `Option`
  instance is none of those and is not plain (`:360`), so it returns `false` without descending.

Probe (vitest, 2026-12-16):

```ts
import { Option } from 'effect'
holdsNul([Option.some('a\u0000b')])        // nodeText: true
loweredHoldsNul(Option.some('a\u0000b'))   // loweredBase: false
```

A class instance holding NUL text and a non-enumerable NUL property agree (both `false` in
both walks), so the divergence is the `Option` descent — and, by the same shape, any host form
the lowered walk does not descend into. End to end, the `#789` shape with NUL text in place of
`NaN`:

```ts
const R = Schema.Struct({ s: Schema.Option(Schema.String) })
const S = Schema.Struct({ a: R })
const p = Path.from(S)
const goal = Eq.is(p.a, p.a)
const env = { a: { s: Option.some('a\u0000b') } }
Expr.evalResult(goal, env)   // Failure (unportable at eq.is)
Compile.expr(goal)(env)      // { ok: true, value: true }
```

The compiled screen is `loweredOps.ts:150` over `loweredBase.holdsNul`. This is K40's class
(one equality, two walks) reached from the lowered side; row 267 C's one kernel has to include
the lowered walk's descents, which the lowered entry cannot import from `nodeText` for bytes
(rule 14) — the plan's answer is one traversal both sides share, wherever it lives. Filed as
`#819`.

## Confirmed copies (read, not probed for disagreement)

- **`isPlainObject`/`isPlainRecord`/`isPlain`, about ten definitions** beside the shared
  `plain.ts:2`: `artifactWire.ts:69`, `compileHeld.ts:37`, `hash.ts:136`,
  `journalRedactNormalize.ts:95`, `loweredBase.ts:140` (`isPlain`), `loweredObserved.ts:56`,
  `policyCompose.ts:29`, `prove/lowerLists.ts:80`, `stateCopy.ts:108`, `temporalShrink.ts:48`
  (`isPlainStruct`), `transitionObserveSchema.ts:16`, `wholeCheck.ts:197`. Two semantics at
  least: `wholeCheck`'s reads the captured platform prototype (`protoOf`/`objectProto`, item
  66's hardening against a swapped built-in) while `plain.ts` reads `Object.getPrototypeOf` as
  found — same answer today, different answer under a swapped `Object.getPrototypeOf`. P9
  recorded four; the count has grown.
- **Private seen-walks deciding semantics, in fifteen or more files** (`seen.has(value)`):
  `compileHeld.ts:51`, `compileNode.ts:227`, `graph/readiness.ts:24`,
  `guardExplainRedact.ts:197`, `historyRunner.ts:233`, `historyTypes.ts:245`,
  `keySelection.ts:59`, `loweredBase.ts:296,349,375` (three in one file), `loweredStructured.ts:56`,
  `mutantKinds.ts:300`, `nodeText.ts:288,362,395` (three), `operationDerived.ts:262`,
  `ops/eval.ts:66`, `ops/foreignCall.ts:27`. Each re-decides cycle handling, enumerable keys,
  and which host forms to descend into — the traversal item 66 made read-once and copy-based
  for the step, still open per walk elsewhere.
- **One substitution idiom copied four times**: `Node.Lit({ value: Option.getOrNull(Path.get(Path.make<unknown, unknown>(rest), value)) })`
  at `abstract/afterWrites.ts:105`, `fnSubstitute.ts:82`, `migrationAst.ts:280`, and in the
  `sqlKeyed.ts:215` variant. A kernel question ("the literal of a path's value in this supplied
  record") with four spellings.
- **`Schema.is` on the author's Schema outside the step, in 25 files** (counts by file:
  `transitionObserveSchema.ts` 4, `prove/shape.ts` 3, `conformanceValues.ts` 3,
  `transitionCommutes.ts` 2, `fnRun.ts` 2, `prove/fits.ts` 2, and single sites in `prove/`,
  `temporal*`, `pairs.ts`, `sqlKeyed.ts`, `machineRecords.ts`, `operation*`, among others).
  Row 268 C adopts item 66's premise condition for these; the census above is its starting list.

## Candidates (copies exist; disagreement not probed)

- **`BigDecimal` handled in three places**: the codec that makes them (`domain/fixed.ts:219`),
  the read that refuses or converts them at a declared scale (`heldForms.ts:336`), and the copy
  that rebuilds them on a learned prototype (`stateCopyDecimal.ts`, item 66's). Scale
  normalisation (units at a target scale) is computed in `heldForms.ts:383` and again in the
  domain codec; whether the two refuse the same values at the same scale was unprobed here —
  the second pass below probed it: they agree, because the codec delegates.
- **`-0` normalised in many places** (72 files mention `-0`): `readHeld` (`nodeText.ts:240`),
  `loweredBase.ts:490`, `keyFrom` (`loweredBase.ts:407`, `raw + 0`), `same`'s `a === 0 && b === 0`
  (`:433`). Each is a local decision that zero's sign is not stored; a site that forgets is
  `#789`'s shape with the sign instead of the wrapper. Probed in the second pass: eval, compile
  and kept agree at the sites that decide; the rest refuse or answer a different question.
- **Four identity systems for definitions** — `Node.key`, `definitionHash` domains,
  `schemaFingerprint` (`schemaInterface.ts:288`, for a target's Schema beyond the definition,
  row 97) and the artifact `fingerprint` (`artifactCanonical.ts:78`) — decided apart in rows 8,
  97, 98 and 140, with K38 (`#745`) the standing instance of two identities being read as one.
  No disagreement was found in this pass; the census of row 268 D is the guardrail.
- **Rule 17's file size**: fifteen files over 20,000 characters at this audit
  (`sqlStatements.ts` 66,406 bytes largest), as P8 recorded in December. Known, W3 step 5's;
  listed here because the largest are also the files with the densest private copies
  (`transitionObserveSchema.ts`, `prove/shape.ts`, `compileNode.ts`).

## Second pass (2026-12-16, later): the two candidates probed and cleared

**`BigDecimal`: held read and domain codec agree, by construction and by test.** The codec's
encode delegates to the held read (`domain/fixed.ts:234` calls `readHeldValue`), so they cannot
drift apart on encode; decode makes exact-scale values the read accepts. Probed at declared
scales 0 and 2 over: `123` units at scale 2 (both `123`), `1.234` at declared 2 (both refuse),
`1.5` at declared 0 (both refuse), `100` held at scale −2 (both `10000` at declared 2, `100` at
0), `0` at scale 5 (both `0`), `2^53+1` units and a `10^20` value at declared 0 (both refuse
`unsafe-integer`), and a plain number in place of a `BigDecimal` (both refuse ill-typed).
`Eq.is` over two fields holding `1.00` and `1` as `BigDecimal`s is `true`, agreeing with the
codec units (both `100` at scale 2). One clarification the probe forced: the evaluator does not
convert a `BigDecimal` host value to units on read (`Num.add` on such a field refuses
ill-typed) — arithmetic is over `Decimal.make` units by design, and `readHeldValue`'s only
consumer outside `heldForms.ts` itself is the domain codec. The SQL decimal lowering
(`sqlMulScaled.ts`) was not probed in this pass.

**`-0`: eval, compile and kept agree on the probed paths.** `Eq.is(x, 0)` at `x = -0` is `true`
in both `evalResult` and `Compile.expr`. `Arr.countDistinct` over rows `{-0}`, `{0}`, `{1}`
gives 2 fresh and 2 kept, and after a kept update moving a row to `-0` the maintained value
still equals fresh evaluation. The sites that treat `-0` as distinct or refuse it
(`conformanceValues.ts:40`'s shape counter, `hash.ts:151`'s leaf refusal,
`artifactSchema.ts:122`'s portability filter, `pairsOutcome.ts`'s stored-exact equality) are
refusals or a different question, named at their sites — census material under row 268, not
divergences found here.

## Third pass (2026-12-16, later): cleared candidates, and dead exports

**`wellFormed` ×3 agree.** `nodeOps.ts:194` and `loweredBase.ts:146` are the same hand loop
(the lowered copy is byte-for-byte the algorithm of the kernel one, minus an identity
fast-path), and `keptMap.ts:71`'s regex spelling agrees with both on thirteen strings:
empty, plain, lone high, lone low, a valid pair, high-high-low, low-high, high-x-low, a
maximal pair in context, two emoji, reversed emoji, and doubled-pair edges. Copies, yes
(K41's census); divergence, no.

**Kept distinct keys agree with fresh evaluation, refusal included.** `countDistinct` over
record keys (in either key order), `Date` keys equal by instant, and `Set` keys equal as sets
all refuse identically in fresh evaluation and in a kept pipeline — `ill-typed` at
`rows.countDistinct`, "expected a string, number, or boolean", same detail both sides.
Scalar keys only is the shared rule; the maintained reader does not invent its own.

**Integer edges agree.** `Num.add(MAX_SAFE_INTEGER, 1)` refuses `unsafe-integer` at `num.add`
with the same detail in `evalResult` and in `Compile.expr`; `Eq.is` at the safe-range edge and
`Eq.is` on an `Option` field agree. `Compile.expr` on `Arr.sum` throws
`LowerUnsupportedError` ("the fold sum has no lowering") where evaluation answers — a named
refusal at compile time (rule 11), not a divergence.

**SQL `mulScaled` agrees by reading; execution unprobed.** `sqlMulScaled.ts`'s floor-form
half-even (`r = ((p % d) + d) % d`, tie to the even quotient) gives the same neighbour as
`roundHalfEvenBig`'s truncation form on every negative case checked by hand (−15/10 → −2,
−25/10 → −2, −35/10 → −4, −16/10 → −2, −14/10 → −1); its `shift > 16 → exact * 0` shortcut is
sound because no product in the safe range reaches half of 10¹⁷; and its refusal chunks test
the same product, result and operand bounds evaluation tests (`ops/mulScaled.ts:45–52,63`), in
`numeric` on Postgres and in float on SQLite where the boundary values are still exactly
representable. Existing conformance samples include `num.mulScaled`
(`conformanceSamples.ts:54`); a executed-SQL differential was not run in this pass.

**Dead exports (slop), verified across `packages/`, `examples/` and `skills/`.** A heuristic
pass (every exported name in `src`, counted outside its defining file) returned 180
candidates, most of them public type surface a barrel re-exports — not findings. The
function-shaped subset was checked by name across the repository: ten are referenced in no
other file at all — `onOrAfter` (`domain/calendarDay.ts:149`), `termFromExpr`
(`keptMakeFolds.ts:46`), `extractRegion` (`keyedRegion.ts:231`) and `rebindBinder` (`:372`),
`isVerifiedHistory` (`historyTypes.ts:309`), `scalarListKind`/`scalarValueKind`
(`abstract/support.ts:313,373`), `answerStatesOf` (`machineTypes.ts:184`), and
`annotateMachinePass`/`lowerMachineClientPass` (`compileJsPipeline.ts:65,92`). The last two are
the notable pair: the pipelines that run use the private request forms
(`annotateMachineRequestPass`, `lowerMachineRequestPass`, carrying `clientOnly`), whose ids
are the same strings (`metakit.annotate.machine`) — two passes with one id, one of them dead.
Their siblings (`annotateTransitionPass`, `lowerTransitionPass`, `lowerMachinePass`) are used
in tests and pipelines. Ledger P22 carries this; rule 32's census, extended to exports, is
the guardrail (an export with no reference and no deliberate entry re-export is deleted or
listed with its reason). Row 269 and W12 item 68 carry these censuses, the exports census,
the traversal home and the landing criteria (§4.3, rules 33 to 35) from this report into the
plan on 2026-12-16.

## What this pass did not find

`structuredClone` is used nowhere in `src` to carry a verdict (only named in
`temporalReport.ts`'s comments, row 44 kept after T20). Aggregates no longer evaluate folds of
their own (row 92 held: `aggregatesRun.ts:11` imports `evalNode`). No second private
fingerprint remains in `tooling.ts` (`#660`'s shape: it reads `info.fingerprint` at `:228`).
