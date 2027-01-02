# Reader review: `Transition.can`, `Machine.affordances` and `Machine.intent`

- **Date:** 2026-12-14
- **Commit reviewed:** `6c0342fe7` (probes ran on `6debf0919`; no file under `packages/metakit/src` changed between them)
- **Reviewer:** Gemini 4 Neon (reader review run, read-only on source)
- **Reader under review:** guard prediction for transitions and state machines in `packages/metakit/src/can.ts` (`Transition.can`, `Machine.affordances`, `Machine.intent`), together with its callees in `packages/metakit/src/ops/judge.ts`, `ops/partial.ts`, `ops/partialRows.ts`, `ops/folds.ts`, `ops/kind.ts`, `ops/laws.ts`, `ops/lawsForeign.ts`, `ops/eq.ts`, `machineEachFold.ts`, `machineMessages.ts`, and `transitionLift.ts`.
- **Reference:** `Transition.step` (`packages/metakit/src/transitionStep.ts`, `transitionRun.ts`), `Machine.dispatch` / `Machine.dispatchClient` (`machineRun.ts`), `evalNode` (`ops/eval.ts`), and `packages/metakit/docs/semantics.md`.
- **Existing agreement tests reviewed:** `packages/metakit/test/guard-conformance.test.ts`, `can-options.test.ts`, `can-ill-typed-guard.test.ts`, and `guard-conformance.mutations.ts`.
- **Probes (outside the repository):** `C:/Users/Patrick/agent-briefs/probe-review/can/` (`probe-01` through `probe-05`; 32,000+ differential checks in `probe-04` plus 29 targeted probe tests).
- **Summary:** **4 High, 4 Medium, 3 Low.**

A transition's guard is a boolean expression that decides whether a step may run. Before all inputs are known, callers ask three readers whether a guard will hold: `Transition.can` judges one transition's guard against a partial environment, `Machine.affordances` sorts every transition tag of a machine into `available`, `disabled`, or `pending` from a partial state, and `Machine.intent` pairs one named machine arm's `can` check with a validated message builder. Four probes found cases where these readers give a wrong answer that `Transition.step` contradicts.

## What the reader answers, and the claim behind each answer

| Export | Answer kind | Claim against the reference (`Transition.step` / `Machine.dispatch`) |
| --- | --- | --- |
| `Transition.can` | `Verdict.True` | `transition.when` evaluates to `true` on every admitted completion; `step` does not fail with `Guard` or `GuardRefused`. |
| `Transition.can` | `Verdict.False(None)` | `transition.when` evaluates to `false`, `null`, or `undefined` on every admitted completion; `step` fails with `Why.Guard`. |
| `Transition.can` | `Verdict.False(Some(refusal))` | `transition.when` refuses (or yields a non-boolean value); `step` fails with `Why.GuardRefused` carrying that refusal. |
| `Transition.can` | `Verdict.Unknown` | Insufficient known fields, an opaque term, or a missing foreign implementation leaves the guard open. |
| `Machine.affordances` | `available` | `can(arm, { state }, options)` is `True`; the arm's guard holds for every admitted input and supplied completion. |
| `Machine.affordances` | `disabled` | `can(arm, { state }, options)` is `False`; the arm's guard fails or refuses for every admitted input and supplied completion. |
| `Machine.affordances` | `pending` | `can(arm, { state }, options)` is `Unknown`; more state, input, or supplied data is needed. |
| `Machine.intent` | `.can(partial)` | Same verdict contract as `Transition.can` on the arm, using the `options` captured when the intent was built. |
| `Machine.intent` | `.message(input)` | Builds `{ _tag: arm.name, input }` validated by the arm's input Schema (throws on invalid input or a bundle-loaded arm with no Schema). |

## Probes and what they found

| Probe | What it tested | Result |
| --- | --- | --- |
| `probe-01-each-and-lift.test.ts` | `Machine.each` row guards (non-boolean returns, duplicate keys, trailing key-match refusals, `Keyed.partial`, empty lists with `NaN`, `Opaque`); `Transition.lift` over optional keys, partial children, and `Schema.Record` | **H1, H2, M1** |
| `probe-02-machine-affordances-and-intent.test.ts` | `Machine.affordances` and `Machine.intent` on answer arms, internal arms, `supplied`, `Machine.states` placed children, edge inputs (getters, excess functions, `OptionFromNullOr`, `Keyed.partial`, sparse arrays), getter on `options.foreign` | **M1, L1, L2** |
| `probe-03-edge-values-and-schemas.test.ts` | Excess properties on structs (`NaN`, NUL), `Schema.Redacted`, `Sets.of`, `Key.by` structured keys, foreign ops and bound evidence, safe-integer boundaries, `For`, `andThen`/`orElse`, `Related` rows, multi-literal union tags, `Rec.with` | **H3, H4, M2** |
| `probe-04-seeded-fuzz.test.ts` | Seeded fuzz (`20261214`): 400 compound transitions × 10 runs × 8 views (`Transition.can`, `Machine.affordances`, `Machine.intent.can`) over `Option`, `Keyed`, `Sets.of`, `Tuple`, `Union`, `Time`, `For`, `andThen`/`orElse`, `NaN`, `-0`, NUL, lone surrogates | 32,000 checks (`True`: 6,434, `False`: 8,315, `Refused`: 820, `Unknown`: 8,431), **0 disagreements** |
| `probe-05-deep-corners.test.ts` | Excess properties inside `Schema.Array(Struct)` and `Eq.in(box, [])`, `Schema.ReadonlyMap`, `Schema.Class`, `Machine.each` with `Keyed.partial` and non-boolean guard, path traversal through a primitive, nullable lifted child | **H1, H3, H4, M1, M3** |

## High findings

### H1. `Machine.each` guard fold drops `GuardRefused` on non-boolean row guards (valid `Keyed` states)

- **Location:** `packages/metakit/src/machineEachFold.ts:112-178` (line 175: `judge: anyFold.judge`) vs `evaluate` (lines 118-174) and `packages/metakit/src/transitionStep.ts:353-360` (`guardRefusal`).
- **Problem:** A transition lifted over a keyed list with `Machine.each` wraps its child guard in `eachGuardFold`. When `Transition.step` runs `eachGuardFold.evaluate`, it locates the addressed row and returns that row's raw guard value. If the child guard evaluates to a non-boolean (such as `42` from an arithmetic expression or an `Expr.opaque` callback), `Transition.step` refuses with `Why.GuardRefused` (`ill-typed` at `'transition guard'`). Because `eachGuardFold.judge` delegates directly to `anyFold.judge` (`quantifier(true)` in `ops/folds.ts:129-140`), `passing(42)` evaluates `42 === true` to `false` and swallows the non-boolean value into `false`. Both `Transition.can` and `Machine.intent.can` then return `Verdict.False(Option.none())` (claiming `Why.Guard` with no refusal witness) instead of `Verdict.False(Option.some(Refusal))`. This happens on both complete `Keyed.make` lists and `Keyed.partial` lists.
- **Probes:** `probe-01-each-and-lift.test.ts` (`1a`) and `probe-05-deep-corners.test.ts` (`5d`).
- **Quoted output:**

```text
[1a] step: {"kind":"refused","reason":"ill-typed","at":"transition guard","detail":"expected a boolean, got number"}
[1a] can: False(None)
[1a] intent.can: False(None)
[1a-opaque] step: {"kind":"refused","reason":"ill-typed","at":"transition guard","detail":"expected a boolean, got number"}
[1a-opaque] can: False(None)
[5d-partial-each-bad] step(full): GuardRefused(ill-typed@transition guard: expected a boolean, got number)
[5d-partial-each-bad] can(partial): False(None)
```

- **Suggested fix:** Give `eachGuardFold` its own `judge` implementation instead of reusing `anyFold.judge`. When the addressed row is found (via pin or full scan), return that row's settled guard value raw so `knownVerdict` produces `illTyped('transition guard', 'a boolean', value)` just like `guardRefusal`.

### H2. `eachGuardFold.judge` disagrees with `eachGuardFold.evaluate` on duplicate keys and trailing key-match refusals in plain arrays

- **Location:** `packages/metakit/src/machineEachFold.ts:143-175` (`eachGuardFold.evaluate` vs `judge: anyFold.judge`).
- **Problem:** When `Machine.each` lifts a child machine along a path without an outer `stateSchema` (for example `Path.make(['items'], Option.some(Items.ast))`), `Transition.step` skips `State` copying and runs `eachGuardFold.evaluate` on the array directly. Two disagreements follow from `eachGuardFold.judge` delegating to `anyFold.judge`:
  1. **Duplicate keys:** On `[{ id: 'a', ok: true }, { id: 'a', ok: false }]` with `input = { id: 'a' }`, `eachGuardFold.evaluate` scans every row, counts two matches, and refuses with `duplicate-key` (`Why.GuardRefused`). `Transition.can` short-circuits on row 0 via `anyFold` and returns `Verdict.True` (and returns `False(None)` when both rows have `ok: false`).
  2. **Key-match refusal after a matching row:** On `[{ id: 'a', ok: true }, { id: 'x\u0000y', ok: false }]` with `input = { id: 'a' }`, `eachGuardFold.evaluate` keeps scanning to check for duplicate keys, records `matchRefusal = Refusal(unportable)` on row 1, and returns it (`Why.GuardRefused`). `Transition.can` short-circuits on row 0 and returns `Verdict.True`.
- **Probe:** `probe-01-each-and-lift.test.ts` (`1b`).
- **Quoted output:**

```text
[1b-dup-true] step: {"kind":"refused","reason":"duplicate-key","at":"keyed","detail":"two rows hold the key \"a\" on field \"id\""}
[1b-dup-true] can: True
[1b-dup-false] step: {"kind":"refused","reason":"duplicate-key","at":"keyed","detail":"two rows hold the key \"a\" on field \"id\""}
[1b-dup-false] can: False(None)
[1b-nul-row1] step: {"kind":"refused","reason":"unportable","at":"eq.is","detail":"text holding a NUL character, which Postgres cannot store"}
[1b-nul-row1] can: True
```

- **Suggested fix:** In `eachGuardFold`'s dedicated `judge` function, scan all rows of a plain array without short-circuiting on the first passing match: refuse with `duplicate-key` if two rows match `where.cond`, return `matchRefusal` if any row's key match refused, return `false` when none matches, return the unique match's raw guard answer when all key tests settle, and stay open otherwise.

### H3. `holdsNoNulText` trusts `Schema.Struct` without accounting for excess properties that `Transition.step` admits and keeps

- **Location:** `packages/metakit/src/ops/kind.ts:14-35` (`holdsNoNulText`), `ops/laws.ts:146` (`Eq.is` reflexive rule), and `ops/eq.ts:68` (`Eq.in` empty-list rule), interacting with `packages/metakit/src/wholeCheck.ts:178-221` and `stateCopy.ts`.
- **Problem:** Effect's `Schema.Struct({ a: Schema.Int })` ignores excess properties by default, so `{ a: 1, extra: NaN }` and `{ a: 1, extra: 'x\u0000y' }` are Schema-admitted values (`Schema.is` returns `true`). `Transition.step`'s `State` and `Input` stages accept these values and preserve their own excess data properties on the copied environment. During guard evaluation, `Node.refusedForEquality` inspects every own key of a plain object and refuses `extra: NaN` (`non-finite`) or `extra: 'x\u0000y'` (`unportable`).
  However, `holdsNoNulText` returns `true` for any `SchemaAST.Objects` whose declared `propertySignatures` and `indexSignatures` are portable. When a struct field (or an `Option` or `Array` of structs) is omitted from the partial environment:
  - `Transition.can` and `Machine.affordances` rewrite `Eq.is(state.box, state.box)`, `Eq.is(input.box, input.box)`, `Eq.is(state.opt, state.opt)`, and `Eq.is(state.boxes, state.boxes)` to `Verdict.True` (`available`), while `Transition.step` fails with `Why.GuardRefused(non-finite)` or `Why.GuardRefused(unportable)`.
  - `Transition.can` rewrites `Eq.in(state.box, [])` to `Verdict.False(Option.none())`, while `Transition.step` fails with `Why.GuardRefused(non-finite)`.
  - Monotonicity also breaks: `Transition.can(T, {})` answers `True`, while `Transition.can(T, { state, input: {} })` on the admitted completion answers `False(Some(non-finite))`.
- **Probes:** `probe-03-edge-values-and-schemas.test.ts` (`3a`, `3b`) and `probe-05-deep-corners.test.ts` (`5a`).
- **Quoted output:**

```text
[3a-T1-extra-NaN] step={"kind":"refused","reason":"non-finite","at":"eq.is","detail":"NaN has no order and no equal"} can({})=True can(full)=False(Some(non-finite@eq.is: NaN has no order and no equal))
[3a-T1-extra-NUL] step={"kind":"refused","reason":"unportable","at":"eq.is","detail":"text holding a NUL character, which Postgres cannot store"} can({})=True can(full)=False(Some(unportable@eq.is: text holding a NUL character, which Postgres cannot store))
[3a-input-extra-NaN] step={"kind":"refused","reason":"non-finite","at":"eq.is","detail":"NaN has no order and no equal"} can({state})=True can(full)=False(Some(non-finite@eq.is: NaN has no order and no equal))
[3b-opt-extra-NaN] step: {"kind":"refused","reason":"non-finite","at":"eq.is","detail":"NaN has no order and no equal"} can({}): True
[5a-Eq.in-empty] step: GuardRefused(non-finite@eq.in: NaN has no order and no equal) can({}): False(None)
[5a-ArrRefl] step: GuardRefused(unportable@eq.is: text holding a NUL character, which Postgres cannot store) can({}): True
```

- **Suggested fix:** Align the contract between `holdsNoNulText` and `Transition.step`: either make `holdsNoNulText` return `false` for open `SchemaAST.Objects` (structs that do not forbid excess properties), or have `wholeCheck` / `stateCopy` strip or refuse undeclared excess properties on structs so an excess key can never reach `evalNode`.

### H4. `isWhole` treats `Schema.Redacted`, `Schema.ReadonlyMap`, and `Schema.Class` as unconditionally whole

- **Location:** `packages/metakit/src/ops/partial.ts:133-157` (line 146: `if (!isPlainObject(value)) return true`).
- **Problem:** `isWhole` checks whether a value in a partial environment is complete before letting `judgeNode` compare or pass it as known. It handles `Option`, `Array`, `HeldList` (`Keyed`), and `Set`, then returns `true` for every other non-plain object. As a result, a `Redacted` wrapping a partial struct (`Redacted.make({ a: 1 })` for `Schema.Redacted(Inner)`), a `Map` holding a partial struct value (`Schema.ReadonlyMap(Schema.String, Inner)`), or a partially populated `Schema.Class` instance is treated as complete. Comparing it with `Eq.is` produces a wrong `Verdict.False(Option.none())` (and `disabled` in `Machine.affordances`) where `Transition.step` on the completed state holds.
- **Probes:** `probe-03-edge-values-and-schemas.test.ts` (`3c`) and `probe-05-deep-corners.test.ts` (`5b`, `5c`).
- **Quoted output:**

```text
[3c-redacted] can(partial): False(None)
[3c-redacted] step(full): {"kind":"holds"}
[3c-redacted] can(full): True
[5b-Map] can(partial): False(None)
[5b-Map] step(full): holds
[5b-Map] can(full): True
[5c-Class] can(partial): False(None)
[5c-Class] step(full): holds
[5c-Class] can(full): True
```

- **Suggested fix:** Extend `isWhole` in `src/ops/partial.ts` to inspect `Redacted.isRedacted(value)` (against `redactedInner(ast)`), `value instanceof Map` (keys and values against `mapOf(ast)`), and `Schema.Class` instances (against `classFields(ast)`), and return `false` for unrecognized non-plain objects unless their AST is a known atomic declaration (`Date`, `DateTime.Utc`, `Duration`, `BigDecimal`).

## Medium findings

### M1. Lifted transitions (`Transition.lift`, `Machine.lift`, `Machine.states` children) stay `Unknown` / `pending` when the child struct omits an `optionalKey`, is partial, or holds a `Schema.Record`

- **Location:** `packages/metakit/src/transitionLift.ts:205-212`, `packages/metakit/src/ops/optOps.ts:8-15` (`isNullOp`), and `packages/metakit/src/ops/partial.ts:16-26, 133-157`.
- **Problem:** Every lifted transition guards its child guard with `If(isNull(state.child), false, childWhen)`. When `state.child` is `{ count: 0 }` (a non-null plain object), no completion can turn it into `null`, so `isNull(state.child)` is guaranteed `false`. Because `lookupPartial` returns `Option.none()` whenever `isWhole` is `false`, `state.child` becomes a `Leftover` and `isNull(state.child)` stays open. Consequently, `Transition.can` answers `Unknown(missing environment: state.child)` and `Machine.affordances` lists the arm as `pending` even on:
  1. a complete, Schema-valid state (including a `Machine.make({ states })` machine's own `start` state) whose child omits an optional key (`Schema.optionalKey`);
  2. a complete, Schema-valid state whose child contains a `Schema.Record` field;
  3. a partial child state `{ child: { count: 5 } }` whose guard reads only `count`.
- **Probes:** `probe-01-each-and-lift.test.ts` (`1e`), `probe-02-machine-affordances-and-intent.test.ts` (`2e`), and `probe-05-deep-corners.test.ts` (`5f`).
- **Quoted output:**

```text
[1e-complete-no-opt] step: {"kind":"holds"}
[1e-complete-no-opt] can: Unknown(missing environment: state.child)
[1e-complete-no-opt] affordances: {"available":[],"disabled":[],"pending":["Inc"]}
[1e-record-child] step: {"kind":"holds"}
[1e-record-child] can: Unknown(missing environment: state.child)
[1e-record-child] affordances: {"available":[],"disabled":[],"pending":["IncRec"]}
[2e] startState: {"_tag":"Active","child":{"count":0}}
[2e] affordances(startState): {"available":["Finish"],"disabled":[],"pending":["Inc"]}
[5f-partial] affordances: {"available":[],"disabled":[],"pending":["Inc"]}
```

- **Suggested fix:** When `lookupPartial` encounters a non-null, non-undefined object or container at `path.segments` that only fails `isWhole`, record on the `Leftover` that the read is known non-null so `null.isNull(path)` settles to `false` (and `Opt.isSome(path)` to `true`) without requiring the entire subtree to be whole.

### M2. `narrowsToVariant` ignores multi-literal tags (`Schema.Literals`), leaving `Transition.can` `Unknown` on complete union states

- **Location:** `packages/metakit/src/ops/partial.ts:28-50` (`narrowsToVariant`, line 35: `if (!SchemaAST.isLiteral(property.type)) return true`).
- **Problem:** For `Schema.Union([Schema.Struct({ tag: Schema.Literal('A'), x: Schema.Int }), Schema.Struct({ tag: Schema.Literals(['B', 'C']), y: Schema.Int })])`, `Schema.Literals(['B', 'C'])` is a `Union` of literals, not a single `Literal`. On the complete state `{ u: { tag: 'A', x: 1 } }`, `narrowsToVariant` treats the second variant as compatible with `tag: 'A'`, sees two compatible variants, and returns `Option.none()`.
- **Probe:** `probe-03-edge-values-and-schemas.test.ts` (`3j`).
- **Quoted output:**

```text
[3j-multi-lit-union] step: {"kind":"holds"} can(full): Unknown(missing environment: state.u)
```

- **Suggested fix:** Recognize both a single `SchemaAST.Literal` and a `SchemaAST.Union` of literals in `narrowsToVariant`.

### M3. `lookupPartial` returns `Unknown` instead of `null` when stepping through a known primitive

- **Location:** `packages/metakit/src/ops/partial.ts:183-185` vs `packages/metakit/src/ops/eval.ts:34-41` (`readSegment`).
- **Problem:** When a path traverses a segment through a known primitive value (such as `'hi'` in `Schema.Union([Schema.Struct({ a: Schema.Int }), Schema.String])`), `readSegment` returns `null`, so `Opt.isNone(path)` holds. `lookupPartial` returns `Option.none()` (`Unknown`) instead of `Option.some(null)`, even though no completion can add a property to a known primitive.
- **Probe:** `probe-05-deep-corners.test.ts` (`5e`).
- **Quoted output:**

```text
[5e-path-thru-prim] step({u:"hi"}): holds
[5e-path-thru-prim] can({u:"hi"}): Unknown(missing environment: state.u.a)
```

- **Suggested fix:** In `lookupPartial`, when `current !== undefined` and `typeof current !== 'object'`, return `Option.some(null)`.

### M4. Agreement test (`guard-conformance.test.ts`) has surviving mutations and uncovered reader paths

- **Location:** `packages/metakit/test/guard-conformance.test.ts:45-70, 131, 219-248`.
- **Problem:** Four gaps leave bugs in `Transition.can`, `Machine.affordances`, and `Machine.intent` untested by the generated sweep:
  1. **Refusal reasons are never compared (`lines 65-70, 131`):** `claimed` collapses `False(Some(refusal))` to `'refused'` and `atGuard` collapses `GuardRefused` to `'refused'` without comparing `refusal.reason`. Mutating `knownVerdict` (`src/ops/judge.ts:520-524`) to return a wrong refusal reason (e.g., always `illTyped`) survives `guard-conformance.test.ts`.
  2. **`pending` is never checked in `Machine.affordances` (`lines 226-243`):** The sweep only inspects `available` and `disabled`, so mutating `Unknown: () => pending.push(tag)` to `Unknown: () => {}` in `src/can.ts:108` survives `guard-conformance.test.ts` (caught only by the hand-written `can-options.test.ts`).
  3. **`atGuard` treats pre-guard failures as `'holds'` (`lines 52-60`):** `Input`, `Supplied`, `Unreadable`, and `Unavailable` all map to `'holds'` rather than failing the test, masking any invalid generated run as a passing guard.
  4. **Missing shapes:** `guard-conformance.test.ts` does not exercise `Machine.each`, `Transition.lift`, `Machine.states`, `Option`, `Redacted`, `Keyed`, `Sets.of`, `supplied` values, or `Machine.intent` — the exact seams where H1–H4 and M1 live.
- **Suggested fix:** Compare `witness.value.reason` against `GuardRefused.refusal.reason`, assert partition completeness (`available`, `disabled`, `pending`) in the `affordances` test, throw on unexpected `Input`/`Supplied`/`Unreadable`/`Unavailable` in `atGuard`, and add `Machine.each`, `Transition.lift`, `Option`, `Keyed`, `Sets.of`, and `Machine.intent` cases to the generated sweep.

## Low findings

### L1. `Machine.affordances` and `Machine.intent` include `AnswerArm` and `InternalArm` transitions while doc comments frame them for clients

- **Location:** `packages/metakit/src/can.ts:3-4, 44, 63-85, 88-112` vs `packages/metakit/src/machineRun.ts:133-155` (`dispatchClient`).
- **Details:** `can.ts` describes the module as disabling buttons or hiding agent tools and calls `Intent` "Admission and client message construction for one arm of a machine." In code, `Machine.affordances` lists both `state.<Name>.answers(...)` (`AnswerArm`) and `Machine.internal(...)` (`InternalArm`) under `available`, and `Machine.intent` builds messages for both that `Machine.dispatchClient` refuses with `UnknownMessage` (while host `Machine.dispatch` accepts them).
- **Probe:** `probe-02-machine-affordances-and-intent.test.ts` (`2a`).
- **Quoted output:**

```text
[2a] affordances(Idle): {"available":["Start","InternalTick"],"disabled":["Loaded"],"pending":[]}
[2a] affordances(Loading): {"available":["Loaded"],"disabled":["Start","InternalTick"],"pending":[]}
[2a] InternalTick dispatchClient: {"tag":"InternalTick","_tag":"UnknownMessage"}
[2a] Loaded dispatchClient: {"tag":"Loaded","_tag":"UnknownMessage"}
```

- **Suggested fix:** Clarify in `can.ts`'s doc comments that `affordances` and `intent` cover every arm of `machine` (for `Machine.dispatch`), or provide a client-only filter that excludes answer and internal arms.

### L2. `Transition.can` reads `options.foreign` via plain property access whereas `Transition.step` refuses getters

- **Location:** `packages/metakit/src/can.ts:27` vs `packages/metakit/src/transitionRun.ts:75-89` (`foreignOf`).
- **Details:** Passing `{ get foreign() { return impl } }` as `options` causes `Transition.step` to fail pre-guard with `Why.Supplied()`, whereas `Transition.can` invokes the getter and returns `Verdict.True` (`probe-02` `[2f-getter-foreign]`). Pre-guard stage difference only, benign for plain options objects.

### L3. `inventory.md` incorrectly states that `Transition.can` reads no Schema

- **Location:** `packages/metakit/docs/inventory.md:977` ("Left out: … `optionField`, `can` judges the guard on the given environment and reads no Schema").
- **Details:** `Transition.can` delegates to `judgeNode`, which reads Schema ASTs throughout `ops/partial.ts`, `ops/kind.ts`, `ops/laws.ts`, and `ops/lawsForeign.ts`. Update the row and include `optionField` in `guard-conformance.test.ts`.

## Agreement test mutation check

Baseline verification on `6c0342fe7`: `npx vitest run packages/metakit/test/guard-conformance.test.ts packages/metakit/test/can-options.test.ts packages/metakit/test/can-ill-typed-guard.test.ts` passed (3 files, 10 tests).

- **Mutations killed by the existing tests (verified from source and specs):**
  - In `packages/metakit/src/can.ts:108`, replacing `Unknown: () => pending.push(tag)` with `Unknown: () => available.push(tag)` (declared in `guard-conformance.mutations.ts`) is killed by `guard-conformance.test.ts:231-242`, which steps every `available` tag across sampled inputs and fails whenever `atGuard` is `'false'` or `'refused'`.
  - In `packages/metakit/src/ops/judge.ts:516`, changing `value === true` to `value !== false` (also in `guard-conformance.mutations.ts`) is killed by `guard-conformance.test.ts` on guards evaluating to `null` or a refusal.
  - Dropping `options` or `options?.rewritePolicy` in `can`, `intent`, or `affordances` (declared in `can-options.mutations.ts`) is killed by `can-options.test.ts`.
- **Mutations that survive `guard-conformance.test.ts`:** dropping `pending.push(tag)` (`Unknown: () => {}` in `can.ts:108`), and returning a wrong `Refusal.reason` in `knownVerdict` (detailed in M4). I did not wait out `pnpm mutate` through `heavy.sh` because both machine-wide heavy slots were occupied by other sessions during this review; the kills above are traced directly from the specs and test assertions.

## What agreed

Across 32,000 seeded checks in `probe-04` and the targeted probes in `probe-01`–`probe-05`: all 51 core operators on concrete and partial environments; `NaN`, `-0`, `±Infinity`, `±(2^53−1)`, `safeBoundedSum`, and `Time.addMonths` range checks; text with NUL and lone surrogates; `Sets.of` canonicalization and `-0`/surrogate handling; `Key.by` tuple and struct keyed lists (both `Keyed.make` and `Keyed.partial`); `For.every`/`For.any`; `Expr.andThen`/`Expr.orElse` across all three `NullAs` modes; `Expr.match` and `Expr.matchTagsExhaustive`; `Related` rows (complete and partial); `ForeignRewritePolicy.verified` rejecting evidence keyed to another definition, another implementation, or a forged object; and `Machine.intent.message` rejecting `Keyed.partial`, sparse arrays, and invalid inputs while matching `Machine.dispatch` on valid `OptionFromNullOr`, `Sets.of`, `Keyed`, getter, and excess-property inputs.
