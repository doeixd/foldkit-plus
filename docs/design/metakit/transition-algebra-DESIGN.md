# Transition algebra: one step after another, either, and side by side

**Status:** a proposal, 2026-12-26, for [W12 item 4](./workstreams/W12/item-04.md). Drafted by Gemini 4 Neon at `05236ae1a`, read and amended by the coordinator. Nothing is built, and the code waits for step 6 of the plan's §7. **The other model family's review asks for a rework, and it is right:** see the next section. **(ran)** is what the draft's author ran in a probe since deleted; **(read)** is what it read.

## The review, and the direction it gives

[Codex's review](./probes/design-review-transition-algebra-codex-2026-12-26.md) shows that a composed step is not the first step's written terms put where the second step reads. Storing a value does more than compute it. Run by the coordinator on `05236ae1a`:

| Steps | One after the other | As the draft composes them |
| --- | --- | --- |
| `x` is an optional field that may be null, and is missing. Set it to 1, then to null | `{ x: null }` | `{}` |
| `xs` is a set. Write `[1, 1]` to it, then write its count to `n` | `n` is 1 | `n` is 2 |
| The state is two numbers or two texts. Set `x` to a text beside setting `y` to a text | each alone is refused | both together are accepted |

The review's other counterexamples were read and not run: duplicate keys written and then overwritten, an opaque first step, a choice that writes back a parent it did not touch, and a removal beside a patch of one key.

**The direction.** A composed step is a sequence of whole step plans, run by the one driver of [W12 item 76](../metakit-step-pipeline-DESIGN.md). Each part runs through its own write checks and holds, and only the state's Schema waits for the end. A choice says which plans take part. Side by side is a sequence whose independence was proved first. It is fused into one ordinary transition only where the two are shown to agree, and a reader that cannot follow a sequence refuses by name. So this item needs item 76's plan, and not only its place in the order.

**What stands of the draft:** the names (with `andThen`), the laws and the kept counterexamples of §3, the Schema rules checked once at the end (§4), §6 and its issue, and §7's type for overlapping writes. **What is withdrawn:** §2's lowering rules and the reader table built on them, and §5's claim that disjoint footprints with the rules' reads are enough: a union that couples two fields is neither. The note is rewritten to this after item 76's step 0.

## What the coordinator changed or decided

These hold over the text below.

1. **`then` is named `andThen`.** A module that exports a function named `then` is taken for a promise: `await import('@doeixd/metakit/transition')` calls it and never resolves (run, 2026-12-26). `andThen` is Effect's name for the same thing. Wherever the text says `then(a, b)`, read `andThen(a, b)`. A guard owes a test: no entry of the package exports `then`.
2. **A write put where a read was enters by the place's Schema.** Putting the term alone lets a field the place does not declare through. That was a wrong answer in function composition, found the same day while building §7's step 3 F. The one step that repairs it there (`enter` in `replaceReads`) is the one used here.
3. **Growth is a gate.** A value read twice by the next step is written twice in the composed term, so a chain of `n` steps can grow as `2^n`. The build first measures a chain of 10 steps that each read the last one's write twice, in nodes, in hash time and in step time. If it doubles, the note comes back with an answer before any public function lands. The draft does not mention this.
4. **The three open questions are answered as recommended:** `either` refuses where its condition is `null`, as `Node.If` does; `beside` refuses static overlaps when it is built, with no sixth type parameter; a composition is hashed as written.
5. **`mapInput` is proposed on its own.** It is useful without the algebra, and is built and reviewed first.
6. **The gap in §6 is [an issue of its own](https://github.com/doeixd/foldkit-plus/issues/973)**, since `Change` reads footprints today.


## 1. Public API, Type Inference, and Smallest Example

Five pure functions exported from `Transition` (`@doeixd/metakit`), taking transition values directly (never strings, rule 22):

```ts sketch
type MergeSupplied<A, B> =
  [keyof A] extends [never] ? B : [keyof B] extends [never] ? A : A & B

/** Identity step: guard `true`, no writes, no emits. */
export declare const noop: <S extends Schema.Top, I extends Schema.Top = typeof NoInputSchema>(
  state: S,
  input?: I,
) => Transition<S['Type'], I['Type'], never, NoSupplied, I['DecodingServices'] | I['EncodingServices']>

/** Adapt a transition's input Schema (contramap), so algebra combinators need no input-routing options. */
export declare const mapInput: <
  State, InnerInput, Emit, Supplied, InnerSvc, OuterInput extends Schema.Top,
>(
  transition: Transition<State, InnerInput, Emit, Supplied, InnerSvc>,
  input: OuterInput,
  project: (env: {
    readonly input: PathAccessor<{ readonly input: OuterInput['Type'] }, OuterInput['Type']>
  }) => ExprInput<{ readonly input: OuterInput['Type'] }, Path.ReadOf<InnerInput>>,
) => Transition<
  State,
  OuterInput['Type'],
  Emit,
  Supplied,
  OuterInput['DecodingServices'] | OuterInput['EncodingServices']
>

/** One after another: atomic single step (`first` then `second`). */
export declare const then: <
  State, Input, EmitA, EmitB, SupA, SupB, SvcA, SvcB,
>(
  first: Transition<State, Input, EmitA, SupA, SvcA>,
  second: Transition<State, NoInfer<Input>, EmitB, SupB, SvcB>,
) => Transition<State, Input, EmitA | EmitB, MergeSupplied<SupA, SupB>, SvcA | SvcB>

/** Either: asks `when` of the pre-state and takes `onTrue` or `onFalse` (no fall-through). */
export declare const either: <
  State, Input, EmitA, EmitB, SupA, SupB, SvcA, SvcB,
>(config: {
  readonly when: (
    env: TransitionPaths<NoInfer<State>, NoInfer<Input>, NoInfer<MergeSupplied<SupA, SupB>>>,
  ) => ExprInput<TransitionEnv<NoInfer<State>, NoInfer<Input>, NoInfer<MergeSupplied<SupA, SupB>>>, boolean | null>
  readonly onTrue: Transition<State, Input, EmitA, SupA, SvcA>
  readonly onFalse: Transition<NoInfer<State>, NoInfer<Input>, EmitB, SupB, SvcB>
}) => Transition<State, Input, EmitA | EmitB, MergeSupplied<SupA, SupB>, SvcA | SvcB>

/** Side by side: merges independent steps from one pre-state snapshot; refuses interference at build time. */
export declare const beside: <
  State, Input, EmitA, EmitB, SupA, SupB, SvcA, SvcB,
>(
  left: Transition<State, Input, EmitA, SupA, SvcA>,
  right: Transition<NoInfer<State>, NoInfer<Input>, EmitB, SupB, SvcB>,
) => Transition<State, Input, EmitA | EmitB, MergeSupplied<SupA, SupB>, SvcA | SvcB>
```

**Inference (no annotation, no cast).**
- `State` and `Input` infer from `first`/`onTrue`/`left`; `NoInfer` on `second`/`onFalse`/`right` pins type mismatches to the second argument's line.
- `Supplied` merges via `MergeSupplied<SupA, SupB>` (same helper as `Migration.compose` in `migrationMake.ts:69` (read)), checked at build time by `mergeSuppliedSchemas` (`migrationAst.ts:65-97`, using `whyNotSame` on overlapping keys; extended to preserve struct-level checks).
- `Emit` unions `EmitA | EmitB`; `InputServices` unions `SvcA | SvcB`.
- In `either`, `onTrue` and `onFalse` are non-context-sensitive values, so TypeScript infers `State`, `Input`, `SupA`, `SupB` in pass 1 before contextually typing `when`'s `({ state, input, supplied })` callback.

**Smallest example:**
```ts sketch
const step = Transition.then(
  Transition.either({
    when: ({ state }) => Ord.gt(state.balance, 0),
    onTrue: chargeFee,
    onFalse: markOverdrawn,
  }),
  recordAudit,
)
// Two dynamic-key updates beside each other on `examples/metakit/src/inventory.ts`'s `SetQty`:
const both = Transition.beside(
  Transition.mapInput(SetQty, TwoUpdates, ({ input }) => input.first),
  Transition.mapInput(SetQty, TwoUpdates, ({ input }) => input.second),
)
```

**Rejected.**
- *Tupling inputs (`[InputA, InputB]`)*: breaks associativity (`[[A, B], C]` vs `[A, [B, C]]`), commutativity (`[A, B]` vs `[B, A]`), and identity (`[Empty, A]` vs `A`).
- *Implicitly merging struct `Input`s*: drops struct-level `.check` filters (as `migrationAst.ts:77-94` does (read)) and makes `beside(SetQty, SetQty)` impossible because both arms would share one `input.key`. `mapInput` composes cleanly without adding options.
- *A fallback-to-sequence option on `beside`*: row 279 A leaves scheduling to the host; an option would add a second meaning beside `then`.
- *String step names*: violates rule 22; every combinator takes `Transition` values.

## 2. What a Composed Step IS, and Every Reader

A composed step is **an ordinary `Transition`** (`_tag: 'Transition'`), built through the closed transform module `transitionPreserve.ts` / `transitionReassemble.ts` (`assemble`) by substituting writes into reads via the one kernel `replaceReads` (`replaceReads.ts`) (read). It adds **zero** new AST node kinds and **zero** new runtime representations (row 298).

**Lowering rules into one `Transition`:**
- **Schemas & admission:** require `sameValues` (`schemaSame.ts`) on `stateSchema` and `inputSchema` (or `noop`'s absent `inputSchema`), identical `carried` owners, and refuse opaque recorded state admission (`owedBeyond(t, ['state'])`) (read).
- **`then(a, b)`:** let $\sigma_a$ map every `state.<p>` read in `b` through `replaceReads` (`{ held: v_a, at: p.length + 1, written: true }`) for `a`'s writes; if `b` reads a parent struct `state.u` of a nested write `u.f := v_a`, rebuild `Rec.with(state.u, { f: v_a })` as `Policy.substituteNext` does (`policyMake.ts:257-269` (read)), refusing open/unprojectable records by name. Refuse by name if `b` reads a place `a` writes via `Opaque(storedResult)` or if `b` holds an `Opaque` whose `reads` overlap `a`'s writes.
  - `when`: `Node.If({ cond: a.when, then: σ_a(b.when), otherwise: false })`, conjoined with any `WriteOrder` preconditions (`Variant`, `MissingParent`, `InsideOption`) of `a`'s overwritten writes. Short-circuiting is associative across `(true, false, null, Refusal)` and never evaluates `b.when` when `a.when` does not hold.
  - `writes`: `a`'s unwritten-by-`b` writes; `b`'s writes with $\sigma_a$ applied; for same-target `a: x := v_a, b: x := v_b`, keep `x := guardRefusal(v_a, σ_a(v_b))` where `guardRefusal(v, r)` is `r` when `cannotRefuse(v)` or `v` is already evaluated unconditionally in `r`, else `Node.If({ cond: isNull(v), then: r, otherwise: r })` (`isNullOp` has `screens: screensNone` and propagates every refusal without screening `NaN`/NUL, `ops/optOps.ts:10-18` (read)). Ancestor/descendant write overlaps (`u` then `u.f`) merge into `u` via `Rec.with` or refuse by name.
  - `emits`: `[...a.emits, ...σ_a(b.emits)]`.
  - `ensures`: `e1 = substNextWithA(a.ensures)`, `e2 = σ_a(b.ensures)`, conjoined if both present (as `Migration.compose`, `migrationMake.ts:318-327` (read)).
- **`either({ when: p, onTrue: a, onFalse: b })`:**
  - `when`: `Node.If({ cond: p, then: a.when, otherwise: b.when })`.
  - `writes`: union of targets; `t := Node.If({ cond: p, then: v_a, otherwise: v_b })` (defaulting missing arm to `state.<t>`). If one arm writes under a nullable parent or union variant (`u.f`) and the other does not, lift `u.f` to `u := Node.If({ cond: p, then: Rec.with(state.u, { f: v_a }), otherwise: state.u })` (same pattern as `machinePhases.ts:311-320` (read)), or refuse by name if unliftable, so the untaken arm never triggers `Unwritable` (`Variant`/`MissingParent`).
  - `emits`: `a`'s emits guarded by `If(p, e.when ?? true, false)`; `b`'s by `If(p, false, e.when ?? true)`.
  - `ensures`: `If(p, a.ensures ?? true, b.ensures ?? true)` when either has one.
- **`beside(a, b)`:** verifies build-time independence (Section 5 & 6), producing an optional dynamic-key guard `C`.
  - `when`: `C ? If(C, Bool.and(a.when, b.when), false) : Bool.and(a.when, b.when)`.
  - `writes`: disjoint targets concatenated unchanged; shared keyed-list targets with distinct dynamic keys compose via $\sigma_a(v_b)$ (nested `Rows(patch)` / `Rows(keep)`).
  - `emits`: `[...a.emits, ...b.emits]`.
  - `ensures`: in `a.ensures` replace `next.<target of b>` with `state.<target of b>` (symmetrically for `b.ensures`), then conjoin.

**Reader impact matrix (8 readers):**

| Reader | Status | What happens unchanged / what it must learn |
| --- | --- | --- |
| **Evaluation** (`Transition.step`, `stepWith`) | No change **(ran)** | Runs `then`, `either`, and nested-`Rows(patch)` dynamic-key `beside` directly through `StepOrder`. |
| **Compile** (`Compile.transition`) | Small gap **(ran)** | Works unchanged on scalar/struct `then`, `either` (`If` in guard/writes/emits), and static `beside` **(ran)**. Declines `Expr.refine` state checks **(ran)** and nested `Rows(patch)` (`a fold over a list not read from the state`) **(ran)**. Must learn chained `Rows(patch)`/`Rows(keep)` in `compileRows.ts` to compile dynamic-key `beside` on keyed lists. |
| **SQL one statement** (`Sql.toUpdate`, `Sql.toKeyedUpdate`) | No change needed for soundness **(ran)** | `Sql.toUpdate` lowers scalar/struct `then` (even with `Expr.refine`), `either` (`CASE WHEN`), and static `beside` into one `UPDATE` unchanged **(ran)**. `Sql.toKeyedUpdate` declines nested `Rows(patch)` by name **(ran)**; multi-key `UPDATE ... WHERE key IN (...)` is optional future work. |
| **Prover** (`Prove.transition`, `Abstract.checkTransition`) | No change for scalar/struct **(read)** | Reads ordinary `when`, `writes`, `ensures`, `stateSchema`, `carried` (`prove/transition.ts` (read)). Chained `Rows` falls back to `Unknown` soundly until `prove/patchRows.ts` extends to chained edits. |
| **History** (`History.record`, `History.verify`) | No change **(read)** | Pins composed arms by `transitionFingerprint` and records `ObservedWrite`s through `stepObserving` (`historyRecord.ts:156-280` (read)). |
| **Footprints** (`Footprint.of`, `footprintWrites.ts`, `footprintApart.ts`) | **Must learn 2 things** **(ran)** | (1) Add `writtenReads` (Section 6) to `Footprint.of` so Schema rule reads enter one kernel (0 new *own copy* cells). (2) Recurse through chained `Rows(patch)`/`Rows(keep)` in `footprintWrites.ts:242-248` and `listEdit.ts:39-55` — today nested `Rows(patch)` widens writes to whole `['items']` **(ran)**, blocking `(p1 beside p2) beside p3`. |
| **Policy** (`Policy.make`, `substituteNext`, `checkImplication`, `Prove.policyImplies`) | No change **(read)** | Policy reads `Expr` rules over `{ row, principal, next, input? }`, not `Transition` directly (`policyMake.ts`, `prove/policy.ts` (read)). Passing a composed `Transition`'s `writes` into `Policy.substituteNext` works unchanged. |
| **Artifact** (`Artifact.transitionHashes`, `encodeTransitionBundle`) | No change **(ran)** | `metakit/transition@7` and `metakit/transition-contract@2` hash `then`, `either`, and nested-`Rows` `beside` unchanged **(ran)**. Bundles accept any composed transition inside `safe-int-k3`. |

**Rejected:** a new `ComposedTransition` AST node (`Seq | Choice | Par`). Every reader above (plus `Machine.each`, `Transition.lift`, `Pairs`, `Bundles`, `History`, `Manifest`) would need a second representation, risking seam drift (row 298).

## 3. Laws as Generated Tests and Kept Counterexamples

**Equivalence oracle (`equiv(t1, t2, { bagEmits })`):** draw `(state, input, supplied)` from `covers`-admitted generators over the Schemas (plus counted draws of one-set, cross-field rule, and dynamic-key pairs, row 279 A). For each draw:
- `Result.isFailure(r1) === Result.isFailure(r2)` (refused case matches; refusal reason is not compared, row 319 D).
- When both succeed: `sameStored(r1.state, r2.state)` (`storedSame.ts` (read)), and emits equal in order for `then`/`either` or via `sameBag` (`storedSame.ts` (read)) for `beside`.
- Fail with `Unwitnessed` if any arm never succeeded across the sweep (`semantics.md` §1 (read)).

**Generated law tests (meant to hold):**
1. **One after another (`then`):**
   - Associativity: `equiv(then(then(a, b), c), then(a, then(b, c)))`.
   - Two-sided identity: `equiv(then(noop(S, I), a), a)` and `equiv(then(a, noop(S, I)), a)`.
   - Atomicity: whenever `b` refuses on `a(s)` (or `a` refuses), `then(a, b)` refuses whole (no partial writes from `a`, no emits from `a`).
2. **Either (`either`):**
   - Right-distributivity: `equiv(then(either({ when: p, onTrue: a, onFalse: b }), c), either({ when: p, onTrue: then(a, c), onFalse: then(b, c) }))`. Condition `p` is asked of pre-state (never `a.when`, because `then(a, c)` narrows `a.when` and would pick `b`).
   - Negation symmetry (under `Node.If` null semantics): `equiv(either({ when: not(p), onTrue: a, onFalse: b }), either({ when: p, onTrue: b, onFalse: a }))`.
3. **Side by side (`beside`):**
   - Commutativity & associativity (emits as bag): `equiv(beside(a, b), beside(b, a), { bagEmits: true })` and `equiv(beside(beside(a, b), c), beside(a, beside(b, c)), { bagEmits: true })`.
   - Agreement with both sequences: `equiv(beside(a, b), then(a, b), { bagEmits: true })` and `equiv(beside(a, b), then(b, a), { bagEmits: true })` on every pair `beside` admits.
   - Dynamic-key collision refusal: whenever drawn `k1` and `k2` satisfy `Eq.is(k1, k2)`, `beside(a, b)` refuses.

**Kept counterexamples (look true, are false):**
1. **Commuting is not independent (one set)** **(ran):**
   `S = Struct({ tags: Sets.of(String) })`, `a = include(tags, 'x')`, `b = include(tags, 'y')`, state `{ tags: Set([]) }`. `Pairs.commutes(a, b)` is `True` **(ran)**: `a` then `b` and `b` then `a` both leave `Set(['x', 'y'])` **(ran)**. Running both on one snapshot gives `{ tags: Set(['x']) }` and `{ tags: Set(['y']) }` **(ran)** — overlapping whole writes to `tags`, cannot merge without dropping a member. `beside(a, b)` refuses at build time.
2. **Write-less, emit-less step is not `noop`** **(ran):**
   `S = Struct({ x: Int })`, `g = make({ when: x > 0, apply: () => [] })`, `inc = add(x, 1)`, state `{ x: 0 }`. `inc` succeeds with `{ x: 1 }` **(ran)**; `then(g, inc)` refuses (`Guard`) **(ran)**.
3. **One step after another is not two steps run** **(ran):**
   `S = Struct({ x: Int, y: Int })`, `a = set(x, 1)`, `b = make({ when: y > 0, apply: [set(y, 2)] })`, state `{ x: 0, y: 0 }`. Running two steps (`Machine.update` / `Pairs.walkPair`) commits `a` and skips refused `b`, leaving `{ x: 1, y: 0 }` **(ran)**; composed `then(a, b)` refuses whole, leaving `{ x: 0, y: 0 }` unchanged **(read)**.
4. **Left-distributivity fails (`a then (p ? b : c)` ≠ `p ? (a then b) : (a then c)`)** **(read):**
   - *Write changes `p`*: `S = Struct({ x: Int, out: Int })`, `a = set(x, 1)`, `p = Eq.is(x, 0)`, `b = set(out, 10)`, `c = set(out, 20)`, state `{ x: 0, out: 0 }`. `then(a, either(p, b, c))` evaluates `p` after `a` (`1 === 0` is false) and leaves `{ x: 1, out: 20 }`; `either(p, then(a, b), then(a, c))` evaluates `p` before `a` (`0 === 0` is true) and leaves `{ x: 1, out: 10 }`.
   - *`a` refuses before `p`*: even when `a` writes nothing `p` reads (`a = make({ when: x > 0, apply: [] })`, `p = Ord.gt(Num.div(10, y), 0)` on `{ x: 0, y: 0 }`), `then(a, either(p, b, c))` refuses at `a.when` without evaluating `p`, while `either(p, ...)` evaluates `p` first (`GuardRefused` on division by zero).
5. **Choice does not fall through when the chosen arm refuses** **(ran/read):**
   `S = Struct({ phase: Literals(['open', 'closed']), x: Int })`, `p = Eq.is(phase, 'open')`, `a = make({ when: x > 0, apply: [set(x, 10)] })`, `b = make({ apply: [set(x, 1)] })`, state `{ phase: 'open', x: 0 }`. `p` is true, selecting `a`; `a.when` (`0 > 0`) is false, so `either` refuses (`Guard`) and `b` does not run (`Machine.phases` takes the first matching arm, `machinePhases.ts:289-338` (read)).

## 4. State Schema Rules: Checked Once at the End

**Decision:** check the state Schema (and `carried` owners) **once at the end** of a composed step (`Written` on the final candidate), never between parts.

**Why grouping does not matter:** both `(a then b) then c` and `a then (b then c)` substitute every write into the final candidate and run `Written` once on that candidate. Checking at composition boundaries would check after `b` in `(a then b) then c` and not in `a then (b then c)`, breaking associativity.

**What this enables:** atomic steps that temporarily break an invariant. Probed **(ran)**: under `BalState = Struct({ a: Int, b: Int }).pipe(Expr.refine(s => a + b === 10))` from `{ a: 5, b: 5 }`, `withdraw(3)` alone refuses (`Invalid`) **(ran)**, while fused `then(withdraw(3), deposit(3))` succeeds with `{ a: 2, b: 8 }` **(ran)**. This matches `Migration.compose` (`semantics.md` §1 (read)) and keeps every composed step an ordinary `Transition`.

**Agreement with `beside`:** for any pair `beside(a, b)` admits, no Schema rule reads places written by both `a` and `b` (Section 6). Hence checking each part separately and checking once at the end admit the exact same states.

**Rejected:** checking the state Schema after every primitive step. Effect Schemas hold checks (`isInt`, `Schema.makeFilter`, `PROJECTED_READ_ID`, `Schema.Class`, decoded form) that `Expr.rulesOfExact` cannot lower to `Node`s (`exprRules.ts:66-73` (read)), so intermediate checks would force a new `StepChain` runtime representation across all 8 readers.

## 5. Side by Side with Dynamic Keys

For `beside(a, b)`, every write-write pair `(w_a, w_b)` and every write-read pair `(w_a, r_b)` / `(w_b, r_a)` (with `reads` including `writtenReads`, Section 6) is tested by `apartPlace` (`footprintApart.ts:363-398` (read)):
- **Statically `True`:** no runtime check.
- **Dynamic-key pair on one keyed list:** allowed only when both writes preserve list order and key uniqueness without depending on order — specifically pinned `patch` beside pinned `patch` (key-preserving, `steady`), pinned `patch` beside pinned `remove` (`steady`), or pinned `remove` beside pinned `remove`. `regionGuard` (`footprintApart.ts:442-514` (read), extended to write-write) extracts the pure `Node` guard `C` (e.g., `Bool.not(Eq.is(k1, k2))` for two pinned keys, or `Bool.not(regionTest(k1))` for a pinned write against a region read/write).
- **Refused at build time (no guard possible):** two `append`/`insert`s to one list (list order differs even when `k1 !== k2`), key-changing `patch`, `setAt` with unprovably distinct indices, non-keyed overlapping writes (including two `Sets` `include`s), or any whole-list Schema rule like `sum(items.qty) <= 10`.
- **When two keys turn out to be one at runtime:** `Eq.is(k1, k2)` is `true` (including `k1 = null, k2 = null`), so `C` evaluates to `false` (or `Refusal` if a key refuses); `beside(a, b)` refuses the whole step at `Guard`/`GuardRefused` with no write applied and no emit **(ran)**.
- **Host fallback (row 279 A):** export `Transition.apartCondition(a, b): Option<Expr>` (or read `C` from the apartness claim) so a host that chooses to fall back to `a` then `b` when `C` is false can test `C` without adding an option to `beside`.

## 6. Does a Step's Footprint Hold Its Schema Rules' Reads Today?

**No** **(read, ran)**.

**Source evidence (read):**
- `packages/metakit/src/footprint.ts:214-275`: `Footprint.of` collects reads from `when` (L236), `writes` (L237-249), `emits` (L250-253), `variantReads` (L254), `ancestorReads` (L255, which at L171-189 only inspects `uncertainAncestorPrefixes` for `InsideOption`/`MissingParent`), and `accepts.input`/`accepts.supplied` (L256-260). It never inspects `keeps.owners`, `carried`, or `Expr.rulesOfExact(stateSchema)`.
- `packages/metakit/src/transitionWrites.ts:116-130`: `stateReads` likewise omits Schema rule reads.
- `packages/metakit/src/transitionCommutes.ts:130-140, 291-329` and `transitionCommutesSchema.ts:37-49`: `Pairs.commutes` works around this via its own coarse `checkedAcross`, which flags any ancestor AST node with `checksBeyondKind` — including any root `Expr.refine` — without inspecting which fields the rule reads.

**Probe evidence (ran):** on `State = Schema.Struct({ a: Int, b: Int, c: Int }).pipe(Expr.refine(s => Ord.lte(Num.add(s.a, s.b), 10)))` with `incA = add(a, 1)`, `incB = add(b, 1)`, `incC = add(c, 1)`:
- `Graph.readPaths(Graph.ofState(Transition.footprint(incA)).reads)` returned `Option.some([['a']])` (`b` is absent).
- `Graph.disjoint(fpA.writes, fpB.reads)` returned `true` and `Graph.disjoint(fpB.writes, fpA.reads)` returned `true`.
- `Pairs.commutes(incA, incB)` returned `Unknown`, AND `Pairs.commutes(incA, incC)` also returned `Unknown` (false conservative hit from coarse `checkedAcross` even though `a + b <= 10` does not read `c`).
- Stepping from `{ a: 5, b: 4, c: 0 }`: `incA` succeeded (`{ a: 6, b: 4, c: 0 }`), `incB` succeeded (`{ a: 5, b: 5, c: 0 }`), and `incA` then `incB` refused (`Invalid`).

**Fix (one kernel, rule 47):** add `writtenReads(transition)` in one kernel module (consumed by `Footprint.of`, `Graph.resume`, `Transition.beside`, and `Pairs.commutes`, retiring `checkedAcross` for disjoint writes):
1. For each owner `(schema, at)` (`stateSchema` at `[]`, plus each `carried`), run `Expr.rulesOfExact(schema)`.
2. For each `rule` in `rules`: find `readsAt(rule.expr.node, 'state')` prefixed by `at`. If the transition's writes overlap any of those reads (or `owner` is `carried`, which is not assumed valid on pre-state), add every read of `rule` that is **not wholly overwritten** by a write of the transition. (Subtracting wholly-overwritten targets preserves `Pairs.idempotent` on `set(a, 1)` under `a > 0`, row 215 H (read), and keeps `incA` vs `incC` independent under `a + b <= 10`.)
3. For each `unread` check at `checkAt` (`Schema.makeFilter`, `PROJECTED_READ_ID`, multi-branch union; excluding single-leaf `Kind` checks whose leaf is wholly overwritten): if a write touches under `checkAt` (or `owner` is `carried`), conservatively add `['state', ...at, ...checkAt]` unless wholly overwritten.

## 7. Overlapping Writes: Type Error at the Line vs Build-Time Refusal

Today `StatePath<Env, A>` (`path.ts:132`), `Accessor` (`path.ts:500`), `WriteEquation` (`transitionShape.ts:36`), and `Transition` (`transitionShape.ts:241`) erase path segments to `ReadonlyArray<string>` **(read)**, so overlapping writes fail only at construction via `writeTargetsProblem` (`transitionAssemble.ts:46-63` (read)).

**What TypeScript CAN catch at the line (inside `Transition.make`):**
1. Add a defaulted 4th type parameter `Target extends ReadonlyArray<string> = []` on `Accessor`, `StatePath<Env, A, Target = ReadonlyArray<string>>`, and `WriteEquation<State, Input, V, Supplied, Target = ReadonlyArray<string>>`. `state.a.b` infers `Target = readonly ['a', 'b']` with zero caller changes.
2. Define literal-prefix overlap:
   ```ts sketch
   type IsPrefix<A extends ReadonlyArray<string>, B extends ReadonlyArray<string>> =
     A extends readonly [] ? true
     : A extends readonly [infer AH extends string, ...infer AT extends ReadonlyArray<string>]
       ? string extends AH ? false
         : B extends readonly [infer BH extends string, ...infer BT extends ReadonlyArray<string>]
           ? string extends BH ? false : AH extends BH ? IsPrefix<AT, BT> : false
         : false
       : false
   type Overlaps<A extends ReadonlyArray<string>, B extends ReadonlyArray<string>> =
     IsPrefix<A, B> extends true ? true : IsPrefix<B, A>
   ```
3. In `Transition.make`, infer `const Writes extends ReadonlyArray<WriteEquation<...>>` from `apply` and intersect each tuple slot `i` with a check against earlier slots `j < i`. When slot `i` overlaps slot `j`, slot `i` resolves to `{ readonly 'overlapping write target': TargetOf<Writes[i]> }`, placing the red squiggle **on the overlapping write's line**. Dynamic arrays (`number extends Writes['length']`) pass through to `writeTargetsProblem`.

**Why only a build-time refusal can catch the rest (especially in `beside`):**
TypeScript types do not hold (1) expression read paths (read/write interference), (2) Effect Schema `.check` / `Expr.refine` cross-field reads (`a + b <= 10`), (3) keyed-list dynamic keys (where two writes to `state.items` are legal under `k1 !== k2`), or (4) erased paths (`Path.make`, widened `Transition<S, I>`). `writeTargetsProblem` and `beside`'s footprint/Schema-rule check remain the runtime/build-time gate.

## 8. Undecided for the Maintainer (at most 3)

1. **`either` when `when` evaluates to `null`:** `Node.If` (`null` refuses, symmetric under `Bool.not(p)`, matches `Expr.when` and `Fn.ifElse`) vs `isTrue` (`null` picks `onFalse`, matches `Machine.phases.choose`).
   *Recommendation:* `Node.If` (`null` refuses). Callers wanting null-as-false write `Opt.getOrElse(p, false)`; no option parameter needed.
2. **6th defaulted type parameter `WholeWrites` on `Transition` for `beside`:** adding `WholeWrites extends ReadonlyArray<string> = ReadonlyArray<string>` (excluding keyed-list writes) would also make static whole-write overlaps in `Transition.beside(a, b)` a compile-time error at the call site, at the cost of widening `Transition`'s signature and declaration emit.
   *Recommendation:* land `Target` on `Accessor`/`StatePath`/`WriteEquation` for `Transition.make` first (zero change to `Transition`'s 5 params), and add the 6th parameter only if real `beside` usage shows build-time refusal is too late.
3. **Hash of regrouped/reordered compositions (`metakit/transition@7`):** hash as written (so `(a then b) then c` vs `a then (b then c)` and `beside(a, b)` vs `beside(b, a)` have distinct hashes when their ASTs or emit orders differ, matching `Expr` and `For`) vs canonicalizing `beside` write/emit order so `beside(a, b)` and `beside(b, a)` share one hash.
   *Recommendation:* hash as written. `Transition.step` returns `emitted` as an ordered array, and `metakit/transition@7` pins exact execution order; `beside`'s law already states emits are compared as a bag.

## What the draft would cut

Cut the reader table prose to a compact 1-line-per-reader matrix, drop the `IsPrefix` TypeScript snippet in Section 7 (keep the one-sentence mechanism and the 4-item build-time list), drop the `mapInput` full signature (keep its name and role), and compress Section 3's counterexamples to a 5-row table `(claim, program, state, answer A, answer B)`.
