# W12 item 69 phase 1: one "any of these" per consumed generic, and the type composition table

A design note for [W12 item 69](./item-69.md) phase 1 ([row 270](../../decisions/270.md) D, plan rule 39). It covers the aliases, the accessors, the funnel that lets a function body use them, the table, the census that keeps all of it honest, what the change breaks, and the order. Every claim about how a type behaves today is a probe's output. This note's own probes are in the appendix, checked with `pnpm typecheck:fast packages/metakit` (tsrs 7.1.0-rc.1) on 2026-12-19 under the repository's `exactOptionalPropertyTypes: true`. The probes of its design review ([`design-review-item69-phase1-2026-12-19.md`](../../probes/design-review-item69-phase1-2026-12-19.md), cited below as "review probe n") are in the review's appendix.

**Status (2026-12-19).** Reviewed: adopt with changes. This revision answers every finding (table at the end), and §5 records the answers to Q1 to Q8 as decided.

## 0. The problem, and the idea

When `Transition` gained `Supplied` and `Relation` gained its second end, every API that took a transition or a relation by spelling its type parameters (`Transition<State, Input, Emit>`, `Relation<Child>`) silently picked the defaults for the new ones, and a value fresh from `Transition.make` stopped fitting `Sql.toKeyedUpdate` with a TS2379 five levels deep. The fixes went one consumer at a time. The class is still open: today 26 of the 31 published functions that take a `Transition` spell it with a default or with `any` (§2), and two of them reject real transitions (probe 1, C2 and C3, issue #871).

**The idea.** Effect's own convention, applied to every generic that MetaKit's published functions take:

1. **The generic declares its parameters once.** Each parameter carries a variance annotation (`in`, `out`, `in out`), and the generic carries a *variance record* under a `unique symbol` key: `readonly [TransitionTypeId]: { readonly _S: Types.Invariant<S>; readonly _I: Types.Contravariant<I>; … }`. The annotations make the compiler refuse a field added at the wrong polarity (TS2636 at the interface). The record is the one place each parameter can be read back from.
2. **It exports one type, `Top`, for "any of these".** `Top` is the generic with every field at its own field type's top (an expression at `Expr<never, …>`, a Schema at `Codec<unknown, …>`, a phantom at `() => unknown`), the record included, whose top is one mapped type. Every instance is assignable to it, which one generic function checks for every instantiation at once (probe 5, U-T). The brand makes `Top` nominal: a structural lookalike is refused (review probe 6, V2), as `isTransition`'s prototype check already refuses it at runtime.
3. **A consumer never spells the parameters.** It takes `X extends Transition.Top` and reads the parts it relates through *accessors* (`Transition.InputOf<X>`) that read the record without distributing over a union. A parameter added to the generic then changes no consumer, and a consumer that spells the generic anyway is caught by a census (§3.4), not by a cold build.
4. **A body reaches the internal readers through one funnel.** `Transition.parts(t)` gives a `Top`-typed value back as its fully threaded generic, so the ~150 internal readers keep their typed signatures and the published door is the only place the shape changes (§1.5).

```ts
// today (sql.ts:174): Supplied silently NoSupplied, so a transition with supplied values is refused
export const toUpdate = <State, Input, Emit, K, D>(table: string, transition: Transition<State, Input, Emit>, input: NoInfer<Input>, …)
// proposed
export const toUpdate = <X extends Transition.Top, D extends SqlDialect = 'postgres'>(
  table: string,
  transition: X,
  input: NoInfer<Transition.InputOf<X>>,
  options?: { readonly dialect?: D; readonly supplied?: …Transition.SuppliedOf<X>…; … },
) => statementsOf(Transition.parts(transition), input, options) // the body, typed, with no cast
```

Effect's Schema is consumed the same way at the call site (functions take `S extends Schema.Top` and read `S['Type']`), and Effect's `Top` is reached the same way underneath: `Schema.Bottom` annotates every parameter (`Schema.d.ts:262`), `Schema.Top` is `Bottom` at its extremes (`:571`), and `Effect<A, E, R>` carries `readonly [TypeId]: Variance<A, E, R>` built from `Types.Covariant`, `Contravariant` and `Invariant` (`Effect.d.ts:106,141`; `Types.d.ts:605,677,752`). MetaKit already does it in one place, `Expr`, whose `in Env, out A` annotations (`path.ts:60`) make `Expr<never, unknown>` a top (probe 4, E-top) and which `isExpr` returns.

One departure from Effect, and why: Effect 4.2's `TypeId` is a string literal (`"~effect/Effect"`, `Effect.d.ts:71,79`). MetaKit keys its records by a `unique symbol`, because the brand is what makes "only a constructor makes a spec" true (Q7): a string key can be written by an object literal, a `unique symbol` only by code that imports it, and the symbol is the typed reference rule 22 asks for.

## 1. Why this design, and not the other candidates

### 1.1 What the generics' variance is today (measured)

| Generic | Parameter | Measured | Probe |
| --- | --- | --- | --- |
| `Transition<State, Input, Emit, Supplied, InputServices>` | `State`, `Input`, `Supplied` | invariant (each sits in a Schema, an `out` place, and in the guard's environment, an `in` place) | 1, V-State/V-Input/V-Sup both ways fail |
| | `Emit`, `InputServices` | covariant | 1, V-Emit-out and V-R-out pass, the reverses fail |
| `Relation<To, From>` | both | covariant; `Relation<unknown, unknown>` accepts every relation, `Relation<never, never>` none | 3, R-unknown, R-never |
| `Fn<P, R>` | both | invariant, even `R`: an `Fn` returning `1` is not an `Fn` returning `number` | 3, F-R-out |
| `Migration<From, To, Supplied>` | all | invariant; `transform: Expr<Env<From, Supplied>, To>` holds `From` at `in` and `To` at `out` in one field | 3, G-unknown, G-extremes |
| `Expr<Env, A>` | `Env` in, `A` out (annotated) | `Expr<never, unknown>` is a top | 4, E-top |
| Kept `FilterOp<Row>`, `MapOp<In, Out>`, `FallbackOp<In, Out>` | all | invariant (`_in?: Row` and `_out?: Row` are both covariant phantoms beside a contravariant `RowTerm`; `FallbackOp.keyOf: (row: Out) => unknown` is `in`) | 4, K-filter-top, K-map-top, K-fallback-top |
| `FoldSpec<Row, Out>` | `Row` in, `Out` out | `FoldSpec<never, unknown>` accepts `Kept.sum(...)` | 4, K-fold-top |
| `Operation`'s `AnyOperation` | — | already a field-wise view (`descriptor` only); accepts `define` and `derived`, rejects an `Fn` | 3, O-any, O-derived |
| `machineTypes.AnyTransition<State>` (a machine's arm) | `State` | **contravariant**: the guard's environment is its only `State` place. An arm over `{ a: 1 }` is refused under a machine over `{ a: number }`, and an arm over `{ a: number }` is admitted under a machine over `{ a: 1 }` | review 2, Q3-a, Q3-b; review 3 at `Machine.make` |

And of the "any transition" spellings that exist: `Transition<never, never, unknown, never>` (`transitionWrites.ts:27`), `Transition<unknown, unknown, unknown, unknown, unknown>` (also what `isTransition` narrows to, `transitionRecorded.ts:89`) and `Transition<never, never, unknown, unknown>` (`toolingDefinitions.ts:91`) accept **no** transition made by `Transition.make`, with or without supplied values, nor a machine's arm (probe 1, A1 to A4, M1). Four internal files fall back to `Transition<any, any, any, any>` (`compileJsPipeline.ts:26`, `compileLower.ts:406`, `hostBatch.ts:287`, `hostJs.ts:64`) and six cast an arm to `Transition<unknown, …>` (`graph.ts:90,106`, `historyCodec.ts:179`, `historySchema.ts:235`, `historyVerify.ts:313`, `historyWitness.ts:422`). The casts are this design's missing alias and funnel showing through.

### 1.2 The candidates

- **`any` (`CollectionOp<any, any>`, `Migration<any, any, any>`, `Relation<any, any>`).** Rejected: plan rule 16 forbids `any` in emitted declarations, and the traps (`traps-types.md`, "`any` is not a variance fix") say why: it removes the check rather than giving the variance. `Migration.chain` shows the cost live: its `any` rest overload admits chains its typed overloads refuse, which then throw (D11, §3.2).
- **`unknown` or `never` in place of the parameters (`Transition<unknown, …>`).** Rejected by measurement: with invariant parameters neither extreme accepts anything (probe 1, A1 to A4).
- **A defaulted generic (`Transition<State, Input, Emit>`).** This is the defect class itself: the default is a choice the consumer did not make, and it moves when the generic gains a parameter.
- **A. Each parameter at its extreme, field by field (`{ [K in keyof Hi]: Hi[K] | Lo[K] }` over the all-`unknown` and all-`never` instances).** Works for `Transition` today (probe 2, A-plain to A-other), but fails for `Migration`, whose `transform` holds one parameter at `in` and another at `out` in a single field (probe 3, G-extremes). An idea that works for some generics is not the idea.
- **B. Polarity split** (`interface TransitionOf<in SIn, out SOut, …>`, `interface Transition<S, …> extends TransitionOf<S, S, …>`). It works (probe 2, B-top, B-over-right and its negative). Its real gain, compiler-checked polarity at every field, is had without splitting anything by annotating every parameter `in`, `out` or `in out`, as Effect does; that part is adopted. Its other gain, exact partial tops, comes from the accessor-and-constraint form (§1.3, review probe 3, J1). The split itself is not adopted: errors print `Transition<…>` (only `Top` would print doubled, so the note's earlier cost claim was overstated), but a second shape for ten interfaces buys nothing the annotations and accessors do not.
- **C. A per-entry generic** (rescanReport's option (b)). See §2.7: it answers a question that consumer does not ask.
- **D. A field-wise top, read through the field that happens to carry each parameter.** The first draft of this note. Its consumer form is kept. Two of its parts are replaced: accessors that read "whichever field carries the parameter" (`InputOf` reads the guard's environment, `SuppliedOf` an optional phantom) are the next drift after `Supplied` and `Relation`'s second end, and a structural `Top` admits a lookalike that the runtime's prototype check refuses.
- **E. D with Effect's declared variance and a branded variance record (chosen).** §0's idea. `Top` is still field-wise for the fields bodies and runtime readers read (so a field that mixes polarities, like `Migration.transform`, is simply `Expr<never, unknown>`, probe 5, G-top), plus the record at its top. Its correctness is checked for every instantiation by one generic function in the table:

  ```ts
  export const transitionIsTop = <S, I, E, Sup, R>(t: Transition<S, I, E, Sup, R>): Transition.Top => t
  ```

  This compiles (probe 5, U-T and U-G; review probe 6, V1 over the record), and a `Top` that states a field narrower than every instance's fails it (probe 5, U-planted). That line checks that `Top` is wide enough. The brand closes the "too wide" side against lookalikes, and one negative row per family (a neighbouring generic refused) covers the rest. A field added to the generic and absent from `Top` breaks nothing (extra fields are assignable); it is added to `Top` when a body or runtime reader needs to read it through `Top`.

### 1.3 How a consumer reads what it relates

A consumer that relates parts of one value (a transition and its input) takes `X extends T.Top` and states the relation through accessors in later parameters, with `NoInfer` so the value is the only source (probe 2 and 5; review probe 1, I1 to I4 with the constructor inline: the literal input stays a literal union, a selector callback infers its key, and a wrong literal's error lands on the literal). A consumer that relates two values states the second's constraint from the first's accessor, which is the trap's own fix ("constrain the type parameter instead"), so the error lands on the second argument (review probe 3, J1 and J1-neg):

```ts
join<R extends Relation.Top, F extends Kept.FoldSpecTop & Kept.FoldOver<Relation.FromOf<R>>>(relation: R, fold?: F)
```

`Kept.pipe` already holds the two-value case by its overloads (probe 6, R6-c).

### 1.4 Accessors do not distribute, and read from a place of the right variance

With today's `InputOf` (`machineTypes.ts:20`, a naked conditional), `X extends Top` opens a hole that the spelled forms do not have: `toUpdate('accts', flag ? Plain : Status, { s: 'open' })` compiles, because `InputOf<Plain | Status>` is the union of the two inputs, so Status's input is accepted for a value that may be Plain, whose input check then refuses it at runtime (review probe 1, I5; the fully threaded generic refuses the same call, `zz-dr3-1(130,17)`). A value the type admits and the runtime refuses is the worst kind of defect (`traps-types.md`).

Every accessor is therefore written non-distributively (`[X] extends [ … infer P … ]`) and reads its parameter from a record entry whose variance matches the question the consumer asks:

| Accessor | Record entry | Over `A \| B` | Why |
| --- | --- | --- | --- |
| `InputOf`, `SuppliedOf` (and `Migration.FromOf`, `Fn.ParamsOf`, `Kept.InOf`) | `Types.Contravariant<P>` | `PA & PB` | the consumer supplies this value, so it must fit every member |
| `EmitOf`, `InputServicesOf` (and `Relation.ToOf`, `Migration.ToOf`, `Fn.ReturnOf`, `Kept.OutOf`) | `Types.Covariant<P>` | `PA \| PB` | the consumer receives this value from whichever member ran |
| `StateOf` | `Types.Invariant<S>` | `S` when the members agree; otherwise `never`, so the consumer refuses the call | the consumer both passes the state and receives it |

The record's entry need not repeat the parameter's whole variance: `Input` is `in out` on the interface (it sits in `inputSchema`, an `out` place, and in the guard, an `in` place, probe 1), and its record entry is the contravariant place its accessor reads. The annotation is what the compiler checks; the record is where accessors read. Measured on today's guard (review probe 2, U1): `InputOfND<Plain | Status>` is `{ by: number } & { s: 'open' | 'shut' }`, the union call is an error, the single call passes; and on a model of the record (review probe 6, V4) the same. `StateOf` over two members that disagree is not yet probed: its union row (§3.1) pins the answer `never`.

**Each family's table gets a union row** (a conditional of two constructors' outputs passed to a consumer that relates parts): it is the one crossing that §3.1's "constructors plus consumers, not their product" factoring does not cover.

### 1.5 A body behind `X extends Top`: the `parts` funnel

Behind `X extends Top` a body cannot call a reader typed by the threaded generic: `evalLike(t, input)` with `evalLike: <S, I, E, Sup, R>(t: Transition<S, I, E, Sup, R>, input: I) => void` is an error, and `InputOf<Top>` is `never` inside the body, so nothing can be read from the bound alone (review probe 2, B2, B3). And `src` spells `Transition<` 182 times in 90 files (checked again for this revision; `Migration` 70, `Machine<` 72, `Fn<` 64, Kept specs 67, `Relation<` 33, `Policy<` 18): most are the internal readers the published consumers call (`abstract/check.ts:51`, `abstract/replay.ts:179`, `bundle.ts:196`, `can.ts:49`, `change.ts:181`, `compileStep.ts:149`, `graph/resume.ts:240`, …). Without an answer, every published door would need a cast (rule 43 names that a guard reporting a design problem) or every internal reader would be rewritten to `Top` and `unknown` values, losing the internal typing that catches mistakes today.

**One typed funnel per generic**, exported beside its constructors:

```ts
/** The value, typed as the generic its accessors read. An identity: `X` is read back, not changed. */
export const parts: <X extends Top>(t: X) => Transition<StateOf<X>, InputOf<X>, EmitOf<X>, SuppliedOf<X>, InputServicesOf<X>>
```

It is an identity whose implementation holds the generic's one cast, with its reason in a comment. The cast is sound exactly when the round-trip is exact, and the table proves that per constructor: every constructor row asserts `expectTypeOf<Transition.Parts<typeof made>>().toEqualTypeOf<typeof made>()`. Measured (review probe 5): exact for `make`, `make` with `supplied` and `make` with `emits` (P2-plain, P2-timed, P2-emits), and a machine's arm matches its transition (P2-arm); a body calls a threaded reader with no cast and returns `StateOf<X>` (P1).

**How bodies use it.**

- A published door takes `X extends Top`, calls `T.parts(x)` once at its top, and passes the result to the internal readers, which keep their threaded signatures with every parameter written out (no default). It returns accessor types (`StateOf<X>`), which `parts` makes the readers produce.
- A body that only relays to another published door passes `x` itself, with no funnel (review probe 2, B1).
- Internal readers are not changed by phase 1. The census's spelling check runs over their signatures warn-only (§3.4), so a defaulted spelling there is listed and shrinks; only published parameters fail.
- `parts` is the only cast a family has. A second cast of a `Top` value anywhere in `src` is a census finding, and the six arm casts and four `Transition<any, …>` fallbacks of §1.1 become `parts` calls or `Top` (step 4).

The funnel keeps the step sizes of §4: the published signatures change, the ~500 internal spellings do not.

## 2. The aliases, generic by generic

**Searches.** (1) A census prototype over the TypeScript 6 program of every published entry (the same program `scripts/metakit-inventory.mjs` builds), walking each exported function's parameters and type-parameter constraints for references to a generic declared in `src` (appendix, `consumer-census.mjs`; 5 seconds; rerun by the review in 6 s with the same counts). It misses 50 callable exports (§3.4), so its counts below are a floor. (2) `grep -rn -E "\b[a-zA-Z_]+\??: (Transition\.)?Transition<"` and the same for `Relation`, `RelationSource`, `Fn`, `Operation`, `AnyOperation`, `Machine`, `CollectionOp`, `FilterOp`, `FallbackOp`, `JoinOp`, `FoldSpec`, `KeptPipeline`, `Pipeline`, `Policy`, `TransitionContract`, `Language`, `Migration` in `src`. (3) `extends (Transition\.)?Transition<`. (4) Every generic argument `any` in `src` (`[A-Z]\w*<(any|…, any)`): 132 sites in 40 files, `journalVisibleKept.ts` (14), `prove/facts.ts` (12) and `prove/direction.ts` (9) first. (5) Downstream packages spelling MetaKit generics: 31 sites in 19 files (`bundle`, `remote/maintained`, `surface`, `sync`, `entity`, `form`, `agent`, `ssr`, `examples/metakit`). (6) For this revision: `grep -rnE "\bTransition<"` in `src` without `transitionShape.ts`, 182 lines (§1.5).

The census's counts of published consumers, and of those spelling the generic with a default, `any` or an extreme:

| Generic | Published consumers | Spelled with a default, `any` or an extreme |
| --- | --- | --- |
| `Transition` | 31 (+3 behind property-access re-exports, §3.4) | 26: two with three arguments (`Sql.toUpdate`, `Drizzle.toUpdate`: `Supplied` defaulted, which rejects real transitions, #871), 22 with four (`InputServices` defaulted: harmless today, since it is covariant and its default is its top, and the defect the day a sixth parameter lands), two with `any` (`History.verifyContract`, `Prove.implements`); plus `compile/stored#transition` (`compileStoredLower.ts:147`, four arguments), unseen by the prototype |
| `Machine` | 27 | 1 (`Machine.startsOf`) |
| `Fn` | 16 | 0 (all infer `P` and `R` from the value) |
| `Migration` | 13 | 1 (`Migration.chain`, `any`: a live defect, D11) |
| `Relation`, `RelationSource` | 7, 4 | 0 (but `Relation`'s `From = unknown` default is the trap that made `Kept.join`) |
| `Policy` | 7 | 1 (`Interpreter.allow`) |
| `Language` | 8 | 3 (`Language.describe`, `LanguageSql.sql`, `Conformance.lawObligations`) |
| `MachineMigration`, `ReversibleMigration` | 6, 4 | 1 (`Journal.replayAcross`; and `journalMigrate.ts:106` spells `MachineMigration<any, any, any>` internally) |
| `TransitionContract` | 3 | 2 (`any`) |
| Kept: `FoldSpec`, `CollectionOp`, `JoinOp`, `KeptPipeline` | 7, 5, 4, 3 | 4 (`group`, `join`, `pipeFold` with `unknown`; `rescanReport` with `any`) |
| `Expr`, `ExprInput`, `Path` | 62, 109, 15 | 23, 15, 6 with `never`/`unknown` (correct tops today, by `Expr`'s annotations, but spelled, see §2.10) |

**What every family gets** (so the sections below say only what differs): variance annotations on every parameter; a variance record under `<Family>TypeId: unique symbol`, set by every constructor on its prototype; `Top` (field-wise, record at `{ readonly [K in keyof V]: (_: never) => unknown }`); non-distributive accessors reading the record per §1.4; `parts` and its `Parts<X>` type; an `is<Family>` guard that narrows to `Top` (§2.1, "Guard"); and a constructor row per constructor, the universal `…IsTop` line, the round-trip assertion, a union row and a neighbour negative in its table.

### 2.1 `Transition` (and a machine's arm)

```ts
export declare const TransitionTypeId: unique symbol
export interface Variance<S, I, E, Sup, R> {
  readonly _S: Types.Invariant<S>
  readonly _I: Types.Contravariant<I>
  readonly _E: Types.Covariant<E>
  readonly _Sup: Types.Contravariant<Sup>
  readonly _R: Types.Covariant<R>
}
export interface Transition<in out State, in out Input, out Emit = never, in out Supplied = NoSupplied, out InputServices = unknown>
  extends Pipeable.Pipeable {
  readonly [TransitionTypeId]: Variance<State, Input, Emit, Supplied, InputServices>
  // … today's fields
}
/** Any transition. Take `X extends Transition.Top`, read its parts with the accessors, and reach typed readers through `parts`. */
export interface Top extends Pipeable.Pipeable {
  readonly [TransitionTypeId]: { readonly [K in keyof Variance<never, never, never, never, never>]: (_: never) => unknown }
  readonly _tag: 'Transition'
  readonly stateSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly inputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly suppliedSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly carried: ReadonlyArray<Owner>
  readonly accepts: Accepts
  readonly keeps: Keeps
  readonly when: Expr.Expr<never, boolean | null>
  readonly writes: ReadonlyArray<TransitionWrite.Top>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<Expr.Expr<never, boolean | null>>
}
export type StateOf<X>; InputOf<X>; EmitOf<X>; SuppliedOf<X>; InputServicesOf<X>; Parts<X>
export const parts: <X extends Top>(t: X) => Parts<X>
export const isTransition: (u: unknown) => u is Top
```

The defaults of `Emit`, `Supplied` and `InputServices` stay: they serve whoever writes a `Transition` by hand inside `src`, and the census refuses a defaulted spelling in any published parameter. The `_emit` and `_supplied` phantoms are replaced by the record; whether they are deleted or kept as fields of `Top` is decided when step 4 reads their runtime readers.

*Accepts* `Transition.make` with and without supplied values, a `Machine.make` arm (`Transition & { name }`), and a transition over another state; *rejects* a `Relation` (probe 5, T-plain, T-timed, T-arm; probe 2, A-other and the negative) and a structural lookalike without the brand (review probe 6, V2). Its write field is `TransitionWrite.Top`, the write's own field-wise top (a write's value is `in` in every parameter today: `TransitionWrite<never, never, unknown, never>` covers every write, probe 5).

*The accessors* move to `Transition`: `InputOf`, `SuppliedOf`, `InputServicesOf` and `TransitionEmit` live in `machineTypes.ts` and are exported from `@doeixd/metakit/machine`; `TransitionEmit` becomes `EmitOf`. They read the record, so none reads a declared optional property of an interface (the trap "`infer` reads an optional property's declared type"). `InputServicesOf` today matches `Schema.Codec<any, any, infer R, any>` (`machineTypes.ts:30`), which puts `any` into emitted declarations (rule 16); every parameter of `Codec` is `out`, so `Codec<unknown, unknown, infer R, unknown>` is the same test, and the record-reading form has neither. The census's "no `any` in a published parameter" check extends to exported type aliases (§3.4), which catches the next such accessor.

*Guard.* `isTransition` narrows to `Transition<unknown, unknown, unknown, unknown, unknown>` today (`transitionRecorded.ts:89`), which probe 1 (A3) shows no real transition fits, so a value it narrows can be passed to nothing that infers its parts. It narrows to `Top`, and its output gets a constructor row. The same holds for every `is*` guard of a consumed generic (`isExpr` already returns `Expr<never, unknown>`, `ops/core.ts:98`); the census lists them by their return type.

*A machine's arm.* `machineTypes.ts:13` exports a second "any transition", `AnyTransition<State>` (consumed by `Machine.make`, `attach`, `compose`): `when` and `writes` at `State`, the rest erased. It becomes `Transition.Over<State>`: `Top` with the guard and the writes' environment at `State` and **no** `stateSchema` at `State`, the one refinement of `Top` that `Transition` exports. It keeps today's meaning, contravariant in `State` (§1.1, last row): an arm that reads fewer fields than the machine's state has is admitted, which is read-safe. Pinning `State` both ways through `stateSchema` would refuse that case to cover a gap that belongs to the runtime.

That gap is a live soundness defect, found by the review and filed as **#873** (being fixed now in its own lane): an arm over a *wider* state (`a: Int`) under a machine over a narrower one (`a: Literal(1)`) is admitted by the type, which is right, but `Machine.update` then writes `a := 5` and returns `{"id":"x","a":5}`, outside the machine's own Schema (review probe 4). The cause is `withStateSchema` (`machineTypes.ts:250-254`, called from `makeOver`, `machineMake.ts:967`): it rebinds an arm to the machine's Schema only when the arm carries none. The fix keeps the machine's Schema as a carried `Owner` (`transitionShape.ts:142`, the field `carried` at `:216`) whenever the arm brings its own, so the write is `Refused`. It is row D12 (§3.2), and its type rows go into the machine table.

*Behaviour this fixes* (#871). `Sql.toUpdate` refuses a transition with supplied values (probe 1, C2): with `X extends Top`, it gains `supplied` in its options, required when `SuppliedOf<X>` has keys, by the `SuppliedArgs` rule `Transition.run` already uses (`transitionRun.ts:17`); `sqlStatements.ts`'s lowering then reads it where it passes `supplied: {}` today. `Drizzle.toUpdate` takes `input: Input`, not `NoInfer<Input>` (`drizzle.ts:443-445`), so `Drizzle.toUpdate(Status, { s: 'open' }, table)` with `s` a literal union **rejects a valid input** (probe 1, C3). Both are fixed now, ahead of this design, in the threaded form (§4, step 0).

### 2.2 `Relation` and `RelationSource`

`Relation<out To, out From>` annotated, the `From = unknown` default removed, a record of two `Covariant` entries, and `Top = Relation<unknown, unknown>` (both parameters are `out`, so the generic at its extremes is its top, as `Expr`'s is: probe 3, R-unknown; the reverse direction is an error, R-out and its negative). `RelationSource<To, From, EL>`'s `Top` is the union of the three members' tops. Accessors `ToOf<R>`, `FromOf<R>`. *Why not a defaulted generic:* the default is the `Kept.join` defect (`Relation<Child>` read `Child` as `To`).

### 2.3 `Operation`

`AnyOperation` is already a field-wise top (`operationDefine.ts:52`), accepts `Operation.define` and `.derived`, and rejects an `Fn` (probe 3). It is renamed `Operation.Top` (one name per idea) and given the record, `IdOf`, `ArgsOf`, `ResultOf` accessors and `parts`; `PieceArgs` (the triage row) reads `ArgsOf`. `Operation` itself is a type alias of a call signature intersected with a descriptor, so it cannot carry variance annotations; its record entries carry the polarity instead (args `Contravariant`, result `Covariant`).

### 2.4 `Fn`

Invariant in both parameters, even `R` (probe 3, F-R-out). `Fn.Top` is the field-wise view `Artifact.FnDefinition` already is (`definitionHash.ts:34`; accepts a built `Fn`, rejects a `Transition`, probe 5, F-view), extended with the record, `_tag: 'Fn'` and the callable signature at `(args: never) => Expr.Expr<never, unknown>`. `Artifact.FnDefinition` becomes an alias of it, not a second shape. Accessors `ParamsOf`, `ReturnOf`. `R` is annotated `in out`: `ensuresClauses: Expr<EnsuresEnv<P, R>, …>` holds `R` at `in` legitimately (a postcondition reads the result), so `out R` would be refused (TS2636). That an `Fn` returning `1` is no `Fn` returning `number` is its own row, not phase 1 (Q6).

### 2.5 `Migration`, `MachineMigration`, `ReversibleMigration`

All parameters invariant; `Migration<unknown, unknown, unknown>` and candidate A both refuse a real migration (probe 3, G-unknown, G-extremes). `Migration.Top` is field-wise (`transform: Expr<never, unknown>`), accepted by every instance (probe 5, G-top, U-G). Same for the other two.

*`Migration.chain` is a live defect, D11 (#874).* Its declared rest overload `(...steps: ReadonlyArray<Migration<any, any, any>>)` (`migrationMake.ts:394`) catches every call its typed overloads 1 to 4 refuse, so `Migration.chain(m12, m34)`, whose hops do not meet (`{ v: 2 }` then `{ v: 3 }`), compiles (review probe 3, M1) and throws at definition time ("step 0 toSchema does not match step 1 fromSchema", `:407`). A chained tuple replaces both the four overloads and the rest overload: each element constrained by its own position (`Migration<Prev[K]'s To, …>`), never by an intersection laid over the whole parameter (the trap "A type check intersected onto a parameter can fail open"), so the error lands on the bad hop. Its row is negative first, with the offending hop on a line of its own. It is fixed now, ahead of this design (§4, step 0). `journalMigrate.ts:106`'s `MachineMigration<any, any, any>` takes `MachineMigration.Top` in step 5. `Kept.pipe` has no exposed fallback (its rest signature is the implementation, `keptMake.ts:356`), so it does not have this hole.

### 2.6 `Machine`

`Machine.Top`: `Artifact.MachineDefinition` already accepts a built machine (probe 5, M-view); it becomes `Machine.Top` with the record, `_tag` and `transitions: { readonly [tag: string]: Transition.Top }`, and `MachineDefinition` an alias. Accessors `StateOf` (exists), `ArmsOf`, `MessageOf` (exists). 27 consumers, all inferring `State` and `Transitions`; one (`startsOf`) spells an extreme.

### 2.7 Kept: `CollectionOp`, `JoinOp`, `FoldSpec`, `KeptPipeline`, and `rescanReport`

Field-wise tops, one per operator, joined: `Kept.CollectionOpTop = FilterOp.Top | MapOp.Top | SortOp.Top | GroupOp.Top | DistinctOp.Top | FallbackOp.Top`, with `JoinOpTop`, `FoldSpecTop`, `PipelineTop`. Each operator's top states its record at the mapped top, its terms at `RowTerm<never, unknown>` and `FallbackOp`'s functions at `(row: never) => unknown`. All three operator kinds probed are accepted and a fold is rejected (probe 5, K-filter, K-map, K-fallback and the negative). Each spec gets its record and brand; its `_in` and `_out` phantoms are replaced by record entries (`InOf`, `OutOf`), which keeps the `_out` that `Kept.pipe`'s overloads infer `B` from as a covariant entry. A filter stays invariant in its row (it yields the rows it reads).

*The brand settles Q7.* A spec without the constructor's brand is not a spec, so the incoherent hand-built `FallbackOp` of probe 4 (K-hole: a `keyOf` reading one row type, a `compute` yielding another) can no longer be written as a bare literal. Coherence stays with the constructors (`Kept.fallback` pairs `keyOf` and `compute` by one `Out`); the brand is what makes "only constructors make them" true.

*`rescanReport`: the top, not a per-entry generic.* The decision of 2026-12-18 asked the review to weigh option (b), a per-entry generic checking each entry's spec against its own rows. The evidence is against it, and the review agreed:

- `rescanReport` relates no two types. It reads each entry's `kind`, `_tag` and `fold` (`keptClassify.ts:112-145`, `:167-195`); no row type of one entry is compared with anything.
- What `any` admits beyond the top is nothing a user builds: a relation, a fold under `operator`, or a filter whose predicate is not a term are already errors under `any` (probe 6, R6-a, R6-b; `kept-dogfood-fixes.test-d.ts`'s two kind negatives). The one thing both admit is the hand-built incoherent literal (probe 4, K-hole), which a per-entry form admits too (K2-hole), and which the brand now refuses.
- The negative test phase 0 named, "a spec of the wrong row type", therefore belongs where two specs meet: `Kept.pipe` (held, probe 6, R6-c), `Kept.join` (held, `kept-dogfood-fixes.test-d.ts`), `Kept.group` and `Kept.pipeFold` (rows of the table, §3.2). `rescanReport`'s own rows are a positive heterogeneous list, the kind and non-spec negatives, and an unbranded literal negative.

So `rescanReport(entries: ReadonlyArray<{ name; kind: 'fold'; spec: FoldSpecTop } | { name; kind: 'operator'; spec: CollectionOpTop | JoinOpTop }>)`, no `any` in the declaration (rule 16), and the same tops replace `CollectionOp<any, any>` in `keptHash.ts`, `keptKeyOrder.ts`, `toolingAnalysis.ts`, `toolingManifest.ts` and `toolingRelationKinds.ts`.

### 2.8 `Policy`, `TransitionContract`, `Language`

Same rule; each gets the record, a field-wise `Top`, accessors (`Policy.RowOf`, `PrincipalOf`, `RulesOf`; `TransitionContract.Top` sharing `Transition.Top`'s fields where they coincide; `Language.Top`) and `parts`. `toolingDefinitions.ts:89-106` (`Transition<never, never, unknown, unknown>`, `TransitionContract<never, never, unknown, unknown, unknown, boolean>`, `Migration<unknown, unknown, unknown>`, `Relation<any, any>`) takes the tops, which removes the three `as unknown as` casts its `Definition.*` constructors make to fit those spellings (`toolingDefinitions.ts:171`, `:181`, `:225`).

### 2.9 What is not a consumed generic

The census also lists type-level helpers that functions take (`TransitionEnv`, `PathAccessor`, `ProveOptions`, `EnvOf`, `StateOf`, `RowDelta`, …). They are not values a constructor makes, so they get no `Top`. A consumed generic is one that declares a variance record (§3.4); helpers declare none and drop out by that rule rather than by a list.

### 2.10 `Expr` and `Path`

Already annotated. `Expr.Top` is the parameterless `Expr<never, unknown>` (so "`Top` has no parameters" holds in every family), and `Expr<never, A>` stays spelled where a result type is meant: that spelling is a deliberate partial top, which the census admits for an annotated generic whose arguments sit at the extremes of their declared polarity. `Path.Top` likewise. Both stop the 23 bare `Expr<never, unknown>` spellings in which a reader cannot tell a deliberate top from a mistake (the tooling entries' `Transition<never, never, unknown, unknown>` was one). Mechanical; last in the order.

## 3. The type composition table

### 3.1 Its shape

One file per generic family, `test/type-composition-<family>.test-d.ts` (transition, relation, operation, fn, migration, machine, kept, policy), each with five parts. Every row is written as a user writes: the constructor called inline in the consumer's argument with literal Schemas, an inline literal input, no annotation, no cast, under the package's `tsconfig` (so `exactOptionalPropertyTypes: true`).

1. **Constructor rows.** Each constructor's output, inline, is assigned to `Top`; each accessor applied to it is compared with the exact expected type (`expectTypeOf<Transition.InputOf<typeof …>>().toEqualTypeOf<…>()`); and the funnel's round-trip is exact (`expectTypeOf<Transition.Parts<typeof made>>().toEqualTypeOf<typeof made>()`, §1.5). Constructors of `Transition`: `make` (with and without `supplied`, with `emits`), `lift`, `opaque`, `lazy`, `contract(...).implement`, a `Machine.make` arm, a `Machine.each` arm, a `Machine.states` arm, and the output of `isTransition` (a guard is a constructor of the view, §2.1). Plus the universal line `transitionIsTop` (§1.2).
2. **Consumer rows.** Each consumer called with an inline `make` and an inline literal input; for each consumer that relates parts, a negative neighbour with one defect (`@ts-expect-error` above it), so an error that lands elsewhere is a failing row (`traps-types.md`, "probe each rejection alone").
3. **Union rows.** A conditional of two constructors' outputs (`flag ? Plain : Status`) passed to each consumer that relates parts: the member-specific input is an error, an input that fits both members passes (§1.4). One per family, plus one per consumer whose accessor reads an invariant entry (`StateOf`).
4. **Crossing rows**, drawn from `test/support/compositionShapes.ts` by key (rule 44), for the shapes whose crossing is a type: a constructor's output into another API.
5. **Open rows.** A row whose answer is decided but not built is written positive with `// @ts-expect-error OPEN(<shape key>)`. When the fix lands the directive is unused and the row fails until the marker is removed; the census counts `OPEN(` markers, and the count only falls (rule 43).

**The landing rule.** In a negative row the whole offending argument is on one line, and landing is asserted per argument, never per property. tsrs and TypeScript 7.1 report a mismatch on the argument while `tsc` 7.0.2 reports it on the property (`traps-types.md`, "TypeScript 7.1 reports a mismatch on the argument, not the property"), so a directive above a property line inside a multi-line object is used under one checker and unused under the other. Every negative of the review's probes was laid out this way and used under tsrs.

Because every consumer takes `X extends T.Top` (enforced by §3.4), the constructor-by-consumer product factors: a constructor that satisfies `Top`, whose accessors give the right parts and whose `parts` round-trips, is accepted by every consumer that reads through `Top` and the accessors. So the table is constructors plus consumers plus one union row per family, not their product: about 11 constructor rows and 34 consumer rows for `Transition`, not 300. A consumer that reads more than `Top` and the accessors (a refinement like `Transition.Over<S>`) gets a row per constructor that the refinement could reject.

### 3.2 The starting rows

The type defects of the triage table (cause D), which must pass, and the open one:

| Row | Constructor → consumer, inline input | Today | Holds |
| --- | --- | --- | --- |
| D1 | `Transition.make` (supplied, inline) → `Sql.toKeyedUpdate` | passes (`28f84197c`) | accepted; wrong literal input errors on the literal |
| D2 | `Transition.make` (literal-union input) → `Sql.toUpdate(table, t, { status: 'decided' })` | passes | `'decided'` stays literal; `{ status: 'unknown' }` errors on the literal |
| D3 | `Relation.define({ from, to })` → `Kept.join(rel, Kept.sum(Child, …))` | passes | fold over the parent is an error on the fold |
| D4 | every Kept constructor → `Kept.rescanReport([...])` | passes by `any` | passes by the tops; kind, non-spec and unbranded-literal negatives |
| D5 | `Operation.derived` → `OperationSql.lowering(op, { sqlite: (a, b) => … })` | passes | named positional pieces; wrong arity errors |
| D6 | `AggregatesSql.toSql`, `Sql.toWhere` with `{ dialect: 'sqlite' }` → `params` | `toSql` passes (`b6dea55bc`); `toWhere` open in some overloads | `params` is `SqlParam<'sqlite'>[]` in every overload; a composite `Key.by` lookup takes a tuple literal without `Arr.make` |
| D7 | `Policy.make` with several keep rules → `Policy.restrict` | passes (`217c6f8a7`) | restricted rule records typed per rule |
| D8 | `Machine.each(Path.from(Cart).lines, LineMachine)` over `Arr.keyed(Line, Key.by(each => [each.tenant, each.sku]))` | **open**: the Path form is refused with the brand "places a machine over a list declared with Arr.keyed" although the list is (`KeyOfTarget` turns a composite key into `never`, `machineEachInput.ts:31-58`); the Schema form is accepted by the type and refused at definition time (`machineEach.ts:428`; the Path form's runtime refuses too, `:463`) | decided (Q8): built. Each lifted input gains the key's fields (`{ tenant, sku }`), nested under `input` on a name collision as a single key's field is today. Until it lands, both forms are refused by one brand naming the composite key, so the type stops admitting what the runtime refuses: `OPEN(compositeKeyEachByPath)` on the positive row |
| D9 | `Transition.make` (supplied) → `Sql.toUpdate` with `supplied` in its options | **refused** (probe 1, C2), #871 | accepted; a supplied value of the wrong type errors on that argument |
| D10 | `Transition.make` (literal-union input) → `Drizzle.toUpdate(t, { s: 'open' }, table)` | **refused** (probe 1, C3), #871 | accepted; `{ s: 'nope' }` errors on the literal |
| D11 | `Migration.make` twice, hops not meeting → `Migration.chain(m12, m34)` | **admitted by the type, throws at definition time** (review probe 3, M1), #874 | error on the second hop; a chain whose hops meet infers its `From` and `To` |
| D12 | `Transition.make` over a wider state → `Machine.make({ state: Narrow, transitions: { overWide } })`, then a step writing outside `Narrow` | **type admits (right), runtime writes `{ a: 5 }` outside the machine's Schema** (review probes 3 and 4), #873 | type: Q3-b accepted, Q3-a (arm over a narrower state under a wider machine) refused; runtime: the step is `Refused` by the machine's Schema as a carried owner (a Vitest row beside the table) |

D9 to D12 are added under rule 42 before they are fixed, and all four go into the triage table as cause D. D9, D10 and D11 are fixed now in the threaded form (§4, step 0); D12 is being fixed now in its own lane (#873).

### 3.3 Adding a generic or a consumer

A new public generic that a published function takes needs annotations, a variance record, `Top`, accessors for each parameter a consumer reads, `parts`, a guard narrowing to `Top` if it has one, a constructor row per constructor, the universal `…IsTop` line, the round-trip, a union row, and a consumer row per consumer. A new consumer needs its consumer row. A new type parameter on a generic needs an annotation, a record entry and an accessor if a consumer reads it, and nothing else: that is the point. The census (§3.4) fails until each is there, naming what is missing.

### 3.4 The census: how a consumer with no alias is detected

A Vitest test, `test/type-composition-census.test.ts`, builds the TypeScript 6 program of every published entry (`scripts/metakit-inventory.mjs` already builds the same program for the inventory, and phase 7's generated signatures will read it too, so the census extends that script's module rather than starting a second walker). It reads **syntax and symbols** for its checks, which are deterministic across TypeScript 6, tsrs and `tsc` 7.0.2; TypeScript 7 has no compiler API to use instead.

**It walks the checker's signatures, not the syntax.** The prototype read only function declarations and arrow-function initializers, and missed 50 callable exports (rerun by the review): property-access re-exports (`@doeixd/metakit/sql/stored#toUpdate`, `compile/stored#transition`, `compile/stored#machine`, `compile/stored#machineClient`, `sql/stored#toWhere`, …), functions made by a call (`relation#any`, `opt#map`, `arr#keep`, `rec#merge`, …) and destructured bindings (`node#Call`, `node#Path`, …). Three of them are `Transition` consumers; `compileStoredLower.ts:147` spells `Transition<State, Input, Emit, Supplied>` behind `compile/stored#transition`. The census takes `checker.getSignaturesOfType(type, SignatureKind.Call)` of every exported value and reads each `signature.getDeclaration()`'s type nodes, which follows `stored.toUpdate` and `makeOp(...)` products to their declarations. It follows a referenced interface or alias declared in `src` one level into its members, so an options interface whose field spells `Transition<…>` is seen. It walks exported interfaces' methods as well as functions, since a builder's method is a consumer (`History.author(...).send(arm, …)`).

It checks:

1. **Registry.** A generic is *consumed* when it declares a variance record (the `[…TypeId]` member). A new generic declares itself, so no "returned by one, taken by another" inference is needed. A generic declared in `src` that a published parameter references and that declares no record fails: "`Policy` is taken by `Interpreter.allow`, `Policy.compose`, … and declares no variance record".
2. **Spelling.** In a published parameter or constraint, a reference to a consumed generic must be its `Top`, one of its declared refinements (`Transition.Over`), an accessor, `Parts<X>`, or, for an annotated generic, its arguments at the extremes of their declared polarity (`Expr<never, A>`). Fails naming the consumer, the parameter and the defaulted or extreme argument: "`Sql.toUpdate`'s `transition` spells `Transition<State, Input, Emit>` (defaults `Supplied`, `InputServices`)". The same check over internal signatures in `src` warns and lists, and its count only falls. A cast of a `Top`-typed value outside a family's `parts` is listed the same way.
3. **No `any`.** `any` in a published parameter, constraint or exported type alias fails (rule 16; `InputServicesOf` was one).
4. **Coverage.** The table's rows are written as `row(Sql.toUpdate, () => …)` and `made(Transition.make, () => …)`, typed references (rule 22), which the census reads from the table files' syntax and resolves to the same export symbols: every consumer has a consumer row, every constructor and guard a constructor row, every consumed generic its universal line and a union row. And every `OPEN(` marker names a key of `compositionShapes`.
5. **Its own reach.** A self-test fixture exports a `Top` consumer each of the three ways the prototype missed (a property-access re-export, a function made by a call, a destructured binding), and the census must list all three, so the walker's coverage is itself killable.

**Semantic diagnostics are limited to the universal lines** (plain assignability, no landing). That is enough to kill the "narrow a `Top` field" mutation below. The table's rows themselves are checked by tsrs (the commit gate) and `tsc` (CI's verdict), not by the census's TypeScript 6, so no row can be judged differently by the census and the gate.

**Mutation.** Plan: "a consumer typed with a defaulted generic fails its row." Vitest does not typecheck, so `pnpm mutate` cannot kill a type mutation today (`soundness-footprints7.mutations.ts` declares such a mutation `survives` for that reason). The census can: it is a Vitest test whose program reads source through a compiler host. `scripts/mutation-plugin.mjs` gains a `typescriptMutation(host)` beside its `workerMutation`, applying the same `FOLDKIT_MUTATION` edits in the host's `readFile`; the census test uses it. Then `test/type-composition.mutations.ts` plants `transition: Transition<State, Input, Emit>` back into `Sql.toUpdate` (the spelling check kills it), narrows a field of `Transition.Top` (the universal line's diagnostic kills it), and removes the fixture's property-access re-export from the walk (the self-test kills it).

## 4. What it breaks, how much, in what order

Every step below alters published declarations and lands with its rows. **Jev** reviews each step's exports split by file: one run per changed source file (`npx jev-pref review --hunks --include <file>`, `--max-hunks` raised for a file with many hunks), and the skill reference `skills/foldkit-plus/references/metakit.md` in a run of its own. Step 4 alone touches ~35 signatures, past one run's limits (about 20k characters and 10 hunks).

**The skill reference** documents the pattern where `Top` first appears, because hover and the generated inventory (rule 41) show `<X extends Transition.Top>(table, transition: X, input: NoInfer<InputOf<X>>)`, which says less than `Transition<State, Input>` until the call is written. One paragraph: `Top` means "any transition; pass the value, and the other arguments are read from it"; the accessors name the parts; a function of the reader's own that takes any transition takes `X extends Transition.Top` and calls `Transition.parts` to reach a typed reader. One snippet shows a user's own function written that way, compiled under the skill's rule (a temporary `*.test-d.ts` in `examples/kitchen-sink`, a deliberate error to prove it is checked, then deleted). Each consumer's doc comment names the parts it reads.

| Step | Changes | Published signatures | Size |
| --- | --- | --- | --- |
| 0 | **Now, ahead of the design**, rows first under rule 42: D9 and D10 (#871: `Sql.toUpdate` threads all five parameters and takes `supplied`; `Drizzle.toUpdate` threads all five and takes `NoInfer` input), D11 (#874: `Migration.chain` as a chained tuple, no `any` overload). Each in the full threaded form, recorded as interim: step 4 or 5 moves it to `X extends Top`. D12 (#873) is in its own lane | 3 | 1 day |
| 1 | The census (checker signatures, one-level descent, self-test), warn-only list checked in; `typescriptMutation`; table skeleton with D1 to D12 | none | 1 day |
| 2 | `Kept`: annotations, records, brands, tops, accessors, `parts`; `rescanReport` and the five internal `any` sites; `group`, `join`, `pipeFold` constraints | ~8 | 1 day |
| 3 | `Relation` annotated, default removed, `Top`, accessors; `Operation.Top` (rename of `AnyOperation`); `Fn.Top` (with `FnDefinition` as its alias) | ~30 | 1 day |
| 4 | `Transition`: annotations, `TransitionTypeId` record on `transitionProto`, `Top`, `Over`, `TransitionWrite.Top`, accessors moved from `machine` and rewritten to read the record (`InputServicesOf` without `any`), `parts`, `isTransition` to `Top`; 34 consumers to `X extends Top` with `parts` at each door; step 0's interim forms moved; `machineTypes.AnyTransition`, `transitionWrites.AnyTransition`, `footprint.AnyTransition` and the four `Transition<any, …>` collapse into `Top` or `Over`; the six arm casts become `parts`; a keyed-row owner place replaces the each patch fold's own child check (#876), so a child's Schema is kept by one mechanism | ~35 | 3 to 4 days; its files (`sqlStatements`, `abstract/*`, `prove/*`, `history*`) are other agents' today, which is why it is fourth |
| 5 | `Machine.Top` (`MachineDefinition` aliased), `Migration`/`MachineMigration`/`ReversibleMigration` tops (and `journalMigrate.ts:106`); `Policy`, `TransitionContract`, `Language` tops; `toolingDefinitions` entries | ~60 | 1 to 2 days, mechanical |
| 6 | `Expr.Top`, `Path.Top` replacing written extremes; census switched from warn to fail for published signatures | ~45 | half a day, mechanical |
| 7 | D8 built: composite keys in `Machine.each` (its own row and lane) | 1 | 1 day |

**Cost.** About 9 to 11 days: the draft's 6 to 8 for the aliases and the census, about one more for the variance records and brands (M3, spread over steps 2 and 4), and a day each for step 0 and step 7, which the draft left inside other steps or unsized. That holds only with the funnel: without it the ~500 internal spellings of §1.5 are on the critical path and the estimate roughly doubles.

**Order, and why.** The live defects first (step 0), with the threaded form they can be fixed in today. Then the census, so each later step is measured by it and none can be declared done by a green typecheck alone. Then the families in the least contended files (Kept, then Relation, Operation, Fn) while `abstract/**`, `prove/**` and `sql*` settle under other agents. Then `Transition`, the largest and most consumed, with the funnel. Then the mechanical families, then `Expr`/`Path` and the census's switch to failing.

**Downstream.** 31 sites in 19 files of other packages and `examples/metakit` spell these generics (search 5); they move with the step that changes their generic, and the root typecheck is run after each step (`traps-types.md`, "A public type in one package is checked only by its consumers' projects"). **Removed names:** `Machine.InputOf`, `Machine.SuppliedOf`, `Machine.InputServicesOf`, `Machine.TransitionEmit` (moved), `Operation.AnyOperation` (renamed), `Relation`'s second-parameter default, `Artifact.FnDefinition` and `Artifact.MachineDefinition` as separate shapes (aliases). **Added names per family:** `<Family>TypeId`, `Top`, the accessors, `Parts`, `parts`. **Changelog:** one entry per step under Unreleased.

## 5. Decisions (the design review's answers, 2026-12-19)

The review answered the note's open questions. Each is decided as below; the evidence is the review's probe unless said otherwise, and each was checked against the source for this revision.

- **Q1. Field-wise top or polarity split.** Decided: the field-wise top's consumer form (`X extends Top` plus accessors), with every parameter annotated `in`, `out` or `in out`, as Effect's `Schema.Bottom` is (`Schema.d.ts:262`); no split, and not `Transition` alone (a second shape for the most-consumed generic). *Evidence:* the two are equal at the call site (review probes 1, 2 and 6: same inference, same landing); B's checked polarity comes from the annotations alone (probe 2, B-annot; probe 4, `FallbackOp3`: TS2636); B's partial tops come from the constraint form (review probe 3, J1). The draft's cost claim against B was overstated: errors print `Transition<…>`, only `Top` would print doubled.
- **Q2. Hand-written or derived tops.** Decided: the record's top is derived by one mapped type, `{ readonly [K in keyof V]: (_: never) => unknown }`, which covers all three markers; the other fields stay hand-written and held by the universal line; no recursive `TopOf<X>`. *Evidence:* review probe 6, V1 (every instance assigns to the derived record top); `Types.Invariant<A> = (_: A) => A`, `Covariant<A> = (_: never) => A`, `Contravariant<A> = (_: A) => void` (`Types.d.ts:605,677,752`), each assignable to `(_: never) => unknown`. A recursive conditional would sit in every constraint and hover.
- **Q3. A machine's arm.** Decided: contravariant, as today. `Transition.Over<S>` has the guard and the writes' environment at `S` and no `stateSchema` at `S`; the runtime keeps the machine's Schema as a carried owner (D12, #873). *Evidence:* the draft's premise was inverted. `AnyTransition<State>` is contravariant (review probe 2: Q3-a refused at `(71,18)`, Q3-b admitted; review probe 3: the same at `Machine.make`, TS2769 for Q3-a), and Q3-b's runtime writes outside the machine's Schema (review probe 4, `{"id":"x","a":5}`), because `withStateSchema` (`machineTypes.ts:250-254`) returns an arm that has its own Schema unchanged.
- **Q4. The name.** Decided: `Top`, and MetaKit's `…Of` accessors; `Expr.Top` is the parameterless `Expr<never, unknown>`. *Evidence:* `Top` matches `Schema.Top`; `Any` would sit beside the values `Relation.any`, `Arr.any`, `Kept.any`, `Expr.any`, differing only by case; the census counts 12 published consumers of `StateOf`, 10 of `EnvOf` and 5 of `RowOf`; Effect's bare form (`Transition.Input<X>`) would collide with field and constructor names.
- **Q5. TypeScript 6 in the census.** Decided: the census reads syntax and symbols only (registry, spelling, no-`any`, coverage, reach, `OPEN(` count); its semantic diagnostics are limited to the universal lines; the rows stay with tsrs and `tsc`. *Evidence:* those reads are deterministic across versions; TypeScript 7 has no compiler API; the prototype builds and walks the program in 6 s (review rerun); the landing rule of §3.1 is what keeps negatives stable between tsrs and `tsc` 7.0.2.
- **Q6. `Fn`'s invariance in its result.** Decided: a row of its own, not phase 1. *Evidence:* two places hold `R` at `in`: `ensuresClauses: Expr<EnsuresEnv<P, R>, …>` (legitimately, a postcondition reads the result) and `returns`' conditional parameter (`fnTypes.ts:321-323`), so `out R` would be refused; viewing an `Fn` returning `1` as returning `number` must keep its `ensures` sound, which is a design question; phase 1's top does not need it.
- **Q7. Hand-built Kept specs.** Decided: brand them, through the variance record; coherence stays with the constructors; the per-entry generic stays rejected. *Evidence:* review probe 6, V2 (an unbranded lookalike is refused); probe 4, K-hole and K2-hole (the incoherent literal is admitted by both `any` and a per-entry form, and only a brand refuses it).
- **Q8. D8.** Decided: build composite keys into `Machine.each` (`CLAUDE.md`, "Scope: build the feature"); until then both forms are refused by one brand naming the composite key. *Evidence:* `machineEachInput.ts` already puts a single key's field beside the child's input and nests under `input` on a name collision; a composite key's fields extend that rule without a new concept; today the Schema form is accepted by the type and refused at definition time (`machineEach.ts:428`), which is worse than refusing both.

## Appendix: probes

Each was a file `packages/metakit/test/zz-p1-<n>.test-d.ts`, checked with `pnpm typecheck:fast packages/metakit`, and deleted. The errors tsrs reported are listed after each; any line not listed compiled, and every `@ts-expect-error` was used.

### Probe 1

```ts
// Probe 1 (item 69 phase 1 design): Transition's variance, the aliases that exist, and the consumers.
import { Schema } from 'effect'
import { Num, Transition } from '@doeixd/metakit'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'

const Acct = Schema.Struct({ id: Schema.String, a: Schema.Int })
const Plain = Transition.make({
  state: Acct,
  input: Schema.Struct({ by: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.a, Num.add(state.a, input.by))],
})
const Timed = Transition.make({
  state: Acct,
  input: Schema.Struct({ by: Schema.Int }),
  supplied: { now: Schema.Int },
  apply: ({ state, supplied }) => [Transition.set(state.a, supplied.now)],
})
const Status = Transition.make({
  state: Acct,
  input: Schema.Struct({ s: Schema.Literals(['open', 'shut']) }),
  apply: () => [],
})

type T<S, I, E = never, Sup = Transition.NoSupplied, R = unknown> = Transition.Transition<
  S,
  I,
  E,
  Sup,
  R
>
declare const take: <X>(x: X) => void

// 1a. The aliases that exist today.
// transitionWrites.AnyTransition (internal) is Transition<never, never, unknown, never>
take<T<never, never, unknown, never>>(Plain) // A1
take<T<never, never, unknown, never>>(Timed) // A2
take<T<unknown, unknown, unknown, unknown, unknown>>(Plain) // A3
take<T<unknown, unknown, unknown, unknown, unknown>>(Timed) // A4

// 1b. Variance of each parameter, measured.
declare const narrowState: T<{ readonly a: 1 }, { readonly by: number }>
declare const wideState: T<{ readonly a: number }, { readonly by: number }>
take<T<{ readonly a: number }, { readonly by: number }>>(narrowState) // V-State-out
take<T<{ readonly a: 1 }, { readonly by: number }>>(wideState) // V-State-in
declare const narrowInput: T<{ readonly a: number }, { readonly by: 1 }>
declare const wideInput: T<{ readonly a: number }, { readonly by: number }>
take<T<{ readonly a: number }, { readonly by: number }>>(narrowInput) // V-Input-out
take<T<{ readonly a: number }, { readonly by: 1 }>>(wideInput) // V-Input-in
declare const narrowEmit: T<{ readonly a: number }, {}, 'x'>
take<T<{ readonly a: number }, {}, string>>(narrowEmit) // V-Emit-out
declare const wideEmit: T<{ readonly a: number }, {}, string>
take<T<{ readonly a: number }, {}, 'x'>>(wideEmit) // V-Emit-in
declare const narrowSup: T<{ readonly a: number }, {}, never, { readonly now: 1 }>
take<T<{ readonly a: number }, {}, never, { readonly now: number }>>(narrowSup) // V-Sup-out
declare const wideSup: T<{ readonly a: number }, {}, never, { readonly now: number }>
take<T<{ readonly a: number }, {}, never, { readonly now: 1 }>>(wideSup) // V-Sup-in
declare const noServ: T<{ readonly a: number }, {}, never, Transition.NoSupplied, never>
take<T<{ readonly a: number }, {}, never, Transition.NoSupplied, unknown>>(noServ) // V-R-out
declare const anyServ: T<{ readonly a: number }, {}, never, Transition.NoSupplied, unknown>
take<T<{ readonly a: number }, {}, never, Transition.NoSupplied, never>>(anyServ) // V-R-in

// 1c. The consumers that spell Transition with defaults.
// Sql.toUpdate: Transition<State, Input, Emit> (Supplied defaulted)
Sql.toUpdate('accts', Plain, { by: 1 }) // C1 ok
Sql.toUpdate('accts', Timed, { by: 1 }) // C2: a supplied transition
// Drizzle.toUpdate: input typed Input, not NoInfer<Input>
declare const table: Parameters<typeof Drizzle.toUpdate>[2]
Drizzle.toUpdate(Status, { s: 'open' }, table) // C3 ok
Drizzle.toUpdate(Status, { s: 'nope' }, table) // C4 must fail: where does the error land?

// 1d. A machine's arm.
const Bank = Machine.make({ state: Acct, transitions: { Plain, Timed, Status } })
take<T<never, never, unknown, never>>(Bank.transitions.Timed) // M1
```

tsrs reported:

```text
zz-p1-1.test-d.ts(37,39): error TS2379: Argument of type 'Transition<{ readonly id: string; readonly a: number; }, { readonly by: number; }, never, EnvOf<NoSupplied>, never>' is not assignable to parameter of type 'T<never, never, unknown
zz-p1-1.test-d.ts(38,39): error TS2379: Argument of type 'Transition<{ readonly id: string; readonly a: number; }, { readonly by: number; }, never, EnvOf<{ now: Int; }>, never>' is not assignable to parameter of type 'T<never, never, unkn
zz-p1-1.test-d.ts(39,54): error TS2379: Argument of type 'Transition<{ readonly id: string; readonly a: number; }, { readonly by: number; }, never, EnvOf<NoSupplied>, never>' is not assignable to parameter of type 'T<unknown, unknown, unk
zz-p1-1.test-d.ts(40,54): error TS2379: Argument of type 'Transition<{ readonly id: string; readonly a: number; }, { readonly by: number; }, never, EnvOf<{ now: Int; }>, never>' is not assignable to parameter of type 'T<unknown, unknown, 
zz-p1-1.test-d.ts(45,58): error TS2379: Argument of type 'T<{ readonly a: 1; }, { readonly by: number; }, never, NoSupplied, unknown>' is not assignable to parameter of type 'T<{ readonly a: number; }, { readonly by: number; }, never, NoS
zz-p1-1.test-d.ts(46,53): error TS2379: Argument of type 'T<{ readonly a: number; }, { readonly by: number; }, never, NoSupplied, unknown>' is not assignable to parameter of type 'T<{ readonly a: 1; }, { readonly by: number; }, never, NoS
zz-p1-1.test-d.ts(49,58): error TS2379: Argument of type 'T<{ readonly a: number; }, { readonly by: 1; }, never, NoSupplied, unknown>' is not assignable to parameter of type 'T<{ readonly a: number; }, { readonly by: number; }, never, NoS
zz-p1-1.test-d.ts(50,53): error TS2379: Argument of type 'T<{ readonly a: number; }, { readonly by: number; }, never, NoSupplied, unknown>' is not assignable to parameter of type 'T<{ readonly a: number; }, { readonly by: 1; }, never, NoS
zz-p1-1.test-d.ts(54,42): error TS2379: Argument of type 'T<{ readonly a: number; }, {}, string, NoSupplied, unknown>' is not assignable to parameter of type 'T<{ readonly a: number; }, {}, "x", NoSupplied, unknown>' (exactOptionalPropert
zz-p1-1.test-d.ts(56,70): error TS2379: Argument of type 'T<{ readonly a: number; }, {}, never, { readonly now: 1; }, unknown>' is not assignable to parameter of type 'T<{ readonly a: number; }, {}, never, { readonly now: number; }, unkno
zz-p1-1.test-d.ts(58,65): error TS2379: Argument of type 'T<{ readonly a: number; }, {}, never, { readonly now: number; }, unknown>' is not assignable to parameter of type 'T<{ readonly a: number; }, {}, never, { readonly now: 1; }, unkno
zz-p1-1.test-d.ts(62,74): error TS2379: Argument of type 'T<{ readonly a: number; }, {}, never, NoSupplied, unknown>' is not assignable to parameter of type 'T<{ readonly a: number; }, {}, never, NoSupplied, never>' (exactOptionalProperty
zz-p1-1.test-d.ts(67,23): error TS2379: Argument of type 'Transition<{ readonly id: string; readonly a: number; }, { readonly by: number; }, never, EnvOf<{ now: Int; }>, never>' is not assignable to parameter of type 'Transition<{ readonl
zz-p1-1.test-d.ts(70,18): error TS2379: Argument of type 'Transition<{ readonly id: string; readonly a: number; }, { readonly s: "open" | "shut"; }, never, EnvOf<NoSupplied>, never>' is not assignable to parameter of type 'Transition<{ re
zz-p1-1.test-d.ts(71,18): error TS2379: Argument of type 'Transition<{ readonly id: string; readonly a: number; }, { readonly s: "open" | "shut"; }, never, EnvOf<NoSupplied>, never>' is not assignable to parameter of type 'Transition<{ re
zz-p1-1.test-d.ts(75,39): error TS2379: Argument of type 'Transition<{ readonly id: string; readonly a: number; }, { readonly by: number; }, never, EnvOf<{ now: Int; }>, never> & { readonly name: "Timed"; }' is not assignable to parameter
```

### Probe 2

```ts
// Probe 2: candidate "any transition" constraints and a consumer generic over the whole transition.
import { Schema } from 'effect'
import { Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'

const Acct = Schema.Struct({ id: Schema.String, a: Schema.Int })
const Plain = Transition.make({
  state: Acct,
  input: Schema.Struct({ by: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.a, Num.add(state.a, input.by))],
})
const Timed = Transition.make({
  state: Acct,
  input: Schema.Struct({ by: Schema.Int }),
  supplied: { now: Schema.Int },
  apply: ({ state, supplied }) => [Transition.set(state.a, supplied.now)],
})
const Status = Transition.make({
  state: Acct,
  input: Schema.Struct({ s: Schema.Literals(['open', 'shut']) }),
  apply: () => [],
})
const Other = Transition.make({
  state: Schema.Struct({ n: Schema.Int }),
  input: Schema.Struct({}),
  apply: () => [],
})
const Bank = Machine.make({ state: Acct, transitions: { Plain, Timed, Status } })
const Rel = Relation.define({
  name: 'r',
  from: Acct,
  to: Acct,
  by: o => o.id,
  key: d => d.id,
})

declare const take: <X>(x: X) => void

// Candidate A: the field-wise union of the two extremes.
type Lo = Transition.Transition<never, never, never, never, never>
type Hi = Transition.Transition<unknown, unknown, unknown, unknown, unknown>
type TopA = { readonly [K in keyof Hi]: Hi[K] | (K extends keyof Lo ? Lo[K] : never) }
take<TopA>(Plain) // A-plain
take<TopA>(Timed) // A-timed
take<TopA>(Bank.transitions.Status) // A-arm
// @ts-expect-error a relation is not a transition
take<TopA>(Rel)

// Candidate B: the polarity-split interface; a minimal model of Transition with the fields whose
// polarity differs (a Schema out, a guard in, a phantom out), each half annotated and checked.
interface Guard<in Env> {
  readonly _env?: (env: Env) => void
}
interface Split<in SIn, out SOut, in IIn, out IOut, out E> {
  readonly _tag: 'T'
  readonly stateSchema: Schema.Codec<SOut>
  readonly inputSchema: Schema.Codec<IOut>
  readonly when: Guard<{ readonly state: SIn; readonly input: IIn }>
  readonly _emit?: () => E
}
interface Whole<S, I, E = never> extends Split<S, S, I, I, E> {}
type SplitTop = Split<never, unknown, never, unknown, unknown>
type SplitOver<S> = Split<S, S, never, unknown, unknown>
declare const w1: Whole<{ readonly a: number }, { readonly by: number }, 'x'>
take<SplitTop>(w1) // B-top
take<SplitOver<{ readonly a: number }>>(w1) // B-over-right
// @ts-expect-error a transition over another state is not over { a: number }
take<SplitOver<{ readonly a: string }>>(w1)
// B-annot: a field added at the wrong polarity is an error at the interface itself.
interface BadSplit<out SOut> {
  // expect TS2636 here: SOut used in a contravariant position under an `out` annotation
  readonly when: Guard<SOut>
}

// Consumer shape: generic over the whole transition, its parts read by accessors.
const toUpdateLike = <X extends TopA>(
  t: X,
  input: NoInfer<Machine.InputOf<X>>,
): [X, Machine.InputOf<X>] => [t, input]
toUpdateLike(Status, { s: 'open' }) // C-ok: literal input stays literal
// @ts-expect-error the literal is outside the input's union, and the error lands here
toUpdateLike(Status, { s: 'nope' })
toUpdateLike(Timed, { by: 1 }) // C-supplied: accepted; the consumer can now ask for supplied
toUpdateLike(Bank.transitions.Timed, { by: 1 }) // C-arm
export const _x = { Other }
export type _BadSplit = BadSplit<number>
// Does the existing InputOf survive candidate A on a transition over another state?
take<TopA>(Other) // A-other
```

tsrs reported:

```text
zz-p1-2.test-d.ts(71,20): error TS2636: Type 'BadSplit<sub-SOut>' is not assignable to type 'BadSplit<super-SOut>' as implied by variance annotation.
```

### Probe 3

```ts
// Probe 3: Relation, Fn, Operation and Migration: variance, and whether a field-wise extreme union is a top.
import { Schema } from 'effect'
import { Num } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import * as Relation from '@doeixd/metakit/relation'

declare const take: <X>(x: X) => void
type Extremes<Lo, Hi> = { readonly [K in keyof Hi]: Hi[K] | (K extends keyof Lo ? Lo[K] : never) }

const Order = Schema.Struct({ id: Schema.Int, dept: Schema.String })
const Dept = Schema.Struct({ id: Schema.String })
const DeptOrders = Relation.define({
  name: 'Order.dept',
  from: Order,
  to: Dept,
  by: o => o.dept,
  key: d => d.id,
})

// Relation<To, From>
take<Relation.Relation<unknown, unknown>>(DeptOrders) // R-unknown
take<Relation.Relation<never, never>>(DeptOrders) // R-never
declare const rNarrow: Relation.Relation<{ readonly id: 'x' }, { readonly dept: 'x' }>
take<Relation.Relation<{ readonly id: string }, { readonly dept: string }>>(rNarrow) // R-out
// @ts-expect-error Relation is not contravariant
take<Relation.Relation<{ readonly id: 'x' }, { readonly dept: 'x' }>>(DeptOrders)

// Fn<P, R>
const addFee = Fn.params({ base: Schema.Int, fee: Schema.Int })
  .returns(Schema.Int)
  .body(p => Num.add(p.base, p.fee))
type FnLo = Fn.Fn<never, never>
type FnHi = Fn.Fn<Fn.ParamSchemas, unknown>
take<FnHi>(addFee) // F-hi
take<Extremes<FnLo, FnHi>>(addFee) // F-extremes (loses the call signature)
declare const fnNarrowR: Fn.Fn<{ readonly base: typeof Schema.Int }, 1>
take<Fn.Fn<{ readonly base: typeof Schema.Int }, number>>(fnNarrowR) // F-R-out

// Operation: AnyOperation is the erased view that exists.
const primitive = Operation.define({
  id: 'probe.p1.prim',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
})
take<Operation.AnyOperation>(primitive) // O-any
const derived = Operation.derived({
  id: 'probe.p1.derived',
  definition: addFee,
  args: p => [p.base, p.fee] as const,
})
take<Operation.AnyOperation>(derived) // O-derived
// @ts-expect-error a Fn is not an operation
take<Operation.AnyOperation>(addFee)

// Migration<From, To, Supplied>
const V1 = Schema.Struct({ n: Schema.Int })
const V2 = Schema.Struct({ n: Schema.Int, m: Schema.Int })
declare const mig: Migration.Migration<typeof V1.Type, typeof V2.Type>
take<Migration.Migration<unknown, unknown, unknown>>(mig) // G-unknown
take<Extremes<Migration.Migration<never, never, never>, Migration.Migration<unknown, unknown, unknown>>>(
  mig,
) // G-extremes
```

tsrs reported:

```text
zz-p1-3.test-d.ts(24,39): error TS2379: Argument of type 'Relation<{ readonly id: string; }, { readonly id: number; readonly dept: string; }>' is not assignable to parameter of type 'Relation<never, never>' (exactOptionalPropertyTypes)
zz-p1-3.test-d.ts(36,12): error TS2345: Argument of type 'Fn<{ base: Int; fee: Int; }, number> & ReturnsDeclared' is not assignable to parameter of type 'FnHi'.
zz-p1-3.test-d.ts(37,28): error TS2345: Argument of type 'Fn<{ base: Int; fee: Int; }, number> & ReturnsDeclared' is not assignable to parameter of type 'Extremes<FnLo, FnHi>'.
zz-p1-3.test-d.ts(39,59): error TS2345: Argument of type 'Fn<{ readonly base: Int; }, 1>' is not assignable to parameter of type 'Fn<{ readonly base: Int; }, number>'.
zz-p1-3.test-d.ts(62,54): error TS2345: Argument of type 'Migration<{ readonly n: number; }, { readonly n: number; readonly m: number; }, NoSupplied>' is not assignable to parameter of type 'Migration<unknown, unknown, unknown>'.
zz-p1-3.test-d.ts(64,3): error TS2345: Argument of type 'Migration<{ readonly n: number; }, { readonly n: number; readonly m: number; }, NoSupplied>' is not assignable to parameter of type 'Extremes<Migration<never, never, never>, Migrati
```

### Probe 4

```ts
// Probe 4: Kept specs. What rescanReport's `any` admits today, Expr's variance, and annotated phantoms.
import { Schema } from 'effect'
import { Eq } from '@doeixd/metakit'
import type { Expr } from '@doeixd/metakit/expr'
import * as Kept from '@doeixd/metakit/kept'

declare const take: <X>(x: X) => void
const Order = Schema.Struct({ id: Schema.Int, status: Schema.String, cents: Schema.Int })
type Order = typeof Order.Type

// 4a. The hole: a fallback whose keyOf reads one row type and whose compute makes another.
Kept.rescanReport([
  {
    name: 'incoherent',
    kind: 'operator',
    spec: {
      _tag: 'Fallback',
      name: 'x',
      reason: 'y',
      keyOf: (row: { readonly sku: string }) => row.sku,
      compute: (rows: ReadonlyArray<Order>) => rows.map(r => r.id),
    },
  },
]) // K-hole: accepted today (no error expected)

// 4b. Expr<Env, A>: env and result polarity.
declare const e1: Expr<{ readonly a: number }, 1>
take<Expr<never, unknown>>(e1) // E-top
take<Expr<{ readonly a: number; readonly b: string }, number>>(e1) // E-env-in, E-out

// 4c. Each Kept op at its two extremes today.
const filterOp = Kept.filter(Order, o => Eq.is(o.status, 'paid'))
const mapOp = Kept.map(Order, o => o.cents)
const fallbackOp = Kept.fallback({
  name: 'custom',
  reason: 'opaque',
  keyOf: (o: Order) => o.id,
  compute: (rows: ReadonlyArray<Order>) => rows,
})
const sumSpec = Kept.sum(Order, o => o.cents)
take<Kept.CollectionOp<never, unknown>>(filterOp) // K-filter-top
take<Kept.CollectionOp<never, unknown>>(mapOp) // K-map-top
take<Kept.CollectionOp<never, unknown>>(fallbackOp) // K-fallback-top
take<Kept.FoldSpec<never, unknown>>(sumSpec) // K-fold-top

// 4d. The same ops with their phantoms annotated: In consumed, Out produced.
interface RowTerm<in Row, out Out> {
  readonly _phantom?: (row: Row) => Out
}
interface FilterOp2<in Row> {
  readonly _tag: 'Filter'
  readonly predicate: RowTerm<Row, boolean | null>
  readonly _in?: (row: Row) => void
}
interface FallbackOp2<in In, out Out> {
  readonly _tag: 'Fallback'
  keyOf(row: Out): unknown // a method: Out's reader stays bivariant, so Out is measured covariant
  readonly compute: (rows: ReadonlyArray<In>) => ReadonlyArray<Out>
}
interface FallbackOp3<in In, out Out> {
  readonly _tag: 'Fallback'
  readonly keyOf: (row: Out) => unknown // a property: expect TS2636 on the annotation
  readonly compute: (rows: ReadonlyArray<In>) => ReadonlyArray<Out>
}
type Op2<In, Out> = (FilterOp2<In> & { readonly _out?: () => Out }) | FallbackOp2<In, Out>
declare const f2: FilterOp2<Order>
declare const fb2: FallbackOp2<Order, Order>
take<Op2<never, unknown>>(f2) // K2-filter-top
take<Op2<never, unknown>>(fb2) // K2-fallback-top
// The incoherent literal against the annotated family, entry by entry with its own rows.
const report2 = <const E extends ReadonlyArray<unknown>>(entries: {
  readonly [K in keyof E]: { readonly name: string; readonly spec: Op2<never, unknown> & E[K] }
}) => entries
report2([{ name: 'ok', spec: fb2 }]) // K2-entry-ok
report2([
  {
    name: 'incoherent',
    spec: {
      _tag: 'Fallback',
      keyOf: (row: { readonly sku: string }) => row.sku,
      compute: (rows: ReadonlyArray<Order>) => rows.map(r => r.id),
    },
  },
]) // K2-hole: does the top alone reject it?
export type _F3 = FallbackOp3<Order, Order>
```

tsrs reported:

```text
zz-p1-4.test-d.ts(41,41): error TS2379: Argument of type 'FilterOp<{ readonly id: number; readonly status: string; readonly cents: number; }>' is not assignable to parameter of type 'CollectionOp<never, unknown>' (exactOptionalPropertyTyp
zz-p1-4.test-d.ts(42,41): error TS2379: Argument of type 'MapOp<{ readonly id: number; readonly status: string; readonly cents: number; }, number>' is not assignable to parameter of type 'CollectionOp<never, unknown>' (exactOptionalProper
zz-p1-4.test-d.ts(43,41): error TS2379: Argument of type 'FallbackOp<{ readonly id: number; readonly status: string; readonly cents: number; }, { readonly id: number; readonly status: string; readonly cents: number; }>' is not assignable 
zz-p1-4.test-d.ts(60,30): error TS2636: Type 'FallbackOp3<In, sub-Out>' is not assignable to type 'FallbackOp3<In, super-Out>' as implied by variance annotation.
```

### Probe 5

```ts
// Probe 5: field-wise tops (each field at its own field type's top), no type parameter, no `any`.
import { Option, Schema } from 'effect'
import type { Pipeable } from 'effect'
import { Eq, Num, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import type { Expr } from '@doeixd/metakit/expr'
import * as Fn from '@doeixd/metakit/fn'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Arr from '@doeixd/metakit/arr'
import * as Key from '@doeixd/metakit/key'
import * as Path from '@doeixd/metakit/path'
import * as Relation from '@doeixd/metakit/relation'

declare const take: <X>(x: X) => void
type Codec = Schema.Codec<unknown, unknown, unknown, unknown>
type W = Transition.Transition<never, never, unknown, never>['writes'][number]

interface TransitionTop extends Pipeable.Pipeable {
  readonly _tag: 'Transition'
  readonly stateSchema: Option.Option<Codec>
  readonly inputSchema: Option.Option<Codec>
  readonly suppliedSchema: Option.Option<Codec>
  readonly when: Expr<never, boolean | null>
  readonly writes: ReadonlyArray<W>
  readonly ensures: Option.Option<Expr<never, boolean | null>>
  readonly _emit?: () => unknown
  readonly _supplied?: () => unknown
}
const Acct = Schema.Struct({ id: Schema.String, a: Schema.Int })
const Plain = Transition.make({
  state: Acct,
  input: Schema.Struct({ by: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.a, Num.add(state.a, input.by))],
})
const Timed = Transition.make({
  state: Acct,
  input: Schema.Struct({ by: Schema.Int }),
  supplied: { now: Schema.Int },
  apply: ({ state, supplied }) => [Transition.set(state.a, supplied.now)],
})
const Bank = Machine.make({ state: Acct, transitions: { Plain, Timed } })
take<TransitionTop>(Plain) // T-plain
take<TransitionTop>(Timed) // T-timed
take<TransitionTop>(Bank.transitions.Timed) // T-arm
const Rel = Relation.define({ name: 'r', from: Acct, to: Acct, by: o => o.id, key: d => d.id })
// @ts-expect-error a relation is not a transition
take<TransitionTop>(Rel)

// Migration: the field mixing an `in` environment and an `out` result (`transform`) has a top too.
interface MigrationTop extends Pipeable.Pipeable {
  readonly _tag: 'Migration'
  readonly fromSchema: Codec
  readonly toSchema: Codec
  readonly suppliedSchema: Option.Option<Codec>
  readonly when: Expr<never, boolean | null>
  readonly transform: Expr<never, unknown>
  readonly ensures: Option.Option<Expr<never, boolean | null>>
}
declare const mig: Migration.Migration<{ readonly n: number }, { readonly m: string }>
take<MigrationTop>(mig) // G-top

// Kept: each op's top, with today's phantoms unchanged.
interface RowTermTop {
  readonly _phantom?: (row: never) => unknown
}
type CollectionOpTop =
  | { readonly _tag: 'Filter'; readonly predicate: RowTermTop; readonly _in?: unknown; readonly _out?: unknown }
  | { readonly _tag: 'Map'; readonly transform: RowTermTop; readonly _in?: unknown; readonly _out?: unknown }
  | {
      readonly _tag: 'Fallback'
      readonly name: string
      readonly reason: string
      readonly keyOf: (row: never) => unknown
      readonly compute: (rows: never) => ReadonlyArray<unknown>
      readonly _in?: unknown
      readonly _out?: unknown
    }
const Order = Schema.Struct({ id: Schema.Int, status: Schema.String, cents: Schema.Int })
type Order = typeof Order.Type
take<CollectionOpTop>(Kept.filter(Order, o => Eq.is(o.status, 'paid'))) // K-filter
take<CollectionOpTop>(Kept.map(Order, o => o.cents)) // K-map
take<CollectionOpTop>(
  Kept.fallback({
    name: 'c',
    reason: 'r',
    keyOf: (o: Order) => o.id,
    compute: (rows: ReadonlyArray<Order>) => rows,
  }),
) // K-fallback
// @ts-expect-error a fold is not an operator
take<CollectionOpTop>(Kept.sum(Order, o => o.cents))

// Fn and Machine: the reader views that exist already.
const addFee = Fn.params({ base: Schema.Int, fee: Schema.Int })
  .returns(Schema.Int)
  .body(p => Num.add(p.base, p.fee))
take<Artifact.FnDefinition>(addFee) // F-view
take<Artifact.MachineDefinition>(Bank) // M-view
// @ts-expect-error a transition is not a function definition
take<Artifact.FnDefinition>(Plain)

// A consumer constrained by the top and reading the parts it relates through accessors.
const toUpdateLike = <X extends TransitionTop>(t: X, input: NoInfer<Machine.InputOf<X>>) => [t, input]
toUpdateLike(Timed, { by: 1 }) // C-ok
// @ts-expect-error the input is read from the transition, and the error lands on the literal
toUpdateLike(Timed, { by: 'x' })

// Machine.each over a composite-keyed Path (the open row).
const Line = Schema.Struct({ tenant: Schema.String, sku: Schema.String, qty: Schema.Int })
const Bump = Transition.make({ state: Line, input: Schema.Struct({ by: Schema.Int }), apply: () => [] })
const LineMachine = Machine.make({ state: Line, transitions: { Bump } })
const Cart = Schema.Struct({ lines: Arr.keyed(Line, Key.by(each => [each.tenant, each.sku])) })
const bySchema = Machine.each(Cart.fields.lines, LineMachine) // E-schema: accepted (per the triage row)
const byPath = Machine.each(Path.from(Cart).lines, LineMachine) // E-path: rejected today
export const _each = { bySchema, byPath }

// The top's drift guard, for every instantiation at once: a generic instance assigns to the top.
export const transitionIsTop = <S, I, E, Sup, R>(t: Transition.Transition<S, I, E, Sup, R>): TransitionTop => t // U-T
export const migrationIsTop = <F, T, Sup>(m: Migration.Migration<F, T, Sup>): MigrationTop => m // U-G
// A field the top states at a type narrower than its own top fails that guard (planted: when at Expr<never, boolean>).
interface NarrowTop extends Omit<TransitionTop, 'when'> {
  readonly when: Expr<never, boolean>
}
// @ts-expect-error U-planted: boolean | null is not boolean, for every S
export const plantedIsTop = <S, I, E, Sup, R>(t: Transition.Transition<S, I, E, Sup, R>): NarrowTop => t
```

tsrs reported:

```text
zz-p1-5.test-d.ts(116,29): error TS2345: Argument of type 'Accessor<{ readonly lines: Keyed<{ readonly tenant: string; readonly sku: string; readonly qty: number; }, string, readonly [SelectedField<"tenant", string>, SelectedField<"sku", 
```

### Probe 6

```ts
// Probe 6: what rescanReport's `any` rejects already, and where a wrong row type is a meaningful negative.
import { Schema } from 'effect'
import { Eq } from '@doeixd/metakit'
import * as Arr from '@doeixd/metakit/arr'
import * as Kept from '@doeixd/metakit/kept'
import * as Path from '@doeixd/metakit/path'
import * as Relation from '@doeixd/metakit/relation'

const Order = Schema.Struct({ id: Schema.Int, status: Schema.String, cents: Schema.Int })
const Dept = Schema.Struct({ id: Schema.String, name: Schema.String })
const Rel = Relation.define({ name: 'r', from: Order, to: Order, by: o => o.id, key: d => d.id })

// @ts-expect-error R6-a: a relation is not an operator, even under `any`
Kept.rescanReport([{ name: 'x', kind: 'operator', spec: Rel }])
// R6-b: a filter whose predicate is not a term
Kept.rescanReport([{ name: 'x', kind: 'operator', spec: { _tag: 'Filter', predicate: { node: 1 } } }])

// The wrong row type where a consumer relates two specs: Kept.pipe's second operator.
const State = Schema.Struct({ orders: Arr.keyed(Order, o => o.status) })
const paid = Kept.filter(Order, o => Eq.is(o.status, 'paid'))
const names = Kept.map(Dept, d => d.name)
// @ts-expect-error R6-c: the second operator reads departments, the first yields orders
Kept.pipe(Path.from(State).orders, paid, names)
```

tsrs reported:

```text
zz-p1-6.test-d.ts(16,88): error TS2322: Type 'number' is not assignable to type 'Node'.
```

### The census prototype

Run from the repository root with `node consumer-census.mjs` (it resolves `typescript-6` from the root). Its counts are those of §2.

```js
// Prototype of the phase 1 consumer census: every published function's parameters and type-parameter
// constraints, every reference in them to a generic MetaKit declares, and how it is spelled.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const repo = process.cwd().replace(/\\/g, '/') + '/'
const require = createRequire(repo + 'package.json')
const ts = require('typescript-6')
const pkg = repo + 'packages/metakit/'
const { name, exports } = JSON.parse(readFileSync(pkg + 'package.json', 'utf8'))
const entries = Object.keys(exports).map(sub => ({
  specifier: name + sub.slice(1),
  file: pkg + exports[sub]['foldkit-plus:source'].replace(/^\.\//, ''),
}))
const config = ts.getParsedCommandLineOfConfigFile(pkg + 'tsconfig.json', { noEmit: true }, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: d => {
    throw new Error(String(d.messageText))
  },
})
const program = ts.createProgram({ rootNames: entries.map(e => e.file), options: config.options })
const checker = program.getTypeChecker()
const srcDir = pkg.replace(/\\/g, '/') + 'src/'

const resolve = s => {
  while (s && s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s)
  return s
}
const generics = new Map() // generic name -> { params, refs: [] }
const seen = new Set()

const signaturesOf = symbol => {
  const out = []
  for (const d of symbol.declarations ?? []) {
    if (ts.isFunctionDeclaration(d) && d.body === undefined && symbol.declarations.length > 1) out.push(d)
    else if (ts.isFunctionDeclaration(d) && symbol.declarations.filter(ts.isFunctionDeclaration).length === 1) out.push(d)
    else if (ts.isVariableDeclaration(d) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)))
      out.push(d.initializer)
  }
  return out
}

const visitType = (node, where) => {
  if (!node) return
  if (ts.isTypeReferenceNode(node)) {
    const sym = resolve(checker.getSymbolAtLocation(node.typeName))
    const decl = sym?.declarations?.[0]
    const file = decl?.getSourceFile().fileName.replace(/\\/g, '/')
    if (decl && file?.startsWith(srcDir) && (ts.isInterfaceDeclaration(decl) || ts.isTypeAliasDeclaration(decl)) && decl.typeParameters?.length) {
      const g = generics.get(sym.name) ?? { params: decl.typeParameters.length, defaults: decl.typeParameters.filter(p => p.default).length, refs: [] }
      generics.set(sym.name, g)
      const args = node.typeArguments ?? []
      const text = args.map(a => a.getText())
      g.refs.push({
        where,
        given: args.length,
        defaulted: args.length < decl.typeParameters.length,
        any: text.some(t => /\bany\b/.test(t)),
        topLiteral: text.some(t => t === 'unknown' || t === 'never'),
      })
    }
  }
  ts.forEachChild(node, child => visitType(child, where))
}

for (const { specifier, file } of entries) {
  const module = checker.getSymbolAtLocation(program.getSourceFile(file))
  for (const exp of checker.getExportsOfModule(module)) {
    const symbol = resolve(exp)
    const key = `${specifier}#${exp.name}`
    for (const sig of signaturesOf(symbol)) {
      const id = sig.pos + sig.getSourceFile().fileName
      if (seen.has(id)) continue
      seen.add(id)
      for (const tp of sig.typeParameters ?? []) visitType(tp.constraint, key)
      for (const p of sig.parameters) visitType(p.type, key)
    }
  }
}
const rows = [...generics.entries()]
  .map(([n, g]) => {
    const consumers = new Set(g.refs.map(r => r.where))
    const bad = r => r.defaulted || r.any || r.topLiteral
    return {
      generic: n,
      params: g.params,
      withDefaults: g.defaults,
      consumers: consumers.size,
      refs: g.refs.length,
      defaulted: g.refs.filter(r => r.defaulted).length,
      any: g.refs.filter(r => r.any).length,
      topLiteral: g.refs.filter(r => r.topLiteral).length,
      offendingConsumers: new Set(g.refs.filter(bad).map(r => r.where)).size,
      examples: [...new Set(g.refs.filter(bad).map(r => r.where + ":" + r.given))].join(" "), all: [...consumers].join(" "),
    }
  })
  .filter(r => r.consumers > 0)
  .sort((a, b) => b.consumers - a.consumers)
const mode = process.argv[2]
if (mode === 'json') console.log(JSON.stringify(rows, null, 1))
else
  for (const r of rows)
    console.log(
      [r.generic, `p${r.params}/d${r.withDefaults}`, `consumers=${r.consumers}`, `refs=${r.refs}`, `defaulted=${r.defaulted}`, `any=${r.any}`, `top=${r.topLiteral}`, `offending=${r.offendingConsumers}`, r.examples].join('\t'),
    )
```

The review's rerun of this prototype, and its variant that lists the 50 callable exports it cannot read, are in the review's appendix. The census of §3.4 replaces its `signaturesOf` with the checker's call signatures.

## Review answered (2026-12-19)

Each finding of [the design review](../../probes/design-review-item69-phase1-2026-12-19.md) was checked against the source before it was accepted (the check is named where it went beyond rereading the review's probe).

| Finding | Answer | Where in the note |
| --- | --- | --- |
| H1. Accessors distribute over a union, so `X extends Top` admits an input for the wrong member | Accepted. `InputOf` is a naked conditional (`machineTypes.ts:20`), so the union reading follows. Accessors are non-distributive and read a record entry of the question's variance; a union row per family | §0 point 3; §1.4 (accessor table, union rows); §3.1 part 3; §3.3 |
| H2. A body behind `X extends Top` cannot reach a reader typed by the threaded generic | Accepted. 182 `Transition<` spellings in `src` without `transitionShape.ts`, recounted. One `parts` funnel per generic, an identity holding the family's one cast, its round-trip asserted exact per constructor row; bodies call it once at the door, internal readers keep their threaded signatures | §0 point 4 and its example; §1.5; §2 ("What every family gets"); §3.1 part 1; §3.4 check 2 (any other cast of a `Top` is listed) |
| H3. Q3's premise is inverted; the admitted case is a live soundness defect | Accepted. `AnyTransition<State>`'s only `State` place is the guard (`machineTypes.ts:13-17`), and `withStateSchema` returns an arm with its own Schema unchanged (`:254`). `Over<S>` stays contravariant with no `stateSchema` at `S`; the runtime defect is #873, being fixed in its own lane, and row D12 | §1.1 (last row); §2.1 ("A machine's arm"); §3.2 D12; §5 Q3 |
| M1. `Migration.chain`'s `any` overload makes its typed overloads fail open | Accepted. The rest overload is `migrationMake.ts:394`, the throw `:407`. Row D11 (#874), the chained tuple with each element constrained by its position, fixed in step 0; `journalMigrate.ts:106` in step 5 | §1.2 (`any`); §2 table; §2.5; §3.2 D11; §4 steps 0 and 5 |
| M2. The census walker misses 50 callable exports | Accepted. The census walks `getSignaturesOfType` and each signature's declaration, descends one level into a referenced `src` interface, takes the registry from declared variance records, and gets a self-test fixture with a mutation that kills it | §2 searches and table (`compile/stored#transition`); §2.9; §3.4 (walk, checks 1 and 5, mutation) |
| M3. Effect's convention: declared variance plus a branded variance record | Accepted, with one correction from the source: Effect 4.2 keys its record by a string-literal `TypeId` (`Effect.d.ts:71,79`), not a `unique symbol`. MetaKit uses a `unique symbol` and says why (a literal cannot forge it, which is what Q7 needs, and it is rule 22's typed reference). The record's top is one mapped type (Q2); the brand makes `Top` nominal (Q7) | §0 (idea and the departure); §1.2 E; §2 ("What every family gets"); §2.1 (sketch); §2.7 (brand); §5 Q2, Q7 |
| M4. Error landing in the table depends on the checker version | Accepted. The landing rule: the whole offending argument on one line, landing asserted per argument | §3.1 ("The landing rule"); §3.2 D11; §5 Q5 |
| M5. The cost is right only with the funnel; the order can bring the live defects forward | Accepted. Step 0 fixes D9, D10 (#871) and D11 (#874) now in the full threaded form, recorded as interim; then the census; then Kept, Relation, Operation, Fn; then `Transition` with the funnel. The cost is restated with the funnel as its condition | §4 (table, Cost, Order) |
| L1. Guards are constructors of the view | Accepted. `isTransition` narrows to the all-`unknown` instance (`transitionRecorded.ts:89`); every `is*` guard of a consumed generic narrows to `Top` and gets a constructor row | §1.1; §2.1 ("Guard"); §3.1 part 1; §3.3 |
| L2. `InputServicesOf` emits `any` | Accepted (`machineTypes.ts:30`). It reads the record without `any`; the census's no-`any` check covers exported type aliases | §2.1 ("The accessors"); §3.4 check 3 |
| L3. Jev scope | Accepted. One run per changed file, `--max-hunks` raised where needed, the skill reference in its own run | §4 (opening paragraph) |
| L4. Documentation of the pattern | Accepted. The skill reference explains `Top`, the accessors and `parts` where `Top` first appears, with one compiled snippet; each consumer's doc comment names the parts it reads | §4 ("The skill reference") |
| Q1 to Q8 | Answered as the review proposed; recorded as decisions with their evidence | §5 |

No finding was rejected.
