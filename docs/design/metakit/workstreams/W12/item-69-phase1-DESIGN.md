# W12 item 69 phase 1: one "any of these" per consumed generic, and the type composition table

A design note for [W12 item 69](./item-69.md) phase 1 ([row 270](../../decisions/270.md) D, plan rule 39), written for its design review (§9.1 point 6) before any code. It covers the aliases, the table, the census that keeps both honest, what changes break, and the questions the review should answer. Every claim about how a type behaves today is a probe's output; the probes are in the appendix and were checked with `pnpm typecheck:fast packages/metakit` (tsrs 7.1.0-rc.1) on 2026-12-19, under the repository's `exactOptionalPropertyTypes: true`.

## 0. The problem, and the idea

When `Transition` gained `Supplied` and `Relation` gained its second end, every API that took a transition or a relation by spelling its type parameters (`Transition<State, Input, Emit>`, `Relation<Child>`) silently picked the defaults for the new ones, and a value fresh from `Transition.make` stopped fitting `Sql.toKeyedUpdate` with a TS2379 five levels deep. The fixes went one consumer at a time. The class is still open: today 26 of the 31 published functions that take a `Transition` spell it with a default or with `any` (§2), and two of them reject real transitions (probe 1, C2 and C3).

**The idea.** A published generic that other APIs take exports one type, `Top`: the generic with **each field at its own field type's top** (an expression at `Expr<never, A>`, a Schema at `Codec<unknown, …>`, a phantom at `() => unknown`). Every instance is assignable to it, for every instantiation at once, which the compiler checks with one generic function (probe 5, U-T). A consumer never spells the generic's parameters: it takes a type parameter constrained by `Top` and reads the parts it needs through the generic's accessors (`Transition.InputOf<X>`). A parameter added to the generic then changes no consumer, and a consumer that spells it anyway is caught by a census (§3.4), not by a cold build.

```ts
// today (sql.ts:174): Supplied silently NoSupplied, so a transition with supplied values is refused
export const toUpdate = <State, Input, Emit, K, D>(table: string, transition: Transition<State, Input, Emit>, input: NoInfer<Input>, …)
// proposed
export const toUpdate = <X extends Transition.Top, D extends SqlDialect = 'postgres'>(
  table: string,
  transition: X,
  input: NoInfer<Transition.InputOf<X>>,
  options?: { readonly dialect?: D; readonly supplied?: …SuppliedOf<X>…; … },
)
```

This is how Effect's own Schema is consumed: functions take `S extends Schema.Top` and read `S['Type']`; `Top` is the same word for the same job. MetaKit already does it in one place, `Expr`, whose `in Env, out A` annotations (`path.ts:60`) make `Expr<never, unknown>` a top (probe 4, E-top) and which `isExpr` returns.

## 1. Why a field-wise top, and not the other candidates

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

And of the "any transition" spellings that exist: `Transition<never, never, unknown, never>` (`transitionWrites.ts:27`), `Transition<unknown, unknown, unknown, unknown, unknown>` and `Transition<never, never, unknown, unknown>` (`toolingDefinitions.ts:91`) accept **no** transition made by `Transition.make`, with or without supplied values, nor a machine's arm (probe 1, A1 to A4, M1). Four internal files fall back to `Transition<any, any, any, any>` (`compileJsPipeline.ts:26`, `compileLower.ts:406`, `hostBatch.ts:287`, `hostJs.ts:64`) and six cast an arm to `Transition<unknown, …>` (`graph.ts:90,106`, `historyCodec.ts:179`, `historySchema.ts:235`, `historyVerify.ts:313`, `historyWitness.ts:422`). The casts are this design's missing alias showing through.

### 1.2 The candidates

- **`any` (`CollectionOp<any, any>`, `Migration<any, any, any>`, `Relation<any, any>`).** Rejected: plan rule 16 forbids `any` in emitted declarations, and the traps (`traps-types.md`, "`any` is not a variance fix") say why: it removes the check rather than giving the variance. Inside a constraint it is quieter but leaks into any body that reads a field.
- **`unknown` or `never` in place of the parameters (`Transition<unknown, …>`).** Rejected by measurement: with invariant parameters neither extreme accepts anything (probe 1, A1 to A4).
- **A defaulted generic (`Transition<State, Input, Emit>`).** This is the defect class itself: the default is a choice the consumer did not make, and it moves when the generic gains a parameter.
- **A. Each parameter at its extreme, field by field (`{ [K in keyof Hi]: Hi[K] | Lo[K] }` over the all-`unknown` and all-`never` instances).** Derived mechanically and works for `Transition` today (probe 2, A-plain to A-other), but it fails for `Migration`, whose `transform` holds one parameter at `in` and another at `out` in a single field, so neither instance's field covers a real one (probe 3, G-extremes). An idea that works for some generics is not the idea.
- **B. Polarity split with variance annotations.** Each invariant parameter becomes an `in` half and an `out` half (`interface TransitionOf<in SIn, out SOut, …>`, `interface Transition<S, …> extends TransitionOf<S, S, …>`), annotated, so `Top` is `TransitionOf<never, unknown, …>` and the compiler rejects a field added at the wrong polarity at the interface (TS2636; probe 2, B-annot; probe 4, `FallbackOp3`). It works (probe 2, B-top, B-over-right and its negative). Rejected as the general tool because it doubles every invariant generic's parameter list in errors and in every internal signature, and changes ten interfaces to give the same acceptance D gives without changing any.
- **C. A per-entry generic** (rescanReport's option (b): a mapped tuple inferring each entry's rows). Considered for `Kept.rescanReport`; see §2.7. It answers a question that consumer does not ask.
- **D. A field-wise top (chosen).** Write `Top` once per generic: the same fields, each at its own field type's top. Every field type MetaKit uses has one (`Expr<never, A>`, `Schema.Codec<unknown, unknown, unknown, unknown>`, `(x: never) => unknown`, `() => unknown`, and a nested generic's own `Top`), so a field that mixes polarities, like `Migration.transform`, is simply `Expr<never, unknown>` (probe 5, G-top). It needs no change to the generic, no `any`, and its correctness is checked for every instantiation by one generic function in the table:

  ```ts
  export const transitionIsTop = <S, I, E, Sup, R>(t: Transition<S, I, E, Sup, R>): Transition.Top => t
  ```

  This compiles (probe 5, U-T and U-G), and a `Top` that states a field narrower than every instance's fails it (probe 5, U-planted). That one line is the drift guard: a field whose type changes so the top no longer covers it breaks the table, not a user. A field added to the generic and absent from `Top` breaks nothing (extra fields are assignable); it is added to `Top` when a consumer needs to read it.

**Variance annotations stay where they are free.** A generic whose parameters each have one polarity (`Expr`, `Relation`, `RowTerm`, `SyncPass`) gets or keeps `in`/`out` annotations, so its `Top` is simply itself at the extremes (`Relation.Top = Relation<unknown, unknown>`) and a field added at the wrong polarity is an error at the interface (TS2636). `Relation` should be annotated `out To, out From`; that also removes the default `From = unknown`, which is what let `Kept.join` write `Relation<Child>` and bind `Child` to the wrong end.

### 1.3 How a consumer reads what it relates

A consumer that relates parts of one value (a transition and its input) takes `X extends T.Top` and states the relation through accessors in later parameters, with `NoInfer` so the value is the only source (probe 2 and 5: the literal input stays a literal union, and a wrong literal's error lands on the literal). A consumer that relates two values states the second's constraint from the first's accessor, which is the trap's own fix ("constrain the type parameter instead"), so the error lands on the second argument:

```ts
join<R extends Relation.Top, F extends Kept.FoldSpecTop & Kept.FoldOver<Relation.FromOf<R>>>(relation: R, fold?: F)
```

`Kept.pipe` already holds the two-value case by its overloads (probe 6, R6-c: an operator over departments after one yielding orders is an error).

## 2. The aliases, generic by generic

**Searches.** (1) A census prototype over the TypeScript 6 program of every published entry (the same program `scripts/metakit-inventory.mjs` builds), walking each exported function's parameters and type-parameter constraints for references to a generic declared in `src`, and recording how many type arguments each reference gives, and whether any is `any`, `unknown` or `never` (appendix, `consumer-census.mjs`; 5 seconds). (2) `grep -rn -E "\b[a-zA-Z_]+\??: (Transition\.)?Transition<"` and the same for `Relation`, `RelationSource`, `Fn`, `Operation`, `AnyOperation`, `Machine`, `CollectionOp`, `FilterOp`, `FallbackOp`, `JoinOp`, `FoldSpec`, `KeptPipeline`, `Pipeline`, `Policy`, `TransitionContract`, `Language`, `Migration` in `src`. (3) `extends (Transition\.)?Transition<`. (4) Every generic argument `any` in `src` (`[A-Z]\w*<(any|…, any)`): 132 sites in 40 files, `journalVisibleKept.ts` (14), `prove/facts.ts` (12) and `prove/direction.ts` (9) first. (5) Downstream packages spelling MetaKit generics: 31 sites in 19 files (`bundle`, `remote/maintained`, `surface`, `sync`, `entity`, `form`, `agent`, `ssr`, `examples/metakit`).

The census's counts of published consumers, and of those spelling the generic with a default, `any` or an extreme:

| Generic | Published consumers | Spelled with a default, `any` or an extreme |
| --- | --- | --- |
| `Transition` | 31 | 26: two with three arguments (`Sql.toUpdate`, `Drizzle.toUpdate`: `Supplied` defaulted, which rejects real transitions), 22 with four (`InputServices` defaulted: harmless today, since it is covariant and its default is its top, and the defect the day a sixth parameter lands), two with `any` (`History.verifyContract`, `Prove.implements`) |
| `Machine` | 27 | 1 (`Machine.startsOf`) |
| `Fn` | 16 | 0 (all infer `P` and `R` from the value) |
| `Migration` | 13 | 1 (`Migration.chain`, `any`) |
| `Relation`, `RelationSource` | 7, 4 | 0 (but `Relation`'s `From = unknown` default is the trap that made `Kept.join`) |
| `Policy` | 7 | 1 (`Interpreter.allow`) |
| `Language` | 8 | 3 (`Language.describe`, `LanguageSql.sql`, `Conformance.lawObligations`) |
| `MachineMigration`, `ReversibleMigration` | 6, 4 | 1 (`Journal.replayAcross`) |
| `TransitionContract` | 3 | 2 (`any`) |
| Kept: `FoldSpec`, `CollectionOp`, `JoinOp`, `KeptPipeline` | 7, 5, 4, 3 | 4 (`group`, `join`, `pipeFold` with `unknown`; `rescanReport` with `any`) |
| `Expr`, `ExprInput`, `Path` | 62, 109, 15 | 23, 15, 6 with `never`/`unknown` (correct tops today, by `Expr`'s annotations, but spelled, see §2.10) |

### 2.1 `Transition` (and a machine's arm)

```ts
/** Any transition: each field at its own type's top. Take `X extends Transition.Top` and read its parts with the accessors. */
export interface Top extends Pipeable.Pipeable {
  readonly _tag: 'Transition'
  readonly stateSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly inputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly suppliedSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly carried: ReadonlyArray<Owner>
  readonly accepts: Accepts
  readonly keeps: Keeps
  readonly when: Expr.Top<boolean | null>
  readonly writes: ReadonlyArray<TransitionWrite.Top>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<Expr.Top<boolean | null>>
  readonly _emit?: () => unknown
  readonly _supplied?: () => unknown
}
/** The parts, read from the value: */
export type StateOf<X>; InputOf<X>; EmitOf<X>; SuppliedOf<X>; InputServicesOf<X>
```

*Variance:* none to choose: `Top` has no parameters. Accepts `Transition.make` with and without supplied values, a `Machine.make` arm (`Transition & { name }`), and a transition over another state; rejects a `Relation` (probe 5, T-plain, T-timed, T-arm; probe 2, A-other and the negative). Its write field is `TransitionWrite.Top`, the write's own field-wise top; a write's value is `in` in every parameter today (`TransitionWrite<never, never, unknown, never>` covers every write, probe 5).

*The accessors* move to `Transition`: `InputOf`, `SuppliedOf`, `InputServicesOf` and `TransitionEmit` live in `machineTypes.ts` and are exported from `@doeixd/metakit/machine`; `TransitionEmit` becomes `EmitOf`. Each reads a field the value's own type sets (`_emit`, `_supplied`, `inputSchema`), never a declared optional property of an interface (the trap "`infer` reads an optional property's declared type").

*A machine's arm.* `machineTypes.ts:13` exports a second "any transition", `AnyTransition<State>` (consumed by `Machine.make`, `attach`, `compose`): `when` and `writes` at `State`, the rest erased. It becomes `Transition.Over<State>`, `Top` with the guard, writes and `stateSchema` at `State`, the one refinement of `Top` that `Transition` exports. Whether it pins `State` both ways (with `stateSchema`, as written here) or only where it is read (as `AnyTransition<State>` does now) is question Q3.

*Why not the others:* §1.2; concretely, A1 to A4 and M1 of probe 1.

*Behaviour this fixes.* `Sql.toUpdate` refuses a transition with supplied values (probe 1, C2): with `X extends Top`, it gains `supplied` in its options, required when `SuppliedOf<X>` has keys, by the `SuppliedArgs` rule `Transition.run` already uses (`transitionRun.ts:17`); `sqlStatements.ts`'s lowering then reads it where it passes `supplied: {}` today. `Drizzle.toUpdate` takes `input: Input`, not `NoInfer<Input>`, so `Drizzle.toUpdate(Status, { s: 'open' }, table)` with `s` a literal union **rejects a valid input** (probe 1, C3): a live instance of the triage table's `Sql.toUpdate` row in a second reader, not yet in that table.

### 2.2 `Relation` and `RelationSource`

`Relation<out To, out From>` annotated, the `From = unknown` default removed, and `Top = Relation<unknown, unknown>` (probe 3, R-unknown; the reverse direction is an error, R-out and its negative). `RelationSource<To, From, EL>`'s `Top` is the union of the three members' tops. Accessors `ToOf<R>`, `FromOf<R>`. *Why not a defaulted generic:* the default is the `Kept.join` defect (`Relation<Child>` read `Child` as `To`).

### 2.3 `Operation`

`AnyOperation` is already a field-wise top (`operationDefine.ts:52`: `descriptor` at `ForeignOp & { args: ReadonlyArray<Schema.Top>; result: Schema.Top }`), accepts `Operation.define` and `.derived`, and rejects an `Fn` (probe 3). It is renamed `Operation.Top` (one name per idea, the same as every other generic) and given `IdOf`, `ArgsOf`, `ResultOf` accessors; `PieceArgs` (the triage row) reads `ArgsOf`. `Operation` itself is a type alias of a call signature intersected with a descriptor, so it cannot carry variance annotations; nothing needs them.

### 2.4 `Fn`

Invariant in both parameters, even `R` (probe 3, F-R-out): its builder methods (`where`, `ensures`, `returns`) mention `P` and `R` on both sides. `Fn.Top` is the field-wise view `Artifact.FnDefinition` already is (`definitionHash.ts:34`; accepts a built `Fn`, rejects a `Transition`, probe 5, F-view), extended with `_tag: 'Fn'` and the callable signature at `(args: never) => Expr.Top<unknown>`. `Artifact.FnDefinition` becomes an alias of it, not a second shape. Accessors `ParamsOf`, `ReturnOf`. Fn's consumers all infer today (0 offending), so the change for them is the constraint form only. That an `Fn` returning `1` is no `Fn` returning `number` is a separate defect of `Fn`'s own type (question Q6).

### 2.5 `Migration`, `MachineMigration`, `ReversibleMigration`

All parameters invariant; `Migration<unknown, unknown, unknown>` and candidate A both refuse a real migration (probe 3, G-unknown, G-extremes). `Migration.Top` is field-wise (`transform: Expr.Top<unknown>`), accepted by every instance (probe 5, G-top, U-G). Same for the other two. `Migration.chain`'s `ReadonlyArray<Migration<any, any, any>>` becomes a chained tuple type, as `Kept.pipe`'s overloads are, so a hop from `B` after one to `C` is an error on that hop (the row-type negative belongs here, see §2.7).

### 2.6 `Machine`

`Machine.Top`: `Artifact.MachineDefinition` already accepts a built machine (probe 5, M-view); it becomes `Machine.Top` with `_tag` and `transitions: { readonly [tag: string]: Transition.Top }`, and `MachineDefinition` an alias. Accessors `StateOf` (exists), `ArmsOf`, `MessageOf` (exists). 27 consumers, all inferring `State` and `Transitions`; one (`startsOf`) spells an extreme.

### 2.7 Kept: `CollectionOp`, `JoinOp`, `FoldSpec`, `KeptPipeline`, and `rescanReport`

Field-wise tops, one per operator, joined: `Kept.CollectionOpTop = FilterOp.Top | MapOp.Top | SortOp.Top | GroupOp.Top | DistinctOp.Top | FallbackOp.Top`, with `JoinOpTop`, `FoldSpecTop` (= `FoldSpec<never, unknown>`, probe 4), `PipelineTop`. Each operator's top states its phantoms at `unknown`, its terms at `RowTerm<never, unknown>` and `FallbackOp`'s functions at `(row: never) => unknown`. All three operator kinds probed are accepted and a fold is rejected (probe 5, K-filter, K-map, K-fallback and the negative). The phantoms themselves are not changed: making `FilterOp`'s `_in` contravariant would lose the `_out` that `Kept.pipe`'s overloads infer `B` from, so a filter is invariant in its row for a reason (it yields the rows it reads), and the field-wise top does not need it to be otherwise.

*`rescanReport`: the top, not a per-entry generic.* The decision of 2026-12-18 asked the review to weigh option (b), a per-entry generic checking each entry's spec against its own rows. The evidence is against it:

- `rescanReport` relates no two types. It reads each entry's `kind`, `_tag` and `fold` (`keptClassify.ts:112-145`, `:167-195`); no row type of one entry is compared with anything.
- What `any` admits beyond the top is nothing a user builds: a relation, a fold under `operator`, or a filter whose predicate is not a term are already errors under `any` (probe 6, R6-a, R6-b; `kept-dogfood-fixes.test-d.ts`'s two kind negatives). The one thing both admit is a hand-written literal whose `keyOf` reads one row and whose `compute` yields another (probe 4, K-hole), and a per-entry form `Op & E[K]` admits it too (probe 4, K2-hole). Its coherence is `Kept.fallback`'s job, which pairs them by one `Out`; specs are built by constructors (`AGENTS.md`, "Construct through the union's constructors").
- The negative test phase 0 named, "a spec of the wrong row type", therefore belongs where two specs meet: `Kept.pipe` (already held, probe 6, R6-c), `Kept.join` (held, `kept-dogfood-fixes.test-d.ts`), `Kept.group` and `Kept.pipeFold` (rows of the table, §3.2). `rescanReport`'s own rows are a positive heterogeneous list and the kind and non-spec negatives.

So `rescanReport(entries: ReadonlyArray<{ name; kind: 'fold'; spec: FoldSpecTop } | { name; kind: 'operator'; spec: CollectionOpTop | JoinOpTop }>)`, no `any` in the declaration (rule 16), and the same tops replace `CollectionOp<any, any>` in `keptHash.ts`, `keptKeyOrder.ts`, `toolingAnalysis.ts`, `toolingManifest.ts` and `toolingRelationKinds.ts`.

### 2.8 `Policy`, `TransitionContract`, `Language`

Same rule; each gets a field-wise `Top` and accessors (`Policy.RowOf`, `PrincipalOf`, `RulesOf`; `TransitionContract.Top` sharing `Transition.Top`'s fields where they coincide; `Language.Top`). `toolingDefinitions.ts:89-106` (`Transition<never, never, unknown, unknown>`, `TransitionContract<never, never, unknown, unknown, unknown, boolean>`, `Migration<unknown, unknown, unknown>`, `Relation<any, any>`) takes the tops, which removes the three `as unknown as` casts its `Definition.*` constructors make to fit those spellings (`toolingDefinitions.ts:171`, `:181`, `:225`).

### 2.9 What is not a consumed generic

The census also lists type-level helpers that functions take (`TransitionEnv`, `PathAccessor`, `ProveOptions`, `EnvOf`, `StateOf`, `RowDelta`, …). They are not values a constructor makes, so they get no `Top`. The registry is the set of generics a published function **returns** and another **takes** (§3.4); helpers drop out by that rule rather than by a list.

### 2.10 `Expr` and `Path`

Already annotated; `Expr.Top<A = unknown> = Expr<never, A>` and `Path.Top` are exported so that `Expr<never, unknown>` stops being written in 23 signatures, where a reader cannot tell a deliberate top from a mistake (the tooling entries' `Transition<never, never, unknown, unknown>` was one). Mechanical; last in the order.

## 3. The type composition table

### 3.1 Its shape

One file per generic family, `test/type-composition-<family>.test-d.ts` (transition, relation, operation, fn, migration, machine, kept, policy), each with four parts. Every row is written as a user writes: the constructor called inline in the consumer's argument with literal Schemas, an inline literal input, no annotation, no cast, under the package's `tsconfig` (so `exactOptionalPropertyTypes: true`).

1. **Constructor rows.** Each constructor's output, inline, is assigned to `Top`, and each accessor applied to it is compared with the exact expected type (`expectTypeOf<Transition.InputOf<typeof …>>().toEqualTypeOf<…>()`). Constructors of `Transition`: `make` (with and without `supplied`, with `emits`), `lift`, `opaque`, `lazy`, `contract(...).implement`, a `Machine.make` arm, a `Machine.each` arm, a `Machine.states` arm. Plus the universal line `transitionIsTop` (§1.2).
2. **Consumer rows.** Each consumer called with an inline `make` and an inline literal input; for each consumer that relates parts, a negative neighbour with one defect on one line (`@ts-expect-error` on the literal), so an error that lands elsewhere is a failing row (`traps-types.md`, "probe each rejection alone").
3. **Crossing rows**, drawn from `test/support/compositionShapes.ts` by key (rule 44), for the shapes whose crossing is a type: a constructor's output into another API.
4. **Open rows.** A row whose answer is decided but not built is written positive with `// @ts-expect-error OPEN(<shape key>)`. When the fix lands the directive is unused and the row fails until the marker is removed; the census counts `OPEN(` markers, and the count only falls (rule 43).

Because every consumer takes `X extends T.Top` (enforced by §3.4), the constructor-by-consumer product factors: a constructor that satisfies `Top` and whose accessors give the right parts is accepted by every consumer that reads through `Top` and the accessors. So the table is constructors plus consumers, not their product: about 10 constructor rows and 31 consumer rows for `Transition`, not 300. A consumer that reads more than `Top` and the accessors (a refinement like `Transition.Over<S>`) gets a row per constructor that the refinement could reject.

### 3.2 The starting rows

The seven type defects of the triage table (cause D), which must pass, and the open one:

| Row | Constructor → consumer, inline input | Today | Holds |
| --- | --- | --- | --- |
| D1 | `Transition.make` (supplied, inline) → `Sql.toKeyedUpdate` | passes (`28f84197c`) | accepted; wrong literal input errors on the literal |
| D2 | `Transition.make` (literal-union input) → `Sql.toUpdate(table, t, { status: 'decided' })` | passes | `'decided'` stays literal; `{ status: 'unknown' }` errors on the literal |
| D3 | `Relation.define({ from, to })` → `Kept.join(rel, Kept.sum(Child, …))` | passes | fold over the parent is an error on the fold |
| D4 | every Kept constructor → `Kept.rescanReport([...])` | passes by `any` | passes by the tops; kind and non-spec negatives |
| D5 | `Operation.derived` → `OperationSql.lowering(op, { sqlite: (a, b) => … })` | passes | named positional pieces; wrong arity errors |
| D6 | `AggregatesSql.toSql`, `Sql.toWhere` with `{ dialect: 'sqlite' }` → `params` | `toSql` passes (`b6dea55bc`); `toWhere` open in some overloads | `params` is `SqlParam<'sqlite'>[]` in every overload; a composite `Key.by` lookup takes a tuple literal without `Arr.make` |
| D7 | `Policy.make` with several keep rules → `Policy.restrict` | passes (`217c6f8a7`) | restricted rule records typed per rule |
| D8 | `Machine.each(Path.from(Cart).lines, LineMachine)` over `Arr.keyed(Line, Key.by(each => [each.tenant, each.sku]))` | **open**: the Path form is refused with the brand "places a machine over a list declared with Arr.keyed" although the list is (`KeyOfTarget` turns a composite key into `never`, `machineEachInput.ts:31-58`); the Schema form is accepted by the type and refused at definition time (`machineEach.ts:428`; the Path form's runtime refuses too, `:463`) | `OPEN(compositeKeyEachByPath)` until decided: built (each lifted input gains the key's fields, `{ tenant, sku }`), or refused by both forms with a brand naming the composite key. A type that admits what the runtime refuses is the worse of the two today |

Two rows the probes found, added under rule 42 before they are fixed: **D9**, `Transition.make` (supplied) → `Sql.toUpdate` with `supplied` in its options (probe 1, C2), and **D10**, `Transition.make` (literal-union input) → `Drizzle.toUpdate(t, { s: 'open' }, table)` (probe 1, C3, refused today). Both go into the triage table as cause D.

### 3.3 Adding a generic or a consumer

A new public generic that a published function returns and another takes needs a `Top`, accessors for each parameter a consumer reads, a constructor row per constructor, the universal `…IsTop` line, and a consumer row per consumer. A new consumer needs its consumer row. A new type parameter on a generic needs an accessor if a consumer reads it, and nothing else: that is the point. The census (§3.4) fails until each is there, naming what is missing.

### 3.4 The census: how a consumer with no alias is detected

A Vitest test, `test/type-composition-census.test.ts`, builds the TypeScript 6 program of every published entry (the prototype in the appendix does it in 5 seconds; `scripts/metakit-inventory.mjs` already builds the same program for the inventory, and phase 7's generated signatures will read it too, so the census extends that script's module rather than starting a second walker). It checks:

1. **Registry.** A generic is *consumed* when a published function or a method of a published interface returns it and another takes it (the latter found by walking parameter types and type-parameter constraints for type references resolving to a declaration in `src` with type parameters). Each consumed generic must export `Top`. Fails with "`Policy` is taken by `Interpreter.allow`, `Policy.compose`, … and has no `Top`".
2. **Spelling.** In a published parameter or constraint, a reference to a consumed generic must be its `Top`, one of its declared refinements (`Transition.Over`), or an accessor. Fails on a spelled instance naming the consumer, the parameter and the defaulted or extreme argument: "`Sql.toUpdate`'s `transition` spells `Transition<State, Input, Emit>` (defaults `Supplied`, `InputServices`)". `any` in any published parameter fails regardless.
3. **Coverage.** The table's rows are written as `row(Sql.toUpdate, () => …)` and `made(Transition.make, () => …)`, typed references (rule 22), which the census reads from the table files' syntax and resolves to the same export symbols: every consumer from (1) has a consumer row, every constructor a constructor row, every consumed generic its universal line. And every `OPEN(` marker names a key of `compositionShapes`.

The census walks exported interfaces' methods as well as functions, since a builder's method is a consumer (`History.author(...).send(arm, …)`).

**Mutation.** Plan: "a consumer typed with a defaulted generic fails its row." Vitest does not typecheck, so `pnpm mutate` cannot kill a type mutation today (`soundness-footprints7.mutations.ts` declares such a mutation `survives` for that reason). The census can: it is a Vitest test whose program reads source through a compiler host. `scripts/mutation-plugin.mjs` gains a `typescriptMutation(host)` beside its `workerMutation`, applying the same `FOLDKIT_MUTATION` edits in the host's `readFile`; the census test uses it. Then `test/type-composition.mutations.ts` plants `transition: Transition<State, Input, Emit>` back into `Sql.toUpdate` and the census's spelling check kills it, and a second mutation narrows a field of `Transition.Top` and the census's program diagnostics on the universal line kill it (the census also reports the table files' semantic diagnostics, so the rows themselves become killable).

## 4. What it breaks, how much, in what order

Every change below alters published declarations; Jev reviews each step's exports (`--include` the skill reference `skills/foldkit-plus/references/metakit.md`), and each lands with its rows.

| Step | Changes | Published signatures | Size |
| --- | --- | --- | --- |
| 1 | The census, warn-only list checked in; `typescriptMutation`; table skeleton with D1 to D10 | none | 1 day |
| 2 | `Transition.Top`, `Transition.Over`, `TransitionWrite.Top`, accessors moved from `machine` (`InputOf`, `SuppliedOf`, `InputServicesOf`, `EmitOf` replacing `TransitionEmit`); 31 consumers to `X extends Top`; `Sql.toUpdate` and `Drizzle.toUpdate` gain `supplied` and `NoInfer`; `machineTypes.AnyTransition`, `transitionWrites.AnyTransition`, `footprint.AnyTransition` and the four `Transition<any, …>` collapse into `Top`; the six arm casts go | ~35 | largest: 2 to 3 days; internal callers in `sqlStatements`, `abstract/*`, `prove/*`, `history*` (other agents' files today: sequence after them) |
| 3 | `Kept` tops; `rescanReport` and the five internal `any` sites; `group`, `join`, `pipeFold` constraints | ~8 | half a day |
| 4 | `Relation` annotated, default removed, `Top`, accessors; `Operation.Top` (rename of `AnyOperation`); `Fn.Top` (with `FnDefinition` as its alias) | ~30 | 1 day |
| 5 | `Machine.Top` (`MachineDefinition` aliased), `Migration`/`MachineMigration`/`ReversibleMigration` tops, `Migration.chain` as a chained tuple; `Policy`, `TransitionContract`, `Language` tops; `toolingDefinitions` entries | ~60 | 1 to 2 days, mechanical |
| 6 | `Expr.Top`, `Path.Top` replacing written extremes; census switched from warn to fail | ~45 | half a day, mechanical |
| 7 | D8 decided (its own row: build composite keys in `Machine.each` or refuse both forms alike) | 1 | — |

**Downstream.** 31 sites in 19 files of other packages and `examples/metakit` spell these generics (search 5); they move with the step that changes their generic, and the root typecheck is run after each step (`traps-types.md`, "A public type in one package is checked only by its consumers' projects"). **Removed names:** `Machine.InputOf`, `Machine.SuppliedOf`, `Machine.InputServicesOf`, `Machine.TransitionEmit` (moved), `Operation.AnyOperation` (renamed), `Relation`'s second-parameter default. **Changelog:** one entry per step under Unreleased.

**Order.** The census first, so each later step is measured by it and none can be declared done by a green typecheck alone; `Transition` next, since it holds 26 of the offences and both live defects; then the families in decreasing consumer count. Step 2 touches files other agents are editing today (`transitionAssemble`, `sql*`, `abstract/**`, `prove/**`); it is scheduled after their work lands.

## 5. Open questions for the design review

- **Q1. Field-wise top (D) over the polarity split (B).** D accepts every instance and is checked by one generic assignment per generic; B makes the compiler check polarity at each field and gives exact partial tops for free, at the cost of doubled parameter lists in errors. Is D's guard (the universal line, plus annotations wherever a generic is monopolar) enough, or should `Transition` alone be split, since it has the most consumers and the most invariant parameters?
- **Q2. Hand-written tops, or derived.** `Top` restates the generic's fields. A conditional `TopOf<X>` mapping each field to its type's top (`Expr<E, A>` → `Expr<never, A>`, `Codec` → `Codec<unknown, …>`, a function → `(…: never) => unknown`) would derive it, at the cost of a recursive conditional in every consumer's constraint and the hover. The note proposes hand-written with the universal line as the guard; the review decides.
- **Q3. Does a machine's arm pin its state both ways?** `Transition.Over<S>` as written pins `S` by `stateSchema` (out) and the guard (in). Today's `AnyTransition<State>` pins it only where it is read, so an arm over a narrower state type is admitted. Which does `Machine.make` mean?
- **Q4. The name.** `Top`, as Effect's `Schema.Top`, or `Any`. Accessors `InputOf<X>` (MetaKit's existing form) or Effect's namespaced form (`Transition.Input<X>`, as `Effect.Success<T>`).
- **Q5. TypeScript 6 in the census.** The census and its killable mutations run on the TypeScript 6 checker (`typescript-6`, as the inventory does), while commits are gated on tsrs 7.1 and CI's verdict is `tsc` 7.0.2. A row that 6 and 7 judge differently would make the census disagree with the gate. Accept, with the table's `.test-d.ts` files still checked by tsrs and `tsc`, or have the census read only syntax and symbols (spelling and coverage) and leave semantic diagnostics to tsrs?
- **Q6. `Fn`'s invariance in its result.** An `Fn` returning `1` is no `Fn` returning `number` (probe 3, F-R-out), because the builder methods mention `R` on both sides. Phase 1 does not need it fixed (the top is field-wise), but it is a user-visible rough edge: in scope here, or a row of its own?
- **Q7. Hand-built specs.** Kept's spec interfaces are public and a literal can build an incoherent one (probe 4, K-hole). Leave coherence to the constructors, or brand the spec types so only constructors make them?
- **Q8. D8's answer.** Build composite keys into `Machine.each` (each lifted input gains the key's fields), or refuse both forms with one brand naming the composite key? `CLAUDE.md`'s "build the feature" argues for the first.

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
