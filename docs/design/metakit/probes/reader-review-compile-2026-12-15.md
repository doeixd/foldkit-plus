# Reader & Soundness Review: `Compile` and `@doeixd/metakit/lowered`

- **Date:** 2026-12-15
- **Commit:** `6287a0b7d`
- **Scope:** `Compile.expr`, `Compile.transition`, `Compile.machine`, `Compile.machineClient`, `Compile.migration`, `Compile.source`, and `@doeixd/metakit/lowered` (`packages/metakit/src/compile*.ts`, `lowered*.ts`, `passes/held*.ts`) against the reference evaluators (`Expr.evalResult`, `Transition.step`, `Machine.dispatch`, `Machine.dispatchClient`, `Migration.run`; Rules 1 & 24).
- **Method:** Independent adversarial source audit followed by live differential probing against the reference evaluators (`tsx` against `packages/metakit/src/`).

## Verdict

**FAIL — 8 High findings, 2 Medium findings.**

All 8 High findings are live-verified soundness divergences where compiled code produces a different value, next state, or refusal than the reference evaluator on valid public inputs.

---

## High Findings

### H1. `bool.and` / `bool.or` accept ill-typed operands alongside a deciding boolean

- **Files:** `packages/metakit/src/loweredOps.ts:18-23` vs `packages/metakit/src/ops/bool.ts:15-20`
- **Cause:** `loweredOps.ts:kleene` checks `if (args.includes(decided)) return decided` before validating that every operand is `boolean | null`. The reference evaluator (`ops/bool.ts:17-19`) rejects non-boolean, non-null operands with `ill-typed` *before* checking `args.includes(decided)`.
- **Minimal reproduction:**
  ```ts
  const p = Path.from(Schema.Struct({ x: Schema.Any }))
  const eAnd = Bool.and(false, p.x as any)
  Expr.evalResult(eAnd, { x: 42 }) // Failure(Refusal('ill-typed', 'bool.and'))
  Compile.expr(eAnd)({ x: 42 })    // { ok: true, value: false }

  const eOr = Bool.or(true, p.x as any)
  Expr.evalResult(eOr, { x: 'bad' }) // Failure(Refusal('ill-typed', 'bool.or'))
  Compile.expr(eOr)({ x: 'bad' })    // { ok: true, value: true }
  ```
- **Fix:** In `loweredOps.ts:kleene`, check `args.find(arg => arg !== null && typeof arg !== 'boolean')` before `args.includes(decided)`.

---

### H2. `eq.in` diverges on refusal ordering and sparse-array holes

- **Files:** `packages/metakit/src/loweredOps.ts:55-59` vs `packages/metakit/src/ops/eq.ts:48-61`
- **Cause:** Two divergences in `loweredOps.isIn`:
  1. `isIn` checks `!Array.isArray(haystack)` (`ill-typed`) before screening `needle` with `screenEquality`. The reference evaluator (`ops/eq.ts:52-54`) screens `needle` first (`non-finite` / `unportable` before `ill-typed`).
  2. `isIn` uses `haystack.some(...)`, which skips holes in sparse arrays. The reference evaluator (`ops/eq.ts:57-60`) uses an index `for` loop that reads holes as `undefined` and maps them to `null`.
- **Minimal reproduction:**
  ```ts
  const p = Path.from(Schema.Struct({ a: Schema.Any, b: Schema.Any }))
  const eIn = Eq.in(p.a as any, p.b as any)

  // (a) Refusal order
  Expr.evalResult(eIn, { a: NaN, b: null })  // Failure(Refusal('non-finite', 'eq.in'))
  Compile.expr(eIn)({ a: NaN, b: null })     // { ok: false, refusal: Refusal('ill-typed', 'eq.in') }

  Expr.evalResult(eIn, { a: 'a\0b', b: 42 }) // Failure(Refusal('unportable', 'eq.in'))
  Compile.expr(eIn)({ a: 'a\0b', b: 42 })    // { ok: false, refusal: Refusal('ill-typed', 'eq.in') }

  // (b) Sparse array hole
  const sparse: Array<unknown> = []
  sparse.length = 1
  sparse.push(1)
  Expr.evalResult(eIn, { a: null, b: sparse }) // Success(true)
  Compile.expr(eIn)({ a: null, b: sparse })    // { ok: true, value: false }
  ```
- **Fix:** Screen `needle` with `screenEquality('eq.in', [needle])` before the `Array.isArray(haystack)` check, then screen `haystack`, and replace `haystack.some(...)` with an indexed `for (let i = 0; i < haystack.length; i++)` loop.

---

### H3. `plainOption` conflates `{ _tag: 'Some', value: null }` with `{ _tag: 'None' }`, admitting invalid `Some(null)` in `written` checks

- **Files:** `packages/metakit/src/loweredPlaces.ts:38-45`, `packages/metakit/src/loweredWrittenCheck.ts:112-118, 173-178`, `packages/metakit/src/loweredPlaces.ts:118-124`
- **Cause:** `plainOption` returns `{ held: null }` for *both* `{ _tag: 'None' }` and `{ _tag: 'Some', value: null }`. `issueAt` (`loweredWrittenCheck.ts:115`) and `formAt` (`175`) then treat `option.held === null` as `None` and skip checking `check.value`. Likewise `ownedAt` (`loweredPlaces.ts:121`) treats `{ _tag: 'Some', value: null }` as absent.
- **Minimal reproduction:**
  ```ts
  const S = Schema.Struct({ opt: Schema.Option(Schema.Number), n: Schema.Number })
  const t = Transition.make({
    state: S,
    input: Schema.Struct({ n: Schema.Number }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  Transition.step(t, { opt: Option.some(null as any), n: 0 }, { n: 1 })
  // Failure(Refused({ why: Invalid({ origin: Write(['n']), at: [Field('opt')] }) }))

  Compile.transition(t)({ opt: { _tag: 'Some', value: null } as any, n: 0 }, { n: 1 })
  // { ok: true, state: { opt: { _tag: 'Some', value: null }, n: 1 }, emitted: [], writes: [['n']] }
  ```
- **Fix:** Have `plainOption` return a discriminated result (`{ readonly some: false } | { readonly some: true; readonly held: unknown }`) so `issueAt`, `formAt`, and `ownedAt` distinguish `None` from `Some(null)`.

---

### H4. Reading a `Sets.of` state field does not canonicalize `Set`, and `holdsNul` / `equalityRefusal` ignore `Set` and `KeyedTable`

- **Files:** `packages/metakit/src/loweredBase.ts:192-231, 301-302` vs `packages/metakit/src/nodeText.ts:237-243, 359-427`
- **Cause:**
  1. `Compile` refuses writing a declared set (`compileLower.ts:219`) and a set in input (`compileCheck.ts:131`), but compiles transitions that *read* a `Sets.of` field from `state`. Because `loweredBase.ts:read` does not canonicalize `Set` to its sorted array (unlike `nodeText.ts:readHeld`), reads of `Sets.of` return a raw `Set` instead of the canonical array.
  2. `loweredBase.ts:holdsNul` and `equalityRefusal` recurse only into arrays and plain objects, ignoring `Set` and `KeyedTable` (unlike `nodeText.ts:valueHoldsNul` and `refusedForEqualityInner`).
- **Minimal reproduction:**
  ```ts
  // (a) Reading Sets.of in a compiled transition
  const S = Schema.Struct({ tags: Sets.of(Schema.String), ok: Schema.Boolean })
  const t = Transition.make({
    state: S,
    input: Schema.Struct({ dummy: Schema.Number }),
    apply: ({ state }) => [Transition.set(state.ok, Eq.is(state.tags as any, ['a', 'b'] as any))],
  })
  const st = { tags: new Set(['b', 'a']), ok: false }
  Transition.step(t, st, { dummy: 1 })         // Success({ state: { tags: Set, ok: true } })
  Compile.transition(t)(st as any, { dummy: 1 }) // { ok: true, state: { tags: Set, ok: false }, writes: [] }

  // (b) Set containing NUL or NaN in Eq.is (both Compile.expr and Compile.transition with Schema.Unknown)
  const t2 = Transition.make({
    state: Schema.Struct({ ok: Schema.Boolean }),
    input: Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown }),
    apply: ({ state, input }) => [Transition.set(state.ok, Eq.is(input.a, input.b))],
  })
  Transition.step(t2, { ok: false }, { a: new Set(['a\0b']), b: new Set(['a\0b']) })
  // Failure(Refused({ why: Evaluation(Refusal('unportable', 'eq.is')) }))
  Compile.transition(t2)({ ok: false }, { a: new Set(['a\0b']), b: new Set(['a\0b']) })
  // { ok: true, state: { ok: false }, writes: [] }
  // Same divergence for new Set([NaN]) (refused 'non-finite' vs ok: false).
  ```
- **Fix:** Either refuse reading `Sets.of` paths during lowering (if `Set` is outside the plain lowered runtime) and/or canonicalize `Set` in `loweredBase.ts:read`, and recurse into `Set` and `KeyedTable` (`isTable`) in `loweredBase.ts:holdsNul` and `equalityRefusal`.

---

### H5. `loweredBase.ts:same` disagrees with `Equal.equals` on non-plain value types (`Date`, `BigDecimal`, `DateTime`)

- **Files:** `packages/metakit/src/loweredBase.ts:260-284` vs `packages/metakit/src/ops/eq.ts:19-23`
- **Cause:** `ops/eq.ts:sameValue` delegates to Effect's `Equal.equals`, which compares `Date` (by timestamp), `BigDecimal`, `DateTime.Utc`, `Schema.Class`, etc. structurally. `loweredBase.ts:same` returns `false` for any two distinct object references where `!isPlain(left) || !isPlain(right)`. `stateCopy.ts` copies `Date` under `Schema.Unknown` in `taken`, so this is directly reachable in `Compile.transition` as well as `Compile.expr`.
- **Minimal reproduction:**
  ```ts
  const t = Transition.make({
    state: Schema.Struct({ ok: Schema.Boolean }),
    input: Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown }),
    apply: ({ state, input }) => [Transition.set(state.ok, Eq.is(input.a, input.b))],
  })
  Transition.step(t, { ok: false }, { a: new Date(1000), b: new Date(1000) })
  // Success({ state: { ok: true } })
  Compile.transition(t)({ ok: false }, { a: new Date(1000), b: new Date(1000) })
  // { ok: true, state: { ok: false }, writes: [] }

  // Also in Compile.expr:
  // Eq.is(BigDecimal.make(10n, 1), BigDecimal.make(10n, 1)): REF true, COMP false
  // Eq.is(DateTime.make(1000), DateTime.make(1000)):         REF true, COMP false
  ```
- **Fix:** At minimum handle `Date` (`instanceof Date`, comparing `getTime()` with `Object.is` for `NaN`/`±0`) in `loweredBase.ts:same`; for Effect-specific types (`BigDecimal`, `DateTime`, `Schema.Class`) either refuse `Schema.Unknown`/`Schema.Any` in equality or document/enforce that `Compile.expr` only accepts plain JSON/`Held` values.

---

### H6. Indexed path reads into a `KeyedTable` (`items[0].n`) return `null` instead of the row

- **Files:** `packages/metakit/src/loweredBase.ts:295-298` vs `packages/metakit/src/ops/eval.ts:29-33`
- **Cause:** `ops/eval.ts:readSegment` checks `isHeldList(value)` and indexes into the keyed list with `rowAtSegment(value, segment)`. `loweredBase.ts:at` only checks `hasOwn(from, key)`, which is always `false` on a `KeyedTable`, returning `null`.
- **Minimal reproduction:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Number })
  const Items = Arr.keyed(Row, r => r.id)
  const p = Path.from(Schema.Struct({ items: Items }))
  const e = (p.items as any)[0].n
  const rows = [{ id: 'a', n: 10 }, { id: 'b', n: 20 }]

  Expr.evalResult(e, { items: Keyed.make(Items, rows) }) // Success(10)
  Compile.expr(e)({ items: Lowered.keyed('id', rows) })   // { ok: true, value: null }
  ```
- **Fix:** In `loweredBase.ts:at` (or in `compileNode.ts:lowerPath` when stepping through a keyed list), handle `isTable(from)` with a non-negative integer segment by reading the row at that ordinal index (matching `readSlot` in `loweredRows.ts:296-301` and `rowAtSegment` in `pathStore.ts`).

---

### H7. `Compile.migration` coerces `null`/`undefined` `supplied` to `{}` and diverges on non-boolean `when` guards

- **Files:** `packages/metakit/src/compileMigration.ts:160-178, 190-192` vs `packages/metakit/src/migrationRun.ts:124-142`
- **Cause:**
  1. `compileMigration.ts:167-175` replaces `suppliedGiven === undefined || suppliedGiven === null` with `{}` before admission. Unlike `Transition.step` (which does `supplied ?? {}`), `Migration.run` (`migrationRun.ts:125-135`) passes `supplied` directly to `checkWhole(migration.keeps.supplied.value, supplied, ...)`. When `supplied` has all-optional fields, passing `null` or `undefined` fails in `Migration.run` but succeeds in `Compile.migration`.
  2. When `when` evaluates to a non-boolean, non-null value (e.g. `42`), `migrationRun.ts:141` returns `MigrationWhy.Guard({ answer: false })`, whereas `compileMigration.ts:191` calls `unguarded(g)` which returns `{ _tag: 'GuardRefused', refusal: Refusal('ill-typed', ...) }`.
- **Minimal reproduction:**
  ```ts
  const From = Schema.Struct({ x: Schema.Number })
  const To = Schema.Struct({ y: Schema.Number })
  const m1 = Migration.make({
    from: From,
    to: To,
    supplied: { bonus: Schema.optionalKey(Schema.Number) },
    transform: ({ from, supplied }) =>
      Rec.make(To, { y: Num.add(from.x, Opt.getOrElse(supplied.bonus, 0)) }),
  })
  Migration.run(m1, { x: 1 }, null as any)       // Failure(MigrationRefused({ why: Supplied({ at: [] }) }))
  Compile.migration(m1)({ x: 1 }, null as any)   // { ok: true, value: { y: 1 } }
  Migration.run(m1, { x: 1 }, undefined as any)  // Failure(MigrationRefused({ why: Supplied({ at: [] }) }))
  Compile.migration(m1)({ x: 1 }, undefined as any) // { ok: true, value: { y: 1 } }

  const m2 = Migration.make({
    from: From,
    to: To,
    when: ({ from }) => from.x as any,
    transform: ({ from }) => Rec.make(To, { y: from.x }),
  })
  Migration.run(m2, { x: 42 })       // Failure(MigrationRefused({ why: Guard({ answer: false }) }))
  Compile.migration(m2)({ x: 42 })   // { ok: false, why: { _tag: 'GuardRefused', refusal: Refusal('ill-typed', ...) } }
  ```
- **Fix:** Pass `J.name('suppliedGiven')` directly to `emitAdmission` in `compileMigration.ts:163` without coalescing `null`/`undefined` to `{}` (and align non-boolean `when` guard handling between `migrationRun.ts:141` and `compileMigration.ts:191`).

---

### H8. `Union([Option(T), Unknown/Any])` unwraps non-Option plain objects with `_tag: 'Some'` and extra properties

- **Files:** `packages/metakit/src/passes/heldAsts.ts:163-168`, `packages/metakit/src/compileScope.ts:97-128`
- **Cause:**
  1. `walkAstOptions` only refuses `Option` mixed with `SchemaAST.isObjects(member)` whose `_tag` admits `'Some'`/`'None'`. It does not refuse `Schema.Unknown` or `Schema.Any` alongside `Schema.Option`.
  2. `compileScope.ts:isOptHelper` checks only `v._tag === 'None' || (v._tag === 'Some' && 'value' in v)` without verifying exact keys (unlike `loweredRows.ts:265-280` `isPlainOpt`, which requires `keys.length === 1` for `None` and `keys.length === 2` for `Some`).
- **Minimal reproduction:**
  ```ts
  const S = Schema.Struct({
    v: Schema.Union([Schema.Option(Schema.Number), Schema.Unknown]),
    out: Schema.Unknown,
  })
  const t = Transition.make({
    state: S,
    input: Schema.Struct({ dummy: Schema.Number }),
    apply: ({ state }) => [Transition.set(state.out, state.v)],
  })
  const obj = { _tag: 'Some', value: 'hi', extra: 1 }
  Transition.step(t, { v: obj, out: null }, { dummy: 1 })
  // Success({ state: { v: { _tag: 'Some', value: 'hi', extra: 1 }, out: { _tag: 'Some', value: 'hi', extra: 1 } } })
  Compile.transition(t)({ v: obj, out: null }, { dummy: 1 })
  // { ok: true, state: { v: { _tag: 'Some', value: 'hi', extra: 1 }, out: 'hi' }, writes: [['out']] }
  ```
- **Fix:** In `passes/heldAsts.ts:163-168`, also refuse `Option` mixed with `SchemaAST.isUnknown(member) || SchemaAST.isAny(member)`. Independently, tighten `isOptHelper` in `compileScope.ts:97-128` to match `isPlainOpt` (own `_tag`, exact key count).

---

## Medium Findings

### M1. `admits` and `plainOption` accept extra properties on plain `Option` values

- **Files:** `packages/metakit/src/compileCheck.ts:116-129`, `packages/metakit/src/loweredPlaces.ts:38-45`
- **Details:** `{ _tag: 'None', extra: 1 }` and `{ _tag: 'Some', value: 5, extra: 1 }` pass both `admits` + `decoded` (for `input` checks) and `written` (for `state` checks) on `Schema.Option(Schema.Number)`, while `loweredRows.ts:265-280` (`isPlainOpt`) rejects extra keys. Align `admits`, `plainOption`, and `isOptHelper` to require exact keys (`{ _tag: 'None' }` or `{ _tag: 'Some', value }`) and own properties.

### M2. `Compile.migration` reports `_tag: 'Input'` instead of `State` (with `at`) on invalid `from`

- **Files:** `packages/metakit/src/compileMigration.ts:159` vs `packages/metakit/src/migrationRun.ts:89-90`
- **Details:** When `from` fails schema validation, `Migration.run` returns `MigrationWhy.State({ at: [Field('x')] })` (and `stage: 'From'` on `Unreadable`), whereas `Compile.migration` calls `emitAdmission('from check', fromPortable, 'Input', ...)` and returns `{ ok: false, why: { _tag: 'Input' } }` (and `stage: 'Input'` on `Unreadable`).

---

## Areas Probed with No Divergence Found

- **Read-once copying & isolation:** TOCTOU proxies on `input`, throwing getters on `input` and `state`, inherited properties on `input` and `state`, sparse arrays in `input` (`Schema.Array` and `Schema.Tuple`).
- **Least failing place (`#769`):** `Struct` with multiple failing fields declared out of order (`{ z, a }`), `Option(Struct)` failure segment, `Keyed` list multiple failing rows (insertion order), `Union([Struct({}), Number])` on `42` (both `state` and `input`), empty `Schema.Struct({})` on `42`.
- **`Schema` numeric & pattern rules:** `isLessThanOrEqualTo` with `NaN`, `-Infinity`, `+Infinity`; stateful `RegExp` (`g` flag) across repeated calls; forged `#770` check identity cleanly refused.
- **`Machine` & `Compile.machineClient`:** `Machine.internal` / `AnswerArm` excluded from both execution and `Compile.source` output; wire message security (`supplied` own/inherited, `constructor` / `__proto__` tags, getter `input` and `options.supplied`).
- **`Machine.each`:** hit, guard `false`, guard `null`, guard `NaN` (`GuardRefused`), missing key.
- **`Rows` & `KeyedTable` / `Key.by`:** correlated nested `Rows` folds (plain arrays and pinned `KeyedTable`), non-boolean and refusing predicates in `any`/`every`, lone surrogate (`\uD800` vs `\uFFFD`) and `-0` pinned `KeyedTable` lookups, `Key.by` `arr.with` edge indices (`0`, `-0`, `-1`, `5`, `1.5`, `NaN`, `Infinity`, `MAX_SAFE_INTEGER + 2`, `null`).
- **Clean unsupported refusals (`LowerUnsupportedError`):** `Schema.Class`, `ReadonlyMap`, `BigDecimal`, `DateTimeUtc` in state schemas; `Arr.the`, `Arr.countDistinct`, `Num.div`, `Num.rem` in `Compile.expr`.
