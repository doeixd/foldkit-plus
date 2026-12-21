# Round 2 confirming review — `ac53d10c4`

**Verdict: NEEDS WORK**

The commit substantially improves the original implementation. Explicit traversal ownership fixes the reentrancy issue, and foreign implementation resolution now preserves captured callables and implementation identity. However, two High findings remain. Opaque execution can still escape the shared snapshot, and rewrite-policy snapshotting can change the meaning of a valid rewrite.

All citations refer to commit `ac53d10c4`, relative to `packages/metakit/`.

## 1. Round 1 closure

| Finding | Status | Round 2 assessment |
|---|---|---|
| H1 — Foreign implementation resolution | Partial | Frozen tables and captured callable members fix the reported repeated lookup. Malformed entries are silently omitted, and callback-result validation remains incomplete. `src/readerOptions.ts:168–221,252–293`; `src/ops/foreignCall.ts:106–167` |
| H2 — Opaque escapes shared traversal | Partial | Judge and residualization explicitly share the walk with nested evaluation. `stableView` still returns non-plain objects directly. `src/ops/judge.ts:301–315`; `src/ops/residualize.ts:449–450`; `src/ops/eval.ts:389–411` |
| M1 — Live rewrite policy and callback failures | Partial | Callable capture, receiver preservation and exception handling improve substantially. Rewrite reconstruction loses a supported variant, and rejection validation accepts incomplete objects. `src/readerOptions.ts:252–354`; `src/ops/foreignCall.ts:108–125` |
| M2 — Throwing prototype operations | Partial | Revoked proxies and throwing prototype operations have additional refusal boundaries. Non-plain values and subsequent descriptor operations remain inconsistently protected. `src/ops/eval.ts:54–116`; `src/ops/partial.ts:270–304,391–425` |
| M3 — Explanation and refusal rereads | Partial | Verdict and explanation share a walk. Both admission roots use `fieldOnce`. Non-plain admission values remain live. `src/guardExplain.ts:340–351,442–488`; `src/readerOptions.ts:469–526` |
| M4 — Ambient traversal ownership | **Closed** | `activeRead` is removed. Affordances explicitly shares one traversal, while independent public decisions allocate their own. `src/can.ts:24–33,145–152`; `src/copyWalk.ts:69–73`; `src/ops/judge.ts:411–413,446–457` |
| Rule 43 | Partial | The original live foreign/policy casts are removed. New assertions, parallel traversal logic and silent fallbacks prevent sign-off. `src/copyWalk.ts:277–283`; `src/ops/eval.ts:153–156,194,392–410`; `src/readerOptions.ts:438–526` |

Round 1's Low coverage finding also remains open. `partialKeyedUnderOption` is still `notYetDrawn` in `test/guard-conformance.test.ts:119` and `test/readiness-conformance.test.ts:203`.

## 2. Blocking findings

### High 1 — Non-plain Opaque environments bypass the snapshot

**Locations:** `src/ops/eval.ts:389–411,443–450`; `src/readOnce.ts:35–36,94–95`; `src/ops/partial.ts:391–416`.

`stableView` returns the original object whenever its prototype is neither a plain-record prototype nor an ordinary array prototype. Ordinary path evaluation still reads its own fields by descriptor.

Minimal reproduction using the pinned traversal:

```js
class State {
  n = 1
}

const state = new Proxy(new State(), {
  get: () => 2,
})

const walk = reading()

fieldOnce(state, 'n', walk).value // 1
stableView(state, walk).n         // 2
```

**Executed result:** `class 1 2`

Consequently, a normal guard checking `state.n === 1` and an Opaque guard checking `state.n === 2` can still observe different answers within one traversal.

The low-level disagreement was executed. The complete public affordances reproduction was established by control-flow inspection.

**Required correction:** Give supported non-plain domain values a stable representation consistent with ordinary traversal, or refuse Opaque execution when that representation cannot be constructed.

### High 2 — Policy snapshotting silently changes a rewrite

**Locations:** `src/nodeOps.ts:208–211`; `src/readerOptions.ts:252–272`; `src/ops/judge.ts:153–171`; `src/ops/residualize.ts:302–304`.

`Node.Rewrite<T>` has three variants:

```ts
{ value: unknown }
{ operand: T }
{ call: Op, operand: T, literal: unknown }
```

`callRewrite` reconstructs only the first two. A valid third variant loses its operator and literal.

Minimal callback:

```ts
rewrite: (_view, _op, args) =>
  Option.some({
    call: equalityOp,
    operand: args[0],
    literal: false,
  })
```

The snapshot produces:

```ts
Option.some({ operand: args[0] })
```

For a Boolean operand, `x === false` has become `x`. This reverses the intended result.

**Executed evidence:** An isolated snapshot probe returned `Some({ operand: true })`, dropping the supplied `call` and `literal`. The probe used the available fallback Effect installation.

Both judge and residualization already understand the third variant. The new ingress representation destroys it before either reader receives it.

**Required correction:** Preserve and validate the complete rewrite algebra through a single exhaustive reconstruction boundary.

## 3. Additional findings

### Medium 1 — `stableView` fabricates absence and violates proxy invariants

**Locations:** `src/ops/eval.ts:392–409,421–439,442–478`.

Three independently reproducible problems exist.

| Reproduction | Observed result |
|---|---|
| Proxy containing `n: 1` whose `ownKeys` throws | `view.n === 1`, `'n' in view === true`, `Object.keys(view)` returns `[]` |
| Non-enumerable own property `n` | `Object.keys(view)` incorrectly includes `n` |
| `Object.preventExtensions(view)` followed by `Object.hasOwn(view, 'n')` | Proxy invariant `TypeError` |

All three were executed against the pinned `stableView` implementation.

The first case is particularly concerning because an Opaque predicate based on enumeration can receive an affirmative answer from fabricated emptiness.

The proxy permits its shell to become non-extensible while continuing to advertise virtual properties absent from that shell. Its descriptor trap also hardcodes `enumerable: true`.

**Required correction:** Preserve descriptor semantics, prevent incompatible shell transitions and propagate unreadable observations through the refusal boundary.

### Medium 2 — Admission snapshot retains non-plain caller objects

**Locations:** `src/readerOptions.ts:474–526`; `src/guardExplain.ts:445–469`; `src/copyWalk.ts:87–108`.

`snapshotObject` inspects non-plain objects for own accessors and then returns the original object.

```js
class Input {
  amount = 1
}

let reads = 0

const input = new Proxy(new Input(), {
  getOwnPropertyDescriptor(target, key) {
    if (key === 'amount') reads++
    return Reflect.getOwnPropertyDescriptor(target, key)
  },
})

const walk = reading()
const admitted = snapshotForAdmit(input, walk, effectOption)
fieldOnce(input, 'amount', walk)
```

**Executed result:** `admitted === input` and `reads === 2`.

This leaves room for admission, diagnostics and guard evaluation to disagree. The same implementation handles `supplied`.

The existing regression at `test/soundness-can-review.test.ts:1244–1269` covers a plain input proxy and misses this case.

### Medium 3 — Callback validation trusts incomplete or contradictory results

**Locations:** `src/readerOptions.ts:124–143,274–293,338–349`; `src/ops/rewritePolicy.ts:118–132`; `src/ops/foreignCall.ts:148–167`.

`isClaimRejection` checks only membership of `_tag` in a manually maintained list.

```js
diagnose: () => ({ _tag: 'WrongOperation' })
```

This was accepted in the isolated probe despite the required `attested` field being absent. The original callback object is also returned directly.

Similarly, `readOptionResult` recognizes `Some` and `None` from prototype identity without checking contradictory own tags.

```js
const forged = Object.create(Object.getPrototypeOf(Option.none()))

Object.defineProperty(forged, '_tag', {
  value: 'Some',
})
```

The implementation classifies this as `None`. For mismatch validation, that means no reported mismatch.

The foreign `run` exception boundary also ends before result inspection. Object-result traversal subsequently performs operations such as `Object.keys`, property access and iteration on caller-returned values.

**Required correction:** Validate and reconstruct complete callback results, including required variant fields. Keep hostile result inspection inside its failure boundary.

### Low — Circular Option handling precedes view memoization

**Location:** `src/ops/eval.ts:398–418,479`.

Ordinary circular records correctly preserve their view identity in the isolated probe.

However, Option unwrapping recursively invokes `stableView` before consulting or populating the view cache. A self-referential `Some` therefore has no explicit cycle boundary in this path. Its surrounding catch can convert recursive failure into an empty object.

This is a static finding. I did not independently execute it against the repository's intended Effect runtime.

## 4. Rule 43 assessment

**Not approved.**

| Check | Assessment |
|---|---|
| Raised guard, budget or census | No explicit increase identified in the inspected changes. |
| Original foreign/policy casts | Removed. |
| New assertions | Present, including `src/exprRead.ts:53–55`, `src/copyWalk.ts:282`, and `src/ops/eval.ts:156,194`. |
| Silent fallback | Confirmed. Failed enumeration becomes an empty key list. Failed classification becomes an empty object. |
| New seam copy | Confirmed. `snapshotForAdmit` independently implements record, array and Option traversal alongside `copyWalk` and `readOnce`. |
| Mutation coverage | New targeted mutations exist. Their effectiveness was not independently executed. |
| Version-key justification | Insufficient for approval. |

The six new unchanged-version records are at `test/version-keys.table.ts:120,367,580,758,848,997`.

In particular, the unchanged rewrite-pass claim at line 848 requires reconsideration because the snapshot loses a representable rewrite variant. The broad zero-casts wording at line 120 should also be narrowed to the foreign and rewrite-policy ingress where the original casts were removed.

I found no basis for concluding that all six version keys require bumps. Their individual semantic guarantees need verification before accepting the fingerprints.

## 5. Executed checks

- `git status --short`
- `git show ac53d10c4 --stat`
- `git show ac53d10c4:<path>` for the Round 1 report, project guidance, requested source and test files, and supporting modules.
- `git diff ac53d10c4^ ac53d10c4` with targeted source, mutation and version-key filters.
- `git grep` for traversal ownership, rewrite representations and outstanding coverage.
- `git diff --check ac53d10c4^ ac53d10c4` — passed.
- In-memory Node.js probes using pinned Git source and TypeScript stripping for traversal disagreement, proxy traps, enumeration, circular records, admission rereads and policy reconstruction.

**Verification limitation:** The repository's intended Effect runtime could not be resolved in the read-only environment. The isolated policy probe used the available fallback installation. I did not run the full Vitest suite, mutation suite or public-API integration tests.

No files, index entries, branches or commits were changed.

**Recommendation:** Keep the confirming review open. Resolve both High findings and the admission and proxy-boundary Mediums before repeating the agreement and Rule 43 review.
