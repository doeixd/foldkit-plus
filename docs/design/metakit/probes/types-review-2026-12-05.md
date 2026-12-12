# Types review of today's public MetaKit types, 2026-12-05

The **types** review owed in [reviews.md](../reviews.md) ("Owed", "A types review of today's public types"): inference, errors on the line of the mistake, and type-check cost, over five areas. Reviewed at commit `645623296`. Another agent was rewriting `machineMakeStateTypes.ts` for TS7056 while this ran, so every probe ran against a copy of `packages/metakit/src` and `test/support` at that commit (`git archive 645623296`), not against the moving working tree.

Compiler: the root's `tsc` 7.0.2. Probes are in `packages/metakit/.rtypes/`:

- `a1-states.test-d.ts`, `a1-excess.test-d.ts`, `a2-messages.test-d.ts`, `a3-readers.test-d.ts`, `a4-lowered.test-d.ts`, `a5-keyed.test-d.ts`: positive inference and negative `@ts-expect-error` cases, one area each.
- `w3-runtime.ts`, `w4-runtime.ts`: what H1's cases do at run time (`npx tsx`).
- `msgs-a1.ts`: area 1's mistakes with no directives, to read the messages.
- `gen-cost.mjs`: writes the scaling fixtures (`node gen-cost.mjs cost`).
- `tsconfig.json`: extends the copy's `head/tsconfig.json`.

To rerun, extract the copy first: `git archive 645623296 packages/metakit/src packages/metakit/test/support packages/metakit/tsconfig.json | tar -x -C packages/metakit/.rtypes/head --strip-components=2`, then fix `head/tsconfig.json`'s `extends` to `../../../../tsconfig.base.json`. Then run `pnpm exec tsc -p packages/metakit/.rtypes/tsconfig.json`.

When it ran, that command reported exactly four unused `@ts-expect-error` directives. Each one is a mistake that compiles (H1): `a1-excess` lines 8 and 10, `a1-states` line 64 and `w3-runtime` line 8.

## Findings

### High

**H1. What a transition gives the state it enters or stays in is not checked for extra keys, and the runtime drops them or writes them into the state.**
`machineMakeStateTypes.ts:163-173` (`StateEntry`), `machineMakeStates.ts:206-237` (`entered`, `changed`).

- The `to` callback's return is checked only for missing fields. A misspelled field compiles as long as the correct fields are also given: `to(state.Open, () => ({ note: 'x', nte: 'y' }))` (`a1-excess.test-d.ts:10`).
- Run time, staying in a state: `changed` builds `set(env.variant[field], …)` for any key it is handed. `from(state.Open).to(state.Open, () => ({ note: 'n', nte: 'typo' }))` steps to `{ _tag: 'Open', note: 'n', tag: 'b', nte: 'typo' }`, a state its Schema does not admit, and nothing refuses it (`w4-runtime.ts`).
- Run time, entering a state: `entered` reads only the declared members, so a misspelled field is dropped silently.
- Giving a child on entry is dropped silently too: `from(state.Empty).to(state.Open, () => ({ note: 'n', checkout: Checkout.states.Paying({ orderId: 'given' }) }))` compiles, and the step leaves `checkout` at `Idle` (`a1-states.test-d.ts:64`, `w3-runtime.ts`).
- In a transition that stays, writing a child is refused only when the child is the callback's sole key. That error comes from TypeScript's weak-type check ("no properties in common with `Partial<Given<…>>`"). Beside a real field (`{ note: 'x', checkout: … }`) it compiles (`a1-excess.test-d.ts:8`), and `changed` throws only when the step is built.
- The negative case in `test/machine-states.test-d.ts:48` (`() => ({ brightness: 1 })`) fails because `level` is missing, not because `brightness` is extra: an extra property hides a missing one (`traps-types.md`).

*Fix:*
- Types: make `to` generic in what the callback returns (`R`), and type the callback's return as `R & { readonly [F in Exclude<keyof R, FieldKeys<Spec[N]>>]: never }`. A transition that stays uses the same map over `Partial`. Every child key then lands as an error on its property. Add one negative case per defect: an extra field alone, an extra field beside correct ones, a child beside a field.
- Runtime: `entered` and `changed` throw on a key that is not a plain field of the target state, as `valueOf` already does (`machineMakeStates.ts:160-163`). Then a value made in a test cannot get past the type check either.

**H2. The declaration of a machine with nested states grows about ten times per level, and fails with TS7056 from five levels deep.**
`machineMakeStateTypes.ts:107-109` (`StateOf<Spec>`), `:221-235` (`PlacedBy`).

- The exported root's `.d.ts`, by depth (`cost/depthN`, `tsconfig.decl.json`):

  | Depth | Root's `.d.ts` |
  |---|---|
  | 1 | 0.7 kB |
  | 2 | 7.1 kB |
  | 3 | 76 kB |
  | 4 | 958 kB |
  | 5 | TS7056 |

- Item 44's note says TS7056 starts at nine levels; that figure comes from `typescript-6`, which `state-tree-budget.test.ts` uses. Under the root's TypeScript 7 it starts at five.
- The design's two-level Cart (`test/support/statesCart.ts`) already prints 35 kB for `Cart` alone.
- Cause, as item 44 records: each arm's type is `Transition<StateOf<Spec>, …>`. `Spec` holds each child's whole `Machine<…>`, arms included, so every arm repeats every child below it. Hover shows it: `Cart.transitions.Pay` is `Omit<Transition<StateOf<{ … checkout: Machine<…> & {…}; lines: EachPlace<…, Arms<…>> … }>>`.

*Fix* (the fix in progress): the state type is computed once from the members' value types, so a child is carried as its state type only, and arms are typed over that plain union. The budget should also emit declarations under the root's `tsc` 7, not only `typescript-6`, and hold a ceiling on the root's `.d.ts` size per level as well as instantiations.

### Medium

**M1. Type-check cost grows faster than the program in nesting depth, and a machine that declares states costs about 1.6 times one over a given state.**
See "Cost" below. Each added level costs more instantiations than the last: about 1.7k per level from depth 1 to 5, 2.9k from 5 to 8, 3.6k for the ninth level and 4.0k for the tenth. The total grows quadratically, not flat. The cause is the one in H2: each level's arms re-instantiate the spec of every level below.
*Fix:* H2's fix; then hold each level's added instantiations as the ceiling, not only the ten-deep total.

**M2. Writing a child from the parent is not named as such.**
`machineMakeStateTypes.ts:150-173`.

- The error lands on the whole callback (`msgs-a1.ts:52,41`), not on the `checkout` property.
- It reads "Type `{ checkout: … }` has no properties in common with type `Partial<Given<NoInfer<{ readonly Open: { readonly checkout: Machine<StateOf<…` ". The word "child" appears nowhere, and as H1 shows it fires only when the child is the sole key.

*Fix:* as in H1, map the child keys to `never` (or to a property whose name says the rule, as `Machine.compose` does for shared tags), so the error is on `checkout` and says what is wrong.

**M3. `Machine.each` over a list not declared with `Arr.keyed`, as a state's member, does not say to use `Arr.keyed`.**
`machineEach.ts:372-379`.

- The Path overload carries the brand `'Machine.each places a machine over a list declared with Arr.keyed'` (`:54-56`); the Schema overload, the one `Machine.states` uses, carries none.
- `Open: { lines: Machine.each(Schema.Array(LineState), Line) }` gives two errors (`msgs-a1.ts:82`):
  - on the member: "`EachLifted<unknown, never, never, …>` is not assignable to type `Member`";
  - on the list: "No overload matches this call … Types of property `annotate` are incompatible … `Bottom<Keyed<unknown, never>, any>`".

*Fix:* give the Schema overload the same brand. For example, a third overload for `Schema.Top` whose parameter is `Schema.Top & KeyedList<never>`, so the one error names `Arr.keyed` on the list argument.

**M4. A keyed list's methods take keys and rows as `unknown`, and a page's table cannot read a row by key.**
`keyedList.ts`, class `Keyed`: `get`, `indexOf`, `replace`, `remove`, `append`, `setAt`, `move`, `rebuild`. `keyedTable.ts:356` (`KeyedTable`).

- `Keyed` is declared covariant (`out Row`), so no method may take a `Row` or a `Row[K]`. Every key and row parameter is `unknown`: `list.get(42)` on a string key, `list.append(7)` and `list.replace('a', { nonsense: true })` all compile (`a5-keyed.test-d.ts`).
- `replace`, `append`, `setAt` and `rebuild` answer `Keyed | Refusal`, which every caller must branch on by hand.
- On a page (area 4), the `KeyedTable` that `keyed('id', rows)` builds and that `Compile`'s steps give back has no read by key at all. The only way is `Keyed.fromTable(table).get(key)`, which brings in Effect and is again typed `unknown` (`a4-lowered.test-d.ts`).

*Fix:* reader functions, as rule 26 moved the machine's methods out:
- `Keyed.get(list, key: Row[K]): Option<Row>`, `Keyed.replace`, `Keyed.append` and the rest, with typed keys and rows (a generic function keeps the class covariant), answering a `Result` where they can refuse;
- in `/lowered`, a plain `rowOf(table, key: Row[K]): Row | null` (that module is Effect-free, and `null` is what it already speaks for absence).

**M5. Hover and error text print the spec, `NoInfer` and whole child machines instead of the state.**

- A misspelled state reads "Property `Idel` does not exist on type `StateRefs<NoInfer<{ readonly Idle: {}; … }>>`".
- A wrong `dispatch` message prints `MessageOf<Arms<{ AddLine: PhaseTransition<StateOf<NoInfer<{ readonly Empty: {}; readonly Open: { readonly lines: EachPlace<KeyedSchema<…` before it reaches "The types of `input.orderId` are incompatible".
- `Checkout.transitions.Pay` hovers as `Transition<StateOf<NoInfer<{…}>>, …>`: `NoInfer`, which only steers inference, shows up in a public type.

*Fix:* with H2's fix, the arms and refs are typed over the computed state union. Move `NoInfer` from the type arguments (`StatesEnv<NoInfer<Spec>>`, `machineMake.ts:83-86`) to the outside of the parameter type, so it never becomes part of a type a reader sees.

### Low

- **L1. A misspelled state in `to` gives three errors.** "Property `Payng` does not exist", then "Expected 1 arguments, but got 2" and "Binding element `input` implicitly has an `any` type" (`msgs-a1.ts:42`). Only the first is the mistake. A `to` overload that accepts any reference with an optional entry would leave one error.
- **L2. Intersections stay unsimplified in hover.** An each child's Message input shows `{} & { readonly id: string }`, and an emitted record shows `{ readonly _tag: "Reserved" } & { … }`. Simplify the mapped result in `EachLifted` and in the emit type.
- **L3. `Machine.messages(m).members` elements are typed as the codec of the whole union, not of their own arm** (`machineMessages.ts:38`). Type them `ReadonlyArray<{ [K in keyof T & string]: MessageCase<T, K> }[keyof T & string]>`.
- **L4. The row `Arr.byKey(list, key)` reads is an expression, not a path, so its fields are unreachable.** `Arr.byKey($.items, 'a').qty` does not exist (`a5-keyed.test-d.ts`). A field of the row a key names needs `Arr.find` with a value body. Consider a path accessor over the found row.
- **L5. `Policy.allow(policy, other.rules.read, …)` type-checks when the other policy has the same Schemas.** `ruleOf` refuses it at run time by identity (`policyRun.ts:17-29`). Branding a rule with its policy would move that to the type.
- **L6. The non-scalar key error is on the right line but does not say the rule in words.** `Arr.keyed(Item, each => each.meta)` says `"meta"` is not assignable to `ScalarKeyOf<…>`. `/lowered`'s `keyed('meta', [{ meta: { x: 1 } }])` accepts a non-scalar key at the type level; only the run time refuses it. Constrain `keyed`'s `K` to the scalar keys, as `Arr.keyed` does.
- **L7. A row array declared apart from `keyed('id', rows)` widens a literal field** (`status: 'open'` becomes `string`), so the step refuses it without `as const` (`a4-lowered.test-d.ts`). Written inline in the call, the literal is kept. This is ordinary TypeScript; worth one sentence in the lowered guide.

A child's transition sent while the parent is in a state without that child (`Pay` while the cart is `Empty`) is not a type error, by design. The state is a run-time value, and the step refuses it with the guard `state._tag == "Open"`.

## What is good

- **Area 2 is exact.** `messages.cases.Pay.Type` is exactly `{ _tag: 'Pay'; input: { orderId: string } }`. A handler written against one case needs no narrowing, and passes its value to `Machine.dispatch` with no cast. It refuses another case's value. `MessageServicesOf` of the states Cart is `never`. `Machine.records` over a transition or a machine's arm types each case as the record a step emits.
- **Area 3: the reader functions infer as the methods did.** `NoInfer` on `state` and `message` ties the types to the machine, so the message cannot widen them. `Machine.update` gives `readonly [State, ReadonlyArray<Emit>]` with the emitted union. `Fn.run` infers the return and refuses a wrong parameter type and an extra parameter. `Policy.allow` takes a rule by typed reference and refuses its name as a string. `Rows.evaluate` gives `number`, `Option<number>` or `boolean` by kind, and checks the rows. No `unknown` or `any` turns up anywhere.
- **Area 4: a page is cast-free.** `Compile.machine(CartMachine)` takes a state built inline with `keyed('id', rows)`, keeping literal fields, and gives back `KeyedTable<Row, 'id'>` typed rows. It accepts the interpreter's own state (with `Keyed` lists) as a page's state. It works over a machine that declares states, narrowing by `_tag`.
- **Many errors land on the token.** A misspelled state lands on its name, with "Did you mean `Paying`?" where it is close. A field the state left does not hold lands on the property (`state.category` from `Empty`, and from `Empty | Open`). A wrong value in `to` lands on `input.n` ("number is not assignable to string"). A wrong `dispatch` input elaborates down to `input.orderId`. An each child's Message without its key says `id` is missing. A wrong child in `Machine.each` names the state Schemas that differ.
- **No accidental `any`.** No `Parameters<>` on an intersection, and no circular conditional, in the reviewed modules. The one `Parameters<>` (`machineRecords.ts:39`) is over a plain function.
- **A long pipe is flat.** Forty nested `Num.add` in a guard and a write cost 900 more instantiations than ten.

## Cost

`tsc` 7.0.2 `--extendedDiagnostics`, one fixture file per program. The baseline imports `@doeixd/metakit/machine` and builds no machine, and every other row is its own count minus the baseline's (99,020 types, 252,736 instantiations). Check time is the best of three runs. `tsgo` checks in parallel, so every fixture checked in 0.18 to 0.26 s total, and the time deltas are within noise.

| Fixture | Types | Instantiations | Check time | Declaration |
|---|---:|---:|---:|---|
| Tree of states machines, depth 1 | +531 | +1,602 | 0.19 s | 0.7 kB |
| depth 5 | +1,817 | +8,415 | 0.21 s | TS7056 |
| depth 8 | +2,894 | +17,214 | 0.21 s | TS7056 |
| depth 9 | +3,277 | +20,855 | 0.21 s | TS7056 |
| depth 10 | +3,672 | +24,850 | 0.20 s | TS7056 |
| Twenty states machines, 3 states and 3 transitions each, one `update` each | +14,019 | +60,239 | 0.26 s | 33 kB, prints |
| Twenty machines over a given state, 2 transitions each, one `update` each | +9,412 | +37,803 | 0.22 s | — |
| The design's Cart and Checkout (`statesCart.ts`) | +8,451 | +22,277 | — | 35 kB for `Cart` |
| A guard and write, 10 nested `Num.add` | +5,283 | +12,240 | 0.20 s | — |
| The same, 40 nested | +5,320 | +13,140 | 0.22 s | — |

Declarations by depth, for H2: 0.7 kB, 7.1 kB, 76 kB and 958 kB for depths 1 to 4; TS7056 from depth 5.
