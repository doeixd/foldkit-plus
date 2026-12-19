# MetaKit: meaning that cannot be built wrong (W12 item 75)

A design note for [W12 item 75](./metakit/workstreams/W12/item-75.md), decided in [row 293](./metakit/decisions/293.md) A and B. It covers three types that make a bad value impossible to build (a checked state, a write's absence, a path's read forms) and three concepts that become one table every reader reads (absence, a step's stages, refusal and its order). It says what each door's signature becomes, what each builder of a write or a path becomes, each concept's seam-map cells before and after (rule 47), what it breaks, its size and its order.

**Status (2026-12-19).** Draft for the design review. Docs only: no source was changed. Probes were one throwaway file, `packages/metakit/test/zz-probe-75-a.test.ts`, checked with `pnpm typecheck:fast packages/metakit` (tsrs) and run with `npx vitest run` from the repository root, then deleted. The tree was at `cd9f6e4b1` with the soundness lane's uncommitted work for rows 288, 289 and 291 in it (the `State` stage's check, `Why.State`, the hold after `MissingParent`), so the runtime rows describe the code those rows are landing. The output is in the appendix. Claims marked *by reading* were read in the source and not probed.

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest; correct by construction before checked; state the seams.

## 0. The problem, and the idea

Each of the worst defects of 2026-12-19 needed a value that should never have existed:

- `#870`: a step was handed a state its own Schema refuses, and five doors gave it back as a success. Row 291 makes the step refuse it at run time. But nothing stops the caller building that state and passing it, and `Machine.update` still turns the refusal into a silent no-op (probe R1: from a refused start, `update` returns the same state and nothing emitted; `dispatch` says `State`).
- `#880`: a loaded write carried `nullable: true`, a boolean that summarised its place's absence and lost which absence. The loaded step stored `null` where the reference refused it.
- `#875`: the artifact decoder adopted a path's read forms from the wire. A path can be built with no forms at all, and `undefined` silently means "read everything by its runtime shape".

The idea has two halves.

1. **Make the bad value unbuildable.** A state enters a step only as the value a check returned. A write carries its place's absence as a descriptor only a Schema makes. A path carries its read forms, made only from a Schema or derived again by a decoder. Each is a type with one maker; a wrong construction is a compile error on its own line.
2. **Write each settled concept once, as data.** Where a concept's answer is a finite map (what a `null` stores for each absence form; the stages of a step and their order; which refusal comes first and whose fault it is), it becomes one exported table, and each reader interprets the table instead of re-encoding it. A reader then has nothing of its own to drift.

The runtime checks stay. A type can be forged with a cast or bypassed from JavaScript, and two Schemas can share one TypeScript type. So the runtime is still the verdict. The types make the right path the only one a typed caller can write, and the tables make the runtime's answer the same in every reader.

## 1. (a) A checked state

### 1.1 What exists today

There are six spellings of "is this state a value of the step's Schema", none of them typed:

| Where | What it does | Source |
| --- | --- | --- |
| The `State` stage (row 291, in flight) | Copies the start, checks every owner in order, refuses `Why.State({ at })` | `writtenStage.ts` `copy`, `checkOwners(…, 'State', …)` |
| The lowered `State` stage | The same over plain checks, with its own marks | `loweredWritten.ts:100`, `loweredWrittenCheck.ts:218` (`passedOf` over `PortableCheck`) |
| `Machine.make`'s start, History's starts, Temporal's and reachability's `from` | Copies, checks the root Schema only (no carried owners), throws text | `machineStart.ts` `checkedState`, `startsOf`; `historyBuild.ts:55`; `temporalBfs.ts:118` |
| `Journal.open` | Its own checker, its own error | `journalOps.ts:225` (`checkerOf(rebuilt(…))`, `JournalInvalidStartError`) |
| History's runner | Effect's decode of a state from the wire | `historyRunner.ts:292` |
| The reference's marks | Values known to pass, per Schema node | `stepCheck.ts:158` (`passedOf` over the AST) |

`machineStart.ts` even keeps its own least-place order (`before`, `:20`) to pick which issue to report, beside `wholeCheckPath.precedes`. These are the copies item 73's map will count; §5 lists their cells.

### 1.2 The candidates

- **Run time only (row 291 as built).** Keeps every signature. But a typed caller can still pass a hand-built state, and learns about it late: from a refusal named `State` deep in a chain, or never, through `Machine.update` (R1). It is a check where construction can say it, which `AGENTS.md` ranks second.
- **Effect's `Brand`.** At home in Effect, but in effect 4.2 a brand's keys are strings (`Brand<in out Keys extends string>`), so anyone can make one: `Account.pipe(Schema.brand('metakit/Checked'))` decodes to the same type, and a door typed with it accepts a forged state (probe T6). A spread keeps the brand too, so `{ ...checked, balance: -1 }` also passes (T6). It fails "made only by the check" twice.
- **A wrapper object (`{ checked: State }` or a running-machine handle).** Unforgeable, but every reader unwraps it, a no-op can no longer hand back the same reference, and a TEA model is the state itself, not a handle. Rejected for cost to every caller and for losing identity on a no-op.
- **A brand indexed by the definition (`Checked<typeof machine>`).** It would say which machine checked it. But an arm stepped alone, a lifted child and a machine all check through owners the brand would have to relate. Every door would also need subsumption rules between definitions, and hovers would print whole machine types. The runtime marks already say which owners a value passed (§1.7). The type only needs to say that the value went through a check.
- **A phantom mark with a private member (chosen).** `Checked<S> = S & StateMark`, where `StateMark` is a declared class with one private property. A class with a private member is nominal: no literal, no `Schema.brand` and no `Brand.nominal` makes one (T7). TypeScript drops private members from a spread, so a spread is a plain state again (T4). It costs nothing at run time, and it composes by intersection with any brand the user's own Schema has.

### 1.3 The type

```ts
// stateChecked.ts (new leaf)
declare class StateMark {
  private readonly checkedState: true
}
/** A state a step's check admitted: only `check`, a step's result and the checked Schema make one. */
export type Checked<S> = S & StateMark
```

What the probe showed, against the sketch (§ appendix):

- A literal state is refused on its own argument (T1); `check` then a step, and a step's result into the next step, infer with no annotation (T2, T5).
- `Checked<S>` reads as `S` wherever a plain state is read (T3; `Machine.affordances` took a checked state as it is today, T5).
- It follows `S`'s subtyping: `Checked<{ a: 1 }>` is a `Checked<{ a: number }>`, never the reverse (T8). A scalar state carries it too (T12).
- A wrong literal input still errors on the input, not on the state (T5b).

The mark is not exported as a value, and `StateMark` is not exported at all. A cast `as Checked<…>` compiles, as every cast does. Item 69's census lists a cast of a branded type outside its one funnel, as it lists a cast of a `Top` (§6.3).

### 1.4 How it composes

**With Effect Schema's brands.** A user's own brand on the state or a field (`Schema.brand('AccountId')`) stays as it is. `Checked<Account & Brand<'Account'>>` is an intersection of independent brands. MetaKit's mark is not an Effect `Brand` on purpose, because a string key is forgeable (T6). The checked Schema view (§1.5) is how Effect code meets a checked state: decoding with it yields one (T9).

**With item 69's `Transition.Top` and `parts`.** A door takes `X extends Transition.Top` and reads `Transition.StateOf<X>`. Its state parameter is `NoInfer<Checked<Transition.StateOf<X>>>` and its result state `Checked<Transition.StateOf<X>>`. Inside, `Transition.parts(x)` gives the threaded transition, and the internal readers keep `State`: a `Checked<State>` is a `State`, so nothing inside changes. The brand is put on in one place, the end of the `Written` stage, through one funnel that holds the family's one cast (`markChecked`, beside `parts`, with its reason). The census allows that cast and no other. After row 290 B every steppable transition keeps a state check, so a step's result is always a value `Written` checked.

**With the compiled step's `Held` form.** `Compile.transition`'s step takes `Held<State>`, the page's form (a plain `{ _tag: 'None' }` for an `Option`). Its parameter becomes `Checked<Held<State>>`. A checked reference state is accepted there: an Effect `Option` fits the plain shape structurally (T11; the `@ts-expect-error` was unused). That is what the in-process compiled step needs, because `hostLowered` rebuilds Effect `Option`s. Probe R3: a compiled machine stepped the state `Machine.dispatch` returned, and gave it back by reference on a no-op.

### 1.5 The one way in

One function makes a checked state from a plain one:

```ts
/** `state` as the step's check admits it, or the refusal naming where it is not a value of its Schema. */
export const check: <X extends Transition.Top | Machine.Top>(
  definition: X,
  state: NoInfer<StateOf<X>>,
) => Result.Result<Checked<StateOf<X>>, Refused>
```

- It **is** the `State` stage, run alone: the same copy, the same owners in the same order, the same marks. On failure it returns the `Refused` the stage gives: `Why.State({ at })`, or `Unreadable`/`Unavailable` with `stage: 'State'`. A step and `check` cannot disagree, because there is one code path.
- It takes a transition or a machine. A machine's owners are its own Schema and, through each arm, the carried owners an arm brings. `StateOf<X>` is the family's accessor (item 69 step 4). `Machine.check` is the same value re-exported, so a machine's caller finds it beside `Machine.update`.
- `Result` matches `Transition.step`'s. A test writes `Result.getOrThrow(Transition.check(t, { … }))` once per scenario: a step's result is already checked, so only the first state of a chain needs it.

Three more makers, each the same check reached another way:

- **A step's result.** Every door returns `Checked<…>` (§1.6). `Machine.update`'s refusal arm returns the state it was given, which was already checked.
- **The checked Schema view**, `Transition.checkedSchema(definition)`: a `Schema.Codec<Checked<StateOf<X>>, Encoded>` whose decode runs `check` after the state Schema's decode, and whose encode is the state Schema's. A Foldkit Model or a stored session declares a field with it, and decoding gives a checked state with no cast (T9). Without it, a Model could hold a checked state only through a cast or a fresh `check` per load. It is a reader of `check`, not a second meaning: its decode calls the function.
- **A machine's start.** `Machine.make` checks `start` through `check` (today `checkedState`, which reads the root Schema only). `machine.start` becomes `Option<Checked<State>>` (T10), and a host starts from it with no call of its own.

The compiled forms get the same function, lowered: `Compile.transition(t)` and `Compile.machine(m)` return a step with a `check` property, `(state: Held<State>) => Outcome<Checked<Held<State>>>`. A page that receives a state over the wire checks it once with the step it already holds. It is the lowered `State` stage alone, as `check` is the reference's (row 293 D: the compiled step is the reference specialised, so its check is too).

### 1.6 Every door's signature

Every function that steps a definition, or evaluates a definition's terms against a whole state, takes the checked state. One rule, so no list to argue over: a reader whose answer assumes the state is in the step's domain (row 291 C) takes `Checked<StateOf<X>>`. `Machine.affordances` evaluating guards on a state `dispatch` would refuse as `State` is the same seam as `#870`: two readers disagreeing about the domain. A partial state (`residualize`'s `PartialEnv`) is not a whole state and is not covered.

Signatures below are in item 69 step 4's form (`X extends Top`, accessors); `S<X>` is short for `StateOf<X>` and `Ch` for `Checked`.

| Door | State parameter today | Becomes | Result state |
| --- | --- | --- | --- |
| `Transition.step`, `run`, `stepObserved` | `NoInfer<State>` | `NoInfer<Ch<S<X>>>` | `Ch<S<X>>` |
| `Interpreter.step`, `run` (and the `Interpreter` service's `step`) | `NoInfer<State>` | `NoInfer<Ch<S<X>>>` | `Ch<S<X>>` |
| `Machine.dispatch`, `dispatchClient`, `update`, `stepObserved` | `NoInfer<State>` | `NoInfer<Ch<S<M>>>` | `Ch<S<M>>`; `update`'s refusal arm returns its argument |
| `Compile.transition`, `machine`, `machineClient` (and `compile/stored`'s) | `Held<State>` | `Ch<Held<S<X>>>` | `Ch<Held<S<X>>>`; plus the step's `check` |
| A loaded step (`Interpreter.load`'s transition, the bundle host) | none typed | the loaded transition's `Ch<…>` once row 290 B carries its check; a JS host calls the lowered `check` | as the reference |
| `History.author(…).start`, `History.generated`, `witnessTrace`, `record` | `StateOf<M>` | `Ch<S<M>>` (their `validateStart` copy goes) | — |
| History's runner, decoding a state | Effect decode (`historyRunner.ts:292`) | decodes with `checkedSchema(machine)` | `Ch<S<M>>` |
| `Journal.open`, its internal `cutEmpty` | `NoInfer<StateOf<M>>` | `NoInfer<Ch<S<M>>>`; `JournalInvalidStartError` goes (a caller cannot pass an unchecked start) | — |
| `Temporal.generate`, `reach`, `Machine.reachability` `from` | `ReadonlyArray<State>` | `ReadonlyArray<Ch<S<M>>>` (`startsOf`'s checks go) | — |
| `Machine.affordances`, `can` (transition), `Graph.reachable`, `Graph.resume` | `NoInfer<State>` | `NoInfer<Ch<S<X>>>` | — |
| `Machine.make({ start })` | `S['Type']` | unchanged: it is a maker; `machine.start` is `Option<Ch<State>>` | — |

Call sites, as the probe compiled them against the sketch (from `examples/metakit/src/demo.ts`):

```ts
const initial = Result.getOrThrow(
  Machine.check(AccountMachine, { id: 'acct_1', balance: 50, status: 'open' }),
)
const [afterWithdraw] = Machine.update(AccountMachine, initial, { _tag: 'Withdraw', input: { amount: 15 } })
const [afterFreeze] = Machine.update(AccountMachine, afterWithdraw, { _tag: 'Freeze', input: {} })
Machine.affordances(AccountMachine, afterFreeze)
```

No annotation, no cast. `demo.ts` today declares `const initial: Account = { … }`. With a `start` in `Machine.make` it would write `Option.getOrThrow(AccountMachine.start)` instead. A Model field is declared with the view (T9):

```ts
const Model = Schema.Struct({ account: Transition.checkedSchema(AccountMachine), tab: Schema.String })
const model = Schema.decodeUnknownSync(Model)(raw)
Machine.update(AccountMachine, model.account, { _tag: 'Freeze', input: {} })
```

### 1.7 What the cache becomes

Today there are two caches of "values known to pass", keyed differently: the reference's per Schema node (`stepCheck.ts:158`) and the lowered one's per `PortableCheck` (`loweredWrittenCheck.ts:218`). So, *by reading*, a state the reference made is checked whole once more by an in-process compiled step, and the reverse.

It becomes **one table of marks per owner**, in `stateChecked.ts` beside the type: `checkedMarks(owner)`. Its key is a token made once per Schema node, and the `PortableCheck` made from that Schema carries the same token in process. The reference and the in-process lowered runtime both read and write it. A printed module on a page keys by its own `PortableCheck`, since another process holds other values.

The marks are the brand's runtime face. A value is `Checked` statically when a check returned it. It is known to pass at run time, at an owner, when that owner's marks hold it. Only the `State` and `Written` stages write the marks (so `check`, which is the `State` stage, writes them too). A value MetaKit made and froze is added once (probe R2: a step's result is frozen). A scalar, or a state that holds a part that can change in place (a `Set`, a class instance), is checked again at every step, as today.

### 1.8 What stays checked at run time, and `update`'s refusal

The `State` stage runs at every door. Given a value in its owners' marks it costs a lookup per owner. Given anything else (a cast, a JavaScript caller, a state checked by another definition whose owners differ, two Schemas with one TypeScript type) it checks whole and refuses `State`, as row 291 decides. That keeps every guarantee row 291 gives and adds the static one.

`Machine.update` stops hiding the caller's fault. A refusal whose blame is the start (the refusal table's column, §4.3) throws the `Refused`: a typed caller cannot reach it, and a JavaScript caller learns at once. Every other refusal keeps the TEA answer, the state and nothing emitted. Today's behaviour (R1) is a quiet fallback in the sense of `AGENTS.md`.

## 2. (b) A write's absence descriptor

### 2.1 What exists today

What a `null` stores at a place is decided from its Schema in one kernel since row 288 (`absenceShape.absentWriteOf`, `absenceWrite.heldAbsence`). But a write carries it in five shapes, and readers keep three summaries:

| Carrier or summary | Shape | Made from | Source |
| --- | --- | --- | --- |
| The reference write | `holds?` / `optionHold?`, a `HoldPlan` whose `Absence` step holds `{ write, forms, inner }`; **optional** | `writePlanOf(stateAst, target)` | `transitionShape.ts:126,132`, `transitionAssemble.ts:105-117` |
| A lifted write | the same, shifted | `shiftHolds` | `transitionLift.ts:254` |
| The lowered plan | `{ _tag: 'Absence', write, forms: [...] }`, interpreted by an Effect-free mirror of `heldAbsence` | `describeHoldPlan` | `loweredRows.ts:247,371-401` |
| A bundle write | `nullable: boolean` | `bundleSlots.ts:67-110` (`mayHoldNoValue`) | `bundleSchema.ts:73` |
| `Rec.make`'s held fields | `HoldPlanDescriptor`, hydrated | `writeHoldsCodec.ts` (`hydrateHoldPlan`) | |
| SQL's update | asks `absenceOf(ast).nullWrite` per place | the place's AST at lowering | `sqlStatements.ts:1374` |
| Summary `nullWrite` | `'fits' \| 'refused'` | `absenceOf` | read by `abstract/fits.ts`, `abstract/stepCheck.ts:270,390`, `prove/fits.ts:299`, `prove/transition.ts:261,288`, SQL |
| Summary `omitsNull` | boolean, `!isOption && omitted && !null` | `absenceOf` | `transitionReplace.ts:102`, `ops/recSchema.ts:340`, `machineEachSubstitute.ts:160` |
| Summary `absentWrite` | `AbsentWrite` | `absenceOf` | `abstract/fits.ts:191` |

One of these can drift *by reading*, unprobed: `omitsNull` is not `absentWrite === 'omit'`. A place whose forms hold an `Option` nested in a union (`containsOption`, so `absentWrite` is `'none'`) and an `optionalKey` has `omitsNull` true, so `Rec.make` would leave the key out where a step stores a none. It goes into item 74's first slice as a case. A second drift closed while this note was written: the prover's witness picked an absence in its own order (none, null, undefined, omitted) until the soundness lane's work for row 288 made it read `absentWrite` (`prove/shape.ts:334`, uncommitted). The witness still branches on that value with one `if` per tag (`prove/witness.ts:229-233`).

### 2.2 The type

```ts
// absenceTable.ts (new leaf, no imports): the forms, and the table of §4.1
export type AbsenceForm = 'none' | 'null' | 'omitted' | 'undefined' | 'opaque'
declare const AbsenceTypeId: unique symbol
/** The forms of absence a place's Schema admits: made only from that Schema (`absenceAt`), or derived again by a decoder. */
export interface Absence {
  readonly [AbsenceTypeId]: true
  readonly forms: ReadonlySet<AbsenceForm>
}
```

Two decisions in it:

- **The descriptor is the forms, and only the forms.** What a `null` stores is a function of the forms and of what the place holds (the table, §4.1). Row 290 A's descriptor `{ write, forms }` carries both, which lets a decoder receive a pair that disagrees with itself. In memory `write` is no field. The encoded descriptor keeps printing `write`, derived from the table, so `describeHoldPlan`'s output, `Node.key` and the artifact hashes do not move. Decoders derive it and compare it, as they compare the forms. This narrows row 290 A; the row's text should say so when it is built.
- **A fifth form, `opaque`.** `absentWriteOf` stores `null` at a place with no absence form whose Schema may take a `null` itself (`Unknown`, `Any`, a declaration: `absenceShape.ts:186-192`). That is the one case where `write` is not a function of today's four forms. Naming it as a form makes the descriptor complete, and the table total.

Every write the step runs carries its plan, required: `TransitionWrite.plan: WritePlan`, where `WritePlan` is the `HoldPlan` whose `Absence` steps hold an `Absence`. `holds` and `optionHold` merge into it. Their split existed for `Compile` to tell a keyed or set plan from an `Option`-only one, and `containsKeyedOrSet(plan)` already answers that. A write with no plan is what stored `null` as given in a loaded step (`#880`). It is no longer a value of the type.

### 2.3 Who makes one

| Maker | Where | When |
| --- | --- | --- |
| `absenceAt(ast)` | `absenceShape.ts`, the one reader of a Schema's absence (row 288 A) | defining a write, a `Rec.make` field, a lift, a placed child |
| `decodeAbsence(encoded, receiverAst)` | the artifact decoder (`Artifact.decodeLoadable`, `hydrateHoldPlan`) | derives with `absenceAt` from the receiver's Schema and refuses an encoded descriptor that differs (row 290 C) |
| `believedAbsence(encoded)` | `interpreterLoad.ts` only, not exported | `Interpreter.load` believes a definition this build wrote (row 290 C); the census lists this maker as the second and only other one |

`AbsenceTypeId` is declared in `absenceTable.ts` and imported by the makers' modules only. A literal `{ forms: … }` is not an `Absence` (§6.2's negative row).

### 2.4 Every place that builds or reads a write, and what each becomes

| Place | Today | Becomes |
| --- | --- | --- |
| `transitionAssemble.ts` | `holds` or `optionHold`, optional | `plan`, required; a transition with no state Schema has none until it is placed (`Machine.each`) or loaded, so its `writes` are typed `UnplacedWrite` (no `plan`) and only a placed or loaded transition is steppable |
| `transitionLift.ts` | shifts `holds`/`optionHold` | shifts `plan` |
| `machineEachFold.ts:72`, `passes/held.ts:288`, `transitionStep.ts:409` | `write.holds ?? write.optionHold` | `write.plan` |
| `loweredRows.ts` `absenceHeld` | a hand mirror of `heldAbsence`, held by a test | interprets `absenceTable.nullStores`; the mirror goes, and only turning a stored token into a page's value stays (`{ _tag: 'None' }` against Effect's `Option.none()`) |
| bundle write (`bundleSchema.ts:73`, `bundleSlots.ts`, `bundleDecode.ts:341`) | `nullable` | `absence` (row 290 A, encoded as `{ write, forms }`, `write` derived) |
| bundle slot (`bundleSchema.ts:21`) | `nullable` | unchanged: whether a read may give no value is the slot's (a read summary, `mayHoldNoValue`), and decodeLoadable compares it; row 290 A says the same |
| SQL update (`sqlStatements.ts:1374`) | `absenceOf(each).nullWrite === 'refused'` | `nullStores(absenceAt(each), 'fresh') === 'refused'` |
| `abstract/fits.ts`, `abstract/stepCheck.ts`, `prove/fits.ts`, `prove/transition.ts` | `nullWrite`, `absentWrite`, `storedAbsence` | the table's `nullStores` over the place's `Absence` |
| `prove/shape.ts:334`, `prove/witness.ts:229-233` | `as: absentWrite` (in flight), read by one `if` per tag | the table's witness column (§4.1), read by one lookup |
| `transitionReplace.ts`, `ops/recSchema.ts`, `machineEachSubstitute.ts` | `omitsNull` | `nullStores(absence, 'fresh') === 'omit'` |
| `absenceOf` (published, `@doeixd/metakit/build`) | `nullWrite`, `omitsNull`, `absentWrite`, `mayBeAbsent`, … | keeps `forms` (now an `Absence`), `inner`, `present` and the `Option` shape facts; the three write summaries go; `mayBeAbsent` becomes `absence.forms.size > 0` and stays as a named reader for the twenty read-side sites |

## 3. (c) A path's read forms

### 3.1 What exists today

`PathNode.forms?: ReadonlyArray<HeldRead>`: one form per position (the environment first, `segments.length + 1` of them), and *absent means every position is storage* (`nodeTree.ts:58-73`). `Path`'s own constructor writes it from the Schemas it walked (`path.ts:168-188`) and leaves it out when every form is `'storage'`. `Node.Path(…)` is called at 111 sites in 65 files, most with `ast: Option.none()` and no forms. An `Expr.lift`, a `prefix` or a lift's outer place joins forms with `formsInserted`/`formsJoined`. The artifact decoder now checks carried forms against the receiver's Schema (`artifactDecode.ts:301-323`, `#875`). The loaded step builds paths with no forms (`interpreterLoad.ts:77`, `bundleDecode.ts:119`).

So "no forms" means two things, one by mistake: a path that never had a Schema, and a path whose builder forgot. And the length agreement between `segments` and `forms` is held by nothing but each builder's care.

### 3.2 The type

The segments and their forms are made together, so they cannot disagree in length:

```ts
declare const AlongTypeId: unique symbol
/** The positions a read passes, and how it takes each: made only by `along` from a Schema, `Along.storage` where no Schema is carried, or a decoder's derivation. */
export interface Along {
  readonly [AlongTypeId]: true
  readonly segments: ReadonlyArray<string>
  readonly forms: ReadonlyArray<HeldRead> // segments.length + 1
}
export interface PathNode extends LabeledNode {
  readonly _tag: 'Path'
  readonly along: Along
  readonly ast: Option.Option<SchemaAST.AST>
  // bound, set, root as today
}
```

A `segments` getter stays on the node for its ~hundreds of readers. Only builders change. `'storage'` stays the form that says "no Schema is carried here", now always written by someone who chose it.

Rejected: required `forms` beside `segments` with a run-time length check in a wrapper of `Node.Path` (it is a check where construction can say it, and `Node.Path` is a tagged-enum constructor every module can call directly). Also rejected: deriving forms lazily at read time from `ast` (`ast` is the end's Schema only, and a read needs every position's; it is what `#875` showed a reader must not guess).

### 3.3 Makers, and every constructor of a path today

| Maker | Gives |
| --- | --- |
| `along(schemaPath)` (`pathSchema.ts`, over `PathSchema`/`formOf`) | the forms of a walk from a Schema |
| `Along.storage(segments)` | every position `'storage'`: the honest form of a part no Schema covers |
| `Along.ending(segments, ast)` | storage above, `formOf(ast)` at the end (`Path.make`'s case) |
| `Along.insert(along, at, segments)`, `Along.join(outer, inner)` | today's `formsInserted`, `formsJoined`, over the pair |
| `deriveAlong(encoded, receiver)` (artifact decoder) | derives from the receiver's Schema and refuses carried forms that differ: `#875`'s check becomes derive-and-compare, the same rule as §2.3 |

The 111 `Node.Path` sites fall in four groups (*by reading*, from the grep in §3.1):

- **Built from a Schema walk** (`path.ts` `carrier`, `exprRules.ts:219`, `fnCombinators.ts:320`, `machineEachInput.ts:230`, `conformanceSamples.ts:385`, `abstract/rowOf.ts:76`, `changeRows.ts`): `along(…)` or `Along.ending(segments, ast)`.
- **Internal terms over values MetaKit builds** (fold rows, `foldChecks.ts`, `keptFolds.ts`, `aggregatesRun.ts`, `compileRows.ts:364`, `machineEach.ts:135-136`, `machineEachFold.ts:373`, `fnGuardPlan.ts`, the provers' and checker's own terms in `abstract/*`): `Along.storage(segments)`, written at the site, so a reviewer sees the choice.
- **Rewrites of an existing path** (`keyedRegion.ts`, `machineEachRewrite.ts`, `abstract/support.ts:148`, `transitionLift.ts:76`, `changeRows.ts:218`): `Along.insert`/`Along.join` on the path's own `along`; spreading a node and replacing `segments` alone is no longer possible.
- **Decoders** (`artifactDecode.ts`, `bundleDecode.ts:119`, `interpreterLoad.ts:77`, `hostJs.ts:217`, `artifactResult.ts:145`, `artifactTable.ts:234`): the artifact decoder derives. A loaded step's paths read a state with no Schema reader on the page, so they are `Along.storage` until row 290 B's carried plain check lets the loader derive forms from it, which is the same `formOf` over a `PortableCheck`. That follow-up is listed, not decided here, since it reaches row 290's format.

**What `Path.make` and `Expr.in` write.** `Path.make(segments)` with no Schema writes `Along.storage(segments)`. `Path.make(segments, ast)` writes `Along.ending(segments, ast)`: storage above the end, because it carries the end's Schema only, which is what it writes today (`path.ts:203-210`). `Expr.in(shape, build)` writes `'storage'` at the environment's own position, which MetaKit builds and no Schema declares, and each slice's positions from that slice's Schema (`Path.forEnv`). Neither changes behaviour; both now say it in the type.

**Encoding is unchanged.** `Node.key`, the hash and the artifact form keep leaving out an all-storage `forms` (`artifactSchema.ts:173` stays `optionalKey`), so no golden hash moves. Item 69 phase 6 (the node carries its type) is the later home of `Along`: the read half of the carried type. This note's type is what phase 6 extends, not a second carrier.

## 4. (d) Concepts as tables

Each table is plain data in a leaf module with no imports, so the reference, the lowered runtime on a page, the provers and SQL can all import it. Each reader keeps only the part that is truly its own (how its runtime spells a value), and its `switch` over the table's keys ends in `satisfies never`.

### 4.1 Absence: form × operation → outcome

Home: `absenceTable.ts`. Rows are the forms; the order of rows is the order a `null` takes a form where the place holds none (row 288).

| Form a place admits | Reads as | A `null` written where the place holds this form | Rank where it holds no absence (a value, or a fresh place) | A witness shows absence as |
| --- | --- | --- | --- | --- |
| `none` (an `Option`) | `null` | keeps the none | 1: stores a none | a none |
| `null` | `null` | keeps the `null` | 2: stores `null` | `null` |
| `omitted` (`optionalKey`, `optional`) | `null` | keeps the key left out | 3: leaves the key out | the key left out |
| `undefined` (`UndefinedOr`, `optional`) | `null` | keeps `undefined` | 4: stores `undefined` | `undefined` |
| `opaque` (`Unknown`, `Any`, a declaration) | as its Schema reads it | — | 5: stores `null` for its Schema to take | — |
| no form | — | — | refused, `Invalid` at the write (row 289) | — |

```ts
export const NullRank: ReadonlyArray<AbsenceForm> = ['none', 'null', 'omitted', 'undefined', 'opaque']
export type Held = 'missing' | 'undefined' | 'null' | 'none' | 'value' | 'fresh'
export type Stored = 'none' | 'null' | 'omit' | 'undefined' | 'refused' | 'keep'
/** What a `null` written at a place admitting `absence` stores, given what the place holds. */
export const nullStores = (absence: Absence, held: Held): Stored
/** The form a reader shows an absence in (the witness column): the first admitted by rank. */
export const shownAs = (absence: Absence): AbsenceForm | undefined
```

The whole outcome is 6 held states × 32 sets of forms, which item 74 enumerates against every reader. `semantics.md`'s absence table is printed from it (row 288 C rewrites it from the function; this makes the function the table).

Readers, and what each keeps: the reference (`absenceWrite.heldAbsence`) and the lowered runtime (`loweredRows.absenceHeld`) each keep one function, from their runtime's value to `Held` and from `Stored` to a value. `Abstract` and both proof tiers read `nullStores` for their verdicts and `shownAs` for a witness. SQL reads `nullStores(…, 'fresh')`, since a column holds no prior form it can keep. `Rec.make`, `Transition.replace` and the each patch read `nullStores(…, 'fresh') === 'omit'`.

It replaces `absentWriteOf`'s `if` chain, `heldAbsence`'s branches, `absenceHeld`, `omitsNull`, `nullWrite`, `absentWrite`, and `prove/witness.ts:229-233`'s branches.

### 4.2 A step's stages and their order

Home: `writeStepOrder.ts`, which already holds `StepOrder` and `WriteOrder` as lists every reader walks. They become rows with the data each reader now spells for itself:

```ts
export const StepTable = [
  { stage: 'Input', checks: 'input' },
  { stage: 'Supplied', checks: 'supplied values' },
  { stage: 'State', checks: 'state' },
  { stage: 'Guard' },
  { stage: 'WriteValues' },
  { stage: 'EmitValues' },
  { stage: 'Writes', per: WriteOrder },
  { stage: 'Written', checks: 'next state' },
] as const
export const StepOrder = StepTable.map(row => row.stage) // as today
export type CheckingStage = Extract<(typeof StepTable)[number], { checks: string }>['stage']
```

What reads it: the reference's stages, the each patch, `Compile`'s lowering, SQL and `hostBatch` walk it as today. New readers: `Refused.reason` takes the `checks` text (today a separate map, `transitionStep.ts:79-84`). The lowered `why` union takes `CheckingStage` (today spelled by hand, `loweredBase.ts:89,95`). `semantics.md` §6's numbered steps are printed from the table. Item 74 checks the order of first refusals against it. `Abstract` and both provers replay a witness through the reference step, so they meet the order through the step and need no copy.

It replaces the `checked` map, the lowered runtime's hand-written stage union and `semantics.md` §6's prose order.

### 4.3 Refusal, whose fault, and its order

Home: a new leaf, `refusalTable.ts`. Today `Why` (`transitionStep.ts:46`) and the lowered runtime's `why` (`loweredBase.ts:76-95`) are two hand-written unions of the same reasons, and what a reason *means* is spread through its readers: provers accept a witness only on `_tag === 'Invalid'` (`prove/transition.ts:672`, `abstract/replay.ts:207,318`), `Machine.update` treats every reason alike, `machineStart.ts` keeps its own least-place order.

The table has one row per reason. Its fields are `WhyFields`: `Why` is `Data.TaggedEnum<WhyFields>`, and the lowered union is the same map's members as plain tagged objects, so a reason added once reaches both.

| Reason | Arises at (step table) | Blame | Counts against the transition |
| --- | --- | --- | --- |
| `UnknownMessage` | before `Input` (a machine's door) | message | no |
| `Input` | `Input` | message | no |
| `Supplied` | `Supplied` | host | no |
| `State` | `State` | start | no |
| `Guard` | `Guard` | none: the step declines | no |
| `GuardRefused` | `Guard` | definition | no |
| `Evaluation` | `WriteValues`, `EmitValues`, `Writes` (a hold's `duplicate-key`) | definition | no |
| `Unwritable` | `Writes`: `Variant`, `InsideOption`, `MissingParent` | none: this state declines this write | no |
| `Invalid` | `Writes`: `Hold` (row 289); `Written` | definition | **yes** |
| `Unreadable` | its `stage` field | that stage's blame (`Written`: definition) | no |
| `Unavailable` | its `stage` field | platform | no |
| `Unobservable` | after `Written` (an observed step) | observer | no |

**The order.** A step's first refusal is the least by the key: the stage's index in `StepTable`, then the write's index, then its `WriteOrder` index, then the owner's index, then the place by `wholeCheckPath.precedes`. `rank(refused, step)` computes it, and item 74 compares first refusals by it.

Readers: `Refused.reason` (text), the lowered runtime's `why` (type), the provers' and the checker's replays (the counterexample column, in place of three `_tag` tests), `Machine.update` (throws where blame is `start`, §1.8), `check` (the `State` row), `hostBatch`'s stage schema (the arising stage), item 74 (`rank`). It replaces the lowered union, the `_tag === 'Invalid'` tests, and `machineStart.ts`'s `before`, which goes with `checkedState` (§1.6).

## 5. Seams (rule 47)

`packages/metakit/docs/seams.md` is being written now and was not present, so the cells are listed here from row 292's columns, for the map to take. *Consumes* names a kernel export; *own* is a copy (debt); *—* is "does not meet this concept", with why. Cells are by reading unless a probe row is named.

**The step's domain (a checked state).** Agreement held by: `check` and every door refusing a state alike (item 74's slice over small Schemas: every start, admitted and not, through every door, compared with `check`); the type rows of §6.2.

| Reader | Before | After |
| --- | --- | --- |
| Reference step (`Transition.step`, `Machine.*`) | own: the `State` stage (row 291), its own marks | consumes `stateChecked.check` and `checkedMarks`; doors typed `Checked` |
| Compiled step | own: the lowered `State` stage and marks per `PortableCheck` (R3) | consumes the same stage lowered and the shared marks; its `check` |
| Loaded bundle | own: checks nothing (review H2) | consumes the carried check (row 290 B) and the lowered `check` |
| Residualize, judge | — (a partial state, not a whole one) | — |
| Abstract, Z3 prover | consume `covers` (row 291 C) | unchanged; the implication `covers ⇒ check` is item 74's |
| SQLite, Postgres, Drizzle | — (rows the table's checks hold, `Sql.toCheck`) | — |
| Artifact decoder | — (decodes definitions, not states) | — |
| History codec and runner | own: Effect's decode (`historyRunner.ts:292`), `checkedState` (`historyBuild.ts:55`) | consumes `checkedSchema` and `check` |
| Starts (`Machine.make`, Temporal, reachability, `Journal.open`) | own ×3: `checkedState`, `startsOf`, `checkerOf` | consume `check` |
| Evaluating readers (`affordances`, `can`, `Graph.reachable`, `resume`) | — (take a plain state) | take `Checked` |
| Printers | `Refused.reason` | reads the refusal table's text |

**Absence and a written null.** Agreement held by: item 74's first slice (every form set × every held state × every writer), the census of `absence-boundary.test.ts` (no module but `absenceTable.ts` and `absenceShape.ts` decides a stored form).

| Reader | Before | After |
| --- | --- | --- |
| Reference step, `Path.set`, `Rec.with`, `Arr.with` | consumes `heldAbsence` (row 288) | consumes `nullStores` |
| Compiled step | own: `absenceHeld`, a mirror held by a test | consumes `nullStores` |
| Loaded bundle | own: `nullable`, lossy (`#880`) | consumes the carried `Absence`, decoded and compared |
| `Rec.make`, `Transition.replace`, each patch | own: `omitsNull` | consumes `nullStores(…, 'fresh')` |
| Residualize, judge | consume the step's writes | unchanged |
| Abstract | consumes `nullWrite`, `absentWrite` (row 288) | consumes `nullStores` |
| Z3 prover | consumes `nullWrite`, and `absentWrite` for a witness (row 288, in flight) | consumes `nullStores`, `shownAs` |
| SQL, Drizzle | consumes `nullWrite` | consumes `nullStores(…, 'fresh')` |
| Artifact decoder | believes `hydrateHoldPlan`'s descriptor (*by reading*) | derives and compares |
| History codec | — (encodes states, writes none) | — |
| Printers | `describeHoldPlan` | prints `write` from the table |

**A value's read forms.** Agreement held by: the type (no path without `Along`), item 74's read slice (every form at every position against the reference read), `#875`'s decoder tests.

| Reader | Before | After |
| --- | --- | --- |
| Evaluation, partial evaluation, prepared interpreter | consume `heldAt`/`formAt`; absent means storage | consume `along.forms`; always present |
| Compiled step | consumes forms (`compileNode.ts`) | unchanged reader, required input |
| Loaded bundle | own: builds paths with none | `Along.storage`, explicitly; derived once row 290 B's check is carried |
| Abstract, Z3 prover | build their own terms with no forms | `Along.storage`, explicitly |
| SQL, Drizzle | — (lower reads to columns) | — |
| Artifact decoder | consumes, then checks (`#875`) | derives, then compares |
| Printers, key, hash | omit an all-storage `forms` | unchanged |

**A step's stages and order.** Agreement held by: item 74's step slice (first refusal of every step from every small start, by `rank`), the `satisfies never` in each reader.

| Reader | Before | After |
| --- | --- | --- |
| Reference step, each patch, `Compile`, SQL, `hostBatch` | consume `StepOrder`/`WriteOrder` | consume `StepTable` |
| Lowered runtime | own: the checking stages spelled by hand | consumes `CheckingStage` |
| Loaded bundle | consumes the step through `stepWith` | unchanged |
| Abstract, Z3 prover | consume the order through replay | unchanged |
| `semantics.md` §6 | own prose | printed from the table |

**Refusal and its order.** Agreement held by: item 74 comparing first refusals by `rank`; a type test that `Why` and the lowered `why` have the same tags.

| Reader | Before | After |
| --- | --- | --- |
| Reference step, `Refused.reason` | consumes `Why`; own text map | consumes `refusalTable` |
| Compiled step | own: a hand mirror of `Why` | consumes `WhyFields` |
| Abstract, Z3 prover | own: `_tag === 'Invalid'` | consume the counterexample column |
| `Machine.update` | own: treats every refusal alike | consumes the blame column |
| `machineStart.ts` | own: `before`, a least-place order | goes |

## 6. What it breaks, its size, its order, and what holds it

### 6.1 Published breaks

- **Every door of §1.6** takes and returns `Checked<…>`: about 25 published functions, the compiled step types (which gain `check`), `machine.start`, and History's, Journal's and Temporal's start parameters. `JournalInvalidStartError` and the `Error` thrown by `checkedState` go. `Machine.update` throws on a refusal blamed on the start. New: `Transition.check` (and `Machine.check`), `Transition.checkedSchema`, the `Checked` type.
- **Call sites:** counted in the tree, about 780 `Transition.step(`, 310 `Transition.run(`, 220 `Machine.dispatch(`, 210 `stepObserved(`, 190 `Compile.*(`, 50 `History.author(` in `packages/metakit/test`; about 200 in `examples/metakit`; about 25 files in other packages (`agent`, `bundle`, …). Most pass a literal start. A codemod wraps the first state of each scenario in `Result.getOrThrow(Transition.check(…))`, or reads `machine.start`; chained states need nothing. A test that steps from a state the Schema refuses on purpose now calls `check` and asserts its `State` refusal, which is the claim it was making.
- **`absenceOf`** (`@doeixd/metakit/build`) loses `nullWrite`, `omitsNull` and `absentWrite`; its `forms` becomes an `Absence`. `HoldPlan`'s `Absence` step loses `write` in memory (not in its encoding).
- **`Node.PathNode`** (`@doeixd/metakit/node`): `segments` and `forms` become `along` (`segments` stays readable); `HeldRead` is unchanged.
- **The bundle format:** row 290's `codecVersion` 3, with the descriptor encoded as row 290 A has it. This note adds no second bump.
- **`Why`** is unchanged in its members. Its definition moves to `WhyFields`, and every `$match` over it compiles as before.

### 6.2 The type rows (rule 39's table)

Each is a row of item 69's tables, written as a user writes it (inline literal, no annotation, no cast, `exactOptionalPropertyTypes: true`), with the whole offending argument on one line (item 69 §3.1's landing rule):

- `type-composition-transition.test-d.ts` and `-machine.test-d.ts`: per door, a negative row passing a literal state (T1), a positive chain from `check` (T2), a negative spread (T4), a negative `Schema.brand('…')` state (T7), a positive `checkedSchema` Model field (T9), a `machine.start` row (T10), and a union row (`flag ? A : B` into `check`). The universal line becomes `<S, …>(t: Transition<S, …>, s: Checked<S>) => step(t, s, …)`.
- A new `type-composition-write.test-d.ts`: a negative row building a `TransitionWrite` with a literal `{ forms }`, a negative literal `Along` and a `Node.Path` with no `along`, and the positive makers.
- Runtime rows beside them: R1's `update` from a refused start throws; a no-op from a checked start gives it back by reference (R2); the compiled step's `check` and `Transition.check` give the same refusal on every start of item 74's small scope.

### 6.3 Census entries (item 69's census, §3.4 of its design)

- **No weaker door.** A published parameter or result whose type is a consumed generic's state accessor (`StateOf<X>`, or a spelled `State` bound to one) and is not wrapped in `Checked` fails, naming the function and parameter. This is what makes "no door takes a weaker type" a check rather than a reviewer's memory.
- **Makers.** A function in `src` whose return type contains `Checked`, `Absence` or `Along`, and that is not one of the listed makers (§1.5, §2.3, §3.3), fails. A cast to any of the three outside its funnel (`markChecked`, `believedAbsence`) is listed as a cast of a `Top` is.
- **Tables.** The absence census (`absence-boundary.test.ts`) gains: no module but `absenceTable.ts` and `absenceShape.ts` orders the forms or decides a stored form. A rule-32 ratchet on `_tag === 'Invalid'` and on hand-written stage literals outside the tables starts at the counts §4 replaces and only falls.
- **Mutations.** Plant `state: NoInfer<State>` back into `Transition.step` (the door census kills it); drop the private member of `StateMark` (T4's and T7's rows fail); swap `none` and `null` in `NullRank` (item 74's absence slice kills it); mark `Unwritable` as a counterexample (the replay rows of `prove-optional-null-write.test.ts` kill it).

### 6.4 Size

| Part | Work | Size |
| --- | --- | --- |
| (a) | `stateChecked.ts`, `check`, `checkedSchema`, `markChecked`, shared marks; the doors of §1.6 (in item 69 step 4's signature change, not a second pass); the starts' copies deleted; `update`'s throw; the codemod and its review | 4 to 5 days beyond step 4 |
| (b) | `Absence` and its makers; `plan` required, `UnplacedWrite`; the readers of §2.4 | 2 days beyond row 290 |
| (c) | `Along` and its makers; 111 `Node.Path` sites; the decoder's derive-and-compare | 1.5 days |
| (d) | the absence table and its readers; `StepTable`; `refusalTable` with `WhyFields`, the replays and `update` | 2.5 days |

About 10 to 11 days in all, with the type rows and mutations.

### 6.5 Order

1. **Now, in the soundness lane:** rows 288, 289 and 291 land (`#792`, `#870`; in the tree as this note is written). Nothing here waits, but (a)'s `check` is row 291's `State` stage, and (b) builds on row 288's one home.
2. **(d)'s absence table with (b), with row 290.** The bundle carries the `Absence` row 290 defines, encoded once, so the format moves once. Before item 67 phase 4, whose widening then reads `nullStores`. The `omitsNull` case goes into item 74's first slice before the change, so the change is measured.
3. **(c)** at any time after `#875` (landed), on files apart from the soundness lane (`path.ts`, `nodeTree.ts`, the `Node.Path` sites). Before item 69 phase 6, which extends `Along` rather than adding a carrier.
4. **(d)'s step and refusal tables** after row 291 (it adds `Why.State`), with item 74's step slice, which they define the terms of.
5. **(a) with item 69 phase 1 step 4.** Step 4 already moves the ~35 consumers to `X extends Top`. Each door's state parameter changes in that same edit, so every signature changes once. Then the codemod over tests, examples and downstream packages, and the root typecheck (`traps-types.md`: a public type is checked by its consumers' projects).

Jev reviews (a), (b) and (c)'s published changes per file at build time, as item 69 §4 says; this note needs none.

## 7. Decisions, and questions for the review

**Decided here.**

1. A checked state is `S & StateMark`, a private-member phantom, not Effect's `Brand` (forgeable by a string key, kept by a spread: T6) and not a wrapper (loses identity and the TEA shape).
2. One maker, `check(definition, state): Result<Checked<StateOf<X>>, Refused>`. It is the `State` stage run alone. A step's result, `checkedSchema`'s decode and `Machine.make`'s start reach the same code.
3. Every door that steps or evaluates against a whole state takes `Checked`. The runtime `State` check stays as the verdict, over one shared table of marks.
4. `Machine.update` throws a refusal blamed on the start.
5. A write's absence is `Absence`, the forms only, with `opaque` as a fifth form. `write` is derived from the table, and still printed in encodings so no hash moves. The descriptor is made from a Schema, derived and compared by a decoder, or believed by `Interpreter.load` alone.
6. A path holds `Along`: segments and forms made together, with `'storage'` written explicitly. Encoding unchanged.
7. Three tables in leaf modules: absence (`absenceTable.ts`), stages (`writeStepOrder.ts`'s `StepTable`), refusals (`refusalTable.ts`, with `WhyFields` shared by the reference and lowered unions).

**Questions for the other-family design review.**

1. **Should evaluating readers take `Checked`** (`affordances`, `can`, `Graph.reachable`, `resume`)? The note says yes, on the domain seam. The cost is a view that renders a plain decoded Model, which then needs `checkedSchema` for that field. Is the seam real enough to pay for?
2. **One `check` for a transition and a machine.** A machine's owners include the carried owners of each arm. Should `Machine.check` check the union of every arm's owners, so a machine-checked state passes every arm's `State` stage with no lookup miss? Or the machine's own Schema only, as the note leans, with an arm's extra owners checked at its step? The answer decides whether `Why.State` can still arise from a `Checked` state at a machine door without a cast.
3. **`checkedSchema` as part of A, or later.** It is what lets a Foldkit Model hold a checked state with no cast. Is a Schema whose decode runs a step check at home in Effect, given it is not a pure structural decode (it copies and freezes)?
4. **`UnplacedWrite`.** Is a second write type for a transition with no state Schema the right line, or should such a transition carry no writes until placed, and be no `Transition` at all?
5. **Narrowing row 290 A** to `{ forms }` in memory, with `write` derived and still encoded. Does a reviewer see a reason to keep `write` as an independent field?
6. **The drift found by reading** (`omitsNull` against `absentWrite` where an `Option` is nested in a union). Should it be filed as an issue now (rule 42), before item 74's slice confirms it?

## Appendix: probe output

`packages/metakit/test/zz-probe-75-a.test.ts`, deleted after. The sketch declared `Checked<S> = S & StateMark` (`declare class StateMark { private readonly checkedState: true }`), `EffectChecked<S> = S & Brand.Brand<'metakit/Checked'>`, and doors in the threaded form (`checkT`, `checkM`, `stepC`, `updateC`, `stepE`, `compiledC`, `stateSchemaOf`) over `Transition.make` and `Machine.make` transitions cut down from `examples/metakit/src/demo.ts` (`Account` with an `Expr.refine`, an `optionalKey` field).

**Types** (`pnpm typecheck:fast packages/metakit`, tsrs). Every row compiled as its comment says, and every `@ts-expect-error` was used, except T11b. The other errors tsrs listed were in files other agents are editing (`step-readers-conformance.test.ts`, `support/generateLoadable.ts`).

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
T11b compiledC<{ o: Option<Int> }>(checked reference state) compiles: zz-probe-75-a.test.ts(152,3) TS2578 unused directive
T12 Checked<number> + 1                                     compiles
```

**Run time** (`npx vitest run packages/metakit/test/zz-probe-75-a.test.ts`, with rows 288, 289 and 291 in the tree):

```
R1 update from bad start: {"id":"a","balance":-5,"status":"open"} same ref: true emitted 0
R1 dispatch: State
R2 result frozen: true copy of start: true
R2 guard-false from frozen: Guard
R2 no-op from a step result gives it back: true
R2 no-op from a caller-built state gives back the given: true
R3 compiled from reference result: {"id":"a","balance":5,"status":"frozen"} same ref true
R3 compiled from bad start: State
```

R3's first attempt, over `Account` with its `Expr.refine`, threw `LowerUnsupportedError` ("the state check: a state Schema whose whole check has no plain form"), so R3 used a plain struct.
