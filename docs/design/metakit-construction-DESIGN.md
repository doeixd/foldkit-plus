# MetaKit: meaning that cannot be built wrong (W12 item 75)

A design note for [W12 item 75](./metakit/workstreams/W12/item-75.md), decided in [row 293](./metakit/decisions/293.md) A and B. It covers three types that make a bad value hard to build (a checked state, a write's plan and its absence, a path's read) and three concepts that become one answer every reader reads (absence, a step's stages, refusal). It says what each door's signature becomes, what each builder of a write or a path becomes, each concept's seam-map cells before and after (rule 47), what it breaks, its size and its order.

**Status (2026-12-21).** Revised after the other-family design review ([Codex, 2026-12-21](./metakit/probes/design-review-construction-codex-2026-12-21.md), verdict *Rework*: H1–H9, M1–M7, L1–L2). The first draft (`32acf33d6`, 2026-12-19) is in git; its probe output is kept in the appendix as "first probes". This revision accepts 17 of the review's 18 findings and one in part (H1: its facts accepted, its recommended opaque handle rejected with a probe); the disposition table is §8. Docs only: no source was changed. Probes for the revision were two throwaway files, `packages/metakit/test/zz-probe-75r-types.test.ts` (checked with `pnpm typecheck:fast packages/metakit`, tsrs, and shown to be checked by a deliberate error) and `zz-probe-75r-run.test.ts` (run with `npx vitest run` from the repository root), at `095d3eeae`, then deleted. Claims marked *by reading* were read in the source and not probed.

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest; correct by construction before checked; state the seams.

## 0. The problem, and the idea

Each of the worst defects of 2026-12-19 needed a value that should never have existed:

- `#870`: a step was handed a state its own Schema refuses, and five doors gave it back as a success. Row 291 made the step refuse it at run time (`Why.State`). Nothing stops a typed caller building that state and passing it, and learning about it only from a refusal, or never through `Machine.update`, which turns every refusal into "nothing happened".
- `#880`: a loaded write carried `nullable: true`, a boolean that summarised its place's absence and lost which absence. Row 290 replaced it with a carried descriptor; a write's plan is still optional, and a reassembled write can carry a stale one (§2.1, probe P7).
- `#875`: the artifact decoder adopted a path's read forms from the wire. A path can still be built with no forms, and `undefined` silently means "read everything by its runtime shape".

The idea has two halves.

1. **Make the bad value hard to build, and say exactly how hard.** A state enters a door typed as checked; a write is built from its equation and its place's Schema by one maker; a path's read is built by one maker that binds its positions, forms and Schema together. A literal, a direct spread, a Schema brand or a hand-assembled node is a compile error on its own line.
2. **Write each settled concept once, as data.** Where a concept's answer is a finite map (what a `null` stores for each absence; which stages check a whole Schema), it is one exported table in an Effect-free leaf, and each reader interprets it. Where the answer depends on more than a finite key (whether a refusal is a counterexample depends on the claim; which refusal comes first depends on what the pipeline observed), the design names what the answer depends on and who computes it, and does not pretend a table holds it.

**What the types do not do.** The review's H1 showed that a generic function that returns its argument's type after changing it (a generic spread, `Object.assign`, `structuredClone`, Foldkit's `makeModifyFieldsFor`) keeps any static mark, of any representation, opaque handles included (probe P1). TypeScript cannot say "made only by this function" against such code. So the claim is narrower than the first draft's: **the types make the ordinary typed path right and refuse the common wrong constructions on their line; the runtime check at every door stays the verdict**, and MetaKit's own published functions never act as such a transformer (a census, §6.3). The first draft's sentence "a type with one maker" is withdrawn.

## 1. (a) A checked state

### 1.1 What exists today

Row 291 has landed: the `State` stage copies the start and checks it against every owner the step keeps, and refuses `Why.State({ at })`. The other spellings of "is this state a value of the Schema" are:

| Where | What it does | Source |
| --- | --- | --- |
| The `State` stage | Copies the start, checks each owner in order, refuses `State`, `Unreadable` or `Unavailable` at `State` (and, by mistake, `Invalid(Selection)`: P9) | `writtenStage.ts` |
| The lowered `State` stage | The same over plain checks, with marks per `PortableCheck` | `loweredWritten.ts`, `loweredWrittenCheck.ts` |
| A loaded step | The carried owner checks (row 290 B) | `bundleLoadable.ts`, `interpreterLoad.ts` |
| `Machine.make`'s start, `Machine.startsOf` (published), History's starts, Temporal's and reachability's `from` | Check the root Schema only and throw text | `machineStart.ts` (`checkedState`, `startsOf`), `historyBuild.ts`, `temporalBfs.ts` |
| `Journal.open` | Its own checker and error | `journalOps.ts` (`JournalInvalidStartError`) |
| History's runner | Its history value codec's decode | `historyRunner.ts` |
| The reference's marks | Values known to pass, per Schema node | `stepCheck.ts` (`passedOf`) |

### 1.2 The candidates, measured

The review asked for a decision between a mark on the state and an opaque handle by soundness and call-site cost. The probe (P1, P2) put the same operations to each:

| Operation, then passed to a door | Mark with a TypeScript `private` member (first draft) | Mark with an ECMAScript `#private` member (this revision) | Opaque handle `Admitted<S>` (`#payload`, private constructor, `.state` getter) |
| --- | --- | --- | --- |
| A literal | refused | refused | refused |
| A direct spread changing a field | refused | refused | refused |
| An Effect `Schema.brand('…')` value | refused | refused | refused |
| A generic `<T extends Account>(a: T) => ({ ...a, … })` | **accepted** | **accepted** | **accepted** |
| `Object.assign({}, checked, { … })` | **accepted** | **accepted** | **accepted** |
| `structuredClone(checked)` | **accepted** | **accepted** | **accepted** |
| A state that is `null` or `undefined` (`Schema.Null`, `NullOr(Int)` holding null) | **`never`**: unrepresentable | the value itself | wrapped |
| A state with a field named like the mark (`{ checkedState: string }`) | **`never`** | representable (a `#` name is no string key) | wrapped |
| Reading a field | `s.balance` | `s.balance` | `h.state.balance` |
| A no-op returns the same reference; a TEA Model is the state | yes | yes | only the handle; every view, `Equal`/`Hash` and encoding needs a rule for the handle |
| What the runtime does with a forged value | checks it whole: refuses it or admits it on its merits | the same | a forged handle has no payload: the door can only throw |

So the handle buys no static soundness the mark lacks: its type survives the same three generic operations. Its runtime story is worse, not better: a forged marked state is still a state and gets the full check, which refuses it or admits it if it is in fact a value of the Schema, while a forged handle is nothing a door can check. And it costs every reader of every state. **The opaque handle is rejected.** H1's facts are accepted: the static claim is narrowed (§0), and MetaKit's own transformers are fixed (§1.6, `applyObserved`).

The TypeScript `private` mark is rejected for H2: `S & Mark` is `never` for a nullish state and for a state with a field of the mark's name, both of which the API steps today. Effect's `Brand` stays rejected (a string key anyone can make; a spread keeps it). A brand indexed by the definition stays rejected: H4 shows a machine-checked state is not admitted by every arm anyway, so the index would promise what it cannot keep.

### 1.3 The type

```ts
// stateChecked.ts (new leaf)
declare class StateMark {
  #checked: true
}
/** A state a check admitted. Objects carry a mark a literal, a spread or a brand lacks; a scalar or `null` is checked whole at every door. */
export type Checked<S> = S extends object ? S & StateMark : S
```

What the probes showed:

- A literal, a direct spread and an Effect brand are refused on their own argument (P1; first probes T1, T4, T7). `check`, then a step, and a step's result into the next step infer with no annotation (first probes T2, T5).
- It distributes: `Checked<Account | null>` is `(Account & StateMark) | null`, so `null` passes as itself and nullish roots work (P2). A field named `checkedState`, or even `'#checked'`, does not collide (P2).
- Inside a generic door, a `Checked<S>` is assignable to `S` with no cast, and a plain `S` is not a `Checked<S>` (P10): the internal readers keep `State`, and only the one funnel (`markChecked`) casts.
- A union of checked members passes a door over the union (P2). Subtyping follows `S` (first probes T8).
- **A limit, stated:** a scalar or nullish state carries no mark, so a literal `5` passes a door for a refined `Int` root statically and is refused at the `State` stage. Scalar roots are rare, and a scalar's whole check is one comparison; a static check for them would need a wrapper, which §1.2 rejects.

`StateMark` is not exported. A cast `as Checked<…>` compiles, as every cast does; item 69's census lists a cast of a checked type outside `markChecked`.

### 1.4 What admits what (H4, H5)

**Every executable definition has an admission.** P5: `Transition.assemble` given parts with no state Schema and no carried owners gives a transition whose `keeps.written` is none, and it stepped `{ a: 0.5 }` past an `Int` field. `Interpreter.load` also takes an empty `keeps` structurally (*by reading*, `interpreterLoad.ts`). So the line is drawn by type: an executable definition (`Transition.Top`, what every door takes) carries a non-empty admission: the root owner's check, or for a loaded definition the carried plain check (row 290 B). Parts with no state Schema are `Transition.Part`: equations not yet placed (§2.3), accepted by `Machine.each`, `Machine.lift` and `assemble`, and by no door. `Interpreter.load` refuses a definition with no admission by name.

**Who checks what.** P4: in a machine over `{ a: Int }`, an arm `SetOne` over the same Schema stepped `{ a: 2 }` to `{ a: 1 }`, `Machine.affordances` listed both arms, and dispatching the arm `Keep`, whose own Schema needs an even `a`, refused `State`. That is a state a machine step produced, with no cast. Checking every arm's owners at admission would make the machine's domain the intersection of every arm's, which some machines leave empty, and every arm's result would have to satisfy every other arm. So:

- `Transition.check(t, s)` checks `t`'s owners: its root Schema and each carried one.
- `Machine.check(m, s)` checks the machine's own owners: its root Schema and the owners every arm shares (a lifted child's place, when every arm carries it). Not each arm's own.
- Dispatch keeps checking the selected arm's own owners at its `State` stage. A `Checked` machine state can therefore still be refused `State` by an arm, and that is the arm declining the state, not a caller's fault.

### 1.5 The one way in

```ts
/** `state` as the definition's check admits it, or the refusal naming where it is not a value of its Schema. */
export const check: <X extends Transition.Top | Machine.Top>(
  definition: X,
  state: NoInfer<StateOf<X>>,
) => Result.Result<Checked<StateOf<X>>, Refused>
```

- It is the `State` stage run alone over the owners §1.4 names: the same copy, the same order, the same marks, the same refusals. One code path.
- `Machine.check` is the same function re-exported beside `Machine.update`. `Result` matches `Transition.step`'s. A test writes `Result.getOrThrow(Transition.check(t, { … }))` once per scenario, or reads `machine.start`.

Further makers, each reaching the same code:

- **A step's result.** Every door returns `Checked<…>`, marked by `markChecked` at the end of `Written`.
- **A machine's start.** `Machine.make` checks `start` through `check`; `machine.start` is `Option<Checked<State>>` (first probes T10). `checkedState` and its own least-place order go. `Machine.startsOf` (published) becomes `check` over a list and is deleted from the barrel.
- **A checked codec** (M5): `Transition.checkedSchema(definition)` exists for a definition that carries its state codec with its full type. Its signature derives from that codec, not a guessed `Encoded`:

  ```ts
  export const checkedSchema: <X extends Transition.Top & HasStateCodec>(
    definition: X,
  ) => Schema.Codec<Checked<StateOf<X>>, EncodedOf<X>, DecodeServicesOf<X>, EncodeServicesOf<X>>
  ```

  Decoding runs the codec's decode, then `check`; a refusal is a structured Schema issue at the refusal's place carrying the `Refused`, never text. Encoding is the codec's. A machine's state Schema is erased to `unknown` in `machineTypes.ts` today, so machines get `checkedSchema` only once item 69 step 4's records keep the codec's type (`HasStateCodec`). History's runner keeps its own history value codec, which carries more than the state Schema, and composes `check` after its decode; it is not replaced by the state codec. Tests: a transformed Schema (`NumberFromString` in a field), round trips, a refusal's issue path.
- **The compiled forms** carry the same function lowered: `Compile.transition(t)` and `Compile.machine(m)` return a step with a `check` property over `Held<State>`, the lowered `State` stage alone.

### 1.6 Every door's signature (H5)

The rule: a function that runs a step, or answers about a whole state as the step's domain, takes `Checked<StateOf<X>>`. A function whose real input is a state known in part keeps `PartialEnv` (review's answer to the first draft's question 1). `S<X>` is `StateOf<X>`, `Ch` is `Checked`.

| Door | State parameter today | Becomes | Result state |
| --- | --- | --- | --- |
| `Transition.step`, `run`, `stepObserved` | `NoInfer<State>` | `NoInfer<Ch<S<X>>>` | `Ch<S<X>>` |
| `Transition.evaluateStep`, `Transition.stepWith` (published, used only by MetaKit's own tests and `src`) | `State` | internal: removed from the barrel; the tests import `src` | — |
| `Interpreter.step`, `run`, the `Interpreter` service's `step` | `NoInfer<State>` | `NoInfer<Ch<S<X>>>` | `Ch<S<X>>` |
| `Machine.dispatch`, `dispatchClient`, `update`, `stepObserved` | `NoInfer<State>` | `NoInfer<Ch<S<M>>>` | `Ch<S<M>>`; `update` returns its argument on a refusal (§1.8) |
| `Compile.transition`, `machine`, `machineClient` | `Held<State>` | `Ch<Held<S<X>>>` | `Ch<Held<S<X>>>`; plus `check` |
| `compile/stored` | returns module source, not a step (review H5) | unchanged; the module it prints exports the step and its `check` with the compiled types | — |
| A loaded step (`Interpreter.load`) | none typed | as `Interpreter.step`; a definition with no admission is refused at load | as the reference |
| `hostBatch` | raw state from the wire | not a typed door: a wire boundary, whose dispatch runs the lowered `State` stage on the state it was sent, as every door does; it gains nothing from the type | — |
| `History.author(…).start`, `History.authorContract`, `History.generated`, `History.recording`, `History.witness` (its `input.before`), `witnessTrace`, `record` | `StateOf<M>` | `Ch<S<M>>`; their own start checks go | — |
| History's runner | history codec decode | that decode, then `check` | `Ch<S<M>>` |
| `Journal.open` | `NoInfer<StateOf<M>>` | `NoInfer<Ch<S<M>>>`; `JournalInvalidStartError` goes | — |
| `Temporal.generate`, `reach`, `Machine.reachability` `from` | `ReadonlyArray<State>` | `ReadonlyArray<Ch<S<M>>>` | — |
| `Graph.reachable`, `Graph.resume` | `NoInfer<State>` | `NoInfer<Ch<S<X>>>` | — |
| `Transition.can`, `Machine.affordances`, `intent.can` | `PartialEnv` | unchanged: a partial state; a whole one is also a partial one. P4 shows `affordances` lists an arm whose own Schema refuses the state; that is the stated limit of `can.ts` (seam map, stage row's *Other answers*), not changed here | — |
| `Machine.applyObserved` and the lowered observed replay | `<State>(state: State, …) => State`: generic, so it keeps a mark while changing the value (H1; *by reading*, `transitionObserve.ts`) | typed from the definition: `(machine, state: Ch<S<M>>, writes) => S<M>`, a plain state, never `Checked`; the replayed value enters a door through `check` | `S<M>` |
| `Machine.make({ start })` | `S['Type']` | unchanged: a maker | — |

Call sites, in the shape the review recommends (rule 22's typed arm reference):

```ts
const initial = Option.getOrThrow(AccountMachine.start)
const withdraw = Machine.intent(AccountMachine.transitions.Withdraw)
const [next] = Machine.update(AccountMachine, initial, withdraw.message({ amount: 15 }))
Machine.affordances(AccountMachine, next)
```

A Model field holding a transition's state is declared with `Transition.checkedSchema(definition)` (first probes T9), and a machine's once step 4 keeps its codec type.

### 1.7 The marks stay per contract (H3)

The first draft shared one table of marks between the reference and the in-process compiled step. P3 refutes it: a compiled transition over `{ n: Int, o: Option(Int) }`, given a plain `{ _tag: 'Some', value: 3 }`, returned a frozen result registered in its marks, and the reference step refused that result `State`, because the reference admits only an Effect `Option` there. A shared mark would have let the reference admit it through its `known.has(value)` shortcut.

So: **one mark machinery, separate entries per admission contract.** `stateChecked.ts` holds the machinery (a weak set per owner token, frozen values only, a table with an untrusted index never entered: `loweredWrittenCheck.ts`'s exclusion kept). The reference keys by Schema node; the lowered runtime keys by `PortableCheck`. They share an entry only where an equivalence of the two predicates is established by a test over item 74's scope in both directions (Options, keyed tables, sets, nested forms), and none is claimed now. The type agrees: a `Checked<Held<S>>` reaches a reference door only where `Held<S>` is `S` (no `Option` in it), and there the reference's marks miss and it checks whole (P3's second row admitted the Effect-`Option` result, the first refused the plain one).

A value is `Checked` statically when a check returned it, and known to pass at run time, at an owner, when that owner's entries hold it. Only `State` and `Written` write the entries. A scalar, or a state holding a part that changes in place (a `Set`, a class instance), is checked again at every door, as today.

### 1.8 What stays checked, and `Machine.update` (H4)

The `State` stage runs at every door. A value in its owners' entries costs one lookup per owner; anything else (a cast, a generic transformer's result, a JavaScript caller, a state checked by another definition, two Schemas with one TypeScript type) is checked whole and refused `State` or admitted. Every guarantee of row 291 stays.

**`Machine.update` stays total.** The first draft had it throw a refusal blamed on the start. H4 shows a `Checked` machine state can be refused `State` by an arm's own Schema, so "a typed caller cannot reach it" was false, and a throw there would crash a TEA program on a legal state. `update` keeps its contract: a refused message leaves the state and emits nothing. `dispatch` is the structured refusal. A throwing door, if one is wanted, is a separate decision (§7, open).

## 2. (b) A write's plan and its absence

### 2.1 What exists today

Rows 288 to 290 have landed. What a `null` stores is decided in one kernel (`absenceShape.absentWriteOf`, `absenceWrite.heldAbsence`), and a bundle write carries a `PortableAbsence` (`bundleSchema.ts`), derived again by the decoder (`bundleDecode.ts`). What is left:

| Carrier or summary | Shape | Source |
| --- | --- | --- |
| A reference write's plan | `holds?` or `optionHold?`, **optional**, chosen by `hasKeyedOrSet`; spread from the parts' write | `transitionAssemble.ts` |
| A lowered plan | `PlanOf<K>` (`Plan`, `UnkeyedPlan`), whose `Absence` step holds `{ write, forms }`; read by `absenceHeld`, an Effect-free mirror of `heldAbsence` held only by agreement | `loweredHold.ts` (#887) |
| `Rec.make`'s held fields | `HoldPlanDescriptor`, hydrated | `writeHoldsCodec.ts` |
| Summary `nullWrite` | `'fits'` where a declared absence exists, else `'refused'` | `absence.ts`; read by `abstract/fits.ts`, `abstract/stepCheck.ts`, `prove/fits.ts`, `prove/transition.ts` |
| Summary `absentWrite` | `AbsentWrite`, including `'null'` for a Schema with no declared absence that may take `null` itself | `absence.ts`, `absenceShape.ts` |

`omitsNull` is gone: `transitionReplace.ts`, `ops/recSchema.ts` and `machineEachSubstitute.ts` read `absentWrite`, and `test/absence-readers.test.ts` and `test/absence-boundary.test.ts` hold the optional-in-a-union case. The first draft's suspected drift is closed (review, question 6).

Two facts the review found and the probes confirm:

- **Storage is not admission (H6).** P6: `Schema.Unknown` and `Schema.Date` both have `absentWrite` `'null'` and `nullWrite` `'refused'`; `Schema.is(Unknown)(null)` is true and `Schema.is(Date)(null)` false. A `null` stored there is a candidate for the place's own Schema to take or refuse, not a fit. The first draft's fifth form `opaque` made both look like a stored absence.
- **A missing plan is not one thing, and a plan can be stale (H7).** P7: a null written to `NullOr(Int)` carries neither `holds` nor `optionHold` and succeeds (the value is stored as it is, which is right). Reassembling a write first built for `Option(Int)` under `NullOr(Int)` kept the old `optionHold`, because `assemble` spreads the old write and adds nothing when the new plan is none; the rebound transition refused `Invalid` the null a fresh one stores.

### 2.2 The absence descriptor

```ts
// absenceTable.ts (new leaf, no imports): the forms, the fallback, and the table of §4.1
export const AbsenceForms = ['none', 'null', 'omitted', 'undefined'] as const
export type AbsenceForm = (typeof AbsenceForms)[number]
/** Where a place declares no absence: refuse a `null`, or store it for the place's own Schema to decide. */
export type Undeclared = 'refuse' | 'defer'

/** The absence a place's Schema declares: made only from that Schema, or derived again by a decoder. */
export declare class Absence {
  #made: true
  readonly forms: ReadonlySet<AbsenceForm>
  readonly undeclared: Undeclared // read only where `forms` is empty
}
```

- **Two facts, not one (H6).** The declared forms (the existing four) and, where there are none, the disposition: `'defer'` where a member may take `null` itself (`Unknown`, `Any`, a declaration), else `'refuse'`. From this one descriptor the table derives separately what a `null` stores, whether the write is *guaranteed* to fit, whether a read may give no value (`mayBeAbsent`: `forms.size > 0`, unchanged behaviour, so a declaration does not start reading as absent), and whether a witness may show an absence.
- **`write` is derived** (row 290 A narrowed; the review agrees once the descriptor is complete). The encoded descriptor keeps printing `write`, derived, so `PortableAbsence`, `Node.key` and artifact hashes do not move; a decoder derives it and compares.
- **A `#private` class** (H8): P8 showed a unique-symbol brand survives `{ ...absence, forms: … }`; a `#private` member does not.

### 2.3 A write is built from its equation (H7, review question 4)

```ts
/** How an executable write stores its value: as given, through a hold plan, or not at all at this target. */
export type WritePlan =
  | { readonly _tag: 'Store' }                         // the value is stored as it is (a plain place, a null onto `NullOr`)
  | { readonly _tag: 'Hold'; readonly plan: HoldPlan } // Options, absences, sets, keyed lists; recursion to an ancestor inside it
  | { readonly _tag: 'Impossible'; readonly why: Unwritable } // a variant-specific target no variant of the place has
```

- **One maker binds them.** `bindWrite(equation, stateAst)` (in `transitionAssemble.ts`) takes a `WriteEquation` (target and value term, no derived field) and the state Schema, and returns the executable write with its `variant` and its required `plan`. `assemble` maps equations through it; it never spreads a previous write, so no derived field survives a rebind. `holds` and `optionHold` merge into `plan`; `Compile` asks `containsKeyedOrSet(plan)` where it asked which field was set.
- **No Schema, no executable write.** A transition with no state Schema has equations only: it is a `Transition.Part` (§1.4), not a second write hierarchy. `Machine.each` and `Machine.lift` place parts; placement calls `bindWrite`, keeping a child's carried owners.
- **Every writer reads `WritePlan`:** the reference step, `Path.set`, `Rec.make`, `Rec.with`, `Arr.with`, an opaque body's writes, variant selection, the each patch, and both lowered plan families (`Plan` with keyed lists, `UnkeyedPlan` without, kept apart so a page with no keyed list keeps none of that code).

Makers of an `Absence`, and the census's list:

| Maker | Where | When |
| --- | --- | --- |
| `absenceAt(ast)` | `absenceShape.ts` | building a hold plan, a `Rec.make` field, a lift |
| `deriveAbsence(encoded, receiverAst)` | the decoders (`bundleDecode.ts`, `Artifact.decodeLoadable`, `hydrateHoldPlan`) | derives from the receiver's Schema and refuses an encoded descriptor that differs (row 290 C, already done for bundles) |
| `believedAbsence(encoded)` | `interpreterLoad.ts` only, not exported | `Interpreter.load` believes a definition this build wrote |

### 2.4 Every place that builds or reads a write, and what each becomes

| Place | Today | Becomes |
| --- | --- | --- |
| `transitionAssemble.ts` | spreads the part's write; `holds`/`optionHold` optional | `bindWrite` from the equation; `plan: WritePlan` required |
| `transitionLift.ts`, `machineEachFold.ts`, `passes/held.ts`, `transitionStep.ts` | `write.holds ?? write.optionHold` (*by reading*) | `write.plan` |
| `loweredHold.ts` `absenceHeld` | a mirror of `heldAbsence` | interprets `absenceTable.nullStores`; keeps only how a page spells a value (`{ _tag: 'None' }`, `ABSENT`) |
| bundle write, `bundleDecode.ts` | `PortableAbsence`, derived and compared | unchanged on the wire; decodes to an `Absence` |
| SQL update (`sqlStatements.ts`) | `absenceOf(each).nullWrite` | `nullStores(absenceAt(each), 'fresh')`, with `'defer'` lowered as the column's own `CHECK` deciding |
| `abstract/fits.ts`, `abstract/stepCheck.ts`, `prove/fits.ts`, `prove/transition.ts` | `nullWrite === 'fits'`, so a deferred place is refuted (P6: today `Unknown` is refuted, replay then turns the False into Unknown) | the table's verdict: `fits` proves, `refused` refutes, `deferred` asks the place's own Schema of `null` (`takesExactly`) where the reader holds it, else answers undecided |
| `absenceOf` (published, `@doeixd/metakit/build`) | `nullWrite`, `absentWrite`, `mayBeAbsent`, … | `absence: Absence`, `inner`, `present`, the `Option` shape facts, `mayBeAbsent`; `nullWrite` and `absentWrite` become table reads |

## 3. (c) A path's read

### 3.1 What exists today

`PathNode.forms?: ReadonlyArray<HeldRead>`: one form per position, the environment first, and absent means every position is storage (`nodeTree.ts`). `Path`'s constructor writes it from the Schemas it walked; `Node.Path(…)` is called at 111 sites in 65 files of `packages/metakit/src`, most with no forms (the review's recount agrees). Loaded paths now preserve and check carried forms (`interpreterLoad.ts`, `bundleDecode.ts`; L1). `Node.key` ignores forms (*by reading*, `nodeKey.ts`; M2), though the comment on `forms` says otherwise. The seam map's read-forms row lists the *own copy* cells and the candidates #896 has not yet found.

The review's M2 adds readers that ignore the forms: `Path.get` reads by `readAt` and the runtime shape (it unwrapped an Effect `Some(1)` at a `Schema.Unknown` place that `Expr.evalResult` refuses as `unsupported`; outside `covers`, which limits the claim, but two readers), `nodePaths.ts`'s rewrites, `artifactClaims.ts`, `historyReplay.ts`, and a downstream builder (`packages/entity/src/writeTransition.ts`).

### 3.2 The type (H8)

The first draft's `Along` paired segments and forms with a unique-symbol brand. P8: `{ ...along, segments: ['a'], forms: [] }` type-checked. And a correct `Along` could still be paired with an unrelated `ast`. So the unit is the whole read, made by one constructor:

```ts
/** How a path reads: its positions, how each is taken, the Schema at its end and its binder, made together. */
export declare class PathRead {
  #made: true
  readonly segments: ReadonlyArray<string>
  readonly forms: ReadonlyArray<HeldRead> // segments.length + 1
  readonly ast: Option.Option<SchemaAST.AST>
  readonly storage: Option.Option<StorageSource> // why no Schema is carried, where none is
}
export interface PathNode extends LabeledNode {
  readonly _tag: 'Path'
  readonly read: PathRead
  // bound, set, root as today; `segments`, `forms` and `ast` are getters onto `read`
}
```

- `Node.Path` as a constructor leaves the published `/node` entry; `Node.PathNode` stays readable. A node is made by the path kernel's makers, so there is no node with independently replaceable `segments`, `forms` and `ast`.
- **Storage-only is an explicit case with a source** (H8's second point): `StorageSource` is a closed union (`'term'`: a term over values MetaKit builds, such as a fold row; `'environment'`: the environment's own position; `'loaded'`: a loaded step before row 290 B's check gives forms; `'opaque'`: an opaque body's environment). A storage path names its source at the call, and the census counts them per source, so a new general-purpose fallback shows as a new count.

### 3.3 Makers, and every builder of a path

| Maker | Gives |
| --- | --- |
| `PathRead.walk(schemaPath)` (`pathSchema.ts`, over `formOf`) | the forms of a walk from a Schema, with its end Schema |
| `PathRead.ending(segments, ast)` | storage above, `formOf(ast)` at the end (`Path.make(segments, ast)`) |
| `PathRead.storage(segments, source)` | every position storage, with its source |
| `PathRead.insert`, `join`, `reroot`, `narrow` | today's `formsInserted`, `formsJoined`, a reroot that keeps each position's form, a narrowing to a variant |
| `PathRead.derive(encoded, receiver)` | the decoder's: derives from the receiver and compares, under the decoder's existing rule that equivalent forms at an `exact` position agree (M2: the compatibility is kept, not tightened) |

The 111 `Node.Path` sites fall in four groups (*by reading*): Schema walks (`walk`/`ending`), internal terms (`storage(…, 'term')`), rewrites of an existing path (`insert`/`join`/`reroot`/`narrow` on the path's own `read`), decoders (`derive`). Beyond them, the readers M2 names move onto the forms: `Path.get` reads through `heldAt` as evaluation does; binder reads, prefixing and rerooting go through the makers; `packages/entity`'s builder calls a published maker.

**Identity.** `Node.key` must cover the forms: two paths that read the same segments differently are two terms, and reflexivity concluded by `Node.key` (#896's candidates) is wrong without it. The key adds the forms where they are not all storage, as the encoding already does, so a key moves only for a term whose forms are not all storage. This changes golden hashes and is a version-key change (row 295); it is scheduled with the recapture of [row 296](./metakit/decisions/296.md) (equality as a congruence, `#904`, decided 2026-12-21), whose reads convert storage by these forms at every depth, so hashes move once.

## 4. (d) Concepts as tables, and what is not a table

Each table is plain data in an Effect-free leaf, so the reference, the lowered runtime on a page, the provers and SQL can import it. A reader keeps only how its runtime spells a value, and its `switch` over a table's keys ends in `satisfies never`. The review's M4 is accepted: a list cannot make a reader evaluate, stop, keep a candidate or pass on an inner refusal in the right order; that is item 76's one step pipeline, and this section claims only the finite maps.

**No table replaces a copy before an independent oracle covers it (M6).** Row 294 requires it, and item 78 orders its specification step before item 75 (b) moves a concept onto a table. `test/spec/` does not exist yet. So each removal of a copy below waits for item 78 (a)'s laws and (b)'s spec over that concept: for absence, the hold law with expected outcomes written from `semantics.md`; for stages and refusals, the spec step's order of first refusals, compared with the whole observable refusal (reason, stage, origin, place). Without that, swapping two rows of a table makes every reader agree on the wrong answer.

### 4.1 Absence: descriptor × what the place holds → outcome

Home: `absenceTable.ts`, which absorbs `absenceKinds` and `absentWrites` from `absenceShape.ts` (re-exported there; no second list).

| Descriptor | A `null` written where the place holds that form | Where it holds a value, or is fresh: rank, and what is stored | Verdict | A witness shows absence as |
| --- | --- | --- | --- | --- |
| declares `none` | keeps the none | 1: a none | fits | a none |
| declares `null` | keeps the `null` | 2: `null` | fits | `null` |
| declares `omitted` | keeps the key left out | 3: the key left out | fits | the key left out |
| declares `undefined` | keeps `undefined` | 4: `undefined` | fits | `undefined` |
| none declared, `defer` | — | `null`, for the place's Schema to decide | deferred | none: a witness never relies on it |
| none declared, `refuse` | — | nothing | refused (`Invalid` at the write, row 289) | — |

```ts
export type Held = 'missing' | 'undefined' | 'null' | 'none' | 'value' | 'fresh'
export type Stored = 'none' | 'null' | 'omit' | 'undefined' | 'refused' | 'keep'
export type Verdict = 'fits' | 'deferred' | 'refused'
export const nullStores: (absence: Absence, held: Held) => Stored
export const nullVerdict: (absence: Absence) => Verdict
export const shownAs: (absence: Absence) => Option<AbsenceForm>
```

Readers: the reference (`heldAbsence`) and the lowered runtime (`loweredHold.ts`) each keep one function from their runtime's value to `Held` and from `Stored` to a value; `Abstract`, both proof tiers and SQL read `nullVerdict` and `nullStores(…, 'fresh')`; a witness reads `shownAs`. It replaces `absentWriteOf`'s `if` chain, `heldAbsence`'s and `absenceHeld`'s branches, and the `nullWrite` summary.

### 4.2 A step's stages

Home: `writeStepOrder.ts`, which already holds `StepOrder`, `WriteOrder` and `CheckingStages` (L1: the first draft missed the last). The first draft's `StepTable` with `StepOrder = StepTable.map(…)` is withdrawn: P11 confirms M3, the map loses the tuple's positions, and `historyWire.ts` reads `StepOrder[0]` and `[1]` as literals. Instead the tuple stays the source, and each group a reader needs is stated beside it as stage metadata, not as positions:

```ts
export const StepOrder = ['Input', 'Supplied', 'State', 'Guard', 'WriteValues', 'EmitValues', 'Writes', 'Written'] as const
export const CheckingStages = ['Input', 'Supplied', 'State', 'Written'] as const satisfies ReadonlyArray<StepStage>
/** The stages that run before the state is read: a refusal there carries no place. */
export const BeforeState = ['Input', 'Supplied'] as const satisfies ReadonlyArray<CheckingStage>
```

`historyWire.ts`'s `StepOneStages` becomes `BeforeState`. `Refused.reason`'s text per checking stage moves beside `CheckingStages`. `semantics.md` §6's numbered steps are printed from `StepOrder` and `WriteOrder`. The *own copy* cells of the stage row (#906: the each patch, `loweredStep.ts`, `interpreterLoad.ts`, `abstract/*`, `prove/transition.ts`) are item 76's, not this note's.

### 4.3 Refusal: reason, occurrence, and consequence (H9, M1)

The first draft gave each reason one global *blame* and one *counts against the transition* column. The review's H9 shows a consequence depends on the claim: an `Evaluation` refusal is a counterexample to `Prove.migration` (which claims a migration never refuses) and none to `Prove.transition` (which claims only that a step that runs keeps its Schema; `test/refusal-blame.test.ts`). It also depends on the occurrence: P9 gave `Invalid({ origin: Selection, at: a })` at the `State` stage for a getter-backed start, which a prover counting every `Invalid` would charge to the transition. So three things, kept apart:

1. **The reason and its payload.** `WhyFields` is the one map of reasons; the reference's `Why` is `Data.TaggedEnum<WhyFields>`; the lowered runtime's and the wire's are projections that exclude `Unobservable` (an observed step's, never lowered or recorded: `loweredBase.ts`, `historyWire.ts`'s `Unrecordable`). Each projection is derived (`Exclude<keyof WhyFields, Unrecordable>`) and a type test asserts the intended difference, so a reason added once reaches all three or fails a test.
2. **The occurrence.** Stage, owner index, write index, `WriteOrder` index, the place, and for an `Evaluation` the expression's position and whether it arose in a write value, an emit, a hold or a mutation, and nested provenance (an `Invalid` propagated from a nested evaluation). M1 is accepted: `Refused` does not carry these today (`hostBatch` projects every `Invalid` to `Written`; `Origin.Write` is sometimes inferred from the place), so a `rank(refused, step)` cannot recover them. The pipeline records the occurrence when it observes the refusal and takes the first by its order there; the published `Refused` is a projection that says which fields it drops.
3. **The consequence for a claim.** Each claim states which occurrences are counterexamples, as a function over the occurrence and the claim's own obligations (its domain met, its replay obligations met): `TransitionKeepsSchema` (an `Invalid` at a write or at `Written`, from a start in the domain), `MigrationNeverRefuses` (any refusal from an admitted value), the Abstract checker's three cases (the checked candidate, its bound Schema, an `Invalid` passed up from a nested evaluation). The provers and the checker call their claim's function, which replaces their `_tag === 'Invalid'` tests. `Machine.update` reads no consequence: it is total (§1.8).

**A defect, found by the review and confirmed by P9:** the `State` stage reports a start it cannot copy as `Invalid(Selection)` (`writtenStage.ts`). A refusal at `State` is the start's by row 291; it is `State`, or `Unreadable` at `State` for an accessor. This is a fix for the soundness lane now, not part of the tables (§7).

`machineStart.ts`'s own least-place order goes with `checkedState` (§1.5). The ranking among owners and places stays `wholeCheckPath.precedes`, read by the pipeline.

## 5. Seams (rule 47)

The cells are the seam map's (`packages/metakit/docs/seams.md`, 2026-12-21) before, and this note's after. *Consumes* names a kernel export; *own copy* is debt with its issue; *does not meet* says why. Cells are by reading unless a probe is named.

**The step's domain (a checked state).** Not yet a row of the map: its nearest row is the domain of an answer (`covers`). This note adds the row *Admission of a start*, with the cells below. Agreement held by: item 74's slice of every small start, admitted and not, through every door, compared with `check`, for each definition kind (transition, machine with arms whose own Schemas differ, loaded, both compiled representations); the type rows of §6.2.

| Reader | Before | After |
| --- | --- | --- |
| Reference step (`Transition.*`, `Machine.*`) | the `State` stage; marks per Schema node | *consumes* `check` and the mark machinery (`stateChecked.ts`); entries per Schema node; doors typed `Checked` |
| Compiled step | the lowered `State` stage; marks per `PortableCheck` (P3: a different contract) | *consumes* the mark machinery; entries per `PortableCheck`, never shared without an established equivalence; its `check` |
| Loaded bundle | the carried owner checks (row 290 B) | the same; a definition with no admission refused at load |
| Residualize, judge | *does not meet*: a partial state | unchanged |
| Abstract, Z3 prover | consume `covers` (row 291 C) | unchanged; `covers ⇒ check` is item 74's |
| SQLite, Postgres, Drizzle | *does not meet*: rows the table's checks hold | unchanged |
| Artifact decoder | *does not meet*: decodes definitions | unchanged |
| History codec and runner | own: the codec's decode, `historyBuild.ts`'s start check | *consumes* `check` after its codec's decode |
| Starts (`Machine.make`, `startsOf`, Temporal, reachability, `Journal.open`) | own ×3: `checkedState`/`startsOf`, `temporalBfs.ts`, `JournalInvalidStartError` | *consumes* `check` |
| `can`, `affordances`, `intent.can` | partial state; answers over admitted states only (stated) | unchanged |
| `Graph.reachable`, `resume` | plain state | take `Checked` |
| Observed replay (`applyObserved`, lowered) | generic, keeps a mark (H1) | typed from the definition; returns a plain state |

**Absence and a written null.** Agreement held by: item 78 (a)'s hold law over every descriptor × held state, with expected outcomes from `semantics.md`, before any copy goes; item 74's absence slice; `absence-boundary.test.ts` (no module but `absenceTable.ts` and `absenceShape.ts` decides a stored form or a verdict).

| Reader | Before (seam map) | After |
| --- | --- | --- |
| Reference step, `Path.set`, `Rec.*`, `Arr.with` | *consumes* `heldAbsence`, `writePlanOf`, `absenceOf` | *consumes* `nullStores` through `WritePlan` from `bindWrite` |
| Compiled step | *own copy* `loweredHold.ts` (#887) | *consumes* `nullStores` |
| Loaded bundle | *consumes* `absentWrites`, `heldAbsence`, `absenceOf` | *consumes* the decoded `Absence` and `nullStores` |
| Residualize, judge | *consumes* `evalNode` | unchanged |
| Abstract | *consumes* `absenceOf` (`nullWrite`) | *consumes* `nullVerdict`; `deferred` asks the place's Schema |
| Z3 prover | *consumes* `absenceOf` | *consumes* `nullVerdict`, `shownAs` |
| SQL, Drizzle | *consumes* `absenceOf`, `holdPlanOf` | *consumes* `nullStores(…, 'fresh')`, `nullVerdict` |
| Artifact decoder | *consumes* `compileHoldPlan` | *consumes* `deriveAbsence` |
| History codec | *consumes* `absenceOf`, `plainOption` | unchanged (encodes held values; writes none) |
| Printers | *does not meet* | prints a descriptor's derived `write` from the table |

**A value's read forms.** Agreement held by: the type (no node without a `PathRead`); item 74's read slice (every form at every position against evaluation's read, `Path.get` included); `#875`'s decoder tests; the storage-source census.

| Reader | Before (seam map) | After |
| --- | --- | --- |
| Evaluation, `Path.get`, prepared interpreter | *consumes* `heldAt`/`readOf`; `Path.get` reads by runtime shape (M2) | *consumes* `read.forms` through `heldAt`, `Path.get` included |
| Compiled step | *consumes* `formAt` | unchanged reader; the forms always present |
| Loaded bundle | *consumes* `readSegments`; forms carried and checked | `PathRead.derive`, or `storage(…, 'loaded')` with its source |
| Residualize, judge | *consumes* `formAt`, `lookupPartial` | unchanged |
| Abstract, Z3 prover | *consumes* `readForms`, `formsInserted`; own terms built bare | makers, `storage(…, 'term')` named |
| SQL, Drizzle | *consumes* `readForms`, `formsInserted` | makers |
| Artifact decoder | *consumes* `formOf`, `formAt` | `PathRead.derive` |
| History codec | *does not meet* | unchanged |
| Printers, `Node.key`, hash | key ignores forms | key covers forms not all storage (with row 296's recapture) |
| `ops/recGet.ts`, `ops/arrOps.ts`, `ops/arrAt.ts` | *own copy*, #904 | #904's, not this note's |

**A step's stages.** Agreement held by: the `satisfies never` in each reader; item 78 (b)'s spec step order; item 74's step slice.

| Reader | Before (seam map) | After |
| --- | --- | --- |
| Reference step, `Compile`, SQL, `hostBatch` | *consumes* `StepOrder`/`WriteOrder` | unchanged |
| History codec | *consumes* `CheckingStages`; positions `StepOrder[0]`, `[1]` | *consumes* `BeforeState` |
| each patch, lowered step, loaded, Abstract, Z3 | *own copy*, #906 | item 76's |
| `semantics.md` §6 | prose | printed from the lists |

**Refusal.** Agreement held by: the type test of the projections; each claim's counterexample function with its own rows (the migration and transition rows of `refusal-blame.test.ts`, P9's start); item 78 (b)'s comparison of whole refusals.

| Reader | Before (seam map) | After |
| --- | --- | --- |
| Reference step, `Refused.reason` | *consumes* `applying`; `Why` | *consumes* `WhyFields`; the occurrence recorded by the pipeline |
| Compiled step | *own copy* `loweredBase.ts` (#898) | *consumes* the lowered projection of `WhyFields` |
| Loaded bundle | *consumes* `Why` | unchanged |
| Abstract | *own copy* `abstract/replay.ts` (#898) | *consumes* its claim's counterexample function |
| Z3 prover | *own copy* `prove/transition.ts`, `prove/migration.ts` (#898) | *consumes* `TransitionKeepsSchema`, `MigrationNeverRefuses` |
| SQL | *own copy* `sqlRefusal.ts` (#898) | unchanged here: its refusal order is item 76's |
| History codec | *consumes* `Why`, `RefusalReasons`; *own copy* `historyWire.ts`, `historyBuild.ts`, `historyWitness.ts` (#898) | *consumes* the wire projection of `WhyFields` |
| `Machine.update` | treats every refusal alike | unchanged: total |
| `temporalBfs.ts`, `temporalDiagnose.ts` | read `Invalid` as a defect (*Other answers*) | *consume* `TransitionKeepsSchema` |

## 6. What it breaks, its size, its order, and what holds it

### 6.1 Published breaks

- **Every door of §1.6** takes and returns `Checked<…>`: about 30 published functions with the review's additions, the compiled step types (which gain `check`), `machine.start`, History's, Journal's and Temporal's start parameters. `Transition.evaluateStep`, `Transition.stepWith` and `Machine.startsOf` leave the barrel. `applyObserved` takes the machine and returns a plain state. `JournalInvalidStartError` and `checkedState`'s thrown `Error` go. New: `Transition.check`, `Machine.check`, `Transition.checkedSchema`, the `Checked` type, `Transition.Part`.
- **Call sites** (the review's recount, textual): `Transition.step(` 811, `Transition.run(` 311, `Machine.dispatch(` 224, `Machine.update(` 37, `stepObserved(` 209, `History.author(` 55 in MetaKit's tests; 252 MetaKit test files, 47 example files, 29 downstream files. A codemod wraps the first state of each scenario in `Result.getOrThrow(Transition.check(…))` or reads `machine.start`; chained states need nothing. **The existing invalid-start tests keep running through the real doors** (L2): each keeps passing its literal bad start to the door, with `// @ts-expect-error` on that argument's line and no cast, so one test pins both claims: the type refuses the start, and the door's `State` stage refuses it too. `check` alone is not what they test.
- **Writes:** `TransitionWrite.plan: WritePlan` required; `holds`/`optionHold` go; `absenceOf` returns an `Absence` and loses `nullWrite`/`absentWrite` as fields.
- **Paths:** `Node.Path` leaves `/node` as a constructor; `PathNode` gains `read`; `Node.key` covers forms (hash move, with row 296).
- **The bundle format** does not move: codec version 3 is already declared (`artifactSchema.ts`; L1), and the descriptor keeps its encoding.
- **`Why`** keeps its members; its definition moves to `WhyFields`.

### 6.2 The type rows (rule 39's table)

Each row is written as a user writes it (inline literal, no annotation, no cast, `exactOptionalPropertyTypes: true`), the whole offending argument on one line:

- `type-composition-transition.test-d.ts` and `-machine.test-d.ts`, per door: a literal state (negative), a chain from `check` (positive), a direct spread (negative), an Effect brand (negative), a `checkedSchema` Model field (positive), `machine.start` (positive), a union into `check` (positive), and the review's additions: a nullable root (`NullOr(Struct)` holding `null`, positive), a field named like the mark (positive), a generic spread, `Object.assign` and `makeModifyFieldsFor` (each **positive, documented as accepted**: the row pins the stated limit, so tightening it later is a visible change), `applyObserved`'s result into a door (negative), two Schemas with one TypeScript type and different refinements (positive statically; the runtime row refuses), a machine with arms whose own Schemas differ (positive), a loaded definition, both compiled representations (`Checked<Held<S>>` into a reference door: negative where `Held<S>` differs from `S`).
- `type-composition-write.test-d.ts`: a `TransitionWrite` with a literal plan (negative), a spread `Absence` and a spread `PathRead` (negative, P8's shapes), a `PathNode` literal (negative), a `Transition.Part` into a door (negative), the makers (positive).
- Runtime rows beside them: P3 (the plain-Option compiled result refused `State` by the reference, both directions); P4 (an arm's own Schema refuses a machine-checked state; `update` total); P5 (a definition with no admission refused at load and not constructible as `Top`); P6 (a deferred null: stored, `Schema.Unknown` admits it, `Schema.Date` refuses it `Invalid`, both provers do not call it fits); P7 (a rebound write uses the new Schema's plan); P9 (a getter start refuses `State`/`Unreadable`, not `Invalid`).

### 6.3 Census entries (item 69's census, registered in `scripts/rules.mjs`; L2)

Registered in the rules gate beside the existing type-composition, absence-boundary, version-key and seam-map checks, not as a separate script.

- **Public signatures:** a published parameter or result whose type is a consumed generic's state accessor (`StateOf<X>`, or `State` bound to one) and is not `Checked`, `PartialEnv`, or on the list of plain-state results (`applyObserved`), fails, naming the function and parameter. Nested parameters, callbacks and returned callable values are walked (H5).
- **No identity-preserving transformer in MetaKit:** a published function whose result type is a type parameter that also types a state parameter fails, unless it is a door returning its argument on a no-op. This is what catches `applyObserved`'s shape, which a return-type search cannot (L2).
- **Construction operations:** a call of `markChecked`, `believedAbsence` or the `PathRead` constructor outside its module; a cast to `Checked`, `Absence`, `PathRead` or `WritePlan` outside its funnel; and a `PathRead.storage` call, counted per `StorageSource`, as a ratchet that only falls.
- **Tables:** no module but `absenceTable.ts` and `absenceShape.ts` orders the forms or decides a stored form or a verdict; a rule-32 ratchet on `_tag === 'Invalid'` outside the claim functions, starting at today's count.
- **Mutations:** `state: NoInfer<State>` planted back in `Transition.step` (the signature census kills it); the `#checked` member dropped (the spread and literal rows fail); `none` and `null` swapped in the rank (item 78 (a)'s hold law kills it, not only item 74); `defer` treated as `fits` in `nullVerdict` (P6's `Date` row kills it); `assemble` spreading the old write again (P7's row kills it); a shared mark entry between the reference and the lowered runtime (P3's row kills it); `MigrationNeverRefuses` made to ignore `Evaluation` (`refusal-blame.test.ts` kills it).

### 6.4 Size

The first draft said 10 to 11 days. The review's recount (M7) and its own estimate of 20 to 30 are accepted as the scale; the parts this revision adds and removes are:

| Part | Work | Days |
| --- | --- | --- |
| Admission boundary | `Transition.Part` vs executable; admission required; `Interpreter.load` refusal; `evaluateStep`/`stepWith`/`startsOf` internal | 2–3 |
| (a) checked state | `stateChecked.ts`, `check`, mark machinery per contract, `markChecked`; the doors of §1.6 inside item 69 step 4's signature edit; `checkedSchema` with codec typing and its tests; `applyObserved` retyped; the codemod over ~1,700 call sites and its review; cross-representation tests | 8–10 |
| (b) writes and absence | `Absence` with `Undeclared`; the verdict in four readers; `WritePlan` and `bindWrite`; every writer of §2.3; both lowered plan families | 4–5 |
| (c) path read | `PathRead` and its makers; 111 sites, the M2 readers, `packages/entity`; `Node.key` with row 296's recapture | 4–5 |
| (d) tables | `absenceTable.ts`; `BeforeState`; `WhyFields` and its projections; the occurrence record in the reference step; three claim functions and their readers | 3–4 |
| Integration | census registration, mutations, budgets (`each-step-time`, `keyed-step-time`, `lowered-step-time`, page budgets), version keys, review fixes, Jev per published file | 3–4 |
| **Total** | | **24–31** |

Not included: item 78 (a) and (b) for the concepts the tables take over (a prerequisite, §4), and item 76's pipeline (which owns the stage and refusal-order copies). The figure is a judgement, not a measurement.

### 6.5 Order

1. **Now, in the soundness lane, as defects (rule 42):** P9's `Invalid(Selection)` at `State`; P7's stale plan through `assemble`; P5's executable transition with no admission (public `Transition.assemble`) and `Interpreter.load`'s empty `keeps`. Each is a small fix with its reproduction, independent of the types here.
2. **Item 78 (a) and (b) for absence, the stages and refusal**, before any copy is deleted (row 294 C, M6).
3. **(b) writes and absence**: `bindWrite`, `WritePlan`, the `Absence` descriptor and its verdict; then `absenceTable.ts`, deleting `loweredHold.ts`'s mirror once the hold law and the spec cover it. Before item 67 phase 4, whose widening then reads `nullVerdict`.
4. **(c) path read**, on files apart from the soundness lane; `Node.key` with row 296's recapture. Before item 69 phase 6, which extends `PathRead` rather than adding a carrier.
5. **(d) refusal occurrence and claims, with item 76's pipeline**, which records the occurrence where the step observes it; `BeforeState` and `WhyFields` can go first, as they are pure data.
6. **(a) and the admission boundary with item 69 phase 1 step 4**: every door's signature changes once, in step 4's edit; then the codemod, the composition and mutation tables, the root typecheck (`traps-types.md`), and every version key and budget the change moves.

Jev reviews each published change per file at build time; this note needs none.

## 7. Decisions, and what is open

**Decided here** (replacing the first draft's list).

1. A checked state is `Checked<S> = S extends object ? S & StateMark : S`, with `StateMark` an `#private` phantom. Not an opaque handle (P1: no static gain, a worse runtime answer to a forgery, a cost to every read), not a TypeScript `private` mark (P2: nullish and colliding states become `never`), not Effect's `Brand`.
2. The static claim is the ordinary typed path, not "made only by the check"; the runtime `State` stage at every door is the verdict. MetaKit publishes no identity-preserving transformer of a state (the census).
3. `Transition.check` checks a transition's owners; `Machine.check` the machine's own; dispatch checks the selected arm's. `Machine.update` stays total.
4. Every executable definition carries an admission; parts without one are `Transition.Part`. `evaluateStep`, `stepWith` and `startsOf` leave the published surface.
5. Admission marks are per contract; the machinery is shared, entries are not.
6. `checkedSchema` exists for definitions that carry their codec's full type, with the codec's encoded type and services, refusing with a structured issue. History keeps its codec and adds `check`.
7. A write's absence is the declared forms plus an `Undeclared` disposition; the table derives storage, verdict, `mayBeAbsent` and witness separately. A deferred null is never a fit by itself.
8. An executable write is built by `bindWrite` from its equation; its `plan` is a required `WritePlan` with `Store`, `Hold` and `Impossible`.
9. A path's read is a `PathRead` made by makers, binding segments, forms, end Schema and a storage source; `Node.Path` is no published constructor; `Node.key` covers forms.
10. Refusal is reason, occurrence and per-claim consequence; precedence is taken by the pipeline where it observes a refusal.
11. No table replaces a copy before item 78's oracle covers its concept.

**Open for the maintainer.**

1. **A throwing door.** `Machine.update` stays total. Should there be a door that throws where the machine's *own* owners refuse a start (reachable only through a cast, a generic transformer or JavaScript), for development builds? The note builds none.
2. **Scalar and nullish roots carry no static check.** The alternative is a wrapper for those roots only, which is a second shape of state. The note accepts the limit.
3. **`Node.key` covering forms** moves golden hashes of terms whose forms are not all storage. The note ties it to row 296's recapture; if that recapture lands first, this is a recapture of its own.
4. **Defects to file now** (rule 42; the review found them, P5, P7 and P9 reproduce them): `Invalid(Selection)` at the `State` stage; a stale plan through `Transition.assemble`; an executable transition with no admission through `Transition.assemble`, and `Interpreter.load` taking an empty `keeps`. The coordinator files them; this note changes no source.
5. **Row 290 A's text** narrows to "the forms and the undeclared disposition; `write` derived" when (b) is built.
6. **Item 78 (b) has not started**, and this note's deletions wait on it: the order puts (b)'s and (d)'s copy removals behind a piece of work with its own design review owed.

## 8. Disposition of the review

| Finding | Verdict | Evidence | Section changed |
| --- | --- | --- | --- |
| H1 `Checked` forgeable through generic operations | **accepted in part**: the facts and the narrowed claim accepted; the opaque handle rejected | P1: generic spread, `Object.assign`, `structuredClone` keep the TS-private mark, the `#private` mark and the handle's type alike; a forged handle has no payload to check, a forged state is checked whole | §0, §1.2, §1.3, §1.6 (`applyObserved`), §6.3, §7.1–2 |
| H2 the intersection makes legal states unrepresentable | accepted | P2: `S & private-mark` is `never` for `null`, `undefined` and a `checkedState` field; the distributed `#private` mark is none of these | §1.2, §1.3 |
| H3 shared reference/lowered marks unsound | accepted | P3: compiled result with a plain `Some` frozen and marked; reference refuses it `State`; the Effect-`Option` one passes | §1.7, §5, §6.2 |
| H4 machine admission cannot cover every arm; `update` throw | accepted | P4: `{ a: 1 }` from one arm refused `State` by another arm's Schema; `affordances` lists both; `update` returns the same reference | §1.4, §1.8, §7.3 |
| H5 incomplete door inventory; definitions with no check | accepted | P5: `assemble` without a Schema steps `{ a: 0.5 }`; `evaluateStep` and `stepWith` exported; the History, `startsOf`, `applyObserved`, `hostBatch`, `compile/stored` rows by reading | §1.4, §1.6, §6.1, §6.3 |
| H6 absence descriptor conflates storage and admission | accepted | P6: `Unknown` and `Date` both store `null` (`absentWrite`), `nullWrite` refused, `Schema.is(null)` true and false | §2.1, §2.2, §2.4, §4.1 |
| H7 required plan does not cover every write; stale plans | accepted | P7: a null onto `NullOr(Int)` has no plan and succeeds; a reassembled write keeps `optionHold` and refuses `Invalid` | §2.1, §2.3, §2.4 |
| H8 `Along` and `Absence` forgeable by spread; `ast` unbound | accepted | P8: a unique-symbol brand survives a spread; a `#private` class does not | §2.2, §3.2, §3.3 |
| H9 refusal consequence depends on claim and occurrence | accepted | `refusal-blame.test.ts`; P9: a getter start gives `Invalid(Selection)` at `State` | §4.3, §7.4 |
| M1 `rank` cannot be rebuilt from `Refused` | accepted | *by reading*: `Evaluation` and `Invalid` carry no position or owner index; `hostBatch` projects `Invalid` to `Written` | §4.3 |
| M2 `Along` misses readers; `Node.key` ignores forms | accepted | the review's `Path.get` probe; `nodeKey.ts` has no `forms` (*by reading*) | §3.1, §3.3, §5 |
| M3 `StepTable.map` loses tuple positions | accepted | P11: `mapped[0]` is the union of stages | §4.2 |
| M4 tables are not the single answer for pipeline behaviour | accepted | seam map's #906 and #898 cells | §4 intro, §4.2, §5 |
| M5 `checkedSchema` needs a real codec contract | accepted | *by reading*: `machineTypes.ts` erases the state codec to `unknown`; History's own codec | §1.5 |
| M6 independent oracle first | accepted | row 294 C; item 78's order; `test/spec/` absent | §4 intro, §6.5 |
| M7 estimate too low | accepted | the review's recount | §6.4 (24–31 days) |
| L1 stale descriptions | accepted | `PortableAbsence`, codec v3, loaded checks and forms, `loweredHold.ts`, `CheckingStages`, `RefusalReasons`, the seam map exist | §1.1, §2.1, §3.1, §4.2, §5, §6.1 |
| L2 census and migration coverage | accepted | `scripts/rules.mjs` holds the gate | §6.1 (invalid-start tests kept), §6.3 |
| Q6 `omitsNull` drift | accepted (no filing) | `omitsNull` is gone from `absence.ts`; the readers use `absentWrite` | §2.1 |

Counted by finding (H1–H9, M1–M7, L1–L2): 17 accepted, 1 accepted in part (H1), 0 rejected outright; one recommendation (H1's opaque handle) rejected with P1.

## Appendix: probe output

### Revision probes (2026-12-21, at `095d3eeae`)

`packages/metakit/test/zz-probe-75r-types.test.ts` (tsrs; every `@ts-expect-error` used; a deliberate error shown to be reported from the file), then `zz-probe-75r-run.test.ts` (vitest), both deleted.

```
P1  generic spread / Object.assign / structuredClone of a checked state into a door
      TS-private mark: compiles   #private mark: compiles   opaque handle Admitted<S>: compiles
    direct spread: error for all three; literal and Schema.brand: error for the #private mark
P2  IsNever<CheckedP<null>> true, <undefined> true, <{ checkedState: string }> true
    IsNever<CheckedH<null>> false, <{ checkedState: string }> false, <{ '#checked': string }> false
    CheckedH<Account | null> admits null; a union of checked members passes a door over the union
P8  { ...along, segments, forms } with a unique-symbol brand: compiles; with a #private class: error
P10 function <S>(c: CheckedH<S>): S { return c }: compiles; S into CheckedH<S> without a cast: error
P11 StepTable.map(row => row.stage)[0] as 'Input': error
```

```
P3 compiled from plain {"n":2,"o":{"_tag":"Some","value":3}}  frozen true
   reference on that result: State; reference on the Effect-Option compiled result: ok
P4 after SetOne {"a":1}; affordances {"available":["SetOne","Keep"]}; dispatch Keep: State
   update Keep: same ref true, commands 0
P5 assembled with no Schema: keeps.written none; step from { a: 0.5 }: ok
   Transition.evaluateStep function, Transition.stepWith function
P6 Unknown      absentWrite null     nullWrite refused  mayBeAbsent false  Schema.is(null) true
   Date         absentWrite null     nullWrite refused  mayBeAbsent false  Schema.is(null) false
   NullOr(Int)  absentWrite null     nullWrite fits     mayBeAbsent true   Schema.is(null) true
   Int          absentWrite refused  nullWrite refused  mayBeAbsent false  Schema.is(null) false
P7 null onto NullOr(Int): holds false, optionHold false; run {"a":null}
   Option(Int) write keys: _tag,target,value,variant,optionHold
   reassembled under NullOr(Int): optionHold kept; run: Invalid at a; a fresh one: {"a":null}
P9 getter-backed start: {"_tag":"Invalid","origin":{"_tag":"Selection","place":[]},"at":[a]}
```

### First probes (2026-12-19, `zz-probe-75-a.test.ts`, at `cd9f6e4b1`)

The first draft's sketch declared `Checked<S> = S & StateMark` with a TypeScript `private` member, and an Effect-brand variant. Rows T1–T12 and R1–R3 as recorded then; P1 and P2 above supersede T4, T6, T7 and T12's reading.

```
T1  stepC(Withdraw, { literal }, …)                         error on the state argument (used)
T2  check → stepC → stepC; stepC(Freeze, result, {})        compiles, no annotation
T3  const plain: Account = checked                          compiles
T4  stepC(Withdraw, { ...checked, balance: -1 }, …)         error (used): a spread drops the private member
T5  checkM → updateC → updateC → Machine.affordances        compiles
T5b updateC(…, { _tag: 'Withdraw', input: { amount: 'x' } }) error on the input (used)
T6  Schema.brand('metakit/Checked') state into stepE        compiles: Effect's brand is forgeable
    stepE(Withdraw, { ...branded, balance: -1 }, …)         compiles: a spread keeps Effect's brand
T7  Schema.brand state into stepC                           error (used)
T8  Checked<{a:1}> → Checked<{a:number}>                    compiles; the reverse errors (used)
T9  Schema.Struct({ account: stateSchemaOf(M) }) decoded → updateC   compiles
T10 Option<Checked<Account>> = Option.some(initial)         compiles
T11 compiledC<Account>(initial)                             compiles
T11b compiledC<{ o: Option<Int> }>(checked reference state) compiles (unused directive)
T12 Checked<number> + 1                                     compiles
R1 update from bad start: same ref: true, emitted 0; dispatch: State
R2 result frozen: true; no-op from a step result gives it back: true
R3 compiled from reference result: same ref true; compiled from bad start: State
```
