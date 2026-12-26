# Design review: W12 item 69 phase 1 (one `Top` per consumed generic, the type composition table)

Reviewed: [`workstreams/W12/item-69-phase1-DESIGN.md`](../workstreams/W12/item-69-phase1-DESIGN.md) as of 2026-12-19, against `CLAUDE.md` ("What a delegated judgement aims for", "Types and TypeScript DX"), plan rules 16, 22, 39, 43, 44, `docs/agents/traps-types.md`, and the source it rests on (`transitionShape.ts`, `machineTypes.ts`, `machineMake.ts`, `relation.ts`, `fnTypes.ts`, `migrationTypes.ts`, `migrationMake.ts`, `keptMake.ts`, `sql.ts`, `sqlKeyed.ts`, `drizzle.ts`, `transitionRecorded.ts`) and Effect 4.2.0's `Schema.d.ts`, `Effect.d.ts`, `Types.d.ts`.

Every claim below about how a type behaves is a probe's output. Probes `packages/metakit/test/zz-dr3-<n>.test-d.ts` were checked with `pnpm typecheck:fast packages/metakit` (tsrs) and deleted; probe 4 is a runtime Vitest file run with `npx vitest run … --project unit`. A directive or line not listed under a probe compiled; every `@ts-expect-error` was used. Sources are in the appendix.

**Verdict: adopt with changes.** The core is right: consumers take `X extends T.Top`, read parts through accessors, relate a second value by constraining its type parameter, and a census plus a composition table keeps it. Inline inference at the call site holds (literals stay literal, errors land on the literal, selector callbacks infer `K`), and it beats every spelled form. But the design as written opens one new hole (accessors distribute over unions), leaves the bodies behind `X extends Top` with no typed way to reach the ~150 internal readers (so casts or a rewrite twice the estimated size), rests Q3 on an inverted premise that hides a live soundness defect, and walks past Effect's own convention, which answers Q2 and Q7 better than the note's options do.

## Findings

### H1. Accessors distribute over a union, so `X extends Top` admits an input for the wrong member (High)

*Evidence.* Probe 1, I5: with `InputOf` as it is today (`machineTypes.ts:20`, a naked conditional), `viaTop('accts', flag ? Plain : Status, { s: 'open' })` compiles: `InputOf<typeof Plain | typeof Status>` is the union of the inputs, so Status's input is accepted for a value that may be Plain. The fully threaded generic refuses the same call (`zz-dr3-1(130,17)`, TS2379). At runtime Plain's input check refuses `{ s: 'open' }`: a value the type admits and the runtime refuses (`traps-types.md`). This is a hole the proposed design introduces; today's spellings do not have it.

*Proposed change.* Every accessor is non-distributive (`[X] extends [ … infer I … ]`) and reads the parameter from a place whose polarity matches the question. The input is read from a contravariant place (the guard's environment today, or a `Types.Contravariant` entry, F4), so inference over a union intersects the candidates. Probe 2, U1: `InputOfND<Plain | Status>` is `{ by: number } & { s: 'open' | 'shut' }`, the union call is an error, the single call passes. Probe 6, V4: the same on a variance record. Add a union row (a conditional of two constructors' outputs) to each family's table: it is the one crossing the "constructors plus consumers, not their product" factoring of §3.1 does not cover.

### H2. A body behind `X extends Top` cannot reach a reader typed by the threaded generic, and the note does not say what it does instead (High)

*Evidence.* Probe 2, B2: `<X extends Top>(t: X, input: NoInfer<InputOf<X>>) => evalLike(t, input)`, where `evalLike` takes `Transition<S, I, E, Sup, R>`, is an error. Relaying to another `Top` consumer works (B1), but `src` spells `Transition<` 182 times in 90 files (and `Migration` 70, `Machine` 72, `Fn` 64, Kept specs 67, `Relation` 33, `Policy` 18). Most of those are the internal readers the published consumers call (`abstract/check.ts:51`, `abstract/replay.ts:179`, `bundle.ts:196`, `can.ts:49`, `change.ts:181`, `compileStep.ts:149`, `graph/resume.ts:240`, …). And a consumer that returns a typed part (`Transition.run` returns `StateOf<X>`) has no source for that type in its body. Inside the body `InputOf<Top>` is `never` (B3), so nothing can be read from the bound alone. As written, step 2 either adds a cast at every published door (rule 43 calls that a guard reporting a design problem) or rewrites every internal reader to `Top` plus `unknown` values. The rewrite is more than the ~35 signatures the note counts, and it gives up the internal typing that catches mistakes today.

*Proposed change.* One typed funnel per generic, beside its constructors: `Transition.parts<X extends Top>(t: X): Transition<StateOf<X>, InputOf<X>, EmitOf<X>, SuppliedOf<X>, InputServicesOf<X>>`. It is an identity with the generic's one cast, documented, and held by the table's constructor rows as an exact round-trip (`expectTypeOf<Parts<typeof made>>().toEqualTypeOf<typeof made>()`). Probe 5: with the funnel a body calls a threaded reader with no cast and returns `StateOf<X>` (P1), and the round-trip is exact for `make`, `make` with `supplied`, and `make` with `emits` (P2-plain, P2-timed, P2-emits); a machine's arm matches its transition (P2-arm). Internal readers then keep their threaded signatures, with every parameter written out (the census's spelling check runs over internal signatures too, warning only), and the published door is the only place the shape changes. That keeps the step sizes the note estimates (F6).

### H3. Q3's premise is inverted, and the case it admits is a live soundness defect (High)

*Evidence.* The note says today's `AnyTransition<State>` "pins it only where it is read, so an arm over a narrower state type is admitted". Measured, it is the other way round. Probe 2, Q3-a: an arm over `{ a: 1 }` under `AnyTransition<{ a: number }>` is refused (`zz-dr3-2(71,18)`), and Q3-b, an arm over `{ a: number }` under `AnyTransition<{ a: 1 }>`, is admitted. `AnyTransition` is contravariant in `State`, because the guard's environment is `in`. Probe 3 shows the same at `Machine.make`: Q3-a is TS2769, Q3-b compiles. Probe 4 (runtime) then runs Q3-b. `Machine.update` of a machine over `Struct({ id, a: Literal(1) })` with an arm over `Struct({ id, a: Int })` that writes `a := 5` returns `{"id":"x","a":5}`. The machine's state leaves its own Schema. The cause is `withStateSchema` (`machineTypes.ts:250`), which rebinds an arm to the machine's Schema only when the arm carries none, so an arm with its own wider Schema is checked against that Schema alone.

*Proposed change.* Answer Q3 as follows. `Transition.Over<S>` keeps today's meaning: contravariant, with the guard and the writes' environment at `S` and **no** `stateSchema` at `S`. Pinning `S` both ways would refuse the read-safe case (an arm that reads fewer fields) to cover a gap that belongs to the runtime. Then fix the runtime as a new D row under rule 42: `Machine.make` keeps the machine's Schema as a carried `Owner` (`transitionShape.ts:142`; the mechanism exists for "an arm's own Schema under a machine that binds a looser one") whenever the arm brings its own, so the write of `5` is `Refused`. Add Q3-a (negative) and Q3-b (positive type, refused step) to the machine table.

### M1. `Migration.chain`'s `any` overload makes its typed overloads fail open (Medium)

*Evidence.* Probe 3, M1: `Migration.chain(m12, m34)`, whose hops do not meet (`{v:2}` then `{v:3}`), compiles, because the declared rest overload `(...steps: ReadonlyArray<Migration<any, any, any>>)` (`migrationMake.ts:393-395`) catches what overloads 1 to 4 refuse. The runtime throws "step 0 toSchema does not match step 1 fromSchema" (`:405`). The note counts `chain` as an `any` spelling (§2.5) but not as a live defect, and it is in neither D1 to D10. `journalMigrate.ts:106` spells `MachineMigration<any, any, any>` the same way.

*Proposed change.* Add it as D11, with the negative row, before it is fixed. The chained tuple of §2.5 replaces both the four overloads and the rest overload. Probe the chained tuple's error landing (it must land on the bad hop, which a mapped tuple does only if each element is constrained by its own position, not by an intersection; see the trap "A type check intersected onto a parameter can fail open"). `Kept.pipe` has no exposed fallback (its rest signature is the implementation), so it does not have this hole.

### M2. The census walker misses 50 callable exports, three of them `Transition` consumers (Medium)

*Evidence.* The appendix prototype was rerun (6 s, the same counts as §2), with a variant that lists every exported value whose type has call signatures but which `signaturesOf` returns nothing for. There are 50. They are property-access re-exports (`@doeixd/metakit/sql/stored#toUpdate`, `compile/stored#transition`, `compile/stored#machine`, `compile/stored#machineClient`, `sql/stored#toWhere`, …), functions made by a call (`relation#any`, `opt#map`, `arr#keep`, `rec#merge`, …) and destructured bindings (`node#Call`, `node#Path`, …). `compileStoredLower.ts:147` spells `Transition<State, Input, Emit, Supplied>` behind `compile/stored#transition`, and the census cannot see it. The walker also does not descend into an interface named in a parameter type (an options interface whose field spells `Transition<…>`), and its registry rule ("returned by one, taken by another") has no return walk yet.

*Proposed change.* Walk the checker's signatures, not the syntax: `checker.getSignaturesOfType(type, SignatureKind.Call)`, then `signature.getDeclaration()` for the type nodes, which follows `stored.toUpdate` and `makeOp(...)` products to their declarations. Follow a referenced interface or alias declared in `src` one level into its members. With F4, the registry is "every interface that declares a variance record". A new generic declares itself, so no return-and-take inference is needed. Add a census self-test, a fixture export made each of the three missed ways, so the walker's coverage is itself killable.

### M3. Effect's convention is declared variance plus a branded variance record; adopting it answers Q2 and Q7 and gives the accessors one source (Medium)

*Evidence.* The note says `Top` is "how Effect's own Schema is consumed". Half of that is right. Effect's consumers take `S extends Schema.Top` and read `S['Type']`, but Effect's `Top` is not field-wise. It is `Bottom` at its extremes (`Schema.d.ts:571`), and it gets there because `Bottom` annotates every parameter (`Bottom<out T, out E, …, in out TypeParameters …>`, `:262`), with `any` where a parameter is `in out`. `Effect<out A, out E, out R>` carries `readonly [TypeId]: Variance<A, E, R>` (`Effect.d.ts:105-141`), and `Types.Covariant`, `Contravariant` and `Invariant` are the markers (`Types.d.ts:605-677`). So Effect declares variance, brands values nominally by a `unique symbol`, and keeps the parameters in one place. The note's `Top` is structural, which differs from the runtime's identity: `isTransition` is a prototype check (`transitionRecorded.ts:87-90`). Its accessors read whichever field happens to carry a parameter (`InputOf` reads the guard's environment, `SuppliedOf` an optional phantom).

*Proposed change (one idea, Effect's): a generic's parameters are declared once, in a branded variance record; `Top` is every field at its top, the record included.*

- Each consumed generic gets `readonly [TransitionTypeId]: { _S: Types.Invariant<S>; _I: Types.Contravariant<I>; _E: Types.Covariant<E>; … }` (rule 22: the symbol is the typed reference), and `in`/`out`/`in out` annotations on every parameter, so a field added at the wrong polarity is TS2636 at the interface. This is the part of candidate B that costs nothing: no split parameter lists.
- The record's top is derived, not hand-written: `{ readonly [K in keyof V]: (_: never) => unknown }` covers all three markers (probe 6, V1). That answers Q2. The field-wise tops of the other fields stay hand-written, restricted to the fields bodies and runtime readers read, and still held by the universal line.
- Accessors read the record, non-distributively, at the polarity of the question (H1): `InputOf<X> = [X] extends [{ readonly [TypeId]: { readonly _I: Types.Contravariant<infer I> } }] ? I : never`. Probe 6: inline inference holds (V3), the error lands on the literal (V3-neg), unions intersect (V4), and `StateOf` is exact.
- The brand makes `Top` nominal. A structural lookalike is refused (probe 6, V2), which matches `isTransition`, and Q7's hand-built incoherent Kept spec (probe 4 of the note, K-hole) can no longer be written as a bare literal.

*What it breaks and costs.* One field and the annotations are added to each of about ten interfaces, and every constructor sets the brand on the prototype (`transitionProto` exists already). The accessors move from `machineTypes.ts` as the note already plans. Roughly a day on top of step 2's estimate. It replaces D's reliance on "which field carries which parameter", which is the next drift after `Supplied` and `Relation`'s second end.

### M4. Error landing in the table depends on the checker version (Medium)

*Evidence.* The table proves landing with `@ts-expect-error` on the literal's line. `traps-types.md` ("TypeScript 7.1 reports a mismatch on the argument, not the property") records that tsrs and 7.1 land a mismatch on the argument while `tsc` 7.0.2 lands it on the property, so a directive above a property line inside a multi-line object goes unused under one of them. The census as proposed adds a third checker (TypeScript 6) reading the same rows. All of this review's negatives put the offending argument on a line of its own and were used under tsrs. That layout is what keeps them the same under 7.0.2.

*Proposed change.* State the row rule in §3.1: in a negative row the whole offending argument is on one line, and landing is asserted per argument, never per property. Answer Q5 accordingly (below).

### M5. The cost is right only with the funnel, and the order can move the live defects forward (Medium)

*Evidence.* §4 counts published signatures (~180). Without H2's funnel the internal spellings above, about 500 in `src`, are on the critical path, and the estimate roughly doubles. The two live defects (D9: `Sql.toUpdate` refuses supplied values; D10: `Drizzle.toUpdate` widens its input, `drizzle.ts:443-445`) and M1 are fixable today with the threaded form (all five parameters, `NoInfer` on the input), yet the note schedules them inside step 2, behind other agents' files.

*Proposed change.* Step 0: rows D9, D10 and D11 and their instance fixes now, with the full threaded generic, recorded as interim under rule 42. Then the census (step 1). Then the families in the least contended files (Kept, Relation, Operation, Fn: steps 3 and 4) while `abstract/**`, `prove/**` and `sql*` settle. Then `Transition` with the funnel. Keep 6 to 8 days on that condition, plus about a day for M3.

### L1. Guards are constructors of the view and are not in the plan (Low)

`isTransition` narrows to `Transition<unknown, unknown, unknown, unknown, unknown>` (`transitionRecorded.ts:89`), which the note's own probe 1 (A3) shows no real transition fits. A value narrowed by the guard can be passed to nothing that infers its parts. Each `is*` guard of a consumed generic narrows to its `Top` and gets a constructor row (the note does this only for `isExpr`).

### L2. An accessor already emits `any` (Low)

`InputServicesOf` matches `Schema.Codec<any, any, infer R, any>` (`machineTypes.ts:30`), which emits `any` in declarations (rule 16). Every parameter of `Codec` is `out`, so `Codec<unknown, unknown, infer R, unknown>` is the same test. The accessors that move in step 2 are written without `any`, and the census's "no `any` in a published parameter" check extends to exported type aliases.

### L3. Jev scope (Low)

Step 2 (~35 signatures plus the skill reference) exceeds Jev's limits (about 20k characters and 10 hunks per run). Name the split in §4: one run per file (`--include` each), `--max-hunks` raised, and the skill reference in its own run.

### L4. Documentation of the pattern (Low)

Hover and the generated inventory (rule 41) will show `<X extends Transition.Top>(table, transition: X, input: NoInfer<InputOf<X>>)`, which says less than `Transition<State, Input>` until the call is written. The skill reference (`references/metakit.md`) needs one paragraph explaining `Top` where it first appears ("any transition; pass the value, the other arguments are read from it"), with one compiled snippet. Each consumer's doc comment names the parts it reads.

## Answers to Q1 to Q8

- **Q1 (D or B).** D's consumer form, not B's split. The two are equal at the call site: both are `X extends Top` plus accessors (probes 1, 2 and 6 give the same inference and landing). B's real gain is compiler-checked polarity, and the note can have it without splitting anything: annotate every parameter (`in`, `out`, `in out`), as Effect does. B's other gain, partial tops, comes from the accessor and constraint form (§1.3, probe 3 J1). The note's cost claim against B is overstated. Declared as `interface Transition<S, …> extends TransitionOf<S, S, …>`, error messages print `Transition<…>`, and only `Top` prints doubled. The split is still not worth ten interfaces. Do not split `Transition` alone: a second shape for the most-consumed generic is the "second concept" risk. Adopt M3.
- **Q2 (hand-written or derived).** The variance record's top is derived by one mapped type (M3). The other fields stay hand-written and held by the universal line. Do not derive a recursive `TopOf<X>`: it would put a conditional into every constraint and every hover, which is what the note fears. The universal line checks that `Top` is wide enough, not that it is narrow enough. The brand closes the "too wide" side for lookalikes, and one negative per family (a neighbouring generic refused) covers the rest.
- **Q3 (an arm's state).** Contravariant, as today (the guard and writes at `S`, no `stateSchema` at `S`), plus the runtime fix that keeps the machine's Schema as a carried owner (H3). The note's description of today's behaviour is inverted.
- **Q4 (name).** `Top`. It matches `Schema.Top`, and `Any` would sit beside the values `Relation.any`, `Arr.any`, `Kept.any` and `Expr.any` that differ only by case. Keep MetaKit's `…Of` accessors (the census counts 12 published consumers of `StateOf`, 10 of `EnvOf` and 5 of `RowOf`). Effect's bare form (`Transition.Input<X>`) would collide with field and constructor names. `Expr.Top<A>` breaks "`Top` has no parameters". Make `Expr.Top` the parameterless `Expr<never, unknown>` and keep `Expr<never, A>` where a result type is meant.
- **Q5 (TypeScript 6 in the census).** The census reads syntax and symbols only (registry, spelling, coverage, `OPEN(` count). These are deterministic across versions, and TypeScript 7 has no compiler API to use instead. Its semantic diagnostics are limited to the universal lines (plain assignability, no landing), which is enough to kill the "narrow a `Top` field" mutation. The table's rows stay with tsrs (the gate) and `tsc` (CI's verdict). Measured: the prototype builds and walks the program in 6 s.
- **Q6 (`Fn`'s result invariance).** A row of its own, not phase 1. The cause is two places, not one: `ensuresClauses: Expr<EnsuresEnv<P, R>, …>` holds `R` at `in` (legitimately: a postcondition reads the result), and `returns`' conditional parameter (`fnTypes.ts:321-323`) is invariant. Annotating `out R` would be refused by the first. The fix is a design question (an `Fn` returning `1` viewed as returning `number` must keep its `ensures` sound), and phase 1's field-wise top does not need it.
- **Q7 (hand-built Kept specs).** Brand them, through M3's variance record: a spec without the constructor's brand is not a spec. Coherence stays with the constructors, as the note says, and the brand is what makes "only constructors make them" true. The per-entry generic stays rejected, for the note's reasons.
- **Q8 (D8).** Build it (`CLAUDE.md`, "Scope: build the feature"). `machineEachInput.ts` already puts a single key's field beside the child's input and nests under `input` when the field name collides. A composite key's fields (`tenant`, `sku`) extend that rule without a new concept. Until it lands, the type must refuse what the runtime refuses: both forms get the brand naming the composite key, so the Schema form stops being "accepted by the type and refused at definition time".

## Searches (rule 36)

- Published consumers per generic: the note's census prototype, rerun (6 s; counts match §2: `Transition` 31 consumers, 26 offending).
- Callable exports the walker cannot read: the variant in the appendix, 50 found (M2).
- Spellings in `src` (the internal cost, H2 and M5): `grep -rnE "\bTransition<"` gives 182 lines in 90 files (`transitionShape.ts` excluded). `Migration`/`MachineMigration`/`ReversibleMigration` 70, `Machine<` 72, `Fn<` 64, `CollectionOp|FoldSpec|JoinOp<` 67, `Relation<` 33, `Policy<` 18.
- `any`-typed fallbacks of published overloads: `migrationMake.ts:393` (M1). `keptMake.ts:356` is the implementation signature, not exposed.
- Who decides an arm's state check: `withStateSchema` (`machineTypes.ts:250`), called from `makeOver` (`machineMake.ts:967`); no other place adds the machine's Schema as an owner (H3).

## Appendix: probes

Each file was checked with `pnpm typecheck:fast packages/metakit` and then deleted. Errors reported by tsrs follow each probe. Other agents' in-progress files reported nothing during these runs.

### Probe 1 (`zz-dr3-1.test-d.ts`): call-site inference, `X extends Top` against the threaded generic

```ts
// Design review of item 69 phase 1, probe 1: call-site inference of `X extends Top` against the
// fully threaded generic, with the constructor called inline in the consumer's argument.
import { Option, Schema } from 'effect'
import type { Pipeable } from 'effect'
import { Num, Transition } from '@doeixd/metakit'
import type { Expr } from '@doeixd/metakit/expr'
import * as Machine from '@doeixd/metakit/machine'
import type * as Path from '@doeixd/metakit/path'

type Codec = Schema.Codec<unknown, unknown, unknown, unknown>
type W = Transition.Transition<never, never, unknown, never>['writes'][number]
interface Top extends Pipeable.Pipeable {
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
type StateOf<X> = X extends { readonly stateSchema: Option.Option<Schema.Codec<infer S, any, any, any>> } ? S : never
type InputOf<X> = Machine.InputOf<X>
type SuppliedOf<X> = Machine.SuppliedOf<X>

// The proposed form, with Sql.toUpdate's whereId selector and a supplied option.
declare const viaTop: <X extends Top, K extends keyof StateOf<X> & string>(
  table: string,
  t: X,
  input: NoInfer<InputOf<X>>,
  options?: {
    readonly whereId?: { readonly field: Path.Selector<StateOf<X>, K>; readonly value: NoInfer<StateOf<X>[K]> }
    readonly supplied?: NoInfer<SuppliedOf<X>>
  },
) => X
// The alternative the trap also names: thread every parameter, no default.
declare const viaAll: <S, I, E, Sup, R, K extends keyof S & string>(
  table: string,
  t: Transition.Transition<S, I, E, Sup, R>,
  input: NoInfer<I>,
  options?: {
    readonly whereId?: { readonly field: Path.Selector<S, K>; readonly value: NoInfer<S[K]> }
    readonly supplied?: NoInfer<Sup>
  },
) => Transition.Transition<S, I, E, Sup, R>

const Acct = Schema.Struct({ id: Schema.String, a: Schema.Int, s: Schema.Literals(['open', 'shut']) })

// I1: inline make, inline literal input, inline selector: all infer.
const r1 = viaTop(
  'accts',
  Transition.make({
    state: Acct,
    input: Schema.Struct({ s: Schema.Literals(['open', 'shut']) }),
    apply: ({ state, input }) => [Transition.set(state.s, input.s)],
  }),
  { s: 'open' },
  { whereId: { field: each => each.id, value: 'a1' } },
)
type R1In = InputOf<typeof r1>
const r1in: R1In = { s: 'shut' }
// @ts-expect-error I1-neg: a literal outside the union, error on the literal
viaTop('accts', Transition.make({ state: Acct, input: Schema.Struct({ s: Schema.Literals(['open', 'shut']) }), apply: () => [] }), { s: 'nope' })
viaTop(
  'accts',
  Transition.make({ state: Acct, input: Schema.Struct({ s: Schema.Literals(['open', 'shut']) }), apply: () => [] }),
  { s: 'open' },
  // @ts-expect-error I1-neg2: whereId's value is a string field, error on the value
  { whereId: { field: each => each.id, value: 1 } },
)
viaTop(
  'accts',
  Transition.make({ state: Acct, input: Schema.Struct({}), apply: () => [] }),
  {},
  // @ts-expect-error I1-neg3: a field the state lacks
  { whereId: { field: each => each.nope, value: 'x' } },
)

// I2: the same calls through the threaded generic.
viaAll(
  'accts',
  Transition.make({
    state: Acct,
    input: Schema.Struct({ s: Schema.Literals(['open', 'shut']) }),
    apply: ({ state, input }) => [Transition.set(state.s, input.s)],
  }),
  { s: 'open' },
  { whereId: { field: each => each.id, value: 'a1' } },
)
// @ts-expect-error I2-neg
viaAll('accts', Transition.make({ state: Acct, input: Schema.Struct({ s: Schema.Literals(['open', 'shut']) }), apply: () => [] }), { s: 'nope' })

// I3: supplied values, inline.
viaTop(
  'accts',
  Transition.make({
    state: Acct,
    input: Schema.Struct({ by: Schema.Int }),
    supplied: { now: Schema.Int },
    apply: ({ state, supplied }) => [Transition.set(state.a, Num.add(state.a, supplied.now))],
  }),
  { by: 1 },
  { supplied: { now: 3 } },
)
viaTop(
  'accts',
  Transition.make({ state: Acct, input: Schema.Struct({}), supplied: { now: Schema.Int }, apply: () => [] }),
  {},
  // @ts-expect-error I3-neg: supplied value of the wrong type
  { supplied: { now: 'x' } },
)

// I4: a machine's arm.
const Bank = Machine.make({
  state: Acct,
  transitions: {
    Bump: Transition.make({ state: Acct, input: Schema.Struct({ by: Schema.Int }), apply: () => [] }),
  },
})
viaTop('accts', Bank.transitions.Bump, { by: 1 }, { whereId: { field: each => each.id, value: 'x' } })
// @ts-expect-error I4-neg
viaTop('accts', Bank.transitions.Bump, { by: 'x' })

// I5: a union of two transitions: what does each form admit?
declare const flag: boolean
const Plain = Transition.make({ state: Acct, input: Schema.Struct({ by: Schema.Int }), apply: () => [] })
const Status = Transition.make({ state: Acct, input: Schema.Struct({ s: Schema.Literals(['open', 'shut']) }), apply: () => [] })
viaTop('accts', flag ? Plain : Status, { s: 'open' }) // I5-top: does the distributive accessor admit Status's input for Plain?
viaAll('accts', flag ? Plain : Status, { s: 'open' }) // I5-all
type U = InputOf<typeof Plain | typeof Status>
export const _u: U = { s: 'open' } // I5-union: the accessor of a union is the union of inputs
export const _r = { r1, r1in }
```

tsrs reported (one error; every directive used):

```text
zz-dr3-1.test-d.ts(130,17): error TS2379: Argument of type 'Transition<…, { readonly by: number; }, …> | Transition<…>' is not assignable to parameter of type 'Transition<…, { readonly by: number; }, ne…'   (I5-all: the threaded generic refuses the union; I5-top compiled)
```

### Probe 2 (`zz-dr3-2.test-d.ts`): landing, exactness, non-distributive accessor, bodies, Q3

```ts
// Design review probe 2: where errors land, exact accessor results after inline inference, a
// non-distributive accessor for unions, the generic body, and Q3 (AnyTransition's variance).
import { Option, Schema } from 'effect'
import type { Pipeable } from 'effect'
import { expectTypeOf } from 'vitest'
import { Transition } from '@doeixd/metakit'
import type { Expr } from '@doeixd/metakit/expr'
import * as Machine from '@doeixd/metakit/machine'

type Codec = Schema.Codec<unknown, unknown, unknown, unknown>
type W = Transition.Transition<never, never, unknown, never>['writes'][number]
interface Top extends Pipeable.Pipeable {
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
type InputOf<X> = Machine.InputOf<X>
// Non-distributive: `when`'s env is `in`, so inference over a union intersects the candidates.
type InputOfND<X> = [X] extends [{ readonly when: Expr<Transition.TransitionEnv<never, infer I, never>, boolean | null> }]
  ? I
  : never

declare const viaTop: <X extends Top>(t: X, input: NoInfer<InputOf<X>>) => X
declare const viaTopND: <X extends Top>(t: X, input: NoInfer<InputOfND<X>>) => X

const Acct = Schema.Struct({ id: Schema.String, a: Schema.Int })
const Lit = Schema.Struct({ s: Schema.Literals(['open', 'shut']) })

// L1: the error lands on the literal, with the constructor inline.
viaTop(
  Transition.make({ state: Acct, input: Lit, apply: () => [] }),
  // @ts-expect-error L1: on the literal line, not the transition's
  { s: 'nope' },
)
// L2: exact accessor after inline inference (no widening by the contextual Top).
const t2 = viaTop(Transition.make({ state: Acct, input: Lit, apply: () => [] }), { s: 'open' })
expectTypeOf<InputOf<typeof t2>>().toEqualTypeOf<{ readonly s: 'open' | 'shut' }>()
expectTypeOf<Machine.SuppliedOf<typeof t2>>().toEqualTypeOf<Path.EnvOf<{}>>()

// U1: the non-distributive accessor over a union.
declare const flag: boolean
const Plain = Transition.make({ state: Acct, input: Schema.Struct({ by: Schema.Int }), apply: () => [] })
const Status = Transition.make({ state: Acct, input: Lit, apply: () => [] })
type UND = InputOfND<typeof Plain | typeof Status>
expectTypeOf<UND>().toEqualTypeOf<{ readonly by: number } & { readonly s: 'open' | 'shut' }>()
// @ts-expect-error U1-neg: Status's input alone is no longer enough for a value that may be Plain
viaTopND(flag ? Plain : Status, { s: 'open' })
viaTopND(Status, { s: 'open' }) // U1-pos

// B1: a generic body relays to another Top consumer with no cast.
export const relay = <X extends Top>(t: X, input: NoInfer<InputOf<X>>): X => viaTop(t, input)
// B2: a generic body hands its value to a reader typed by the threaded generic.
declare const evalLike: <S, I, E, Sup, R>(t: Transition.Transition<S, I, E, Sup, R>, input: I) => void
// @ts-expect-error B2: X extends Top is no Transition<…>, so a body needs a Top-typed reader or a cast
export const body = <X extends Top>(t: X, input: NoInfer<InputOf<X>>): void => evalLike(t, input)
// B3: inside the body, what the accessor gives of the bound alone.
expectTypeOf<InputOf<Top>>().toBeNever()

// Q3: what AnyTransition<State> admits. Narrow state = an arm whose state is a subtype.
type Wide = { readonly id: string; readonly a: number }
type Narrow = { readonly id: string; readonly a: 1 }
declare const overNarrow: Transition.Transition<Narrow, { readonly by: number }>
declare const overWide: Transition.Transition<Wide, { readonly by: number }>
declare const take: <X>(x: X) => void
take<AnyT<Wide>>(overNarrow) // Q3-a: arm over a narrower state under a wider machine
take<AnyT<Narrow>>(overWide) // Q3-b: arm over a wider state under a narrower machine
take<AnyT<unknown>>(overWide) // Q3-c: AnyMachine's AnyTransition<unknown>
import type { AnyTransition as AnyT } from '../src/machineTypes.js'
import type * as Path from '../src/path.js'
```

tsrs reported:

```text
zz-dr3-2.test-d.ts(71,18): error TS2345: Argument of type 'Transition<Narrow, { readonly by: number; }, never, NoSupplied, unknown>' is not assignable to parameter of type 'AnyTransition<Wide>'.  … Type 'Wide' is not assignable to type 'Narrow'.   (Q3-a)
zz-dr3-2.test-d.ts(73,21): error TS2345: Argument of type 'Transition<Wide, …>' is not assignable to parameter of type 'AnyTransition<unknown>'. … Type 'unknown' is not assignable to type 'Wide'.   (Q3-c)
```

Q3-b (line 72) compiled.

### Probe 3 (`zz-dr3-3.test-d.ts`): `Migration.chain`, Q3 at `Machine.make`, the two-value constraint form

```ts
// Design review probe 3: Migration.chain's `any` overload, Machine.make over arms of another state
// (Q3), and a two-value consumer constrained through an accessor (the Kept.join form of §1.3).
import { Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Relation from '@doeixd/metakit/relation'
import * as Kept from '@doeixd/metakit/kept'

// M1: a two-hop chain whose hops do not meet. The typed overloads refuse it; does the `any` one admit it?
declare const m12: Migration.Migration<{ readonly v: 1 }, { readonly v: 2 }>
declare const m34: Migration.Migration<{ readonly v: 3 }, { readonly v: 4 }>
export const broken = Migration.chain(m12, m34) // M1: the runtime throws "step 0 toSchema does not match"
export const ok = Migration.chain(m12)

// Q3 at Machine.make: arms over a state narrower and wider than the machine's.
const Wide = Schema.Struct({ id: Schema.String, a: Schema.Int })
const Narrow = Schema.Struct({ id: Schema.String, a: Schema.Literal(1) })
const overNarrow = Transition.make({ state: Narrow, input: Schema.Struct({}), apply: () => [] })
const overWide = Transition.make({ state: Wide, input: Schema.Struct({}), apply: () => [] })
export const q3a = Machine.make({ state: Wide, transitions: { overNarrow } }) // Q3-a
export const q3b = Machine.make({ state: Narrow, transitions: { overWide } }) // Q3-b

// J1: the two-value constraint form with an inline relation and an inline fold.
const Order = Schema.Struct({ id: Schema.Int, dept: Schema.String, cents: Schema.Int })
const Dept = Schema.Struct({ id: Schema.String })
type FromOf<R> = R extends Relation.Relation<unknown, infer F> ? F : never
declare const joinTop: <R extends Relation.Relation<unknown, unknown>, F extends Kept.FoldSpec<FromOf<R>, unknown>>(
  relation: R,
  fold: F,
) => [R, F]
joinTop(
  Relation.define({ name: 'Order.dept', from: Order, to: Dept, by: o => o.dept, key: d => d.id }),
  Kept.sum(Order, o => o.cents),
)
joinTop(
  Relation.define({ name: 'Order.dept', from: Order, to: Dept, by: o => o.dept, key: d => d.id }),
  // @ts-expect-error J1-neg: a fold over the parent, error on the fold
  Kept.sum(Dept, d => d.id.length),
)
```

tsrs reported:

```text
zz-dr3-3.test-d.ts(21,63): error TS2769: No overload matches this call. … Type 'Transition<{ readonly id: string; readonly a: 1; }, …>' is not assignable to type 'AnyTransition<{ readonly id: string; readonly a: number; }>'.   (Q3-a)
```

M1 (`chain(m12, m34)`, line 13) and Q3-b (line 22) compiled.

### Probe 4 (`zz-dr3-4.test.ts`, runtime): Q3-b run

```ts
// Design review probe 4 (runtime): an arm over a wider state, admitted by Machine.make's type
// over a narrower state (Q3-b): does a step keep the machine's own Schema?
import { Schema } from 'effect'
import { expect, test } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Wide = Schema.Struct({ id: Schema.String, a: Schema.Int })
const Narrow = Schema.Struct({ id: Schema.String, a: Schema.Literal(1) })
const SetFive = Transition.make({
  state: Wide,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.a, 5)],
})
const M = Machine.make({ state: Narrow, transitions: { SetFive } })

test('Q3-b: a wider arm writes a value the machine state Schema refuses', () => {
  const [next] = Machine.update(M, { id: 'x', a: 1 }, { _tag: 'SetFive', input: {} })
  // Report what happened: refused (state kept) or written outside Narrow.
  console.log('Q3-b next state:', JSON.stringify(next))
  expect(next).toBeDefined()
})
```

Vitest: `Test Files 1 passed`, stdout `Q3-b next state: {"id":"x","a":5}`.

### Probe 5 (`zz-dr3-5.test-d.ts`): the `parts` funnel

```ts
// Design review probe 5: a body behind `X extends Top` that returns a typed part, with and without
// one typed funnel (`parts`), and whether the funnel round-trips each constructor's type exactly.
import { Option, Schema } from 'effect'
import type { Pipeable } from 'effect'
import { expectTypeOf } from 'vitest'
import { Transition } from '@doeixd/metakit'
import type { Expr } from '@doeixd/metakit/expr'
import * as Machine from '@doeixd/metakit/machine'

type Codec = Schema.Codec<unknown, unknown, unknown, unknown>
type W = Transition.Transition<never, never, unknown, never>['writes'][number]
interface Top extends Pipeable.Pipeable {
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
type StateOf<X> = [X] extends [{ readonly stateSchema: Option.Option<Schema.Codec<infer S, any, any, any>> }] ? S : never
type InputOf<X> = Machine.InputOf<X>
type EmitOf<X> = TE<X>
type SuppliedOf<X> = Machine.SuppliedOf<X>
type ServicesOf<X> = Machine.InputServicesOf<X>
type Parts<X> = Transition.Transition<StateOf<X>, InputOf<X>, EmitOf<X>, SuppliedOf<X>, ServicesOf<X>>

// The funnel: the one place a Top-typed value is read back as its threaded generic.
declare const parts: <X extends Top>(t: X) => Parts<X>
// A reader written with the threaded generic, as ~150 internal signatures are today.
declare const stepLike: <S, I, E, Sup, R>(t: Transition.Transition<S, I, E, Sup, R>, state: S, input: I) => S

// P1: the body with the funnel needs no cast and returns StateOf<X>.
export const runViaParts = <X extends Top>(t: X, state: NoInfer<StateOf<X>>, input: NoInfer<InputOf<X>>): StateOf<X> =>
  stepLike(parts(t), state, input)

// P2: round-trip exactness per constructor.
const Acct = Schema.Struct({ id: Schema.String, a: Schema.Int })
const Plain = Transition.make({ state: Acct, input: Schema.Struct({ by: Schema.Int }), apply: () => [] })
const Timed = Transition.make({
  state: Acct,
  input: Schema.Struct({ by: Schema.Int }),
  supplied: { now: Schema.Int },
  apply: () => [],
})
const Emits = Transition.make({
  state: Acct,
  input: Schema.Struct({}),
  apply: () => [],
  emits: () => [Transition.emit('Bumped', {})],
})
const Bank = Machine.make({ state: Acct, transitions: { Plain, Timed } })
expectTypeOf<Parts<typeof Plain>>().toEqualTypeOf<typeof Plain>() // P2-plain
expectTypeOf<Parts<typeof Timed>>().toEqualTypeOf<typeof Timed>() // P2-timed
expectTypeOf<Parts<typeof Emits>>().toEqualTypeOf<typeof Emits>() // P2-emits
expectTypeOf<Parts<typeof Bank.transitions.Timed>>().toMatchTypeOf<Transition.Transition<typeof Acct.Type, { readonly by: number }, never, Machine.SuppliedOf<typeof Timed>, never>>() // P2-arm
import type { TransitionEmit as TE } from '../src/machineTypes.js'
```

tsrs reported nothing for this file.

### Probe 6 (`zz-dr3-6.test-d.ts`): the Effect-style variance record on a model

```ts
// Design review probe 6: the Effect-style alternative on a model of Transition. One branded variance
// record per generic (Effect's `[TypeId]: Variance<…>` with `Types.Covariant`/`Invariant`), its top,
// accessors reading the record, and what that gives on the probes of 1 and 2.
import type { Schema, Types } from 'effect'
import { expectTypeOf } from 'vitest'

declare const TId: unique symbol
interface Variance<S, I, E> {
  readonly _S: Types.Invariant<S>
  readonly _I: Types.Contravariant<I> // the input is read, never produced, by a step
  readonly _E: Types.Covariant<E>
}
interface Guard<in Env> {
  readonly _env?: (env: Env) => void
}
// Annotated: TS checks every field against the declared polarity (TS2636 otherwise).
interface T<in out S, in I, out E = never> {
  readonly [TId]: Variance<S, I, E>
  readonly _tag: 'Transition'
  readonly stateSchema: Schema.Codec<S, unknown, unknown, unknown>
  readonly when: Guard<{ readonly state: S; readonly input: I }>
}
interface Top {
  readonly [TId]: { readonly _S: (_: never) => unknown; readonly _I: (_: never) => void; readonly _E: (_: never) => unknown }
}
type InputOf<X> = [X] extends [{ readonly [TId]: { readonly _I: Types.Contravariant<infer I> } }] ? I : never
type StateOf<X> = [X] extends [{ readonly [TId]: { readonly _S: Types.Invariant<infer S> } }] ? S : never

declare const make: <S, I, E = never>(s: Schema.Codec<S>, i: Schema.Codec<I>) => T<S, I, E>
declare const Acct: Schema.Codec<{ readonly id: string; readonly a: number }>
declare const Lit: Schema.Codec<{ readonly s: 'open' | 'shut' }>
declare const ByN: Schema.Codec<{ readonly by: number }>

// V1: every instance is assignable to the top: the universal line, now over the record alone.
export const isTop = <S, I, E>(t: T<S, I, E>): Top => t
// V2: a structural lookalike without the brand is no transition.
declare const take: <X>(x: X) => void
// @ts-expect-error V2: no brand, not a transition
take<Top>({ _tag: 'Transition', stateSchema: Acct, when: {} })

declare const viaTop: <X extends Top>(t: X, input: NoInfer<InputOf<X>>) => X
// V3: inline inference and landing.
viaTop(make(Acct, Lit), { s: 'open' })
viaTop(
  make(Acct, Lit),
  // @ts-expect-error V3-neg: on the literal
  { s: 'nope' },
)
// V4: unions: a contravariant record field intersects.
declare const flag: boolean
// @ts-expect-error V4: one member's input is not enough for a value that may be the other
viaTop(flag ? make(Acct, Lit) : make(Acct, ByN), { s: 'open' })
expectTypeOf<InputOf<T<{ readonly a: 1 }, { readonly by: number }> | T<{ readonly a: 1 }, { readonly s: 'x' }>>>().toEqualTypeOf<
  { readonly by: number } & { readonly s: 'x' }
>()
expectTypeOf<StateOf<ReturnType<typeof make<{ readonly a: 1 }, {}>>>>().toEqualTypeOf<{ readonly a: 1 }>()
// V5: the accessor of the bound inside a body.
expectTypeOf<InputOf<Top>>().toBeNever()
```

tsrs reported nothing for this file.

### Census variant: callable exports the walker cannot read

The note's prototype (lines 1 to 78, up to the walk) followed by:

```js

const missed = []
for (const { specifier, file } of entries) {
  const module = checker.getSymbolAtLocation(program.getSourceFile(file))
  for (const exp of checker.getExportsOfModule(module)) {
    const symbol = resolve(exp)
    if (!(symbol.flags & ts.SymbolFlags.Value)) continue
    const decl = symbol.valueDeclaration
    if (!decl) continue
    const type = checker.getTypeOfSymbolAtLocation(symbol, decl)
    const calls = type.getCallSignatures().length
    if (calls > 0 && signaturesOf(symbol).length === 0)
      missed.push(
        `${specifier}#${exp.name} (${ts.SyntaxKind[decl.kind]}${ts.isVariableDeclaration(decl) && decl.initializer ? ' = ' + ts.SyntaxKind[decl.initializer.kind] : ''})`,
      )
  }
}
const uniq = [...new Set(missed)]
console.log('callable exports the walker does not read:', uniq.length)
console.log(uniq.join('\n'))
```

Output: `callable exports the walker does not read: 50` (listed in M2).
