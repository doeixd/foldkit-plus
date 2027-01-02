# MetaKit: Kept collections and incremental maintenance

**Status:** Design note for W12 item 24 (with W12 item 1), written 2026-12-07. Aligned with decision rows 76, 90–94, 135–136, 154, 159, 174, 175, and [the MetaKit UI change page](./metakit-ui-change-DESIGN.md).

## 1. Purpose and admission (§4.3)

A derived collection (a filter, keyed map, sort/top-*k*, grouping with fold, or join over a declared `Relation`) and a fold over it (`sum`, `count`, `min`, `max`, `every`, `any`, custom `reduce`) are kept up to date from row changes rather than recomputed from scratch.

- **Why existing constructors are not enough:** `Arr.keep`, `Arr.sum`, `Arr.min`, and `Rows.*` describe *what* a value is; `Keyed` stores one keyed list in O(log *n*). Nothing in MetaKit states a keyed collection's change as a value with laws, maintains persistent O(log *n*) order-statistic and grouping indexes across changes, or chains `RowDelta`s from a filter/sort/group into downstream folds.
- **No kernel node (rule 8, row 93):** Kept operators are pure data over existing `Expr`, `Aggregate`, `Operation`, and `Relation` values. Every existing expression reader (evaluator, judge, residualizer, SQL, prover) stays unchanged; kept operators live in their own subpath entry `@doeixd/metakit/kept`.
- **Two consumers:** (1) MetaKit UI's kept derived members and W7 gates G1/G12/G15 (stage 2); (2) `foldkit-remote/maintained/` moving onto MetaKit's persistent keepers (stage 3, row 159). Tests and the named pipeline are the immediate consumers.
- **Cost (rules 26–29):** Pages that do not import `@doeixd/metakit/kept` pay 0 bytes. `@doeixd/metakit/kept` has its own measured byte ceiling in `scripts/test/metakitBudgets.test.ts`; its zero-import persistent B-tree and HAMT (`keptOrderTree.ts`) pull no Effect when used standalone.
- **Widening / removal:** Operators beyond the admitted set enter only by admission under §4.3. `distinct`, which drops the key and keeps how many rows stand behind each value (row 91's count), was admitted on 2026-12-11 by row 205, for `#753`'s slice (a pair stays until its last edge goes).

## 2. The change, stated once (row 91)

Two change shapes exist in the repository:
1. **`ObservedWrite`** (`transitionObserve.ts`): what a step wrote (`path`, `delete`, `membership`, `keyed-field`, `keyed-field-delete`, `keyed-insert`, `keyed-remove`).
2. **`RowDelta`** (keyed collection change): what happened to a keyed collection, per key, with no signed weights (row 91):

```ts
type RowDelta<Row, K = unknown> =
  | { readonly _tag: 'Added'; readonly key: K; readonly row: Row; readonly at?: number }
  | { readonly _tag: 'Removed'; readonly key: K; readonly row: Row; readonly at?: number }
  | { readonly _tag: 'Updated'; readonly key: K; readonly before: Row; readonly after: Row }
  | { readonly _tag: 'Moved'; readonly key: K; readonly from: number; readonly to: number; readonly row: Row }
```

- **Lowering `ObservedWrite` to `RowDelta`:** `deltasFromObserved(path, before, after, writes)` filters writes reaching `path`. `keyed-field` / `keyed-field-delete` read only the named key in `before` and `after` (O(log *n*), zero other rows read) and emit `Updated` (or `Removed` + `Added` on key rename). `keyed-insert` and `keyed-remove` emit `Added` and `Removed` at their index. `membership` / `path` / `delete` diff `before` and `after` via `diffTables`. Disjoint writes emit `[]` in O(1).
- **Empty delta as O(1) equality stop:** Every operator returns `ReadonlyArray<RowDelta>`. When `deltas.length === 0`, downstream operators stop in O(1) without touching any row or index.
- **Change laws (tested by generated traces):**
  1. *Apply:* `applyDeltas(before, diffTables(before, after))` equals `after` (values and order).
  2. *Composition (single key):* Two changes `d1`, `d2` to one key compose (`composeKeyDeltas(d1, d2)`) into 0, 1, or 2 normalized deltas (`[Updated, Moved]`) whose before is the first's before and after is the second's after; applying the composition equals applying `d1` then `d2`. `composeDeltas(b1, b2)` preserves `applyDeltas(applyDeltas(c, b1), b2) == applyDeltas(c, composeDeltas(b1, b2))`.
  3. *Atomic batch:* A batch is one commit's changes. Because every operator state is persistent (immutable), a mid-step failure leaves the prior kept state untouched (O(1) rollback), never half-applied.

## 3. Operators, persistent indexes, and rules (rows 92, 93, 159)

All kept collection indexes are persistent (zero in-place mutation, zero `Array.splice`, O(1) rollback) and O(log *n*) per changed row:

| Operator | Persistent index / aux state | Per changed row | Output change |
|---|---|---|---|
| `filter(pred)` | `positions` (`KeyedTable` of source keys), `table` (`KeyedTable` of passing rows sharing `ord`), `refusals` (`KeyedTable` in source order) | O(log *n*); O(1) when non-matching stays non-matching | `Added` / `Removed` / `Updated` / `Moved` / `[]` |
| `map(expr)` | `positions`, `table` (`KeyedTable` of mapped rows sharing `ord`), `refusals` | O(log *n*) | `Added` / `Removed` / `Updated` / `Moved` / `[]` (stop on equal output) |
| `sort(orderBy, { limit?, complete? })` | 32-way persistent order-statistic B-tree (`OrderIndex`, ordered by `(sortKey, rowKey)` with `entryAt`/`rankOf`/`min`/`max`/`slice`) + reverse HAMT + `refusals` | O(log *n*); window changes emit only entries entering/leaving/moving within `[0, limit)` | `Added` / `Removed` / `Updated` / `Moved` / `[]` |
| `group(keyExpr, fold?)` | `positions`, persistent HAMT `groupKey -> KeyedTable<Row>` (source order preserved), reverse HAMT `rowKey -> groupKey`, optional per-group persistent fold state, `refusals` | O(log *n*) per touched bucket | Per-group `RowDelta<{ key, value }>` (or bucket deltas) |
| `distinct(project)` | `positions`, reverse HAMT `rowKey -> value text`, HAMT `value text -> count`, `OrderIndex` of values ordered part by part, `refusals` | O(log *n*); a change to a row that keeps its value, or a value still held by another row, gives `[]` | `Added` / `Removed` / `[]` |
| `join(relation)` | Parent `KeyedTable`, persistent HAMT `parentKey -> KeyedTable<Child>`, child reverse HAMT `childKey -> parentKey`, `childPositions`; a key of several fields is one text holding each part with its type, and a null part pairs with nothing | O(log *n*) per touched parent/child; atomic cross-term step | `RowDelta<JoinedRow>` per affected parent |
| `sum` / `count` | `exactSum: bigint` (no intermediate safe-int overflow drift) + `refusals` + runtime-float fallback | O(1) | Scalar outcome (value or `Refusal`) |
| `min` / `max` | Persistent 32-way `OrderIndex` ordered by `(value, rowKey)` + `refusals` | O(log *n*) — including removing the current extreme; zero other rows read | Scalar `Option<number>` or `Refusal` |
| `every` / `any` | Decisive count (`falseCount` / `trueCount`) + `refusals` | O(1); settles past refused rows per row 92 | Scalar `boolean` or `Refusal` |
| `reduce(op, expr)` | Value per `reduceProperties` gate (row 46): O(1) when invertible, else folds held values | O(1) invertible; O(*k*) non-invertible | Scalar outcome or `Refusal` |
| `fallback(name, reason, fn)` | Source `KeyedTable`, last output `KeyedTable` | Recomputes only this operator on non-empty delta, diffs output via `diffTables` | `RowDelta`s downstream + report entry `{ name, reason }` |

### Semantic rules (row 92, #707)

- **Reference equality:** Every kept fold agrees with the kernel's `ops/folds.ts` (`sumFold`, `countFold`, `minFold`, `maxFold`, `everyFold`, `anyFold`, `reduceFold`), and `filter` agrees with `keepFold`:
  - Refusal decides before null; first refusal in source order wins for strict operators.
  - `any` returns `true` and `every` returns `false` even when another row refuses (row 92).
  - Non-finite values (`NaN`, `±Infinity`) refuse `'non-finite'` in `sum`/`min`/`max`/`sort`.
  - Safe-integer overflow past `±(2^53 - 1)` refuses `'unsafe-integer'`; `sum` keeps `bigint` internally so recovery when a row leaves is O(1) without rescanning.
  - Text ordering uses Unicode code points (`wellFormed` + code-point comparison), never locale collation; `-0` normalizes to `0`.
  - `filter`, `map`, `group`, and `join` buckets preserve exact source order via shared order keys (`#707`).
- **Maintenance law (three clauses, item 1 / row 135; stated in `packages/metakit/docs/semantics.md` §8 and held by `test/kept-laws.test.ts`):**
  1. *Init:* Initializing from `rows` establishes the reference value and valid auxiliary state.
  2. *State equivalence:* After any trace of changes, the kept state (value and auxiliary indexes) equals the state initialized afresh from the final rows (unless marked unknown for lazy rebuild).
  3. *Delta output:* Applying an operator's emitted `RowDelta`s to its previous output equals its new output.
- **Composition law:** Where each operator keeps the maintenance law, any pipeline `pipe(op1, op2, ..., fold)` keeps it.
- **Partial collections (`complete: false`, row 94):** Over a partial collection, a bounded window (`sort` with `limit`) reports `Incomplete` rather than returning a partial top-*k* as an answer.

## 4. Continuation and resuming (item 24(d))

Each kept operator supports two continuation strategies, both tested equal to fresh evaluation:
1. **Snapshot / resume:** Export the persistent state (or serialized rows + auxiliary entries) and restore directly.
2. **Mark unknown & rebuild on demand:** Wrap a kept state as `Unknown` (dropping its auxiliary index on dehydrate/reconnect) and rebuild from the source collection on the first read or change that needs it.

## 5. External engine probe (item 24(c))

Row 93 specifies probing `@tanstack/db-ivm` in `examples/tanstack` before adopting it as an executor. Until that example probe runs and demonstrates agreement on code-point collation, exact safe-integer arithmetic, and refusal propagation, MetaKit's own persistent O(log *n*) operators in `@doeixd/metakit/kept` are the executor.
