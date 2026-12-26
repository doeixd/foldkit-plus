# Verify a state machine in CI

A state machine here is a set of named transitions over one Effect `Schema`: each transition has a guard (when it may run) and writes (what it changes), and the Schema's rules must still hold afterwards. When the machine grows, someone eventually weakens a guard on a critical transition or adds an opaque helper (a plain JavaScript function metakit cannot read). If the proof then quietly falls from "proved" to "could not decide", CI stays green while the guarantee disappears.

`Prove.machine` checks every transition of a `Machine` and gives each one of three results: `proved` (no state the guard allows can break a rule), `refuted` (it found a state and input that do break one) or `undecided` (it could not tell). Under its default rules the report fails unless every transition is proved, or is `undecided` and named in `allowUnknown` with a reason. `pin` names the transitions that must stay proved. A refuted transition prints the values that break it and a `Transition.run` call that repeats the failure.

## Pin critical transitions and allow opaque ones explicitly

Install `@doeixd/metakit` and `effect`, and `z3-solver` as a dev dependency: the opaque transition below cannot be proved by the built-in checks, so this example needs the solver (see "`Prove.*` fails with `SolverUnavailableError`"). Run the file as an ES module, since it uses top-level `await`, or put the call inside a test.

Pass `pin` and `allowUnknown` to `Prove.machine`. Each names a transition by the value the machine holds for it, `AccountMachine.transitions.Withdraw`, so a misspelt name fails typechecking on its line. `allowUnknown` is a list of `[transition, reason]` pairs.

```ts
import { Effect, Schema } from 'effect'
import { Eq, Expr, Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'

const Account = Schema.Struct({
  balance: Schema.Int,
  reserved: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
}).pipe(
  Expr.refine($ =>
    Expr.all(Num.gte($.balance, 0), Num.gte($.reserved, 0), Num.lte($.reserved, $.balance)),
  ),
)

const AccountMachine = Machine.make({
  state: Account,
  transitions: {
    Withdraw: Transition.make({
      state: Account,
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ state, input }) =>
        Expr.all(
          Eq.is(state.status, 'open'),
          Num.gt(input.amount, 0),
          Num.lte(input.amount, Num.sub(state.balance, state.reserved)),
        ),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    }),
    ExternalReconcile: Transition.make({
      state: Account,
      input: Schema.Struct({}),
      when: ({ state }) =>
        Expr.opaque(
          { name: 'fraudCheck', reads: [state.balance, state.reserved] },
          env => env.state.balance > env.state.reserved,
        ),
      apply: ({ state }) => [Transition.set(state.balance, Num.sub(state.balance, 1))],
    }),
  },
})

const report = await Effect.runPromise(
  Prove.machine(AccountMachine, {
    pin: [AccountMachine.transitions.Withdraw],
    allowUnknown: [
      [AccountMachine.transitions.ExternalReconcile, 'Calls external fraudCheck callback'],
    ],
  }),
)
// report.ok -> true
// report.format():
//   PROVED (zone) Withdraw [pinned]
//   UNDECIDED (allowed: Calls external fraudCheck callback) ExternalReconcile: ...
```

What happened: `Withdraw` is proved, and the label `(zone)` names the checker that proved it (`concrete`, `interval` and `zone` run in the same process, `z3` is the solver). `ExternalReconcile` asks an opaque function, which no checker can read. The solver finds a state where taking 1 breaks the rule, `fraudCheck` turns that state down when it is run, and nothing shows that it turns down every such state, so the transition stays undecided. Had `fraudCheck` let the state through, it would be `refuted`. Its reason in `allowUnknown` makes that acceptable, and the line prints the reason beside the result. `report.ok` is `true`.

## What causes `report.ok` to be `false`

By default (`strict: true`), `Prove.machine` sets `report.ok = false` when any transition is:

1. **`refuted`**. The solver proposed a `(before, input)` pair that passed both Schemas and the guard. `Transition.run` replayed it and produced a state `stateSchema` refuses.
2. **`undecided` without an entry in `allowUnknown`**: an `Opaque` term, a non-linear expression, a solver timeout (`timeoutMs`, default 10,000) or a proposal that did not replay prevented a proof, and no reason was documented.
3. **`pinBroken`**: a transition listed in `pin` returned `undecided` or `refuted` instead of `proved`, even with `strict: false`.

`Prove.machine` throws when it is called, before it proves anything, if `allowUnknown` has an empty or whitespace-only reason or names one transition twice, if `pin` or `allowUnknown` holds a transition taken from another machine, or if one transition is in both. A pinned transition must be proved, so there is nothing to allow.

To see what a failed result asks of you: a `refuted` transition needs its guard or writes fixed (read the witness below); an `undecided` one needs the cause removed (an `Opaque` term, a non-linear expression, a number field that may be `NaN`), a higher `timeoutMs` if the solver gave up, or an entry in `allowUnknown` that says why it is acceptable.

## A transition is `undecided` and names a field that "may hold NaN"

The checkers treat every number as ordered: `x <= 0` is what is left when `x > 0` is false. That is not so of `NaN`, which plain `Schema.Number` accepts and evaluation refuses to compare. A proof that reads such a field, in the guard, in an invariant or in a written value, stays `undecided` and its reason names the path. Declare the field `Schema.Finite` or `Schema.Int` to have it proved. A counterexample is still reported: its values are ordinary numbers.

## A rule over text stays `undecided`

Postgres cannot store text holding a NUL character (U+0000), so evaluation refuses every text operation and equality that meets one, before it looks at a null, and `and` or `or` do not let their other side decide past a refusal. Plain `Schema.String` accepts a NUL, so a rule that reads such a field may be refused and the checkers leave it `undecided`. Declare the field `Text.schema` from `@doeixd/metakit/domain`, which refuses a NUL where it is decoded:

```ts
import { Schema } from 'effect'
import { Text } from '@doeixd/metakit/domain'

const Owned = Schema.Struct({ owner: Text.schema, balance: Schema.Int })
```

A rule over `Owned`'s `owner` can then be proved, and partial evaluation answers `Expr.judge` as soon as one side of a comparison is a known null.

## A transition is `refuted` by a null, or by a number past 2^53 − 1

The solver reads a rule as `Expr.eval` does. A field that may be null (`Schema.NullOr`, `Schema.optionalKey`, a field under a nullable parent) makes every comparison of it null, and a rule holds only where it is true: say what a null means with `Expr.any(Opt.isNone(x), …)` (`Null` is imported from `@doeixd/metakit` like `Num`). An integer result outside ±(2^53 − 1) is refused by evaluation, so a rule over unbounded integers that adds or multiplies them is refuted at the edge: bound the fields.

A transition that writes a whole struct is checked against the rules that read its fields, and a written value is held to the bounds its field declares, also inside `Schema.NullOr`.

## `Prove.*` fails with `SolverUnavailableError`

`z3-solver` is an optional peer, the solver `Prove.*` hands a goal to when the built-in checks cannot decide it. A goal the built-in checks prove never loads it; one they leave undecided needs it, and without it the Effect fails with `SolverUnavailableError`. Install it as a dev dependency (`pnpm add -D z3-solver`, or the same with your package manager).

To use a different solver, pass your `SolverBackend` to `Layer.succeed(Prove.Solver, backend)` and apply that layer with `Effect.provide` to `Prove.machine(...)`. The supplied backend handles escalation in place of Z3. Its `solve` runs in a scope that closes on completion or interruption. Unsatisfiable results name the backend and its encoding, and MetaKit replays candidate counterexamples.

## What does the solver cost?

Z3 reserves 2 GB of memory when it loads, which is on the first goal the built-in checks leave undecided. It uses far less, but Windows counts the whole reservation, and it stays until the process ends. Where there is no memory for it the proof answers `Unknown`, and its reason starts with `z3 could not be loaded`.

When you cancel a proof or its `timeoutMs` passes, the solver goes on to the next proof. In rare cases it cannot be stopped or breaks while it is stopped. MetaKit then ends it and loads a fresh one, so the process holds 4 GB. It does so once: if the fresh one has to be ended too, later proofs that need the solver answer `Unknown`, and the reason says so. Start a new process to prove them.

## Prove only what changed since the last run

Proving every transition on every CI run spends solver time on transitions nobody touched. Provide an `Artifact.EvidenceStore` and `Prove.machine` and `Prove.fn` keep each proof under a key made from the transition's or function's contract hash (its body, its `ensures`, the Schemas it assumes and the hashes of what it calls), the solver's name, encoding and version, MetaKit's version, the version of evaluation the proof is about and `timeoutMs`. A later run with the same key takes the proof from the store and marks the entry `reused`; a transition whose key changed, because it or something it calls changed, is proved again. `EvidenceStore.layerFileSystem(directory)` keeps one file per proof and reads files through Effect's `FileSystem`, which `@effect/platform-node` provides:

```ts
import { Layer } from 'effect'
import { NodeServices } from '@effect/platform-node'
import * as Artifact from '@doeixd/metakit/artifact'

const store = Artifact.EvidenceStore.layerFileSystem('.metakit/evidence').pipe(
  Layer.provide(NodeServices.layer),
)
const kept = await Effect.runPromise(Prove.machine(AccountMachine).pipe(Effect.provide(store)))
// kept.entries[i].reused: true for a proof the store already held
```

Only a proof is kept. A transition left undecided (a timeout included) or refuted is asked again on every run, so a stored answer never stands in for a pass. A solver backend that sets no `version` keeps nothing. `EvidenceStore.layerMemory` keeps proofs for one process; `EvidenceStore.layer` takes any Effect `KeyValueStore`, so the directory can be one your CI caches between runs. On this repository's `examples/metakit`, proving its nine machines and one function took 1.7–1.9 s cold and 0.27–0.30 s warm, Z3 asked 10 times and then 3 (the arms left undecided).

## Reading a counterexample witness

When a transition is refuted, `entry.witness` holds `Option.some(report)` with structured `before` (the state it started from), `input`, `after` (the state it produced, which the Schema refuses), the `violated` rules as text, and a `reproducer` string, a `Transition.run` call you can paste into a test where your transition is in scope. `report.format()` prints all five. If `Withdraw` above lost its `Num.lte(input.amount, …)` guard, it would print:

```text
REFUTED Withdraw [PIN BROKEN]
  before:   {"balance":0,"reserved":0,"status":"open"}
  input:    {"amount":1}
  after:    {"balance":-1,"reserved":0,"status":"open"}
  violated: (((balance >= 0) && (reserved >= 0)) && (reserved <= balance))
  repro:    Transition.run(Withdraw, {"balance":0,"reserved":0,"status":"open"}, {"amount":1})
```

In a Vitest test, assert `expect(report.ok, report.format()).toBe(true)` so a failing proof prints the formatted witness directly in the test output. That assertion is how CI fails: the test goes red when any transition is refuted, undecided without a reason, or pinned and not proved.

## Next

- A proof of one step says nothing about two writers at once or replies that arrive out of order: [Check what a proof of one step cannot](./stores-and-order.md).
- Declare the rules and transitions this page proves: [Write a business rule once](./getting-started.md).
