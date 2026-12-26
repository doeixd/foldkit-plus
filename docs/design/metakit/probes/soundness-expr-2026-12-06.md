# Soundness review: expression core (fresh pass after fixes)

- **Date:** 2026-12-06
- **Reviewed at:** `3c5cca2765ffb22d0cbff1ef854b93094d86b235` (after expression core fixes `7fea1e6fd`, `c2d62c205`, `45cc248f1` and residualize/judge fixes `218412a8a..548c0efe8`)
- **Reviewer:** Gemini 4 Neon
- **Kind:** Soundness review (`docs/design/metakit/reviews.md`): one question — *is there an input on which a claim the code makes is false?* No design or style findings.
- **Method:** Fresh static audit of the expression core followed by targeted probes (`packages/metakit/.rsound-expr/probe1..probe4, probe7, probe8, probe8b`) and two seeded generated searches (`probe5-generated-search.ts`, seed `20261206`; `probe6-adversarial-search.ts`, seed `987654321`), run one at a time via `npx tsx` inside `packages/metakit`.
- **Totals:** **15 Highs** across **15,159 cases** (425 targeted + 12,382 generated + 2,352 adversarial).

---

## Highs

### H1 — `Expr.residualize` and `Expr.judge` skip `readHeld` on `Arr.find` (without `value`), diverging from `Expr.evaluate` on `Option` and `Set` elements

- **Claim:** `Expr.residualize`'s residual evaluated on any completion equals evaluation of the original term; `Expr.judge`'s verdict is `True` or `False` only where every completion evaluates to it, and a refusal where evaluation refuses; `Option` and `Set` values come back equal through `readHeld`.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({
    opts: Schema.Array(Schema.Option(Schema.Boolean)),
    sets: Schema.Array(Sets.of(Schema.Int)),
  })
  const E = Path.from(S)

  // Option.some(true):
  const eOpt = Arr.find(E.opts, () => true)
  const envOpt = { opts: [Option.some(true)], sets: [] }
  // Expr.eval(eOpt, envOpt)                         => true
  // Expr.eval(Expr.residualize(eOpt, envOpt), envOpt) => Option.some(true)
  // Expr.judge(eOpt, envOpt)                        => False(Some(Refusal('ill-typed', at: 'transition guard')))

  // Option.none():
  const envNone = { opts: [Option.none()], sets: [] }
  // Expr.eval(eOpt, envNone)                          => null
  // Expr.eval(Expr.residualize(eOpt, envNone), envNone) => Option.none()
  // Expr.judge(eOpt, envNone)                         => False(Some(Refusal('ill-typed', at: 'transition guard'))) (should be False(None))

  // Set element:
  const eSetCount = Eq.is(Arr.count(Arr.find(E.sets, () => true) as never), 2)
  const envSet = { opts: [], sets: [new Set([3, 1])] }
  // Expr.eval(eSetCount, envSet)                          => true
  // Expr.evalResult(Expr.residualize(eSetCount, envSet), envSet) => Failure(Refusal('ill-typed', at: 'arr.count'))
  // Expr.judge(eSetCount, envSet)                         => False(Some(Refusal('ill-typed', at: 'arr.count')))
  ```
- **Cause:** `packages/metakit/src/ops/eval.ts:138-140` applies `readHeld(result)` when `rows.fold.id === 'find' && Option.isNone(rows.value) && !Node.isRefusal(result)`. `packages/metakit/src/ops/partialRows.ts:140-149` returns `reader.value(result)` directly without calling `readHeld`.
- **Recommended fix:** In `packages/metakit/src/ops/partialRows.ts:140-149`, apply `readHeld` to `result` when `rows.fold.id === 'find' && Option.isNone(rows.value) && !Node.isRefusal(result)` before passing it to `reader.value(...)`.

---

### H2 — `lookupPartial` / `lookupRead` bypasses `readHeld` for `Set` values when `path.set === undefined`, breaking `Expr.residualize` and `Expr.judge`

- **Claim:** `Expr.residualize` and `Expr.judge` agree with `Expr.evaluate` on all completions; declared sets come back equal through the one held-value boundary (`readHeld`).
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ s: Schema.Union([Sets.of(Schema.Int), Schema.String]) })
  const E = Path.from(S)
  const expr = Eq.is(Arr.count(E.s as never), 2)
  const env = { s: new Set([3, 1]) }
  // Expr.eval(expr, env)                              => true
  // Expr.evalResult(Expr.residualize(expr, env), env) => Failure(Refusal('ill-typed', at: 'arr.count'))
  // Expr.judge(expr, env)                             => False(Some(Refusal('ill-typed', at: 'arr.count')))
  ```
  The same failure occurs on `Path.of<{ s: ReadonlyArray<number> }>().s` with `{ s: new Set([3, 1]) }`.
- **Cause:** `packages/metakit/src/ops/partial.ts:156-158` (`lookupPartial`) only runs `Path.readable(current)` and `normalizeRead(current)` instead of `readHeld(current)`. `lookupRead` (`ops/partial.ts:169-172`) only canonicalizes `Set` when `path.set !== undefined`, and `pathSchema.ts:187-192` (`setOf`) sets `path.set = undefined` for unions with more than one present member or untyped `Path.of` paths. `evalNode` (`ops/eval.ts:39`) always calls `readHeld`, so the two diverge.
- **Recommended fix:** In `packages/metakit/src/ops/partial.ts:158`, return `Option.some(raw ? normalizeRead(current) : readHeld(current))` once `isWhole(current, ast)` has passed.

---

### H3 — `Expr.residualize` bakes a whole struct `Path` into a `Lit` inside `RowsOver.Related` when the relation slot is absent from `partialEnv`

- **Claim:** `Expr.residualize`'s residual, evaluated on any completion of the known inputs, equals evaluation of the original term.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.Int })
  const Env = Schema.Struct({ row: Row })
  const E = Path.from(Env)
  const rel = Node.Rows({
    fold: anyFold,
    over: Node.RowsOver.Related({ of: E.row.node, relation: 'items' }),
    where: Option.some(Node.Lit({ value: true })),
    value: Option.none(),
    set: [],
    binder: Node.binder(),
  })
  const partial = { row: { id: 1 } }
  const full = {
    row: { id: 1, [Node.relatedSegment('items')]: { rows: [{ x: 1 }], whole: true } },
  }
  // evalNode(rel, full)                            => true
  // residualizeNode(rel, partial)                  => rows.any({"id":number:1}"<items";boolean:true;;)
  // evalNode(residualizeNode(rel, partial), full)  => null
  ```
- **Cause:** `packages/metakit/src/ops/partial.ts:74-84` (`relatedWhole`) returns `true` when `{ id: 1 }` carries no `<relation>` keys, so `lookupPartial` treats `{ id: 1 }` as whole and `partialRows` (`ops/partialRows.ts:79`) folds `rows.over.of` into `Lit({ id: 1 })`. When `elementsOf` then returns `Elements.Absent()` (`ops/partialRows.ts:99`), `kept()` substitutes the folded `Lit({ id: 1 })` as the source (`ops/residualize.ts:402`), detaching the residual from `env.row` in completions that supply the related rows.
- **Recommended fix:** In `packages/metakit/src/ops/partialRows.ts`, when `rows.over` is `Related` and `Elements.$is('Absent')(held.value)`, keep the original `rows.over.of` source (or avoid folding `rows.over.of` to a `Lit` unless the requested `<relation>` slot is itself present and `whole: true`).

---

### H4 — `Expr.residualize` and `settleNode` / `Expr.judge` do not normalize `Lit(-0)` to `0`

- **Claim:** `Expr.residualize`'s residual evaluated on any completion equals evaluation of the original term; `-0` evaluates as `0`.
- **Minimal counterexample:**
  ```ts
  const R = Schema.Struct({ n: Schema.Number })
  const expr = Rec.make(R, { n: Expr.lit(-0) })
  // Expr.eval(expr, {})                         => { n: 0 }  (Object.is(res.n, 0) === true)
  // Expr.eval(Expr.residualize(expr, {}), {})   => { n: -0 } (Object.is(res.n, -0) === true)
  // settleNode(Node.Lit({ value: -0 }), {})     => Known({ value: -0 })
  ```
  The same divergence occurs for `arr.append(E.x, Expr.lit(-0))` and `arr.with([1], 0, Expr.lit(-0))`.
- **Cause:** `packages/metakit/src/ops/eval.ts:111` calls `normalizeRead(value)` on `Lit`, whereas `packages/metakit/src/ops/residualize.ts:153` returns `lit` unchanged (passing `-0` directly into `Node.apply` at line 279) and `packages/metakit/src/ops/judge.ts:261` returns `value` without `normalizeRead`.
- **Recommended fix:** Normalize `-0` to `0` in the `Lit` arms of `packages/metakit/src/ops/residualize.ts:153` (`Object.is(lit.value, -0) ? Node.Lit({ value: 0 }) : lit`) and `packages/metakit/src/ops/judge.ts:261` (`normalizeRead(value)`).

---

### H5 — `readHeld`, `readHeldPath`, `textIdentity`, and `Eq.is` on `Set` depend on process-global `readSetHook` registration, returning non-canonical arrays and `false` for equal sets before `Sets.of(...)` is called

- **Claim:** A declared set (`Sets.of`) comes back equal through the one held-value boundary (`nodeText.ts`: `readHeld`, `readHeldPath`, `canonicalizeSet`); evaluation is pure and independent of prior schema-construction calls.
- **Minimal counterexample:** In a fresh process (even after importing `Sets`, before calling `Sets.of(...)`):
  ```ts
  const p = Path.of<{ a: ReadonlyArray<number>; b: ReadonlyArray<number> }>()
  const env = { a: new Set([1, 2]) as never, b: new Set([2, 1]) as never }

  // Before Sets.of(Schema.Int) is ever called:
  // readHeld(new Set([2, 1]))                => [2, 1] (insertion order, unsorted)
  // readHeldPath({ s: new Set([2, 1]) }, ['s']) => [2, 1]
  // readHeld(new Set(['\uD800', '\uFFFD']))  => ['\uD800', '\uFFFD'] (not normalized/deduped)
  // Expr.eval(Eq.is(p.a, p.b), env)          => false

  Sets.of(Schema.Int)

  // After calling Sets.of(Schema.Int) once:
  // readHeld(new Set([2, 1]))                => [1, 2]
  // readHeld(new Set(['\uD800', '\uFFFD']))  => ['\uFFFD']
  // Expr.eval(Eq.is(p.a, p.b), env)          => true
  ```
- **Cause:** `packages/metakit/src/nodeText.ts:131` leaves `readSetHook` as `undefined` until `packages/metakit/src/ops/set.ts:31` (`Sets.of`) calls `registerSetReader(canonicalSetFrom)` — even though `canonicalSetFrom` is already defined in `nodeText.ts:143-157`. Until that side effect fires, `readHeld` (`nodeText.ts:169`) falls back to `Array.from` and `textIdentityInner` (`nodeText.ts:218-220`) skips sorting and deduplication.
- **Recommended fix:** Call `canonicalSetFrom` directly in `readHeld` (`nodeText.ts:169`) and `textIdentityInner` (`nodeText.ts:218`) (or initialize `readSetHook` to `canonicalSetFrom`), removing the call-order dependency.

---

### H6 — `Rec.make`, `Rec.with`, `Rec.pick`, `Rec.omit`, and `Rec.merge` destroy `Sets.of` (and `Rec.make` destroys `Arr.keyed`) held forms

- **Claim:** A keyed list (`Arr.keyed`, `Key.by`), a declared set (`Sets.of`), and an `Option` keep their held form through every operation.
- **Minimal counterexample:**
  ```ts
  const Item = Schema.Struct({ id: Text.wellFormed })
  const Items = Arr.keyed(Item, e => e.id)
  const Row = Schema.Struct({
    name: Text.wellFormed,
    tags: Sets.of(Schema.Int),
    optTags: Schema.Option(Sets.of(Schema.Int)),
    items: Items,
  })
  const E = Path.from(Schema.Struct({ row: Row }))
  const env = {
    row: {
      name: 'a',
      tags: new Set([3, 1]),
      optTags: Option.some(new Set([5, 2])),
      items: Keyed.make(Items, [{ id: 'x' }]),
    },
  }

  // Modifying only `name` via Rec.with destroys `tags` and `optTags` Set held forms:
  const updated = Expr.eval(Rec.with(E.row, { name: 'b' }), env)
  // updated.tags instanceof Set    => false (plain Array [1, 3])
  // updated.optTags                => Option.some([2, 5]) (Array inside Option, not Set)
  // Schema.is(Row)(updated)        => false

  // Rec.pick(E.row, r => [r.tags]) => { tags: [1, 3] } (Array, not Set)
  // Rec.make(Row, { name: 'b', tags: [3, 1], optTags: [5, 2], items: [{ id: 'x' }] }):
  //   tags instanceof Set          => false
  //   Keyed.isKeyed(items)         => false
  //   Schema.is(Row)(made)         => false
  ```
- **Cause:** `packages/metakit/src/ops/rec.ts:77-81` (`fieldSpec`) and `ops/rec.ts:91-112` (`makeOp`) only track `option` and `omitNull` flags. Because `Rec.with`, `Rec.pick`, `Rec.omit`, and `Rec.merge` rebuild the record by reading untouched fields through `Path` (where `readHeld` yields an `Array` for `Sets.of`), `makeOp` stores plain arrays where the Schema requires `Set` (and `Rec.make` stores plain arrays where the Schema requires `Set` or `Keyed`).
- **Recommended fix:** Extend `rec.make`'s field spec (or re-hold through the struct's `setListOf` / `keyedListOf` metadata) so `Sets.of` fields are stored as `Set` (including inside `Option`) and `Arr.keyed` fields are built via `keyedFromRows` (propagating `duplicate-key` / key refusals).

---

### H7 — `patchFold` (`writeFields`) drops `Set`, `Option<Set>`, and `Option<Keyed>` held forms, and mutates the object prototype on `'__proto__'`

- **Claim:** A keyed list (`Arr.keyed`, `Key.by`), a declared set (`Sets.of`), and an `Option` keep their held form through every operation; `'__proto__'` keys do not corrupt prototypes.
- **Minimal counterexample:**
  ```ts
  const Sub = Schema.Struct({ id: Text.wellFormed })
  const SubK = Arr.keyed(Sub, e => e.id)
  const row = {
    id: 'r1',
    tags: new Set(['a']),
    optSub: Option.some(Keyed.make(SubK, [{ id: 's1' }])),
  }
  const pNode = Node.Rows({
    fold: patchFold,
    over: Node.RowsOver.List({ list: Path.make(['rows']).node }),
    where: Option.some(Node.Lit({ value: true })),
    value: Option.none(),
    set: [
      ['tags', Node.Lit({ value: ['a', 'b'] })],
      ['optSub', Node.Lit({ value: [{ id: 's1' }, { id: 's2' }] })],
      ['__proto__', Node.Lit({ value: { polluted: true } })],
    ],
    binder: Node.binder(),
  })
  const [r0] = evalNode(pNode, { rows: [row] }) as Array<Record<string, unknown>>
  // r0.tags instanceof Set                       => false (plain Array ['a', 'b'])
  // Keyed.isKeyed((r0.optSub as Some).value)     => false (plain Array inside Option.some)
  // Object.hasOwn(r0, '__proto__')               => false
  // Object.getPrototypeOf(r0)                    => { polluted: true } (r0.polluted === true!)
  ```
- **Cause:** `packages/metakit/src/ops/folds.ts:249-252` checks `isHeldList(held)` without unwrapping `Option` via `readable(held)` and has no branch for `Set` (`inner instanceof Set`). It also assigns via `next[field] = ...`, which invokes `Object.prototype.__proto__` when `field === '__proto__'` on a row that lacked an own `'__proto__'` property.
- **Recommended fix:** Unwrap `const inner = readable(held)` before checking `isHeldList(inner)` (rebuilding `Keyed`) and `inner instanceof Set` (rebuilding `new Set(value)`), wrap back in `Option.fromNullOr` when `Option.isOption(held)`, and write the property with `Object.defineProperty(next, field, { value: ..., enumerable: true, writable: true, configurable: true })`.

---

### H8 — `pinOf` / `structuredPin` accepts a non-boolean `cannotRefuse` conjunct in `bool.and`, causing `Keyed` folds to skip an `ill-typed` refusal that plain-array evaluation returns

- **Claim:** `Key` Law 9: every fold gives the same value, refusal, and reason on an array and on the `Keyed` built from it.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Text.wellFormed, n: Schema.Int })
  const K = Arr.keyed(Row, e => e.id)
  const rows = [{ id: 'b', n: 2 }]
  const keyed = Keyed.make(K, rows)
  const binder = Node.binder()
  const each = Path.accessor([], Option.some(Row.ast), { binder, open: () => true, name: 't' })
  const where = Node.Call({
    op: coreOps['bool.and'],
    args: [
      Node.Call({ op: coreOps['eq.is'], args: [each.id.node, Node.Lit({ value: 'a' })] }),
      each.n.node, // Schema.Int -> cannotRefuse === true, but bool.and refuses ill-typed!
    ],
  })
  const fold = Node.Rows({
    fold: keepFold,
    over: Node.RowsOver.List({ list: Path.make(['rows']).node }),
    where: Option.some(where),
    value: Option.none(),
    set: [],
    binder,
  })
  // evalNode(fold, { rows })         => Refusal('ill-typed', at: 'bool.and')
  // evalNode(fold, { rows: keyed })  => Keyed([]) (size 0, no refusal)
  ```
- **Cause:** `packages/metakit/src/keyedPin.ts:61` checks `cannotRefuse(other)` (and `packages/metakit/src/keyedTerms.ts:166` checks `unpinned.every(cannotRefuse)`) without requiring `Option.exists(kindOf(other), k => k === 'boolean')`. A non-boolean term whose own evaluation cannot refuse still makes the enclosing `bool.and` refuse `ill-typed` on every non-pinned row.
- **Recommended fix:** Require `cannotRefuse(other) && Option.exists(kindOf(other), kind => kind === 'boolean')` for non-pinned conjuncts in `packages/metakit/src/keyedPin.ts:61` and `packages/metakit/src/keyedTerms.ts:166`.

---

### H9 — `Key.admit` admits a `Schema.Union` containing `Schema.suspend`, but `Key.order` throws `unsupported schema (Suspend)`

- **Claim:** `Key` Law 1 & Law 7: every Schema admitted by `Key.admit` has a total `Key.order` agreeing with equality.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Union([Schema.suspend(() => Schema.Int), Schema.Literal(1)])
  // Key.admit(S)  => Result.succeed(S)
  // Key.order(S)  => throws Error('[metakit] Ord.order: unsupported schema (Suspend); ...')
  ```
- **Cause:** `packages/metakit/src/keyAdmission.ts:58-61` (`scalarKind`) unwraps `SchemaAST.isSuspend` inside unions, and `packages/metakit/src/ops/traits.ts:182` (`comparatorOf`) unwraps `Suspend` at top-level/struct/tuple, but `packages/metakit/src/ops/traits.ts:207-268` (`orderKindOf`) has no `SchemaAST.isSuspend` branch when recursing through `SchemaAST.isUnion` at line 254.
- **Recommended fix:** Unwrap `SchemaAST.isSuspend(ast)` (with cycle detection) in `orderKindOf` (`packages/metakit/src/ops/traits.ts:207`).

---

### H10 — `Key.encodeSegments` omits `{ onExcessProperty: 'error' }`, accepting excess properties that `Key.encode` and `Key.encodeJson` refuse and breaking injectivity against `Key.equivalence`

- **Claim:** `Key` Law 4 & Law 5: the three encodings (`encode`, `encodeJson`, `encodeSegments`) agree on valid keys and are injective with respect to equality.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ a: Schema.Int, b: Text.wellFormed })
  const withExtra = { a: 1, b: 'x', extra: 2 } as never
  const clean = { a: 1, b: 'x' }
  // Key.encode(S)(withExtra)         => throws InvalidKey
  // Key.encodeJson(S)(withExtra)     => throws InvalidKey
  // Key.encodeSegments(S)(withExtra) => ['1', 'x'] === Key.encodeSegments(S)(clean)
  // Key.equivalence(S)(withExtra, clean) => false
  ```
- **Cause:** `packages/metakit/src/keyCodec.ts:86` (`jsonEncoder`) passes `strict` (`{ onExcessProperty: 'error' }`), while `packages/metakit/src/keyCodec.ts:183` (`segmentsEncoder`) calls `encode(normalized(value))` without `strict`.
- **Recommended fix:** Pass `strict` in `packages/metakit/src/keyCodec.ts:183`: `const tree = encode(normalized(value), strict)`.

---

### H11 — `arr.has` does not unwrap `Option` elements through `readHeld`

- **Claim:** An `Option` comes back equal through the one held-value boundary (`readHeld`) across every operation.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ opts: Schema.Array(Schema.Option(Schema.Int)) })
  const E = Path.from(S)
  const env = { opts: [Option.some(5), Option.none()] }
  // Expr.eval(Arr.at(E.opts, 0), env)                         => 5
  // Expr.eval(Arr.any(E.opts, x => Eq.is(x, 5)), env)         => true
  // evalNode(Call(arr.has, [E.opts.node, Lit(5)]), env)       => false
  ```
- **Cause:** `packages/metakit/src/ops/arrOps.ts:69-86` checks `typeof item` directly on raw array elements without passing each element through `readHeld(item)` (or `readable(item)`), so `Option.some(5)` never matches `5`.
- **Recommended fix:** Normalize each element with `readHeld(rawItem)` at the start of the loop in `packages/metakit/src/ops/arrOps.ts:69`.

---

### H12 — `Path.get` bypasses `readHeld`, returning `-0` and `undefined` instead of `0` and `null`

- **Claim:** Held values (`Option`, `Set`, `-0`, `undefined`) come back equal through the one held-value boundary (`readHeld`, `readHeldPath`).
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ n: Schema.Number, u: Schema.optional(Schema.Int) })
  const E = Path.from(S)
  const env = { n: -0, u: undefined }
  // Expr.eval(E.n, env) / readHeldPath(env, ['n']) => 0   (Object.is(..., 0))
  // Path.get(E.n, env)                             => Option.some(-0) (Object.is(..., -0))
  // Expr.eval(E.u, env) / readHeldPath(env, ['u']) => null
  // Path.get(E.u, env)                             => Option.some(undefined)
  ```
- **Cause:** `packages/metakit/src/pathStore.ts:104` (`readAt`) only calls `readable(current)` for `Option` when `logical === true`, without normalizing `-0 -> 0` or `undefined -> null` via `readHeld`.
- **Recommended fix:** In `packages/metakit/src/pathStore.ts:104` (when `logical === true`), return `Option.some(readHeld(current))` (keeping `logical === false` storage reads unchanged for `Path.set` / `setAt`).

---

### H13 — `eq.in` skips sparse array holes, disagreeing with `eq.among` and `Rows` folds

- **Claim:** Evaluation agrees with `semantics.md` on sparse lists and absence (`undefined` reads as `null`).
- **Minimal counterexample:**
  ```ts
  const sparse: Array<number> = []
  sparse[1] = 5 // length 2, hole at index 0
  const p = Path.of<{ xs: ReadonlyArray<number> }>()
  // evalNode(Call(eq.in, [Lit(null), p.xs.node]), { xs: sparse })     => false
  // evalNode(Call(eq.among, [Lit(99), p.xs.node]), { xs: sparse })    => null  (hole treated as null)
  // Expr.eval(Arr.any(p.xs, x => Eq.is(x, null)), { xs: sparse })     => true  (hole treated as null)
  ```
- **Cause:** `packages/metakit/src/ops/eq.ts:55` uses `haystack.some(...)`, which skips unpopulated slots in sparse arrays, whereas `eq.among` (`ops/eq.ts:106-108`) compares `present.length < candidates.length` (treating holes as `null`) and `Rows` reads holes as `undefined -> null`.
- **Recommended fix:** Replace `haystack.some(...)` in `packages/metakit/src/ops/eq.ts:55` with an indexed `for (let i = 0; i < haystack.length; i++)` loop that maps `haystack[i] === undefined ? null : haystack[i]`.

---

### H14 — `arr.move` does not screen a fractional `toIndex` before `null`

- **Claim:** Refusal comes before `null`, in the documented order, everywhere.
- **Minimal counterexample:**
  ```ts
  // evalNode(Call(arr.move, [Lit(null), Lit('id'), Lit('a'), Lit(1.5)]), {})         => null
  // evalNode(Call(arr.move, [Lit([{ id: 'a' }]), Lit('id'), Lit(null), Lit(1.5)]), {}) => [{ id: 'a' }]
  // Compare:
  // evalNode(Call(arr.at, [Lit(null), Lit(1.5)]), {})                                => Refusal('ill-typed')
  // evalNode(Call(arr.with, [Lit(null), Lit(1.5), Lit(1)]), {})                      => Refusal('ill-typed')
  // evalNode(Call(arr.move, [Lit(null), Lit('id'), Lit('a'), Lit(NaN)]), {})         => Refusal('non-finite')
  // evalNode(Call(arr.move, [Lit(null), Lit('id'), Lit('a'), Lit(2 ** 54)]), {})     => Refusal('unsafe-integer')
  ```
- **Cause:** `packages/metakit/src/ops/arrOps.ts:271-286` screens `toIndex` for `!Number.isFinite` and `Number.isInteger && !Number.isSafeInteger` before the `held === null` (line 287) and `keyValue === null` (line 293) returns, but omits `!Number.isInteger(toIndex)`, leaving the fractional-index `ill-typed` check at line 294 after both `null` returns.
- **Recommended fix:** Add `if (!Number.isInteger(toIndex)) return Node.illTyped('arr.move', 'an integer index', toIndex)` inside the pre-null `typeof toIndex === 'number'` screen at `packages/metakit/src/ops/arrOps.ts:271-286` (matching `badIndex` in `ops/arrIndex.ts:31-45`).

---

### H15 — `Path.forEnv` mutates the returned environment accessor's prototype when a slice is named `'__proto__'`

- **Claim:** `'__proto__'` keys are handled safely without prototype corruption.
- **Minimal counterexample:**
  ```ts
  const shape = Object.defineProperty({}, '__proto__', { value: Schema.Int, enumerable: true })
  const env = Path.forEnv(shape as never)
  // Object.hasOwn(env, '__proto__')   => false
  // Object.getPrototypeOf(env)        => Path(__proto__) (corrupted prototype)
  ```
- **Cause:** `packages/metakit/src/path.ts:488-490` builds `const result: Record<string, unknown> = {}` and writes `result[key] = accessor([key], Option.some(schema.ast))`, invoking `Object.prototype.__proto__`'s setter when `key === '__proto__'`.
- **Recommended fix:** Populate `result` with `Object.defineProperty` (or `Object.fromEntries`) in `packages/metakit/src/path.ts:488-490`.

---

## What held (and over how many cases)

| Area / Claim | Cases | Result |
|---|---:|---|
| **Refusal-before-null & left-to-right ordering across all 51 core operators** (`probe1`, `probe5` Suite A) | 414 | Held on all 51 core ops for evaluated refusal propagation, left-to-right priority, and `refuses` screens (except H14 on `arr.move` fractional `toIndex`). |
| **Reference evaluator vs `semantics.md` over edge values** (`-0`, `NaN`, `±Infinity`, `MAX_SAFE_INTEGER`, `MIN_SAFE_INTEGER`, `2^54`, NUL, lone surrogates, `Opt.*`, `Match`, `Time`, `Num.div`/`rem`/`mulScaled`, `eval` vs `evalResult`, deep nesting depth 80) (`probe1`, `probe5` Suite A, `probe6`) | 1,503 | Held across all 1,500 random edge-value evaluations (`-0` invariance, lone-surrogate invariance, `evalResult`/`evaluate` agreement) and depth-80 trees (except H13 on sparse `eq.in`). |
| **`Expr.residualize` vs `Expr.evalResult` over random Schema-valid & partial environments** (including nested folds, `If`, `Match`, `MatchTags` over `Option(TaggedUnion)`, `Rec.*`, `ForeignOp` + `RewritePolicy.trusted` + `Arr.reduce`, `Abstract.facts`, `Expr.lift` over `Opaque`) (`probe2`, `probe5` Suite B, `probe6`, `probe7`) | 3,927 | Held across all 2,000 generated `Suite B` cases, 1,000 nested-fold cases, 209 foreign/`reduce` cases, 300 `Rec.*` cases, and all `Abstract.facts` / `matchTags` / `lift` checks — outside the four targeted counterexamples H1, H2, H3, and H4. |
| **`Expr.judge` soundness over random Schema-valid & partial environments** (including nested folds, `Abstract.facts`, `ForeignOp`, `MatchTags`) (`probe2`, `probe5` Suite B, `probe6`, `probe7`) | 1,558 | Held with zero unsound `True`, `False`, or witness-reason mismatches across all generated and `Abstract.facts` cases — outside H1 and H2. |
| **Keyed lists (`Arr.keyed`, `Key.by` tuple/struct/field) vs plain array, `Arr.byKey`, `arr.move`, and 60-step `KeyedTable` persistence/renumbering** (`probe3b`, `probe5` Suite C, `probe7`) | 1,126 | Held across 1,000 randomized scalar/tuple/struct `Keyed` vs array fold/lookup comparisons, all 32 out-of-bounds `arr.move` cases, and 60 persistent renumbering snapshots — outside H6, H7, H8. |
| **`Sets.of` canonicalization & commutativity (once `Sets.of` has been called)** (`probe3a`, `probe3b`, `probe5` Suite C, `probe8b`) | 512 | Held across all 500 generated `Sets.of` boundary/commutativity cases once `Sets.of` had been invoked — outside H2, H5, H6, H7. |
| **`Key`'s twelve laws** (admission of valid & refusal of 29 invalid Schemas, `Key.equivalence` vs `eq.is` & `Equal.equals`, `Key.hash` & `Hash.hash`, injectivity across JSON/text/segments, round-trip, canonical-only decoding against near-miss inputs, code-point `Key.order` vs `Str.lt` & transitivity, branded/checked/null-proto/`__proto__`/`constructor` structs) (`probe4`, `probe5` Suite D, `probe6`) | 6,119 | Held across 4,200 generated law checks, 1,810 near-miss non-canonical rejections, 352 adversarial checks (including `Text.wellFormed` code-point transitivity across 15 BMP/astral strings), and all 29 refused Schemas — outside H9 and H10. |
| **Total** | **15,159** | **15 Highs confirmed with minimal counterexamples.** |
