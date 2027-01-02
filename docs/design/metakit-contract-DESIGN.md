# Design: A Transition's Contract Before Its Writes (W12 Item 64)

**Status:** Revised design (2026-12-15, addressing [independent design & security review](./metakit/probes/design-security-review-item64-2026-12-15.md)).
**Plan reference:** [W12 item 64](./metakit/workstreams/W12/item-64.md), row 210 part A ([Fable RFC `#751`/`#750` review](./metakit/probes/fable-rfc-751-750-2026-12-11.md)).
**Entry points:** `@doeixd/metakit/transition`, `@doeixd/metakit/artifact`, `@doeixd/metakit/history`, `@doeixd/metakit/prove`, `@doeixd/metakit/tooling`.

---

## 1. Problem and Core Idea

MetaKit functions already support signature-first specification:

```ts
Fn.params({ balance: Money, amount: Money })
  .where(({ balance, amount }) => Ord.lte(amount, balance))
  .returns(Money)
  .ensures(({ params, result }) => Eq.is(result, Num.sub(params.balance, params.amount)))
  // ^ FnSpec: inspectable, body-less, not runnable until .body(...)
```

Transitions do not. `Transition.make` carries `ensures` (`packages/metakit/src/transitionMake.ts`), but requires `apply` (the writes) in the same call. A coordinator or author cannot state a transition's contract (its Schemas, `requires`, `emits`, `ensures`, and authored `History` scenarios) as a first-class value before a builder implements its writes, nor check independently whether a separately written `Transition` satisfies that contract.

This design adds:

1. **A body-less `TransitionContract` value** built by `Transition.contract({ state, input, supplied? })` with fluent `.requires(...)`, `.emits(...)`, `.ensures(...)`, `.withHistory(...)`, and `.implement({ when?, apply, emits? })`.
2. **A dedicated, implementation-independent content hash domain** `metakit/transition-spec@1` (`Hash.domains.transitionSpec`), answering the item's first design question without breaking `metakit/transition@6` or `metakit/transition-contract@2`.
3. **Zero-cast `History` authoring before writes exist** (item 63 synergy), using the exact same `History` Schema and `Authored<M>` type — no second scenario format.
4. **Formal refinement checking** via `Prove.implements(contract, transition, options?)` returning a `Verdict` (`Proof`), combining Tier 3 `checkImplies`, Z3 `refute` with direct `Transition.step` replay, `proveTransition`, and emit-schema verification.
5. **Open-obligation reporting in `Tooling`** (`Definition.transitionContract`, `SemanticIndex.obligations`, `Tooling.obligations`, `MK005`, `manifest`, and `semanticDiff`).

### Design Principles

- **No reader runs a body-less contract.** `TransitionContract` has `_tag: 'TransitionContract'`, its own prototype, and no `writes`, `accepts`, or `keeps`. Passing it to `Transition.step`, `Transition.run`, `Transition.can`, `Machine.make`, `Sql.toUpdate`, `Compile.transition`, or `History.runner` is a **compile-time type error**; `Transition.isTransition(contract)` is `false`.
- **One idea, no duplicate surface.** A single `.implement({ apply, emits?, when? })` finishes a `TransitionContract` into an ordinary `Transition` (identical in shape, prototype, and hashes to `Transition.make`), rather than splitting `.apply(...)` and `.implement(...)`.
- **Rule 10 (Interpretation is the default).** Defining a `TransitionContract`, authoring its histories, hashing it, and indexing it in `Tooling` import zero solver or Z3 code. `Prove.implements` lives exclusively in `@doeixd/metakit/prove`.
- **Rule 11 (Definition-time mistakes throw).** Invalid paths (`closed`), unwalkable Schemas (`declineUnwalkable`), raw `ReadonlySet`/`HashSet` (`compileHoldPlan`), duplicate emit declarations, optional `_tag`, `.emits(...)` after `.withHistory(...)`, and undeclared or structurally mismatched emit entries throw at definition time.
- **Rule 22 (Typed references over magic strings).** Emitted event schemas use `Schema.TaggedStruct` (tag declared once). Multi-arm contract histories name arms by passing the `TransitionContract` value directly, never a string tag.
- **Rule 23 & Rule 26 (One base, one door; values never import readers).** `transitionContract.ts` is a pure value module with zero imports from evaluation, hashing, lowering, proving, or history verification.
- **Rule 17 (`< 20,000` characters per source file).** Implementation is split into small, single-responsibility modules (including a dedicated `src/historySignature.ts` so `historyTypes.ts` stays under 20,000 characters).

---

## 2. Content Identity of a Body-Less Contract (§5.1)

**The design note's first question:** *What is a body-less contract's identity, since today's `metakit/transition-contract@2` hash covers the executable hash (`metakit/transition@6`)?*

### 2.1 Why `transition-contract@2` Cannot Be Reused

Today (`packages/metakit/src/transitionHash.ts`), an implemented `Transition` has two hashes:

| Domain | Tag | Covers | Changes when |
|---|---|---|---|
| `domains.transition` | `metakit/transition@6` | `when`, `writes` (target, way, value), `emits` (tag, when, fields), and checked Schemas (`input`, `supplied`, `state`, `carried`) | Any runtime behavior changes |
| `domains.transitionContract` | `metakit/transition-contract@2` | `executable` (`Digest<'transition'>`), `ensures`, `state`, `input`, `supplied` | Either the implementation OR `ensures` changes |

A body-less `TransitionContract` has no `writes` and no `emits` bodies, so it has no `executable` hash. Moreover, even after an implementation exists, a contract needs an identity that is **invariant across implementations**: two different implementations `trA` and `trB` of the same contract must refer to the **same** contract hash.

### 2.2 New Hash Domain: `metakit/transition-spec@1`

Add one domain to `Hash.domains` (`packages/metakit/src/hash.ts`):

```ts
/** A body-less transition contract: its Schemas, declared emit Schemas, `requires`, and `ensures`. */
transitionSpec: makeDomain('transition-spec', 1),
```

Canonical payload of `transitionSpec(contract)`:

```ts
export interface TransitionSpecDefinition {
  readonly stateSchema: Schema.Top
  readonly inputSchema: Schema.Top
  readonly suppliedSchema: Schema.Top
  readonly emitSchemas: Option.Option<ReadonlyArray<EmitSchemaEntry>>
  readonly requiresClauses: ReadonlyArray<{ readonly node: Node.Node }>
  readonly ensuresClauses: ReadonlyArray<{ readonly node: Node.Node }>
}
```

The hashed payload is:

```json
{
  "state": "<SchemaInterface of stateSchema>",
  "input": "<SchemaInterface of inputSchema>",
  "supplied": "<SchemaInterface of suppliedSchema>",
  "emits": null | [["<tag>", "<SchemaInterface>"], ...],
  "requires": ["sha256:...", "..."],
  "ensures": ["sha256:...", "..."]
}
```

Rules:
1. **Domain separation:** Hashed as `canonical(["metakit/transition-spec@1", payload])`, producing `Digest<'transition-spec'>`. Collision with `metakit/transition@6` and `metakit/transition-contract@2` is impossible.
2. **Schemas:** `state`, `input`, and `supplied` (defaulting to `Schema.Struct({})` matching `Transition.make`) are hashed through `interfaceOfAst` (identical to `transitionHash.ts`).
3. **Emits:** `null` when `.emits(...)` was not declared (unconstrained); a code-unit-sorted array of `[tag, interfaceOfAst(schema.ast, 'emit:' + tag)]` when declared (`[]` means "explicitly emits nothing"). Sorting by tag ensures declaration order of emit variants does not spuriously change the contract's identity.
4. **Clauses:** `requires` and `ensures` are ordered arrays of node hashes from `rootHashes(...)`, matching `fn@2` (`where`) and `fn-contract@2` (`ensures`) in `definitionHash.ts`. Empty arrays `[]` when absent. Clause order is preserved (no algebraic equivalence normalization, per §5.1).
5. **Excluded from the hash (§5.1):**
   - Attached `histories` (test evidence is never in a definition hash).
   - Guard `label`s (already excluded from node hashes).
   - Any implementation (`writes`, emit bodies, implementation `when`).
   - `DeclarationId`, descriptions, and `SourceOrigin`.
6. **Unhashable leaves:** Any `Opaque` node in `requires` or `ensures`, non-portable literal, or unidentified Schema check fails with `Unhashable` — never silently dropped.

### 2.3 Relationship to Existing Hashes and Evidence Keys

- **Zero breaking changes:** `metakit/transition@6`, `metakit/transition-contract@2`, `metakit/machine@4`, `metakit/machine-contract@2`, and all golden hashes are unchanged.
- **Evidence key for `Prove.implements(contract, tr)`:** Keyed by the pair `(transitionSpecFingerprint(contract), transitionFingerprint(tr))` plus solver/backend identity and assumptions.
  - Editing `contract.requires` / `contract.ensures` / `contract.emits` changes `transition-spec@1` and invalidates the refinement proof.
  - Editing `tr`'s guard, writes, or emits changes `transition@6` and invalidates the refinement proof.
  - Adding/removing attached `histories` on `contract` leaves `transition-spec@1` unchanged.
  - Swapping `tr1` for `tr2` keeps `transition-spec@1` unchanged while producing a distinct evidence key for `tr2`.

Exports in `@doeixd/metakit/artifact`:
- `transitionSpecFingerprint(contract, options?)`: `Effect.Effect<Digest<'transition-spec'>, Unhashable | EncodeError>`
- `transitionSpec(contract, options?)`: `Effect.Effect<Hashed<'transition-spec'>, Unhashable | EncodeError>` (internal / manifest)
- `type TransitionSpecDefinition`

---

## 3. API Surface & Types (`@doeixd/metakit/transition`)

### 3.1 Emit Schema Constraint

Emitted records in MetaKit are tagged structs `{ readonly _tag: Tag, ... }` (`Transition.emit`). An emit Schema in a contract is any Effect `Schema.Top` whose decoded type carries a required literal string `_tag` (most idiomatically `Schema.TaggedStruct('Withdrawn', { amount: Money })`):

```ts
/** A Schema whose decoded value is a tagged record `{ readonly _tag: string }`. */
export type TaggedEmitSchema = Schema.Top & {
  readonly Type: { readonly _tag: string }
}

/** Internal/inspectable emit Schema entry extracted at definition time. */
export interface EmitSchemaEntry {
  readonly tag: string
  readonly schema: Schema.Top
}
```

At definition time (`.emits(...schemas)`), `extractEmitEntry(schema)` inspects `schema.ast`:
1. Unwraps `SchemaAST.isSuspend` (via `ast.thunk()`) before inspecting the underlying `TypeLiteral` / struct AST.
2. Verifies it is a struct with a `_tag` property whose type is a literal string AND `!absenceOf(tagProp.type).forms.omitted` (rejects optional `_tag`; throws a clear error if not, per Rule 11).
3. Verifies no two schemas declare the same `_tag` (throws on duplicate tag).
4. Runs `declineUnwalkable` and `frozen(schema)`.

### 3.2 `TransitionContract` Interface

```ts
export interface TransitionContract<
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
  EmitDeclared extends boolean = false,
> extends Pipeable.Pipeable {
  readonly _tag: 'TransitionContract'
  readonly stateSchema: Schema.Codec<State, unknown, unknown, unknown>
  readonly inputSchema: Schema.Codec<Input, unknown, InputServices, InputServices>
  readonly suppliedSchema: Schema.Codec<Supplied, unknown, unknown, unknown>
  /** `Option.none()` when unconstrained; `Option.some([])` when emits are explicitly forbidden. */
  readonly emitSchemas: Option.Option<ReadonlyArray<EmitSchemaEntry>>
  readonly requiresClauses: ReadonlyArray<
    ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  >
  readonly ensuresClauses: ReadonlyArray<
    ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>
  >
  /** Authored single-transition histories attached before or alongside implementation. */
  readonly histories: ReadonlyArray<ContractHistory<State, Input, Emit, Supplied>>

  /** Add a precondition (`requires` clause over `{ state, input, supplied }`). Stackable. */
  readonly requires: (
    buildRequires: (
      env: TransitionPaths<State, Input, Supplied>,
    ) => ExprInput<TransitionEnv<State, Input, Supplied>, boolean | null>,
  ) => TransitionContract<State, Input, Emit, Supplied, InputServices, EmitDeclared>

  /**
   * Declare the allowed emitted record Schemas (each a `Schema.TaggedStruct`).
   * Calling `.emits()` with no arguments explicitly forbids emitting any record (`Emit = never`).
   * Throws at definition time if called a second time (mirroring `FnSpec.returns`) or if
   * histories have already been attached via `.withHistory(...)`.
   */
  readonly emits: <const Schemas extends ReadonlyArray<TaggedEmitSchema>>(
    ...schemas: Schemas
  ) => TransitionContract<
    State,
    Input,
    Schemas extends readonly [] ? never : Schemas[number]['Type'],
    Supplied,
    InputServices,
    true
  >

  /** Add a relational postcondition (`ensures` clause over `{ state, input, supplied, next }`). Stackable. */
  readonly ensures: (
    buildEnsures: (
      env: TransitionPostPaths<State, Input, Supplied>,
    ) => ExprInput<TransitionPostEnv<State, Input, Supplied>, boolean | null>,
  ) => TransitionContract<State, Input, Emit, Supplied, InputServices, EmitDeclared>

  /** Attach one or more authored histories to this contract. Stackable. */
  readonly withHistory: (
    ...histories: ReadonlyArray<ContractHistory<State, Input, Emit, Supplied>>
  ) => TransitionContract<State, Input, Emit, Supplied, InputServices, EmitDeclared>

  /**
   * Supply writes (and optional `emits` / `when`), returning an ordinary `Transition`.
   *
   * - `when` defaults to the conjunction of `requiresClauses` (`Lit(true)` if empty;
   *   `r1` directly if 1 clause; left-folded `Bool.and` if 2+).
   * - `ensures` on the resulting `Transition` is the conjunction of `ensuresClauses`
   *   (`Option.none()` if empty; `Option.some(e1)` directly if 1 clause; left-folded `Bool.and` if 2+).
   * - When `.emits(...)` was declared on the contract, every entry returned by `emits`
   *   must be assignable to `Emit` at compile time, and is validated at definition time
   *   for declared `_tag`, presence of all required fields, and absence of excess fields
   *   (unless the declared struct has an index signature).
   */
  readonly implement: <
    const Entries extends ReadonlyArray<
      Emitted<
        TransitionEnv<State, Input, Supplied>,
        EmitDeclared extends true ? Emit : unknown
      >
    > = readonly [],
  >(config: {
    readonly when?: (
      env: TransitionPaths<State, Input, Supplied>,
    ) => ExprInput<TransitionEnv<State, Input, Supplied>, boolean | null>
    readonly apply: (
      env: TransitionPaths<State, Input, Supplied>,
    ) => ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>
    readonly emits?: (env: TransitionPaths<State, Input, Supplied>) => Entries
  }) => Transition<
    State,
    Input,
    EmitDeclared extends true ? Emit : EmitOfEntries<Entries>,
    Supplied,
    InputServices
  >

  /** Phantom type carriers matching `Transition` so `InputOf`, `SuppliedOf`, `TransitionEmit` work uniformly. */
  readonly _state?: () => State
  readonly _input?: () => Input
  readonly _emit?: () => Emit
  readonly _supplied?: () => Supplied
}
```

### 3.3 Constructor & Type Guard

```ts
/** Start a signature-first transition contract from `state`, `input`, and optional `supplied` Schemas. */
export const contract = <
  S extends Schema.Top,
  I extends Schema.Top,
  Sup extends SuppliedShape = NoSupplied,
>(config: {
  readonly state: S
  readonly input: I
  readonly supplied?: Sup
}): TransitionContract<
  S['Type'],
  I['Type'],
  never,
  Path.EnvOf<Sup>,
  I['DecodingServices'] | I['EncodingServices'],
  false
>

/** Whether `u` is a `TransitionContract` built by `Transition.contract`. */
export const isContract = (
  u: unknown,
): u is TransitionContract<unknown, unknown, unknown, unknown, unknown, boolean>
```

At `Transition.contract(...)` time (Rule 11):
- Calls `frozen(...)` and `declineUnwalkable(...)` on `state`, `input`, and `supplied`.
- Runs `compileHoldPlan(state.ast, [])` to reject raw `ReadonlySet`/`HashSet` immediately (matching `transitionAssemble.ts:96`), rather than deferring until `.implement(...)`.

### 3.4 Design Decisions on the Constructor

1. **Why does unconstrained `Emit` default to `never` (with `EmitDeclared = false`)?**
   - If `Emit` defaulted to `unknown`, any `AccountSpec` containing a contract that omitted `.emits(...)` would have `EmitOfMachine<typeof AccountSpec> = unknown`, breaking zero-cast `History.verify(AccountMachine, scenario, ...)` because `ReadonlyArray<unknown>` is not assignable to `ReadonlyArray<Withdrawn>`.
   - With `Emit = never` and `EmitDeclared = false`:
     - In `History.author(AccountSpec, ...)`, contracts that omit `.emits(...)` contribute `never` to `EmitOfMachine` (if you want to assert on `emitted` in a pre-implementation history, declare `.emits(...)` on the contract).
     - In `.implement({ emits })`, `EmitDeclared extends true ? Emit : unknown` still permits unconstrained implementations to emit any records and infers `EmitOfEntries<Entries>` on the resulting `Transition`.
2. **Why `.implement({ when?, apply, emits? })` alone (no separate `.apply(fn)`)?**
   - Avoids two ways to do the same thing (AGENTS.md De-slop).
   - Mirrors `Transition.make({ when?, apply, emits? })` field-for-field so moving between `Transition.make` and `Transition.contract(...).implement(...)` is mechanical.
   - Avoids TypeScript overload inference degradation on `Entries` / `NoInfer`.
3. **Single-clause conjunction identity:**
   - `conjoinNodes([]) = Lit(true)`, `conjoinNodes([a]) = a`, `conjoinNodes([a, b, ...]) = left-fold(andOp)`.
   - Thus `Transition.contract({ state, input }).requires(r).ensures(e).implement({ apply })` produces **byte-identical** `metakit/transition@6` and `metakit/transition-contract@2` hashes to `Transition.make({ state, input, when: r, apply, ensures: e })`.
4. **Why does `.implement({ when, apply })` use the supplied `when` rather than conjoining it with `requires`?**
   - By behavioral subtyping, an implementation may have a *weaker* guard than `contract.requires`.
   - If `when` is omitted (the 95% case), `.implement` uses `conjoinNodes(requiresClauses)`, so `contract.requires => tr.when` holds trivially.
   - If `when` is supplied, the implementation's guard is exactly what the author wrote, and `Prove.implements(contract, tr)` checks `contract.requires => tr.when`.
5. **Why `.implement` validates emit struct fields at definition time:**
   - TypeScript does not perform excess-property checking on `Transition.emit(...)` return values assigned to `Emitted<Env, Emit>`. When `contract.emitSchemas` is `Option.some(declared)`, `.implement({ emits })` verifies at definition time that every entry's `tag` is declared, every required field of that declared struct is present, and no undeclared excess field is present (unless the struct declares an index signature).
6. **Compile-time & runtime refusal of body-less contracts:**
   - `TransitionContract` has `_tag: 'TransitionContract'` (never `'Transition'`) and no `writes`, `accepts`, or `keeps`.
   - `Transition.step(contract, ...)`, `Transition.run(contract, ...)`, `Transition.can(contract, ...)`, `Machine.make({ state, transitions: { A: contract } })`, `Sql.toUpdate(contract, ...)`, `Compile.transition(contract)` all fail typechecking at the call site.
   - `isTransition(contract)` checks `Object.getPrototypeOf(u) === transitionProto`, which is `false` for `transitionContractProto`.

---

## 4. History Integration (Item 63): Contract & Histories First, Writes Second

`item-64.md` requires: *"one W11 build is written contract and histories first and its writes second, with no cast"*.

Inspecting `packages/metakit/src/historyAuthor.ts` shows that `History.author` reads only `stateSchema`, `transitions` (arm object identity for tag lookup), and each arm's `inputSchema` / `suppliedSchema` — never `writes`, `when`, `emits`, `accepts`, or `keeps`.

### 4.1 Dedicated Leaf Module `src/historySignature.ts` (Rule 17)

Because `packages/metakit/src/historyTypes.ts` is already 19,578 characters, place the new signature types in a small leaf module `src/historySignature.ts` (~2.5k chars), imported by `historyTypes.ts`, `historyAuthor.ts`, `historyVerify.ts`, and (type-only) `transitionContract.ts`, and re-exported from `src/history.ts`:

```ts
/** Minimal signature needed to author a `History`: state Schema and named arms (contracts or transitions). */
export interface MachineSignature<
  State = any,
  Transitions extends Readonly<Record<string, any>> = Readonly<Record<string, any>>,
> {
  readonly stateSchema: Schema.Codec<State, unknown, unknown, unknown>
  readonly transitions: Transitions
}

/** Single-arm signature wrapper for a standalone `TransitionContract`. */
export type ContractTarget<State, Input, Emit, Supplied> = MachineSignature<
  State,
  { readonly Step: { readonly _input?: () => Input; readonly _emit?: () => Emit; readonly _supplied?: () => Supplied } }
>

/** Authored history for a single `TransitionContract`. */
export type ContractHistory<State, Input, Emit, Supplied> = Authored<
  ContractTarget<State, Input, Emit, Supplied>
>
```

### 4.2 Widening `InputOf`, `History.author`, and `History.verify`

1. **`machineTypes.ts`:** Widen `InputOf<T>` to also read `_input?: () => infer I` (so it extracts `Input` from both `Transition` and `TransitionContract`; `SuppliedOf<T>` and `TransitionEmit<T>` already read `_supplied` and `_emit`).
2. **`historyTypes.ts`:** Update `StateOf<M>` and `TransitionsOf<M>` to match `MachineSignature<infer S, infer T>` (every `Machine<State, Transitions>` structurally extends `MachineSignature<State, Transitions>`).
3. **`historyAuthor.ts`:**
   - Widen `History.author<M extends MachineSignature>(target: M, start: StateOf<M>, ...)` to accept both `Machine` and `MachineSignature` (contracts or transitions).
   - **Fix `makePostPaths` for bare vs `Option` schemas:** On a `Transition`, `inputSchema` and `suppliedSchema` are `Option.Option<Schema.Top>`; on a `TransitionContract`, they are bare `Schema.Top`. Normalize with:
     ```ts
     const schemaAstOf = (
       s: Schema.Top | Option.Option<Schema.Top> | undefined,
     ): Option.Option<SchemaAST.AST> =>
       s === undefined ? Option.none() : Option.isOption(s) ? Option.map(s, x => x.ast) : Option.some(s.ast)
     ```
   - Add `History.authorContract(contract, start)`: returns a single-arm builder whose `.send(input, expect, ...supplied)` omits the arm argument and whose `.done()` returns `ContractHistory<State, Input, Emit, Supplied>` for `contract.withHistory(...)`.
4. **`historyVerify.ts`:**
   - Keep `History.verify`, `History.runner`, `History.recording`, `History.replay` constrained to `M extends AnyMachine` — a body-less `MachineSignature` can **author** histories, never **run** them.
   - Widen `History.verify`'s `history` parameter to accept `History<M> | Decoded<M> | AuthoredFor<M>`, where `AuthoredFor<M>` is an `Authored` history with matching `StateOf<M>`, `TagOf<M>`, `InputOf`, and `SuppliedOf`, while allowing `Emit` to be any supertype/subset union (so a history authored against a contract declaring `.emits(A, B)` verifies with zero casts against an independently implemented `Transition.make` arm that only emits `A`).
   - Add `History.verifyContract(contract, transition, history, options)`:
     ```ts
     export const verifyContract = <State, Input, Emit, Supplied, R = never>(
       contract: TransitionContract<State, Input, Emit, Supplied, any, boolean>,
       transition: Transition<State, Input, any, Supplied, any>,
       history: ContractHistory<State, Input, Emit, Supplied>,
       options: { readonly budget: VerifyBudget; readonly runner?: Runner<R> },
     ): Effect.Effect<Verification<Machine<State, { readonly Step: typeof transition }>>, never, R>
     ```
     Wraps `transition` in `Machine.make({ state: contract.stateSchema, transitions: { Step: transition } })` (always using `contract.stateSchema`, so it works even if `transition.stateSchema` is `Option.none()`), defaults `runner` to `History.runner(machine)`, and requires `{ budget: VerifyBudget }` per Decision 253.

### 4.3 End-to-End W11-Style Example (Zero Casts)

```ts
// 1. Schemas
const Account = Schema.Struct({
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const Amount = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})
const Withdrawn = Schema.TaggedStruct('Withdrawn', {
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})

// 2. Contracts (no writes yet)
const DepositContract = Transition.contract({ state: Account, input: Amount })
  .ensures(({ state, input, next }) =>
    Eq.is(next.balance, Num.add(state.balance, input.amount)),
  )

const WithdrawContract = Transition.contract({ state: Account, input: Amount })
  .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
  .emits(Withdrawn)
  .ensures(({ state, input, next }) =>
    Eq.is(next.balance, Num.sub(state.balance, input.amount)),
  )

// 3. Histories authored BEFORE writes exist (zero casts, Rule 22 typed references)
const withdrawUnit = History.authorContract(WithdrawContract, { balance: 100 })
  .send(
    { amount: 40 },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.balance, 60)],
      emitted: [{ _tag: 'Withdrawn', amount: 40 }],
    }),
  )
  .send({ amount: 70 }, History.Expect.refused('Guard'))
  .done()

const WithdrawSpec = WithdrawContract.withHistory(withdrawUnit)

const AccountSpec = {
  stateSchema: Account,
  transitions: { Deposit: DepositContract, Withdraw: WithdrawSpec },
} as const

const accountScenario = History.author(AccountSpec, { balance: 50 })
  .send(AccountSpec.transitions.Deposit, { amount: 50 }, History.Expect.admitted(({ next }) => Eq.is(next.balance, 100)))
  .send(AccountSpec.transitions.Withdraw, { amount: 40 }, History.Expect.admitted(({ next }) => Eq.is(next.balance, 60)))
  .send(AccountSpec.transitions.Withdraw, { amount: 70 }, History.Expect.refused('Guard'))
  .done()

// 4. Writes implemented second
const Deposit = DepositContract.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
})
const Withdraw = WithdrawSpec.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
  emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
})
const AccountMachine = Machine.make({
  state: Account,
  transitions: { Deposit, Withdraw },
})

// 5. Verify refinement and pre-authored histories (zero casts)
const verdict = yield* Prove.implements(WithdrawSpec, Withdraw) // Verdict.True
const verified = yield* History.verify(
  AccountMachine,
  accountScenario,
  History.runner(AccountMachine),
  { budget: { steps: 10, evaluations: 100 } },
)
```

---

## 5. Formal Refinement: `Prove.implements(contract, transition, options?)`

Exported from `@doeixd/metakit/prove` (`packages/metakit/src/prove.ts`) via:

```ts
export { proveImplements as implements } from './prove/implements.js'
```

*(Note: `implements` is a strict-mode reserved word in JS/TS, so the local function is named `proveImplements` and re-exported with `export { proveImplements as implements }`, which is valid ESM and allows `Prove.implements(contract, tr)`.)*

### 5.1 Signature

```ts
export const proveImplements = <State, Input, Emit, Supplied, EmitDeclared extends boolean>(
  contract: TransitionContract<State, Input, Emit, Supplied, any, EmitDeclared>,
  transition: Transition<State, Input, EmitDeclared extends true ? Emit : any, Supplied, any>,
  options?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError>
```

### 5.2 The Four Soundness Obligations

Let $S_c, I_c, P_c$ be the contract's `stateSchema`, `inputSchema`, `suppliedSchema`; $R = \text{conjoin}(\text{contract.requiresClauses})$ ($\top$ if empty); $E = \text{conjoin}(\text{contract.ensuresClauses})$ ($\top$ if empty). Let $S_t, I_t, P_t$ be the transition's Schemas; $W = \text{transition.when}$.

#### Obligation 1: Schema Boundary Compatibility
1. If any of `transition.stateSchema`, `transition.inputSchema`, `transition.suppliedSchema` is `Option.none()` (e.g., a bundle-loaded transition with no Schemas), return `Verdict.Unknown` with obligation `{ kind: 'missing-env', detail: '...' }`.
2. If `transition.carried.length > 0`, unconditionally return `Verdict.Unknown` with obligation `{ kind: 'unsupported', detail: 'transition carries nested owner Schemas' }` (`prove/transition.ts` does not model `carried`).
3. For each pair `(S_c, S_t)`, `(I_c, I_t)`, `(P_c, P_t)`:
   - **O(1) fast path:** If `c.ast === t.ast`, identical (handles unhashable identical Schemas).
   - **Interface fast path:** Compare `interfaceOfAst(c.ast)` and `interfaceOfAst(t.ast)` catching `Unhashable | EncodeError` (so the error channel stays `SolverUnavailableError`); if equal, identical.
   - **Direction fallback:** Run `Prove.schemaDirection(c, t, remainingOptions)`:
     - For `state` (invariant position): `Equal` passes; `Stronger | Weaker | Incomparable` returns `Verdict.False` with its witness keys prefixed by `'state.'`; `Unknown` yields `Unknown`.
     - For `input` and `supplied` (contravariant positions, $I_c \subseteq I_t$ and $P_c \subseteq P_t$): `Equal | Weaker` passes; `Stronger | Incomparable` returns `Verdict.False` with its witness keys prefixed by `'input.'` / `'supplied.'`; `Unknown` yields `Unknown`.

#### Obligation 2: Precondition / Guard Refinement ($R \implies W$)
Prove over `slices = [[['state'], rebuilt(S_c)], [['input'], rebuilt(I_c)], [['supplied'], rebuilt(P_c)]]`:
$$\forall (s, i, p) \in S_c \times I_c \times P_c.\quad \text{holds}(R) \implies \text{holds}(W)$$

**Direct `refute` with `env` replay (never replaying on `Prove.implies`'s `flat` map):**
1. Front `R` and `W` through `frontPipelines(options?.front ?? Front.standard).invariant`.
2. Run Tier 3 `beforeSolver(options, () => checkImplies(slices, ant.node, cons.node))` (never Kleene `Expr.implies`). If `Verdict.isTrue(tier3)`, Obligation 2 passes immediately.
3. Otherwise run `refute(slices, [ant.node], [cons.node], frontedOptions, reproduces, spentMs)` directly (matching `prove/transition.ts:624-662`), where `reproduces(env)` extracts:
   - `before = at(env, ['state']) as State`
   - `input = at(env, ['input']) as Input`
   - `supplied = (at(env, ['supplied']) ?? {}) as Supplied`
   and confirms **both** `holdsOf(ant.node, env) && !holdsOf(cons.node, env)` **and** `Transition.step(transition, before, input, supplied)` fails with `why._tag` in `'Guard' | 'GuardRefused' | 'Input' | 'Supplied'`.
4. If `refute` returns `Verdict.False(Option.some(flatWitness))`, short-circuit and return it immediately.

#### Obligation 3: State Invariant & Contract Postcondition Refinement (Partial Correctness)
Matches `Prove.transition`'s partial-correctness semantics (`prove/transition.ts:645-649`: a step refusing with `Unwritable` or `Evaluation` is not a postcondition counterexample; `Invalid` and postcondition violations are).

`Prove.implements` checks ONLY what `contract` asks for (`S_c` and `contract.ensures`), stripping any extra `transition.ensures` (which `Prove.transition` checks independently) so an unrelated harder-to-prove `transition.ensures` never falsely fails contract refinement. All modified transition views are built via `recorded({ ...transition, ... })` (never plain object spread), preserving `transitionProto` and `isTransition`.

- **Single-call fast path** (when `Node.key(R) === Node.key(W)` **and** `I_c` matches `I_t` **and** `P_c` matches `P_t`):
  One call to `proveTransition(rebuilt(S_c), recorded({ ...transition, ensures: ensuresOpt }), remainingOptions)`.
- **General path** (weakened guard $R \subsetneq W$ or contravariantly widened $I_c \subsetneq I_t$ / $P_c \subsetneq P_t$):
  1. **State invariant under `W`, `I_t`, `P_t`:** `proveTransition(rebuilt(S_c), recorded({ ...transition, ensures: Option.none() }), remainingOptions)` — proves `transition` preserves `S_c` on every input `transition` admits.
  2. **Contract postcondition under `R ∧ W`, `I_c`, `P_c`** (when `contract.ensuresClauses.length > 0`): `proveTransition(rebuilt(S_c), recorded({ ...transition, inputSchema: Option.some(rebuilt(I_c)), suppliedSchema: Option.some(rebuilt(P_c)), when: conjoin(R, W), ensures: Option.some(E) }), remainingOptions)` — proves `contract.ensures` strictly over the contract's own domain `(S_c, I_c, P_c)` and precondition `R ∧ W`, preventing false refutations on inputs outside $I_c$ or $P_c$.

#### Obligation 4: Emit Contract Compatibility
When `contract.emitSchemas` is `Option.some(declared)`:
- Build `declaredByTag = new Map(declared.map(e => [e.tag, rebuilt(e.schema)]))` and `declaredTags = new Set(declaredByTag.keys())`.
- Build the same step-admission assumptions `stepGiven = [R, W, ...parentsPresent, ...variants, ...keysDistinct, ...rowsMeetTheirRules]` over `slices = (rebuilt(S_c), rebuilt(I_c), rebuilt(P_c))` used by `prove/transition.ts`.
- For each `emitSpec` in `transition.emits`:
  - Effective emit condition: `emitGiven = Option.isSome(emitSpec.when) ? [...stepGiven, emitSpec.when.value] : stepGiven`.
  - **Case A — Undeclared tag (`!declaredByTag.has(emitSpec.tag)`):**
    Run `refute(slices, emitGiven, [Lit(false)], remainingOptions, reproduces, spentMs)` where `reproduces(env)` runs `Transition.step(transition, before, input, supplied)` and returns `Result.isSuccess(stepped) && stepped.success.emitted.some(e => !declaredTags.has(e._tag))`.
    - `Unsat` → emit is unreachable under `requires` (passes).
    - `Sat` + replay → `Verdict.False(Option.some(witness))`.
    - `Undecided` → `Verdict.Unknown`.
  - **Case B — Declared tag (`declaredSchema = declaredByTag.get(emitSpec.tag)!`):**
    1. **Structural field check first:** Check whether `emitSpec.fields` + `_tag` supplies every required field of `declaredSchema.ast` and no excess undeclared field (unless `declaredSchema.ast` has an index signature).
       - If structurally mismatched: lower the goal as `Lit(false)` (NOT `recordFits`, which would throw `stray()` → `Unknown`!), so any reachable structural violation refutes with `Verdict.False(Option.some(witness))` after replay!
       - If structurally matched: build the synthetic `rec.make` node with `[name, false, false]` (`option: false, omitNull: false`, matching `Transition.emit`'s `put(record, name, value)`) for `_tag: Lit(emitSpec.tag)` and each `[name, node]` in `emitSpec.fields`, and lower via `recordFits(declaredSchema.ast, [], recordNode, shape)`. (If `declaredSchema` has an unread/custom check, `recordFits` throws `LowerUnsupportedError` → `Verdict.Unknown` with `kind: 'unsupported'`, never `True`.)
    2. Run `refute(slices, emitGiven, [goal], remainingOptions, reproduces, spentMs)` where `reproduces(env)` runs `Transition.step(transition, before, input, supplied)` and returns `Result.isSuccess(stepped) && stepped.success.emitted.some(e => e._tag === emitSpec.tag && !Schema.is(declaredSchema)(e))`.

### 5.3 Verdict Conjunction Lattice, Budget Exhaustion & Evidence Merging

- **Timeout budget:** Track `startedAt = Date.now()` and `totalMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS`. Before each subsequent stage, compute `left = totalMs - (Date.now() - startedAt)`. If `left <= 0`, immediately return `Verdict.Unknown('prove.implements timed out', Option.some({ kind: 'budget', detail: \`budget of ${totalMs}ms exhausted\` }))` without invoking a new Tier 3 or Z3 solve.
- **Conjunction lattice:**
  - Any `False` → `False` (short-circuits on Obligation 1/2 `False`; if Obligation 2 is `Unknown`, still runs Obligations 3–4 if budget remains so a concrete `False` in `ensures` or `emits` can refute).
  - No `False`, any `Unknown` → `Unknown` (first undecided obligation's `reason` and `obligation`).
  - All `True` → `True` with merged `ProofEvidence`:
    - `tier`: coarsest tier using `verdict.ts:17` precedence (`'solver' > 'z3' > 'zone' > 'interval' > 'concrete'`).
    - `assumptions`: deduplicated by `${a.kind}:${a.detail}`.
    - `solver`: preserved when any sub-proof used the solver.

---

## 6. Tooling & Open Obligations (`@doeixd/metakit/tooling`)

### 6.1 `DefinitionKind`, `DefinitionEntry`, and `Definition.transitionContract`

In `packages/metakit/src/toolingDefinitions.ts`:
- `DefinitionKind = 'expr' | 'transition' | 'transition-spec' | 'fn' | 'operation' | 'machine' | 'migration'` (preserving `'migration'` and aligned with `Hash.domains` per W9 step 1 row 203 part C).
- `DefinitionEntry` adds:
  ```ts
  | (EntryBase & {
      readonly _tag: 'TransitionContract'
      readonly contract: TransitionContract<never, never, unknown, unknown, unknown, boolean>
    })
  ```
- `Definition.transitionContract(id, contract, options?)` registers a body-less `TransitionContract` in `SemanticIndex` and `manifest`.
- `ToolingDiagnostic['code']` adds `'MK005'` (severity `'warning'`), emitted in `index.diagnostics()` for every `TransitionContract` entry:
  `declaration "${info.id}" is an unimplemented transition contract (open obligation)`.

### 6.2 Structured Obligations (`Tooling.obligations` & `SemanticIndex.obligations`)

To satisfy `item-64.md` ("a contract with no writes appears in `obligations` as unimplemented") and lay the foundation for W9 step 2's CLI `obligations` command:

```ts
export type ObligationStatus = Data.TaggedEnum<{
  /** A specification (`TransitionContract`) that has no writes/implementation yet. */
  Unimplemented: { readonly detail: string }
  /** A definition outside the portable subset (`Opaque` node or non-portable literal). */
  Opaque: { readonly detail: string }
  /** A target readiness gap (when checked against a specific `ReadinessTarget`). */
  Unsupported: { readonly path: string; readonly detail: string }
}>
export const ObligationStatus = Data.taggedEnum<ObligationStatus>()

export interface DefinitionObligation {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly status: ObligationStatus
  readonly origin: Option.Option<SourceOrigin>
}
```

- `SemanticIndexService` adds:
  ```ts
  readonly obligations: (
    options?: { readonly id?: DeclarationId; readonly target?: ReadinessTarget },
  ) => Effect.Effect<ReadonlyArray<DefinitionObligation>, UnknownDeclarationError>
  ```
- Standalone convenience function in `tooling.ts`:
  ```ts
  export const obligations = (
    entries: ReadonlyArray<DefinitionEntry>,
    target?: ReadinessTarget,
  ): Effect.Effect<ReadonlyArray<DefinitionObligation>, DuplicateDeclarationError | Artifact.EncodeError>
  ```
- Emission rules (every variant of `ObligationStatus` is actively produced; zero dead variants):
  1. `TransitionContract` entry → `ObligationStatus.Unimplemented({ detail: 'transition contract has no writes' })`.
  2. Any entry with `!info.portable` → `ObligationStatus.Opaque({ detail: ... })` (matching `MK003`).
  3. When `target` is supplied, every `u` in `readinessForEntry(raw, target).unsupportedNodes` → `ObligationStatus.Unsupported({ path: u.path, detail: u.detail })` (matching `MK004`).

### 6.3 Analysis, Manifest, and Semantic Diff

- **`toolingAnalysis.ts`:**
  - `entryParts`: for `TransitionContract`, returns `requires:0..k` and `ensures:0..m`.
  - `describeEntry`: returns `{ kind: 'transition-spec', fingerprint: transitionSpecFingerprint(contract), writes: [] }`.
  - `analyzeEntry`: computes `reads` from `requires` + `ensures`, `writes: []`, `portable`, `requiredCoreOps`, `requiredForeignOps`, and `fingerprint: Option.Option<Digest<'transition-spec'>>`.
- **`toolingManifest.ts`:**
  - `computeEntry`: for `TransitionContract`, computes `spec = transitionSpec(contract)` with `kind: 'transition-spec'`, `executable: spec`, `contract: spec`, `nodes`, and `referents: callsOf(parts)`.
  - `semanticDiff`: automatically classifies renamed, changed, affected, added, removed, and unchanged contracts, and reports `changed` when a `TransitionContract` under `DeclarationId` `X` is replaced by its implemented `Transition` under `X`.

---

## 7. Security and Soundness Contract

| Threat / Hazard | Mitigation |
|---|---|
| **Running an unimplemented contract** | Separate `_tag: 'TransitionContract'`, separate prototype `transitionContractProto`, missing `writes`/`accepts`/`keeps`. Rejected at compile time by `Transition.step`/`run`/`can`, `Machine.make`, `Sql`, `Compile`, `History.runner`; `isTransition(c) === false` at runtime. |
| **Post-construction Schema mutation** | `frozen(schema)` called on `state`, `input`, `supplied`, and every `emitSchema` at contract creation (`Transition.contract` / `.emits`), matching `assemble()`. `Prove.implements` always passes Schemas through `rebuilt(...)`. |
| **Stray paths / unbound fold variables / raw sets** | `closed(node, what, env)` enforced on every `.requires(...)` and `.ensures(...)` clause; `declineUnwalkable` and `compileHoldPlan(state.ast, [])` enforced at definition time (Rule 11). |
| **Soundness of `Prove.implements`** | Rule 24: `Unknown` never becomes `True`; every `False` witness is replayed directly against `env` via `holdsOf` / `Transition.step` / `Schema.is`; `Opaque` nodes yield `Unknown` (`kind: 'opaque'`) and `Unhashable('opaque')`; missing runtime Schemas yield `Unknown` (`kind: 'missing-env'`); `carried.length > 0` yields `Unknown` (`kind: 'unsupported'`); budget exhaustion short-circuits to `Unknown` (`kind: 'budget'`). |
| **Contravariant Schema & guard soundness** | `Prove.implements` checks contravariant `input`/`supplied` Schemas, invariant `state` Schema, guard refinement `R => W` (including `GuardRefused`), `S_c` under `(W, I_t, P_t)`, `contract.ensures` under `(R ∧ W, I_c, P_c)`, and structural + refinement emit checks. |
| **Redacted secrets in hashes** | `metakit/transition-spec@1` hashes only Schema interfaces and expression ASTs — never concrete states, inputs, or attached `histories`. |
| **Import-graph / bundle isolation (Rules 10, 26)** | `transitionContract.ts` imports zero readers, zero prover/Z3, and only type-only `ContractHistory` from `historySignature.ts`. A page using `Transition.contract` ships no Z3, no SQL, no `Tooling`, and no `History` runtime. |

---

## 8. Module Layout and Rule 17 Budget

Every new and modified file stays well under Rule 17's 20,000-character limit:

| File | Role | Est. Size | Imports (Rule 10 & Rule 26) |
|---|---|---|---|
| `src/transitionContract.ts` (new) | `TransitionContract`, `contract`, `isContract`, `EmitSchemaEntry`, `.requires`, `.emits`, `.ensures`, `.withHistory`, `.implement` | ~9k chars | Leaf value module: `effect`, `absence.js`, `node.js`, `ops/bool.js`, `ops/core.js`, `path.js`, `schemaFreeze.js`, `wholeCheck.js`, `writeHoldsOf.js`, `transitionAssemble.js`, `transitionMake.js`, `transitionShape.js`, type-only `historySignature.js`. Zero readers, zero Z3. |
| `src/transitionSpecHash.ts` (new) | `TransitionSpecDefinition`, `transitionSpec`, `transitionSpecFingerprint`, `transitionSpecParts` | ~3.5k chars | `effect`, `artifactCalls.js`, `hash.js`, `schemaInterface.js`, `transitionHash.js`. |
| `src/historySignature.ts` (new) | `MachineSignature`, `ContractTarget`, `ContractHistory`, `AuthoredFor` (keeps `historyTypes.ts` < 20k) | ~2.5k chars | Type-only `effect`, `historyTypes.js`, `machineTypes.js`. |
| `src/prove/implements.ts` (new) | `proveImplements` (4-obligation refinement prover with direct `refute` + `env` replay) | ~12k chars | `/prove` only: `abstract/readers.js`, `prove/transition.js`, `prove/schemaDirection.js`, `prove/solve.js`, `prove/witness.js`, `prove/frontPipelines.js`, `transitionRecorded.js`, `transitionContract.js`. |
| `src/hash.ts` (edit) | Add `transitionSpec: makeDomain('transition-spec', 1)` | +3 lines | Unchanged closure. |
| `src/transition.ts` (edit) | Export `contract`, `isContract`, `type TransitionContract`, `type TaggedEmitSchema`, `type EmitSchemaEntry` | +8 lines | Unchanged closure (zero Z3). |
| `src/artifact.ts` (edit) | Export `transitionSpecFingerprint`, `type TransitionSpecDefinition` | +4 lines | Unchanged closure. |
| `src/machineTypes.ts` (edit) | Widen `InputOf<T>` to recognize `_input?: () => infer I` | +4 lines | Unchanged closure. |
| `src/historyTypes.ts`, `historyAuthor.ts`, `historyVerify.ts`, `history.ts` (edits) | `MachineSignature` widening, `schemaAstOf` fix in `makePostPaths`, `authorContract`, `AuthoredFor<M>`, `verifyContract` | ~+65 lines total | `historyTypes.ts` net ~0 lines (types live in `historySignature.ts`). |
| `src/prove.ts` (edit) | `export { proveImplements as implements } from './prove/implements.js'` | +1 line | `/prove` only. |
| `src/toolingDefinitions.ts`, `toolingAnalysis.ts`, `toolingManifest.ts`, `tooling.ts` (edits) | `'transition-spec'` (preserving `'migration'`), `Definition.transitionContract`, `ObligationStatus`, `DefinitionObligation`, `obligations`, `MK005` | ~+95 lines | Unchanged closure. |

---

## 9. Phased Implementation, Testing & Mutation Plan

### Phase 1: Value Core & Content Identity
- Implement `hash.ts` (`domains.transitionSpec`), `transitionContract.ts`, `transitionSpecHash.ts`, and exports in `transition.ts` and `artifact.ts`.
- **Unit tests (`test/transitionContract.test.ts`):**
  - Builder chaining: `.requires` stacking, `.ensures` stacking, `.emits(...)`, `.emits()` (explicit none), duplicate `.emits` throws, `.emits` after `.withHistory` throws, duplicate emit tag throws, non-tagged / optional-`_tag` / `Schema.suspend` emit Schema handling, `closed` rejects stray paths, `declineUnwalkable` and raw `ReadonlySet` (`compileHoldPlan`) throw at contract creation.
  - `.implement({ apply })` defaults `when` to conjoined `requires`, preserves `ensures`, returns ordinary `Transition` (`isTransition === true`, `isContract === false`), and single-clause contracts produce byte-identical `transition@6` and `transition-contract@2` hashes to `Transition.make`.
  - `.implement({ apply, emits })` rejects undeclared emit tag, missing required emit field, and excess undeclared emit field at definition time.
  - `transitionSpecFingerprint`: deterministic, stable across two different implementations, changes on `requires`/`ensures`/`emits`/Schema change, invariant to emit declaration order, invariant to attached `histories`, invariant to `Transition.label`, fails with `Unhashable` on `Opaque`, never collides with `transition@6` or `transition-contract@2`.
- **Type tests (`test/transitionContract.types.ts`):**
  - Positive: zero-cast inference for `state`, `input`, `supplied`, `next`, `emits`, and `.implement(...)`.
  - Negative (`@ts-expect-error`): `Transition.step(contract, ...)`, `Transition.run(contract, ...)`, `Transition.can(contract, ...)`, `Machine.make({ state, transitions: { A: contract } })`, emitting an undeclared tag or wrong payload type in `.implement({ emits })` when `.emits(...)` was declared, emitting anything when `.emits()` was declared.
- **Import-graph check:** Verify `transitionContract.ts` passes Rule 26 (no reader imports) and `@doeixd/metakit/transition` reaches no Z3/prover modules (Rule 10).

### Phase 2: History Integration (Item 63 Synergy)
- Implement `src/historySignature.ts`, `InputOf` widening, `schemaAstOf` normalization in `historyAuthor.ts`, `History.authorContract`, `AuthoredFor<M>` in `historyVerify.ts`, and `History.verifyContract`.
- **Tests (`test/transitionContractHistory.test.ts`):**
  - W11-style end-to-end build (Account Deposit/Withdraw where `DepositContract` omits `.emits(...)` and `WithdrawContract` declares `.emits(Withdrawn)`): contracts and histories authored **first**, writes implemented **second**, zero casts, verified via `History.verify` with `{ budget: { steps: 10, evaluations: 100 } }` against reference and compiled runners.
  - Independently implemented `Transition.make` arm emitting a subset of declared emits verifies with zero casts.
  - Single-transition `History.authorContract` attached via `.withHistory(...)` and verified via `History.verifyContract`.
  - Negative type test: `History.runner(AccountSpec)` and `History.verify(AccountSpec, ...)` are type errors.

### Phase 3: Formal Refinement (`Prove.implements`)
- Implement `src/prove/implements.ts` and re-export `implements` in `src/prove.ts`.
- **Tests (`test/proveImplements.test.ts`):**
  - Sound implementation (`requires === when`, `ensures` holds, `emits` match) → `Verdict.True` with `ProofEvidence`.
  - Weakened guard (`transition.when` strictly weaker than `contract.requires`, preserves `stateSchema` under `when`, satisfies `contract.ensures` under `requires`) → `Verdict.True`.
  - Contravariantly widened `inputSchema` ($I_c \subsetneq I_t$) where `contract.ensures` holds on $I_c$ (not on $I_t \setminus I_c$) → `Verdict.True` (no false refutation).
  - Transition with an extra unprovable `transition.ensures` unrelated to `contract` → `Verdict.True` (stripped in Obligation 3).
  - **Narrower guard (`transition.when` narrower than `contract.requires`, including `GuardRefused` overflow) → `Verdict.False` with a replaying witness** where `holdsOf(requires, env) === true` and `Transition.step(tr, ...)` refuses with `Guard` / `GuardRefused`.
  - Violated `contract.ensures` → `Verdict.False` with a replaying witness.
  - Violated `stateSchema` on weakened-guard region → `Verdict.False` with replaying witness.
  - Undeclared emit tag (reachable) → `Verdict.False` with replaying witness; unreachable undeclared emit tag → `Verdict.True`.
  - Structurally mismatched emit (missing required field or excess field) → `Verdict.False` with replaying witness (NOT `Unknown`).
  - Emit payload violating declared `emitSchema` refinement (including multiple emits with the same `_tag`) → `Verdict.False` with replaying witness.
  - Schema mismatch (narrower `transition.inputSchema`, non-equal `stateSchema`) → `Verdict.False` with prefixed witness (`input.*` / `state.*`); missing runtime Schema → `Verdict.Unknown` (`missing-env`); `carried.length > 0` → `Verdict.Unknown` (`unsupported`); `Opaque` node → `Verdict.Unknown` (`opaque`); exhausted budget → `Verdict.Unknown` (`budget`).
  - Rule 24 property test: generated transitions where `Prove.implements` returns `True` agree with `Transition.step` + `holdsOf(ensures)` + `Schema.is(emitSchema)` on generated environments; every `False` witness replays.

### Phase 4: Tooling & Obligations
- Implement `Definition.transitionContract`, `ObligationStatus`, `DefinitionObligation`, `index.obligations`, `Tooling.obligations`, `MK005`, `analyzeEntry`, `manifest`, and `semanticDiff` support (preserving `'migration'` in `DefinitionKind`).
- **Tests (`test/toolingContract.test.ts`):**
  - Body-less `TransitionContract` appears in `Tooling.obligations` and `index.obligations()` with `ObligationStatus.Unimplemented` and in `index.diagnostics()` with `MK005`.
  - Opaque definitions emit `ObligationStatus.Opaque`; target-unsupported definitions emit `ObligationStatus.Unsupported`.
  - Implemented `Transition` has no `Unimplemented` obligation.
  - `manifest` and `semanticDiff` report renamed, changed, added, removed contracts, and contract→transition replacement as `changed`.

### Phase 5: Mutation Spec & Reviews
- Write `test/transitionContract.mutations.ts` covering:
  - Dropping `closed` / `compileHoldPlan` checks on `Transition.contract` / `requires` / `ensures`
  - Dropping duplicate `.emits`, optional `_tag`, post-history `.emits`, or structural emit checks in `.implement`
  - Dropping `requires` / `ensures` / `emits` from `transitionSpec` hash payload
  - Dropping `checkImplies` / `refute` guard check in `Prove.implements` (so narrower guard would pass)
  - Dropping `I_c` / `P_c` slice narrowing in Obligation 3 step 2
  - Dropping structural emit check or `recordFits` in Obligation 4
  - Dropping `Unimplemented` obligation emission in `Tooling.obligations`
- Run `pnpm mutate test/transitionContract.mutations.ts` (all mutations killed), `pnpm typecheck:fast`, `npx jev-pref review`, and bout review.

### Done-When Traceability (`item-64.md`)

| `item-64.md` Done-When Clause | Covered By |
|---|---|
| One W11 build written contract and histories first and writes second, with no cast | Phase 2 (`Account` / W11 build) |
| A transition whose guard is narrower than `contract.requires` is refuted with a replaying witness | Phase 3 (`Prove.implements` Obligation 2) |
| A contract with no writes appears in `obligations` as unimplemented | Phase 4 (`Tooling.obligations` / `index.obligations` / `MK005`) |
| `Transition.step` of a body-less contract is a type error | Phase 1 (`_tag: 'TransitionContract'` + negative type tests) |
| Type tests with negative cases | Phase 1 & Phase 2 (`transitionContract.types.ts`) |
| A mutation spec | Phase 5 (`transitionContract.mutations.ts`) |
| Design review of constructor and identity question | This document (§2, §3; review findings resolved) |
