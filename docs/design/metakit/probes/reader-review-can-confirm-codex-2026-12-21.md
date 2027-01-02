# Findings (fix required)

**Commit `19cbdb424` — 2 High, 4 Medium, 1 Low.**

The original fixes improve refusal propagation and ordinary descriptor-based reads substantially. However, the commit does not establish the read-once guarantee required by Row 298 and Rule 35. Two remaining paths can produce incorrect affirmative verdicts.

## 1. Closure of original findings

| Finding | Status | Assessment |
|---|---|---|
| H1 — swallowed lookup refusals | Mostly closed | `lookupPartial` and `ownAt` propagate refusals. Both Opaque readers reject refusal-valued lookups. The subsequent Opaque execution still bypasses the snapshot. |
| H2 — affordances read-once | **Partial** | Ordinary paths share a traversal. Opaque execution and nested foreign entries escape it. |
| M1 — hostile reader options | **Partial** | Top-level descriptors are protected. Nested implementation and policy objects remain live. |
| M2 — duplicated option readers | Mostly closed | Shared extraction exists in `copyWalk.ts`. Readers still differ in how they interpret invalid options. |
| M3 — null/primitive partial roots | Closed for the reported case | Nonempty unbound paths return missing. Explicit nullable state and bound null elements retain their meaning. |
| M4 — documentation and coverage | **Partial** | Documentation now correctly references `covers`. The affordances proxy regression exists. `partialKeyedUnderOption` remains `notYetDrawn`. |

## 2. Remaining findings

### High 1 — Foreign implementation lookup can disagree with reference evaluation

**Class:** Rule 35 / Row 298 — validation followed by a second read of caller-owned data.

**Locations**

- `src/copyWalk.ts:195–218`
- `src/ops/judge.ts:215–219`
- `src/ops/foreignCall.ts:109–125,150`
- `src/ops/eval.ts:255`

The judge checks whether a foreign implementation exists using `foreignEntry`. For known arguments, it then calls `applyForeign`, which performs another `foreignEntry` lookup.

The concrete evaluator calls `applyForeign` directly.

A proxy returning different implementations on successive descriptor reads can therefore give the following result for the same guard and equivalent fresh inputs.

| Reader | Implementation selected | Result |
|---|---|---|
| Reference evaluation | First | False |
| `Transition.can` | Second | True |

This also defeats `Machine.intent` snapshotting and the shared `Machine.affordances` options guarantee. Both retain the original table.

**Executed evidence:** Against the pinned `copyWalk.ts` implementation, two consecutive lookups through an accepted proxy table produced:

```text
reads 2 values 2 1
```

The resulting public verdict disagreement is established by static control-flow inspection. I could not execute the complete public API reproduction.

**Required correction:** Resolve each implementation entry once within the reader's snapshot, including its callable members. Presence checks, execution, rewrite eligibility and evidence matching must consume that same resolution while preserving implementation identity.

### High 2 — Opaque execution escapes the shared state traversal

**Class:** Rule 35 / Row 298 — checking a snapshot and executing against the original input.

**Locations**

- `src/ops/judge.ts:298–310`
- `src/ops/residualize.ts:434–448`
- `src/exprTerms.ts:169–184`
- `src/can.ts:136–150`

The new `Option.exists` guard correctly stops execution when a declared lookup returns a refusal. After a successful lookup, however, both readers execute:

```ts
opaque.run(env, foreign, (body, at) => evalNode(body, at, foreign))
```

`env` remains the original environment. `Expr.opaque` forwards it directly to the callback.

Consider two mutually exclusive arms:

- A normal guard checking `state.n === 1`.
- An Opaque guard declaring `state.n` and checking `state.n === 2`.

A proxy can expose `1` through its own descriptor and `2` through ordinary property access. The shared walk records `1`, while the Opaque callback observes `2`. Both arms can consequently be reported available.

The callback needs to read only its declared dependency to reproduce this. It need not violate its declared read set.

**Evidence:** Static control-flow inspection. The new regression tests cover refusal before Opaque execution, but leave successful lookup followed by inconsistent execution untested.

**Required correction:** Give Opaque execution a stable environment derived from the same traversal, preserving declared-read semantics. Nested evaluation must also share that traversal. Apply the correction to judging and residualization together.

### Medium 1 — Rewrite policy validation retains an untrusted executable object

**Class:** Row 298 — incomplete ingress validation and live-reference retention.

**Locations:** `src/copyWalk.ts:122–146`, `src/ops/judge.ts:219–223`, `src/ops/foreignCall.ts:125,150`.

`isValidRewritePolicy` checks descriptors, after which `readRewritePolicyOption` returns the original object through a cast.

A proxy can expose valid callable descriptors during validation and throw when the judge subsequently accesses `.rewrite`. A class instance with own callable fields also passes validation.

**Executed evidence**

```text
policy accepted true
policy get
class accepted true
```

Related defects remain in foreign implementations:

- `run` is descriptor-checked and subsequently accessed through `implementation.run`.
- `mismatchFn(op)` executes outside the exception boundary protecting `run`.
- Extracting `mismatchFn` changes its receiver compared with the previous method invocation.

The correction belongs in the shared ingress representation, including a defined treatment of callable failures and receiver identity.

### Medium 2 — Throwing prototype operations escape refusal handling

**Class:** Row 298 — incomplete hostile-object traversal boundary.

**Locations:** `src/readOnce.ts:94–95`, `src/stateCopyMarks.ts:74–81`, `src/ops/partial.ts:301–307`.

`onTheWay` checks whether the value is a plain record or array before it can return a `Stop`. Those checks invoke prototype inspection, which can throw on proxies.

**Executed evidence** from the pinned traversal:

```text
throws prototype
throws Cannot perform 'getPrototypeOf' on a proxy that has been revoked
```

Consequently, H1's new `isStop` handling cannot intercept every hostile lookup failure. I also confirmed that a class instance passes through `onTheWay`.

This is an existing traversal limitation exposed by the review. The commit does not introduce the prototype inspection, but its claimed hostile-input closure remains incomplete.

The fix belongs in the traversal's object classification and refusal boundary, with explicit handling for supported non-plain domain values.

### Medium 3 — Explanation and refusal readers still reread caller inputs

**Class:** Rule 35 / Rule 32 — multiple observations within one public decision.

**Locations:** `src/guardExplain.ts:334–360,456–470`.

`explainWith` computes the verdict and then computes explanation parts through separate settling operations. Outside an ambient `withReading`, these acquire independent walks.

`refusalGuard` additionally performs direct operations such as:

```ts
'input' in partial && partial.input !== undefined
```

It then rereads `partial.input` for admission and field diagnostics. `supplied` follows the same pattern.

Throwing getters or proxy `has` traps can escape, inherited properties can influence admission, and flipping values can make admission and guard evaluation disagree.

The new root check addresses M3's primitive case without establishing a shared ingress for these readers.

### Medium 4 — Ambient traversal state leaks across reentrant reader calls

**Class:** Row 298 — traversal ownership and implicit mutable state.

**Locations:** `src/copyWalk.ts:77–91`, `src/ops/judge.ts:141`, `src/can.ts:138–150`.

The implementation uses module-scoped `activeRead`. Every synchronous judge entered during `Machine.affordances` inherits that traversal, including independent reentrant public calls made by an Opaque callback or foreign implementation.

A nested public `Transition.can` can therefore observe a cached value belonging to an enclosing affordances call.

The `finally` restoration correctly handles unwinding, but it does not distinguish intended traversal sharing from independent nested decisions.

An explicitly threaded traversal would establish ownership by construction and remove this ambiguity.

### Low 1 — M4 coverage remains incomplete

**Class:** Rule 24 — incomplete shape coverage.

**Location:** `test/guard-conformance.test.ts:119`.

`partialKeyedUnderOption` remains `notYetDrawn`. The commit adds useful focused regressions but does not close this part of the original review.

The original L1 and L2 precision limitations also remain outside the substantive changes. Neither constitutes a demonstrated incorrect affirmative verdict.

## 3. Rule 43 assessment

**I found no raised census count, performance budget or structural ceiling.** I also found no removed assertion that conceals the original refusal behavior.

| Change | Assessment |
|---|---|
| Existing mutation specifications | Primarily updated anchors for the refactor. |
| `residualize-review-1219.test.ts` | Strengthened from `Unknown` to `False` with reference refusal equality. |
| `version-keys.table.ts` | Six new unchanged-version fingerprint records. These require justification, but are not themselves evidence of a raised budget. |
| `copyWalk.ts:119,144,216` | New casts asserting foreign-table, rewrite-policy and implementation types over live caller objects. **Rule 43 concern.** |
| Module-scoped `activeRead` | Explicitly annotated mutable state. Its demonstrated design concern is traversal ownership. I found no evidence establishing deliberate census evasion. |

The new casts deserve particular scrutiny. The runtime checks establish properties at one instant, while the asserted types are subsequently relied upon through ordinary property access. The executed policy probe demonstrates that this assumption is unsound.

I would not sign off on Rule 43 compliance until those assertions have been replaced by a construction that preserves the validated facts throughout consumption.

## 4. Verification performed

### Executed

- Inspected the commit and parent diff directly through Git, independently of the current working tree.
- Read the original review, relevant MetaKit plan rules and requested source paths.
- Inspected mutation changes, the changed residualization regression and version-key records.
- Ran `git diff --check` successfully.
- Bundled and executed isolated pinned source modules in memory to confirm repeated foreign-entry resolution, live rewrite-policy access, class acceptance, throwing prototype traps and revoked proxies.

### Static inspection only

- Full public-API foreign verdict disagreement.
- Opaque mutually exclusive affordances.
- Explanation and refusal inconsistencies.
- Reentrant traversal sharing.
- Complete mutation and regression suite behavior.

The full in-memory public API probe was blocked because the sandbox denied access to the repository's Effect 4.2.0 runtime. Dependency resolution fell back to an incompatible installation lacking `Schema.makeFilter`. I did not substitute a mock or count the commit message's reported mutation results as independently verified.

No files, index entries, branches or commits were changed.

## Final recommendation

**Do not close the confirming review yet.** The two High findings share a structural cause — validation and subsequent execution can observe different versions of the same caller-provided value.

The acceptance criterion should be one stable observation per public decision, consumed consistently by ordinary paths, Opaque execution, foreign resolution, rewrite policies and explanation readers. The follow-up review should require adversarial agreement tests covering these combinations before declaring H1, H2 and M1 fully closed.