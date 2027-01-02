# W12 Item 57: A Region Is a Test on a Key

**Status:** Design note for W12 item 57 (`docs/design/metakit/workstreams/W12/item-57.md`), revised 2026-12-14 after design & security review (`docs/design/metakit/probes/design-security-review-item57-2026-12-14.md`). Implements [row 155](./metakit/decisions/155.md) (no second region algebra), [row 199](./metakit/decisions/199.md) (change plans as action + evidence, `Membership` as row count), and [row 202](./metakit/decisions/202.md) parts A and E (soundness contract for region extraction; generalized `KeepWhile` condition for dynamic write keys). Grounded in [metakit-identity-DESIGN.md](./metakit-identity-DESIGN.md) ("The two ideas" and identity laws 10–11).

**Scope:** Design only. Not built. Does not add a runtime index by region (W7), nor Entity/Remote footprinting (item 58, stage 3).

---

## 1. Core Principle: No Second Algebra

`#747` §4 proposed a region algebra (exact keys, prefixes, ordered intervals, unknown) with dedicated membership, intersection, containment, and approximation operators. Row 155 declined a second algebra because MetaKit already has a language of tests (`Node.Node`) and readers that decide them (`evalNode`, `settleNode`, `specializeNode`, `Abstract.facts` with intervals and a Zone, and `Prove`).

A **region** is simply the part of a keyed-list fold's test `P` that reads only the row's key:

- **Exact key:** `Eq.is(each.k, v)` — already `Dynamic.Key`.
- **Prefix:** `Bool.and(Eq.is(each.tenant, 'acme'), Eq.is(each.warehouse, 'boston'))` — a `Dynamic.Region` carrying that conjunction.
- **Ordered interval:** `Bool.and(Ord.gte(each.seq, 10), Ord.lt(each.seq, 20))` — a `Dynamic.Region` carrying that conjunction.
- **Set membership:** `Eq.in(each.warehouse, ['boston', 'nyc'])` — a `Dynamic.Region` carrying that call.
- **Unknown:** no region extracted — falls back to `Path.EVERY` (`'*'`), reading the whole list.

Every question about regions reduces to an existing reader:

| Region question | Expression asked | Existing reader |
|---|---|---|
| Is concrete key `v` in region `R`? | `R[key := v]` | `settleNode` (strict `Known(false)`) |
| Can symbolic key `k` satisfy `R` under guard/Schema? | `R[key := k]` | `specializeNode` + `FactSource` (`Abstract.facts`, strict `Lit(false)` + `Receipt`) |
| Are two regions `R₁` and `R₂` apart? | `Bool.and(R₁[key := __key], R₂[key := __key])` | Key-equality substitution + `settleNode`/`specializeNode`, then `FactSource.withSlice` (`AbstractState` intervals + Zone) |
| Dynamic write key `k` at step time? | `Bool.not(R[key := k])` simplified under `step.facts` | `specializeNode` at plan time; `evalNode` in `Change.next` at step time |

No comparison logic is written for regions alone. Every static decision returns `Verdict.True | Verdict.False | Verdict.Unknown` with a closed `Verdict.Obligation` kind (row 80); only `True` skips (rule 2).

---

## 2. Part (a): The Place and the Extraction Contract

### 2.1 `Dynamic` Segments (`place.ts`)

`Dynamic` gains two forms beside `Key`, `At`, and `Membership`:

```ts
export type Dynamic = Data.TaggedEnum<{
  Key: {
    readonly field: string
    readonly value: Node.Node
    readonly parts?: ReadonlyArray<readonly [field: string, value: Node.Node]>
    readonly termRoot?: Root
  }
  Region: {
    /** Declared key identifier (`declared.field`, or `declared.structured.id`). */
    readonly field: string
    /** Key field names on the row (`declared.structured?.fields ?? [declared.field]`). */
    readonly fields: ReadonlyArray<string>
    /** Schema AST per key field, projected from the list's element AST when available. */
    readonly keyAsts?: ReadonlyArray<readonly [field: string, ast: SchemaAST.AST]>
    /** Binder of the fold whose `where` clause produced `test`. */
    readonly binder: Node.Binder
    /** Conjunction of key-only predicates over `binder` (and optional outer state/env reads). */
    readonly test: Node.Node
    /** Whether the fold's outcome depends on the relative order of passing rows. */
    readonly ordered: boolean
    /** Root of unbound paths inside `test` (`'state'` for `readsOf(expr, State)`, `'env'` for transition footprints). */
    readonly termRoot: Root
  }
  At: { readonly index: Node.Node }
  Membership: {}
  Order: {
    /** Present for a targeted `Transition.move` on a keyed list; absent for whole-list order reads/writes. */
    readonly key?: Extract<Dynamic, { readonly _tag: 'Key' }>
  }
}>
```

**Threading `termRoot` cleanly (`footprintWalk.ts`, `footprint.ts`):**
- `readsAt(node, root)` uses two `WeakMap`s (one per `Root`: `'env'` and `'state'`) and threads `root` into `walk` / `walkRows`, so every `Dynamic.Key` and `Dynamic.Region` is stamped with its exact `termRoot` at construction (`'state'` for `readsOf(derived, State)`, `'env'` for `footprint.of(transition)` and `written()`).
- `Graph.ofState` strips the leading `'state'` segment from each `Place` but **preserves** each segment's `termRoot` unchanged (never overwriting `'env'` with `'state'`).

### 2.2 The Region Soundness Contract (Row 202 A)

For a fold over a keyed list with test `P` and extracted region `R`:

1. **Containment:** Every row `r` for which `P(r)` evaluates to `true` satisfies `R(r) === true`.
2. **Non-interference (values, nulls, and refusals):** For every row `r` whose key makes `R(r) === false`, `P(r)` evaluates to plain `false` (never `true`, never `null`, never a `Node.Refusal`), and the fold's outcome—including whether it refuses and its refusal `reason`—is identical whether `r` is absent, present, moved, or has any non-key field modified.

### 2.3 Extraction Rules (`keyedRegion.ts`)

`regionOf(rows, declared, root, keyAsts)` runs only when:
- `Option.isSome(rows.where)`,
- `declared !== undefined`,
- `Option.isNone(Node.ownerOf(rows.fold)) && Option.isNone(Node.unknownFold(rows))` (rejects custom/owned folds such as `Machine.each`'s guard fold, which refuses on duplicate keys across the whole list), and
- `keyOf(rows, declared)` is `Option.none()` (an exact `Key` pin is strictly sharper and takes precedence).

**Admitted read folds:** `sum`, `count`, `countDistinct`, `min`, `max`, `any`, `find`, `the`, `reduce`, `keep`.

**Refused read folds (yield `Option.none()`):**
- `every`: a row where `P` evaluates to `false` falsifies `every`, so a row outside `R` changes the outcome.
- `patch`: when `returnsRows` is true, rows outside `P` are carried through in the output list, so a row outside `R` changes the outcome. (For `patchWhere` as a *write* in `footprintWrites.ts`, `regionOf` *is* used to narrow the written rows, since `patch` mutates only rows passing `where`.)

**Key-only predicate check `readsOnlyKey(node, binder, keyFieldSet)`:**
Walks `node` and returns `{ ok: boolean, usesKey: boolean }`:
- `Lit`: `{ ok: true, usesKey: false }`.
- `Path`:
  - `bound === undefined` (state/input/supplied read outside the list): `{ ok: true, usesKey: false }`. These reads are still walked normally by `walkRows` and emitted as ordinary reads of the fold.
  - `bound === binder`: `ok = segments.length >= 1 && keyFieldSet.has(segments[0]!)`, `usesKey = ok`. (Covers scalar keys `each.id`, composite keys `each.warehouse`, and nested structured keys `each.id.tenant`; rejects whole-row `each` and any non-key field.)
  - `bound !== undefined && bound !== binder`: `{ ok: false, usesKey: false }` (unless bound by an inner `Rows` nested inside `node`, tracked in a local bound set). Prevents dangling outer-fold binders in `Dynamic.Region.test`.
- `Call`: if `Node.isForeign(op)` return `{ ok: false, usesKey: false }` (neither `footprintApart.ts` nor `Change.next` carries foreign implementations, so admitting foreign calls would only produce dead regions/guards); otherwise combine `args` (`ok` iff all `ok`, `usesKey` iff any `usesKey`).
- `If`, `Match`, `Rows`: combine subterms (adding inner `rows.binder` to the local bound set for `Rows`).
- `Opaque`: `{ ok: false, usesKey: false }`.

**Top-level extraction `extractRegion(test, binder, keyFieldSet)`:**
1. **`If` of the form `if(cond, then, Lit(false))`:** recurse on `extractRegion(cond, binder, keyFieldSet)`. Because `otherwise` is literal `false`, `then` is never evaluated on any row where `cond` is `false`, so `then` may read non-key fields or refuse without violating non-interference.
2. **Conjunction `Call('bool.and', args)`:** flatten nested top-level `bool.and` conjuncts. Partition into:
   - `keyConjuncts`: conjuncts that are not `bool.or`, `bool.not`, `If`, or `Match`, and satisfy `readsOnlyKey` with `ok && usesKey`.
   - `otherConjuncts`: all remaining conjuncts.
   - Require `keyConjuncts.length > 0` **and** `otherConjuncts.every(safeConjunct)` (reusing `keyedPin.ts`'s `safeConjunct = cannotRefuse(n) && kindOf(n) === 'boolean'`). If any remaining conjunct may refuse or is not statically boolean, return `Option.none()`, because `bool.and` evaluates all operands and `false and x` refuses whenever `x` refuses or is non-boolean.
   - Return `Option.some(conjoin(keyConjuncts))`.
3. **Single atomic predicate (not `bool.and`, `bool.or`, `bool.not`, `If`, or `Match`):** if `readsOnlyKey` has `ok && usesKey`, return `Option.some(test)`.
4. **Everything else** (`bool.or`, `bool.not`, general `If`, `Match`, `Opaque`): return `Option.none()` (reads the whole list).

**Canonical region key (`regionCanonicalKey`):** Alpha-normalizes `Region.binder` via `keyWithin(region.test, [region.binder])` (`nodeKey.ts`), combined with `region.field`, `region.ordered`, and `region.termRoot`, so two identical region tests with distinct binder symbols deduplicate cleanly in `collector().out` (`placeKey`) and `guardExplainReadings.ts` (`segmentKey`).

### 2.4 Order Independence (`orderIndependent` in `keyedRegion.ts`)

Because `foldCannotRefuse` in `ops/kind.ts` only returns `true` for `any`/`every` and `passes/shapeExact.ts` (`integral`) is a `'reader'` module (Rule 26), order-independence is decided by an explicit value-level helper `orderIndependent(rows)` in `keyedRegion.ts` importing only `'value'` modules (`ops/kind.ts` and `ops/integerTerm.ts`):

- Reject immediately if `Option.isSome(Node.ownerOf(rows.fold)) || Option.isSome(Node.unknownFold(rows))`.
- Let `whereSafe = Option.isNone(rows.where) || cannotRefuse(rows.where.value)`.
- `any`, `every`, `count`, `the`: `whereSafe` (`the` evaluates `value` only when `passing.length === 1`, so row order cannot change which row's `value` refuses).
- `countDistinct`: `partialFoldCannotRefuse(rows)` (`ops/kind.ts`).
- `min`, `max`: `whereSafe && Option.exists(rows.value, v => cannotRefuse(v) && Option.exists(kindOf(v), k => k === 'number'))`. (`extreme` normalizes `-0` to `0` and returns `null` when empty.)
- `sum`: `whereSafe && Option.exists(rows.value, v => cannotRefuse(v) && (isIntegerTerm(v) || isIntegerLiteral(v)) && isSafeValueTerm(v))`, where `isSafeValueTerm` checks `isSafeRead(v)` for `Path`, `isSafeNumber(v.value)` for `Lit`, and safe-integer-producing calls (e.g. `str.len`, `arr.count`). That guarantees `total()` never hits a first-unsafe-value refusal whose `detail` depends on scan order and computes an exact `BigInt` sum.
- `find`, `keep`, `reduce`, `patch`: `false` (always order-dependent).

### 2.5 Propagation Through `keep` and Keyed-List Key Reads (`footprintWalk.ts`)

1. **Same-level narrowing propagation through `Rows('keep')`:** When `walkRows` walks a `Rows('keep')` that resolves to a non-negated `Key(v)` or `Region(R)`, the returned `ListSource` carries `narrowed?: KeyPlace | RegionPlace`.
   - **Combining with an enclosing fold at the same list level (never stacking two element segments):**
     - Outer `Key(v)` supersedes inner `Region(R₁)` (exact key is sharper).
     - Outer `Region(R₂)` + inner `Region(R₁)` (with matching `field`) combine into a single `Region` with `test = Bool.and(R₁.test, rebind(R₂.test, R₂.binder -> R₁.binder))` and `ordered = R₁.ordered || !orderIndependent(outerRows)`.
     - Outer fold with no own pin/region inherits `list.narrowed`, updating `ordered: R₁.ordered || !orderIndependent(outerRows)` when `narrowed` is a `Region`.
   - **`arr.count(arr.keep(L, R))` and `arr.isEmpty(arr.keep(L, R))`:** `measuresList` checks `list.narrowed`. When `narrowed` is `Region(R)`, it emits `[...list.place, Region({ ...R, ordered: false }), field]` for each `field` in `R.fields` (rather than whole-row `[...list.place, Region(R)]` or whole-list `[...list.place, Membership]`). That meets insertions/removals in `R` (`[L, Key(v)]`), stays apart from insertions/removals outside `R`, **and** stays apart from non-key field writes inside `R` (such as `'reserved'`). When `narrowed` is `Key(v)`, it emits `[...list.place, Key(v), field]` for each declared key field.
   - **`Arr.every(Arr.keep(L, R), Q)`:** The inner `keep` passes `narrowed: Region(R)`, so `every` scopes its element reads to `[...place, Region(R), ...]` rather than the whole list, because rows outside `R` were already dropped by `keep`.
2. **No redundant `[...place, EVERY, keyField]` on keyed lists:** On a keyed list (`declared !== undefined`), identity law 11 guarantees no write ever emits a field-only write to a key field (every key-changing write emits whole-row `Key(k_old)` + `Key(k_new)` or whole-list `[target]`). Keeping `[...place, EVERY, keyField]` would cause insertions at unrelated keys (`[target, Key('providence')]`) to meet `Key`/`Region` reads. Drop `[...place, EVERY, keyField]` when `declared !== undefined` (retain it only when `declared === undefined`).

---

## 3. Part (c): Membership, Order, and Keyed-List Writes

Restating against `Membership` as built (row 199 / row 202):

- **`Dynamic.Membership`** means *how many rows a keyed list holds* (whole-list cardinality). `arr.count(L)`, `arr.isEmpty(L)`, and unfiltered `Rows('count', L)` read `[L, Dynamic.Membership()]`.
- **A count over a region** (`Arr.count(L, R)` or `Arr.count(Arr.keep(L, R))`) reads `[L, Dynamic.Region(R), keyField]` and **not** `[L, Dynamic.Membership()]`.
- **An insertion or removal at key `v`** writes `[L, Dynamic.Key(v)]` (whole row at `v`, no trailing field segment). It automatically meets `[L, Dynamic.Membership()]` (`missesMembers` is `false` for whole-row segments), meets `[L, Dynamic.Region(R), ...]` iff `R(v)` can hold, meets `[L, Dynamic.Key(w), ...]` iff `v == w` can hold, and is **apart** from `[L, Dynamic.Region(R), ...]` whenever `R(v)` is proven `false`. No per-region membership place is needed.
- **`Dynamic.Order`** means *the relative order of rows in the list*. Order-independent folds (`orderIndependent(rows) === true`) emit no `Order` segment and set `ordered: false` on their `Region`. Order-dependent folds (`find`, `keep`, `reduce`, non-integral `sum`, `patch` returning rows, or any fold failing `orderIndependent`) set `ordered: true` on `Region` (so moves outside `R` stay apart) or emit `[L, Dynamic.Order()]` when unregioned. A unique `Key(w)` on a keyed list matches at most one row, so it is always apart from `move`.

### 3.1 Write Footprints (`footprintWrites.ts`)

All keyed-list narrowing rules below **require `declared !== undefined`** (an unkeyed list with an ad-hoc `{ key }` option does not enforce uniqueness and falls back to `must: [target]`, except non-key `patch` which preserves existing `keyOf` behavior).

For `target = ['state', ...write.target]` with `declared = declaredKeyOfList(list)` (every `Key`/`Region` emitted here has `termRoot: Root.Env`):

| Transition write | AST shape & guards | Emitted `Writes` (`must` / `may`) |
|---|---|---|
| `patch(L, k, set)` (non-key fields) | `Rows('patch', L, where)`, `readsTarget(L)`, `!changesKey`, `keyOf` = `Key(k)` | `may: set.map(([f]) => [...target, Key(k), f])` |
| `patchWhere(L, P, set)` (non-key, region `R`) | `Rows('patch', L, where)`, `readsTarget(L)`, `declared !== undefined`, `!changesKey`, `regionOf` = `Region(R)` | `may: set.map(([f]) => [...target, Region(R), f])` |
| `patchWhere(L, P, set)` (non-key, no region) | `Rows('patch', L, where)`, `readsTarget(L)`, `!changesKey` | `may: set.map(([f]) => [...target, EVERY, f])` |
| `patch(L, k_old, set)` (changes key part; law 11) | `declared !== undefined`, `changesKey`, `k_old` pinned (and `k_old.parts !== undefined` if `declared.structured !== undefined`), and every new key part is statically derivable from `k_old` + `set` (substituting `k_old`'s corresponding parts for any `rows.binder.<keyField>` reads in `set`, rejecting any non-key row field read or `Opaque`) | `may: [[...target, Key(k_old)], [...target, Key(k_new)]]` (whole rows at both keys; never a field write) |
| Key-changing patch otherwise | `changesKey` with unkeyed list, unpinned `k_old`, missing `parts`, or non-key-dependent `k_new` | `must: [target]` |
| `insert(L, elem)` | `declared !== undefined`, `If(and(is(k,k), Rows('any', L, is(key, k))), L, Call('arr.append', [L, ...]))`, `readsTarget(L)`, no duplicate field names, key `k` extracted | `may: [[...target, Key(k)]]` |
| `append(L, elem)` | `declared !== undefined`, `Call('arr.append', [L, ...])`, `readsTarget(L)`, no duplicate field names, key `k` extracted | `must: [[...target, Key(k)]]` |
| `remove(L, k)` | `declared !== undefined`, `Rows('keep', L, where)`, `readsTarget(L)`, negated `pinOf` = `Key(k)` | `may: [[...target, Key(k)]]` |
| `removeWhere(L, P)` with region `R` | `declared !== undefined`, `Rows('keep', L, not(is(P, true)))`, `readsTarget(L)`, `regionOf(P)` = `Region(R)` | `may: [[...target, Region(R)]]` |
| `removeWhere(L, P)` (no region) | `Rows('keep', L, ...)` | `must: [target]` |
| `move(L, k, toIndex)` | `declared !== undefined`, `Call('arr.move', [L, keySpec, k, toIndex])`, `readsTarget(L)`, and `keySpec` matches `declared.structured?.shape ?? declared.field` | `may: [[...target, Dynamic.Order({ key: Key(k) })]]` |
| `setAt(L, idx, val)` | `Call('arr.with', [L, idx, val])`, `readsTarget(L)` | Scalar/unkeyed: `must: [[...target, At(idx)]]`; structured key: `must: [target]` |
| Whole-list replacement / unknown | Any other write | `must: [target]` |

### 3.2 Segment Apartness Matrix (`apartSegment(writePlace, readPlace, at, ctx)`)

At segment position `at`, comparing write segment `w = writePlace[at]` and read segment `r = readPlace[at]`:

| Write `w` \ Read `r` | `Key(v_r)` | `Region(R_r)` | `Membership` | `Order` | `At` | `EVERY` |
|---|---|---|---|---|---|---|
| **`Key(v_w)` + field** | `v_w ≠ v_r`? | `R_r(v_w) === false`? | **Apart (`True`)** | **Apart (`True`)** | **Meets (`False`)** | Check field at `at+1` |
| **`Key(v_w)` (whole row)** | `v_w ≠ v_r`? | `R_r(v_w) === false`? | **Meets (`False`)** | **Meets (`False`)** | **Meets (`False`)** | **Meets (`False`)** |
| **`Region(R_w)` + field** | `R_w(v_r) === false`? | `R_w ∧ R_r` unsat? | **Apart (`True`)** | **Apart (`True`)** | **Meets (`False`)** | Check field at `at+1` |
| **`Region(R_w)` (whole row)** | `R_w(v_r) === false`? | `R_w ∧ R_r` unsat? | **Meets (`False`)** | **Meets (`False`)** | **Meets (`False`)** | **Meets (`False`)** |
| **`Order({ key: Key(v_w) })`** | **Apart (`True`)** | If `!R_r.ordered`: **Apart (`True`)**; else `R_r(v_w) === false`? | **Apart (`True`)** | **Meets (`False`)** | **Meets (`False`)** | If field at `at+1`: **Apart (`True`)**; else **Meets** |
| **`Order({})`** | **Apart (`True`)** | If `!R_r.ordered`: **Apart (`True`)**; else **Meets (`False`)** | **Apart (`True`)** | **Meets (`False`)** | **Meets (`False`)** | If field at `at+1`: **Apart (`True`)**; else **Meets** |
| **`At` / `EVERY`** | **Meets (`False`)** | **Meets (`False`)** | Whole-row: **Meets**; `EVERY`+field: **Apart** | **Meets (`False`)** | **Meets (`False`)** | Check `at+1` |

*Notes:*
- Trailing field comparison: when `w` and `r` both have a field segment at `at + 1` (e.g., `Key(v_w), 'reserved'` vs. `Region(R_r), 'qty'`), the loop continues to `at + 1` and sees `'reserved' !== 'qty'` -> **Apart (`True`)** even if `v_w` is inside `R_r` (`#747` named case).
- Mismatched `field` between `Key`/`Region` segments -> `Verdict.Unknown('different key declarations', { kind: 'imprecise', ... })` (never apart).

---

## 4. Part (b): `Graph.apart`, `Graph.disjoint`, and Generalized `KeepWhile`

### 4.1 `Graph.apart` and `Graph.disjoint` (`footprintApart.ts`)

```ts
export interface DisjointOptions {
  /**
   * Static facts (e.g. `Abstract.facts({ state, input, supplied })` narrowed by a guard).
   * When comparing `ofState(footprint).writes` (`termRoot: 'env'`) against state-rooted
   * reads, `facts` must be sliced (`{ state, input, supplied }`), matching `Change.plan`.
   */
  readonly facts?: FactSources
}

export interface ApartResult {
  readonly verdict: Verdict.Verdict<never>
  /** Assumptions from `facts` relied on when `verdict` is `True`. */
  readonly receipt: Receipt
}

/** Tri-valued apartness: `True` (provably apart), `False` (provably meets), or `Unknown` (named obligation). */
export const apart = <W extends Root, R extends Root>(
  writes: Writes<W>,
  reads: Reads<R> & SameRoot<W, R>,
  options?: DisjointOptions,
): Verdict.Verdict<never>

/** Boolean convenience: `Verdict.isTrue(apart(writes, reads, options))`. Only `True` skips. */
export const disjoint = <W extends Root, R extends Root>(
  writes: Writes<W>,
  reads: Reads<R> & SameRoot<W, R>,
  options?: DisjointOptions,
): boolean
```

(`apartWithReceipt` is exported internally from `footprintApart.ts` for `changePlan.ts`.)

**Root normalization rule:** Prefix `'state'`-rooted unbound paths with `['state']` (`Node.prefix`) **only** when either side has `termRoot === 'env'` **or** a `FactSource` in `options?.facts` declares a `'state'` slice assumption (`a._tag === 'Schema' && a.at[0] === 'state'`). Thus single-schema `Abstract.facts(State)` (whose fields live at `[]`) matches state-rooted terms without spurious `'state'` prefixing, while sliced `Abstract.facts({ state, input, supplied })` matches `'env'`-normalized terms.

**Strict decision helper `decideFalse(node, facts)` (soundness fix over `judgeNode`):**
Because `judgeNode` maps `false`, `null`, `undefined`, and `Refusal` all to `Verdict.False` and returns no `Receipt`, `footprintApart.ts` never treats `judgeNode`'s `Verdict.False` as apart:
- **Without `facts`:** call `settleNode(node, {}, {})`:
  - `Settled.Known({ value })`: `value === false` -> `{ verdict: Verdict.True(Proved('concrete')), receipt: emptyReceipt }`; `value === true` -> `{ verdict: Verdict.False(), receipt: emptyReceipt }`; anything else (`null`, `undefined`, `Node.Refusal`) -> `{ verdict: Verdict.Unknown('region test evaluated to null or refusal', { kind: 'imprecise', ... }), receipt: emptyReceipt }`.
  - `Settled.Open({ verdict })` -> `{ verdict, receipt: emptyReceipt }`.
- **With `facts`:** call `specializeNode(node, {}, {}, undefined, facts)`:
  - `Node.$is('Lit')(res.node) && res.node.value === false` -> `{ verdict: Verdict.True(Proved('abstract')), receipt: res.receipt }`.
  - `Node.$is('Lit')(res.node) && res.node.value === true` -> `{ verdict: Verdict.False(), receipt: emptyReceipt }`.
  - `Node.$is('Lit')(res.node)` (e.g. `null`) -> `{ verdict: Verdict.Unknown('region test specialized to non-boolean', { kind: 'imprecise', ... }), receipt: emptyReceipt }`.
  - Non-`Lit` residual -> `{ verdict: Verdict.Unknown(..., obligationFrom(res.receipt.leftAlone)), receipt: emptyReceipt }`.

**How `apartWithReceipt` decides each pair:**
1. **Whole-footprint:** Empty `writes` -> `Verdict.True`; `Option.isNone(reads.may)` -> `Verdict.Unknown('unknown read footprint', { kind: 'opaque', ... })`. Across all `(write, read)` pairs: all `True` -> `True` (merging receipts); any `False` -> `False`; else first `Unknown`.
2. **`Key(v)` vs. `Region(R)`:**
   - Normalize roots per the rule above.
   - Substitute `v` / `parts` into `R.test` (`substituteRegionKey`):
     - For structured keys, look up each referenced key field **by name** in `parts` (never by positional index or assuming `parts.length === R.fields.length`, since `partsOf` on `'struct'` keys may be partial). If any referenced key field is missing, return `Option.none()` -> `Verdict.Unknown('key parts not statically visible', { kind: 'imprecise', ... })`.
     - For nested key paths (e.g. `each.id.tenant`): if the part term is a `Node.Path`, project to `Node.Path({ ...part, segments: [...part.segments, ...rest], ast: path.ast })`; if `Node.Lit` holding a plain object/array, project step-by-step using `Object.hasOwn` exclusively; otherwise return `Option.none()`.
   - Run `decideFalse(R[key := v], options?.facts)`.
3. **`Region(R₁)` vs. `Region(R₂)`:**
   - Choose a **collision-free** synthetic slice name `sliceName` (default `'__key'`, or `'__key_0'`, `'__key_1'`, ... if any `FactSource` assumption in `options?.facts` already starts with that segment).
   - Rebind both `R₁.binder` and `R₂.binder` to unbound paths `[sliceName, field, ...rest]`.
   - **Fast path (no `/abstract` needed):** Extract any equality conjunct `eq.is([sliceName, f], v)` from `R₁'` and substitute into `R₂'` (and symmetrically `R₂'` into `R₁'`), then run `decideFalse(and(R₁'', R₂''), options?.facts)`.
   - **Interval/Zone path (via existing `AbstractState`):** If still `Unknown` and `options?.facts` has a `FactSource` implementing `withSlice`, build `keyStructSchema` from `R₁.keyAsts` / `R₂.keyAsts` (projected from the list's `elementAst` in `walkRows`, falling back to `Path.ast` and then `Schema.Unknown` per missing field). Call `source.withSlice([sliceName], keyStructSchema)`: if `Verdict.isFalse(extended.decide(and(R₁', R₂')))` -> `Verdict.True` with `extended.assumptions` recorded in `receipt`; else `Verdict.Unknown`.
4. **`Key(v_w)` vs. `Key(v_r)`:**
   - Fast literal check (`isOp.evaluate([left, right]) === false`), and when `options?.facts` is present and either key is symbolic, `decideFalse(Call(isOp, [v_w, v_r]), options.facts)`.

**`FactSource.withSlice` (`ops/factSource.ts` + `abstract/factSource.ts`):**
```ts
/** Optional: extend this fact source with an additional Schema slice; returns `undefined` on slice prefix collision. */
readonly withSlice?: (at: ReadonlyArray<string>, schema: Schema.Top) => FactSource<Env> | undefined
```
Implemented in `abstract/factSource.ts` (~8 lines): checks that no existing key in `fields` shares prefix `at` (returning `undefined` on collision), merges `fieldsOf([[at, schema]])` into `fields` and `rulesUnder(schema, at).map(normalize)` into `hypotheses`, and returns `buildFactSource(...)`.

### 4.2 Generalized `Plan.KeepWhile` for Dynamic Write Keys (Row 202 E)

**Types (`changeShape.ts`):**
```ts
/** Why a `KeepWhile` condition keeps the derived value when it evaluates to `true`. */
export type KeepCondition = Data.TaggedEnum<{
  /** A monotone comparison of a written path whose step moves it one way. */
  Monotone: Monotone & { readonly stable: boolean }
  /** Every dynamic write key to `list` falls outside the derived value's read region(s). */
  Region: {
    readonly list: ReadonlyArray<string>
    readonly writeKeys: ReadonlyArray<Node.Node>
  }
}>

export const KeepCondition = /* @__PURE__ */ Data.taggedEnum<KeepCondition>()
```

In `PlanOf<A>`:
```ts
  | {
      /**
       * Keep the value while `when` evaluates to plain `true` over
       * `{ ...before, held }` (`{ state, input, supplied, held }`);
       * otherwise follow `otherwise`.
       */
      readonly _tag: 'KeepWhile'
      readonly when: Node.Node
      readonly otherwise: PlanOf<A>
      readonly evidence: KeepCondition
      readonly receipt: Receipt
    }
```

**Zero-cast `Change.next` with malformed-`before` safety (`change.ts`):**
`Next<A>` is unchanged (`step.before` is already `{ state, input, supplied }`, `step.held` is `A`). For `KeepCondition.Region`, `Change.next` validates that `isPlainObject(step.before)` and that every root slice referenced by `plan.when` (`'state'`, and `'input'`/`'supplied'` if read by `plan.when`) is an own property (`Object.hasOwn`) of `step.before` before evaluating `plan.when`; if any required slice is missing, it falls through directly to `next(plan.otherwise, step)` so an absent slice can never turn `not(is(null, 'boston'))` into `true`:

```ts
case 'KeepWhile': {
  if (KeepCondition.$is('Region')(plan.evidence)) {
    if (!isPlainObject(step.before) || !hasRequiredSlices(plan.when, step.before))
      return next(plan.otherwise, step)
  }
  const env = isPlainObject(step.before)
    ? { ...step.before, held: step.held }
    : { held: step.held }
  return evalNode(plan.when, env) === true ? step.held : next(plan.otherwise, step)
}
```

**How `Change.plan` builds `KeepWhile` (`regionGuard` in `footprintApart.ts`):**
- **Planner stage placement (`changePlan.ts`):** Runs *after* Stage 1 (`apartWithReceipt`), `admission`, `byRules` (linear forms, `keptByKeys` transfers, `Permutation`, `Parts`), monotone `threshold`, and `byDecider`, and *before* `keptSource` / `Update(Rows)` and `Evaluate`. Thus unconditional `Plan.Keep` proofs are never downgraded to `KeepWhile`.
- **Precondition (non-region writes must be apart):** Inspect every `(write, read)` pair where `apartWithReceipt` was not `True`. If *any* non-apart pair is **not** one of:
  - `Key(v)` vs. `Region(R)` (matching `field`),
  - `Order({ key: Key(v) })` vs. `Region(R, ordered: true)` (matching `field`), or
  - `Key(v)` vs. `Key(w)` (matching `field`),
  return `Option.none()` (e.g., if the step also writes a state field read inside `R.test`, or writes an unkeyed list).
- **Build raw guard (all terms normalized to `'env'` root):**
  - `Key(v)` / `Order({ key: Key(v) })` vs. `Region(R)`: substitute `v` into `R` (`substituteRegionKey`; if `Option.none()`, abort and return `Option.none()`), emit `Call(notOp, [R[key := v]])`.
  - `Key(v)` vs. `Key(w)`: emit `Call(notOp, [Call(isOp, [v, w])])`.
  - Conjoin all terms with `andOp` (deduplicated by `Node.key`).
- **Simplify under `step.facts` (item 20):** Call `specializeNode(rawGuard, {}, {}, undefined, step.facts)`.
  - Merge `apartWithReceipt`'s receipt (for any statically-discharged pairs) with `specializeNode`'s receipt.
  - `Lit(true)` -> return unconditional `Plan.Keep` with merged receipt.
  - `Lit(false)` -> do not emit a dead `KeepWhile`; proceed directly to `otherwise`.
  - Otherwise, compute `otherwise` (`Plan.Update(Change.Rows)` if `keptSource` + `rowWise` apply, else `Plan.Evaluate`), and return `Plan.KeepWhile({ when: residual, otherwise, evidence: KeepCondition.Region({ list, writeKeys }), receipt: mergedReceipt })`.
- **Monotone `threshold()` (`changeRules.ts`):** Builds `when = Call(isOp, [Path(['held']), Lit(stable)])`, `otherwise = Plan.Evaluate(...)`, `evidence = KeepCondition.Monotone({ ...monotone, stable })`.
- **Runtime cost:** `Change.next` calls only `evalNode(plan.when, env)`—zero calls to `judgeNode`, `settleNode`, `Abstract`, or `Prove` across 1,000 steps.

---

## 5. Soundness and Security Contract

1. **Containment & refusal preservation:** Every row passing `P` satisfies `R`. No row where `R` is `false` can change the fold's value, nullness, refusal, or refusal `reason` (enforced by `safeConjunct` on remaining conjuncts, `if(R, x, false)` short-circuiting, excluding `every`, read-`patch`, `ownerOf`/`unknownFold`, and foreign calls).
2. **Strict `false` for static apartness:** Only `Verdict.True` skips, and `decideFalse` emits `Verdict.True` only on strict boolean `false` (`Settled.Known(false)` or `specializeNode` `Lit(false)`, or `FactSource.decide` `Verdict.False`). `true`, `null`, `undefined`, `Node.Refusal`, and `Unknown` never skip.
3. **Strict `true` and validated slices for `KeepWhile`:** `Change.next` validates required root slices on `step.before` via `Object.hasOwn` and keeps `step.held` only on `evalNode(plan.when, env) === true`.
4. **State reads inside `R`:** Unbound state paths inside `R.test` remain ordinary reads of the fold. Any step writing such a path fails the non-region-write precondition, so it neither skips nor emits `KeepWhile`.
5. **Order & refusal-order soundness:** `Transition.move` is apart from a fold only when `orderIndependent(rows)` holds, or when the moved key is proven outside `R`.
6. **Receipt soundness:** Every `FactSource` assumption used by `apartWithReceipt` or `specializeNode` is merged into `Plan.Keep.receipt` / `Plan.KeepWhile.receipt`.
7. **Prototype, slice-collision & untrusted-input safety:** Literal key projection uses `Object.hasOwn` exclusively; `withSlice` refuses prefix collisions and `footprintApart.ts` allocates collision-free slice names; `Opaque` nodes are never admitted into a region.

---

## 6. Composition Table: Every Reader Audited

| Reader / Layer | Behavior on `Dynamic.Region` and `Dynamic.Order` | Refuses / Declines by Name |
|---|---|---|
| **Footprint** (`footprint.ts`, `footprintWalk.ts`, `footprintWrites.ts`) | Emits `Region` on keyed folds (not `every`/read-`patch`/`ownerOf`/`unknownFold`), `Order` on `move` and order-dependent unregioned reads; widens `Region` -> `EVERY`, `Order` -> `[]` in `segmentsOf` / `readPaths` / `writePaths` / `writesOverlapReads`. `Graph.access` stays in `'value'` and conservatively treats `Region` and `Order` as meeting any string segment via exhaustive `Dynamic.$match`. | Unkeyed list, `every`, read-`patch`, owned/unknown fold, `bool.or`, `bool.not`, mixed `If`, `Match`, `Opaque`, foreign call, unsafe remaining conjunct -> no region (`EVERY`). |
| **Footprint Apart** (`footprintApart.ts`, `Graph.apart` / `Graph.disjoint`) | Decides `Key` vs `Region` via named-field substitution + `settleNode`/`specializeNode`; `Region` vs `Region` via equality substitution + `FactSource.withSlice`; `Order` via `ordered` flag + key test. | Open key without facts -> `Unknown('missing-env')`; null/refusal/unprojectable key/mismatched declaration -> `Unknown('imprecise')`; opaque -> `Unknown('opaque')`. |
| **Dependency Graph** (`graph/structure.ts`, `graph/prune.ts`, `graph.ts`) | Consumes `readPaths` / `writePaths` (widened to `EVERY` / `[]`). Re-exports `apart`, `disjoint`, and `DisjointOptions`. | Unbounded `Opaque` -> `unknownEdge()`. |
| **Change Planner & Runner** (`change*.ts`) | Stage 1 uses `apartWithReceipt(..., { facts: step.facts })` (superseding `Unchanged.Permutation` for keyed-list `move` vs. `count`, while `Unchanged.Permutation` remains for unkeyed lists); post-decider `regionGuard` emits `KeepWhile` chaining into `Update(Rows)` or `Evaluate`; `Change.next` validates required slices and evaluates `when` with `evalNode`. | Non-region write overlap -> no `KeepWhile`; missing slice or `when !== true` -> runs `otherwise`. |
| **Guard Explain & Redact** (`guardExplainReadings.ts`, `guardExplainRedact.ts`) | `segmentKey` handles `Region` and `Order` exhaustively in `Dynamic.$match`. `astBelow` in `guardExplainRedact.ts` already maps any non-string `Segment` to `elementAst(ast)`, remaining sound for `Region` and `Order`. | N/A (total). |
| **Abstract** (`abstract/factSource.ts`) | Implements collision-safe `FactSource.withSlice` to decide two-region conjunctions over intervals, Zone difference bounds, and literals. | Non-linear / unsupported ops / unbounded fields -> `Unknown` with named `Verdict.Obligation`; prefix collision -> `undefined`. |
| **Evaluator / Judge / Specializer** (`ops/eval.ts`, `ops/judge.ts`, `ops/residualize.ts`) | Unchanged (no new AST node; `KeepWhile.when` is an ordinary `Node.Node`). | Existing refusal reasons and `Obligation` kinds unchanged. |
| **Compiler / SQL / Prover / Artifact / Kept** (`compile*.ts`, `sql*.ts`, `prove/*.ts`, `artifact*.ts`, `kept*.ts`) | Unchanged (no new AST node, no wire/hash change, no per-step solver calls; `Kept` synergizes as `KeepWhile.otherwise = Plan.Update(Change.Rows)`). | Existing refusals unchanged. |

---

## 7. File Layout and Architectural Compliance (Rules 17, 23, 26)

| File | Action | Rule 26 Role | Est. Size | Responsibility |
|---|---|---|---|---|
| `packages/metakit/src/place.ts` | Edit | `value` | ~2.5k | Add `Region`, `Order` to `Dynamic`; add optional `termRoot` to `Key`. |
| `packages/metakit/src/keyedPin.ts` | Edit | `value` | ~4k | Export `safeConjunct` for sharing with `keyedRegion.ts`. |
| `packages/metakit/src/keyedRegion.ts` | **New** | `value` | ~6.5k | `regionOf`, `extractRegion`, `orderIndependent`, `substituteRegionKey`, `conjoinRegions`, `regionCanonicalKey`. Imports only `'value'`/`'shared'` modules (`node.ts`, `nodeKey.ts`, `keyedPin.ts`, `ops/kind.ts`, `ops/integerTerm.ts`, `ops/bool.ts`, `keySelection.ts`). |
| `packages/metakit/src/footprintWrites.ts` | **New** | `value` | ~5.5k | `written` and keyed-list write recognition (`insert`, `append`, `remove`, `removeWhere`, `move`, key-changing `patch`, `patchWhere`). Keeps `footprint.ts` well under 20k. |
| `packages/metakit/src/footprintWalk.ts` | Edit | `value` | ~18.5k | Thread `root` into `walk`/`walkRows` (`exprMemo` per `Root`); emit `Region` and `Order` (with `keyAsts` from `elementAst`); combine narrowed `keep` at same list level; drop redundant `[EVERY, keyField]` on keyed lists; update `placeKey`. |
| `packages/metakit/src/footprint.ts` | Edit | `value` | ~13.5k | Delegate `written` to `footprintWrites.ts`; update `segmentsOf`/`ofState`/`access`; remove `disjoint` (moved to `footprintApart.ts`). |
| `packages/metakit/src/footprintApart.ts` | **New** | `reader` | ~9k | `apart`, `apartWithReceipt`, `disjoint`, `regionGuard`, `DisjointOptions`. Imports `footprint.ts`, `keyedRegion.ts`, `ops/judge.ts`, `ops/residualize.ts`, `ops/factSource.ts`, `verdict.ts` (never `/abstract` or `/prove`). |
| `packages/metakit/src/graph.ts` | Edit | `reader` | ~7k | Re-export `apart`, `disjoint`, `type DisjointOptions` from `./footprintApart.js`. |
| `packages/metakit/src/guardExplainReadings.ts` | Edit | `reader` | ~7k | Add `Region` and `Order` arms to `segmentKey`'s `Dynamic.$match`. |
| `packages/metakit/src/ops/factSource.ts` | Edit | `reader` | ~7k | Add optional `withSlice?` to `FactSource`. |
| `packages/metakit/src/abstract/factSource.ts` | Edit | `reader` | ~11.5k | Implement collision-safe `withSlice` on `buildFactSource`. |
| `packages/metakit/src/changeShape.ts` | Edit | `reader` | ~8.5k | Add `KeepCondition`; generalize `Plan.KeepWhile` with `when` and `otherwise`. |
| `packages/metakit/src/changeRules.ts` | Edit | `reader` | ~9k | Update `threshold` to construct generalized `Plan.KeepWhile`. |
| `packages/metakit/src/changePlan.ts` | Edit | `reader` | ~12.5k | Use `apartWithReceipt` with `step.facts`; run `regionGuard` after `byDecider`, chaining into `Update(Rows)` / `Evaluate` with merged receipts. |
| `packages/metakit/src/change.ts` | Edit | `reader` | ~8.5k | Update `Change.next` with required-slice check and `evalNode(plan.when, env) === true`; export `KeepCondition`. |
| `packages/metakit/test/support/valuesAndReaders.ts` | Edit | test | — | Register `'keyedRegion.ts': 'value'`, `'footprintWrites.ts': 'value'`, and `'footprintApart.ts': 'reader'`. |

- **Rule 17:** Every new and edited file stays under 20,000 characters (`footprintWrites.ts` and `keyedRegion.ts` keep `footprint.ts` at ~13.5k and `footprintWalk.ts` at ~18.5k).
- **Rule 23:** All cross-entry APIs (`apart`, `DisjointOptions`, `KeepCondition`) are exported from public entries (`@doeixd/metakit/graph`, `@doeixd/metakit/change`). Zero symbol side channels or private casts.
- **Rule 26:** All `'value'` modules (`place.ts`, `keyedPin.ts`, `keyedRegion.ts`, `footprintWrites.ts`, `footprintWalk.ts`, `footprint.ts`) import zero `'reader'` modules; `footprintApart.ts` (`'reader'`) never imports `/abstract` or `/prove`. `import-graph.test.ts` stays green with zero new debt.

---

## 8. Phased Implementation, Test, and Mutation Plan

### Phase 1: Region Place, Extraction, and Write Footprints (Parts a & c)
1. Update `place.ts` (`Region` with `keyAsts`, `Order`, `Key.termRoot`) and export `safeConjunct` from `keyedPin.ts`.
2. Add `keyedRegion.ts` (`regionOf`, `extractRegion`, `orderIndependent`, `substituteRegionKey`, `conjoinRegions`, `regionCanonicalKey`).
3. Add `footprintWrites.ts` (`written` for `insert`, `append`, `remove`, `removeWhere`, `move`, key-changing `patch`, `patchWhere` with `declared !== undefined` and `move` key-spec checks).
4. Update `footprintWalk.ts` (`root`-keyed `exprMemo` + `termRoot` threading, `Region`/`Order` emission, same-level `keep` narrowing composition, `measuresList` key-field reads, keyed-list key read cleanup, `placeKey`), `footprint.ts`, and `guardExplainReadings.ts`.
5. Register `keyedRegion.ts` and `footprintWrites.ts` in `valuesAndReaders.ts`; run `pnpm typecheck:fast packages/metakit` and `import-graph.test.ts`.

### Phase 2: Tri-Valued Apartness and `withSlice` (Part b, static)
1. Add optional `withSlice` to `ops/factSource.ts` and implement collision-safe `withSlice` in `abstract/factSource.ts`.
2. Add `footprintApart.ts` (`apart`, `apartWithReceipt`, `disjoint`, `regionGuard`, `DisjointOptions`, `decideFalse` via `settleNode`/`specializeNode`) and re-export `apart`, `disjoint`, `DisjointOptions` from `graph.ts`.
3. Register `footprintApart.ts` in `valuesAndReaders.ts`; verify `import-graph.test.ts` and `base-boundary.test.ts`.

### Phase 3: Generalized `KeepWhile` in Change Plans (Part b, dynamic; Row 202 E)
1. Update `changeShape.ts`, `changeRules.ts`, `changePlan.ts` (placing `regionGuard` after `byDecider`, merging receipts), and `change.ts` (required-slice validation in `Change.next`).
2. Update existing `KeepWhile` tests/call sites (`.when` / `.evidence`) and any keyed-list `move`-vs-`count` tests that previously asserted `Unchanged.Permutation` / `stage: 'rules'` (now answered at Stage 1 `'footprints'` by `Dynamic.Order`, while `Unchanged.Permutation` stays for unkeyed lists).

### Phase 4: Verification, Gates, Mutations, and Docs
Every "Done when" clause in `item-57.md` maps directly to a gate:

| `item-57.md` "Done when" clause | Verification artifact |
|---|---|
| Identity law 10 gate: drawn states/inputs/keys for inventory, derived value evaluated **0 times** wherever `Graph.disjoint` answers apart, post-step value === pre-step value | `packages/metakit/test/footprint-agreement.test.ts` (widened) |
| Field write at another warehouse; insertion & removal inside and outside region; move (order-independent & order-dependent); write of key's part into and out of region; ordering test on a part; undecided test (`Unknown`, never apart) | `packages/metakit/test/footprint-agreement.test.ts` |
| Named `#747` case: write to `providence` row's `qty` is apart from `boston` sum and meets tenant total; write to `reserved` meets neither | `packages/metakit/test/footprint-agreement.test.ts` & `packages/metakit/test/region.test.ts` |
| Row 202 cases: disjunction, negation, mixed `If` (each reads whole list); conjunction with refusing other conjunct (no region); region test reading a state field the step also writes; key change into and out of region; malformed/missing `step.before` falls through `KeepWhile` | `packages/metakit/test/footprint-agreement.test.ts` & `packages/metakit/test/region.test.ts` |
| Decline ceiling per reader (`Graph.apart` with `settleNode`, `Abstract.facts`), held from **both sides** (row 80) with closed `Verdict.Obligation` kinds | `packages/metakit/test/region.test.ts` |
| Counted 1,000-step inventory test: **0 questions** to any static reader (judge, interval reader, prover) across 1,000 steps; records false-positive invalidations beside plain key comparison | `packages/metakit/test/region-steps.test.ts` |
| Type tests: `Plan<A>` / `Plan.KeepWhile` / `Change.next` infer `A` with zero casts; `Graph.apart` / `Graph.disjoint` reject mixed roots | `packages/metakit/test/region.test-d.ts` |
| Mutations (every mutation must be **killed**): (1) region keeps a conjunct reading a non-key field, (2) `Unknown` treated as apart, (3) insertion writes no row/membership place, (4) conjunction takes region despite refusing other conjunct (killed by row outside region making fold refuse), (5) `every` extracts a region, (6) `KeepWhile` keeps on `null` or `Refusal` or missing `step.before` slice, (7) `settleNode` `null`/`Refusal` treated as apart | `packages/metakit/test/region.mutations.ts` (`pnpm mutate`) |
| Composition table updated for `Dynamic.Region` and `Dynamic.Order`; changelog entry under `Unreleased` | `packages/metakit/test/composition-table.test.ts`, `packages/metakit/CHANGELOG.md` |
| Reviews: bout diff review, `pnpm mutate`, Jev review (`npx jev-pref review --hunks` on public API changes in `place.ts`, `graph.ts`, `changeShape.ts`, `change.ts`, `ops/factSource.ts`), and reader review of `apart` | Post-implementation checklist |
