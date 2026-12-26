# Verdict — NEEDS WORK

Commit `0efaf6245` addresses several Round 1 reproductions, but **the Compile reader review should remain open**.

I found three remaining Medium issues and one Low issue. No new High-severity defect was established.

## Remaining findings

### R2-1 — Medium — Key-changing reconstruction can corrupt a KeyedTable

**F3 remains open.**

- `packages/metakit/src/loweredPlaces.ts:76–104`
- `packages/metakit/src/keyedTable.ts:122–123`
- `packages/metakit/src/loweredRows.ts:248–255`

When rebuilding with changed keys fails, `withTable` falls through to `reader.rebuild`, which can reuse the original keys with the replacement rows.

**Executed reproduction:**

```ts
const table = Lowered.keyed('id', [{ id: 'x' }, { id: 'y' }])
const result = putOwned(['0', 'id'], table, 'y')
```

| Observation | Actual result |
|---|---|
| `result.toArray()` | `[{ id: 'y' }, { id: 'y' }]` |
| `Lowered.rowOf(result, 'x')` | `{ id: 'y' }` |
| `Lowered.rowOf(result, 'y')` | `{ id: 'y' }` |

The result contains duplicate keys and a stale index.

The regression test at `packages/metakit/test/soundness-compile-review.test.ts:1461–1469` covers a successful rekey. It misses a rejected rekey.

**Required fix:** Give reconstruction one key-validating implementation. A failed rebuild must propagate a refusal without reconstructing using obsolete keys.

### R2-2 — Medium — Mutable intrinsics still influence lowered execution

**F4 remains partially open.**

- `packages/metakit/src/loweredOps.ts:192–205`
- `packages/metakit/src/loweredHold.ts:264–265`
- `packages/metakit/src/compileNode.ts:457–465`

The arithmetic `findIndex` and structured numeric screening fixes are sound for their reported cases. Other execution paths still consult mutable intrinsics.

I independently reproduced two cases, restoring the original intrinsic immediately afterward.

| Temporary mutation | Operation | Actual | Expected |
|---|---|---|---|
| Array iterator yields only `'z'` | `len('abcd')` | `1` | `4` |
| `Object.is` always returns true | Hold `2` over `Some(1)` | `Some(1)` | `Some(2)` |

The first survives because the text callback destructures its argument using the mutable array iterator. The second can silently discard a write.

Generated append guards also call the live `Array.isArray`.

These demonstrate residual runtime susceptibility. I did not independently establish reference divergence for both mutations.

**Required fix:** Finish the intrinsic-capture policy across generated guards, operand handling and hold comparisons. Extend the tampering tests beyond the methods currently covered.

### R2-3 — Medium — Literal ingress still has read-once and named-refusal gaps

**F5 remains partially open.**

- `packages/metakit/src/compileHeld.ts:88–110`
- `packages/metakit/src/loadableWrite.ts:82–118`
- `packages/metakit/src/compileNode.ts:136–149,272–301`

Ordinary cyclic objects, enumerable accessors and sparse arrays receive substantially better handling. The implementation still has multiple independent literal traversal paths.

Minimal distinguishing cases include:

```ts
new Proxy([1], {
  get(target, key, receiver) {
    if (key === 'length') throw new Error('trap')
    return Reflect.get(target, key, receiver)
  },
})
```

`plainLiteral` reads `arr.length` outside its protected reflection block. The original exception escapes instead of going through the lowering refusal.

Similarly:

```ts
new Proxy({ x: 1 }, {
  getOwnPropertyDescriptor() {
    throw new Error('trap')
  },
})
```

`loadableWrite.literal` performs the descriptor operation without translating that exception into `UnprintableLiteralError`.

Additionally:

- The printer repeatedly reads array length.
- Option descriptor operations have no equivalent exception translation.
- Record descriptor inspection reads caller-provided field specifications before ordinary literal snapshotting.
- The active recursion set detects cycles but does not memoize shared object snapshots.

These are static findings. Effect dependency resolution prevented execution of the complete literal pipeline.

**Required fix:** Establish one validated snapshot boundary with consistent reflection-error translation, including field descriptors and aliases.

### R2-4 — Low — The original version exemption remains inaccurate

**F6 remains partially open.**

`packages/metakit/test/version-keys.table.ts:349,379`

The original exemption still states that the earlier changes were confined to `lowered*.ts`. Round 1 established that this was inaccurate.

The commit adds a separate exemption at line 379 without correcting the original statement.

The structured runtime contract bump to `metakit/lowered-structured@2` is appropriate.

## Round 1 disposition

| Finding | Status | Assessment |
|---|---|---|
| F1 — Evaluation before holding | **Addressed** | Patch and record lowering now evaluate arguments before potentially refusing field holds. |
| F2 — Host versus printed Option | **Addressed for reported cases** | Explicit host constructors cover fresh writes. Existing-value identity and the broader representation policy still merit differential execution. |
| F3 — KeyedTable symmetry | **Open** | Confirmed stale index after unsuccessful rekey. |
| F4 — Captured intrinsics | **Partial** | Original numeric cases addressed. Other mutable intrinsic dependencies remain. |
| F5 — Literal ingress | **Partial** | Ordinary cycles and accessors addressed. Proxy reflection and snapshot consistency remain incomplete. |
| F6 — Casts and version justification | **Partial** | Tuple cast removed and structured contract bumped. Historical exemption remains inaccurate. |

## Rule 43 and seam assessment

I cannot certify clean Rule 43 compliance.

The commit introduces assertions at:

- `packages/metakit/src/compileHeld.ts:95` — `value as Option.Option<unknown>`
- `packages/metakit/src/compileHeld.ts:108` — `value as ReadonlyArray<unknown>`
- `packages/metakit/src/loweredOps.ts:111` — `args[i] as number`

These follow runtime checks, but the implementation discards narrowing information and then restores it through assertions. I found no evidence establishing that these assertions were specifically introduced to bypass a failing gate.

The larger structural concerns are the independent literal traversals and the fallback keyed reconstruction. Both have concrete failure modes above.

I found no evidence of a raised budget, raised census ceiling or newly declared surviving mutation in the reviewed changes.

## Verification scope

**Executed**

- Inspected the pinned commit, source diff, regression tests and previous confirming review.
- Checked relevant reference implementations.
- Ran isolated Node/TSX probes for duplicate-key reconstruction, mutable intrinsic behavior and lowered record handling.

**Not independently verified**

- Complete regression and mutation suites.
- End-to-end `Transition.step`, `Machine.dispatch` and printed-module differential execution.
- Typecheck and repository-wide gates.

The installed Effect dependency could not resolve in the sandbox, and printed-module tests require filesystem writes. No workspace files were modified.

**Final recommendation:** Keep Compile open. Resolve R2-1 through R2-3, correct the historical exemption, and require another confirming pass before closure.