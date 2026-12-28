# Why keep rules as data?

You have an account whose reserved money may never exceed its balance. In plain TypeScript and [Effect Schema](https://effect.website/docs/schema/introduction/) (the Effect library's validator, which describes a value's shape once for both types and runtime checks), you write that rule as a function, and a withdrawal as another:

```ts sketch
import { Schema } from 'effect'

const Account = Schema.Struct({
  balance: Schema.Int,
  reserved: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
}).pipe(Schema.check(Schema.makeFilter(a => a.reserved >= 0 && a.reserved <= a.balance)))

function withdraw(account: typeof Account.Type, amount: number) {
  if (account.status !== 'open' || amount <= 0 || amount > account.balance - account.reserved) {
    return undefined
  }
  return { ...account, balance: account.balance - amount }
}
```

Both work when every value is in memory. Neither can be read by any other tool, because a JavaScript function can only be run. So you write the rule a second time as a SQL `CHECK`, and a third time as a `canWithdraw` that disables the button before an amount is typed. And nothing tells you when someone deletes `amount > account.balance - account.reserved` and lets a withdrawal break the rule.

This page explains the one idea MetaKit is built on, and the five things that follow from it. It is for a reader who has seen [the README's example](../README.md#one-rule-three-readers) and wants to know what else the idea buys, and how much of it exists today.

## The idea: a function can only be run, data can be run and read

MetaKit keeps the rule and the withdrawal as data: small typed trees of operations, attached to your Effect Schema. Each tool that reads them is a **reader**. Evaluation runs them; other readers turn them into SQL, describe a form, or prove something about them. `Account` below is still an ordinary Effect Schema, so `Schema.decodeUnknownSync`, `Schema.is` and Effect's other tools work on it unchanged.

In the block below, `Expr.refine` attaches the rule, and `$` stands for the value being checked. `Eq` and `Num` are MetaKit's equality and number operations, and `Expr.all` holds when every part holds. `Transition.make` writes the withdrawal: its `state` and `input` Schemas, a guard (`when`, the condition under which it may run) and the writes it makes (`apply`, here one `Transition.set` of the balance).

```ts
import { Effect, Result, Schema } from 'effect'
import { Eq, Expr, Num, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int,
  reserved: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
}).pipe(Expr.refine($ => Expr.all(Num.gte($.reserved, 0), Num.lte($.reserved, $.balance))))

const Withdraw = Transition.make({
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
})
```

The image shows the rule read by four readers, each with what it gave back. The first three come from the README's example, over an account with only `balance` and `reserved`; the fourth is the proof below. The form's reader writes each field's own JSON Schema, so it carries `reserved >= 0` and leaves the comparison of two fields to the Schema check.

![The account's rule, written once, read by Effect Schema's check (false for 20 reserved out of 10), a Postgres CHECK constraint, the JSON Schema of the reserved field (minimum 0), and the prover (PROVED for Withdraw)](./one-rule-four-readers.svg)

An analogy helps some readers: **inspired by Lisp, built on Effect.** Lisp treats code as data, and Effect Schema treats a value's description as data; MetaKit treats a rule and a state change as data. It is an analogy only. MetaKit has no macros, its rules are not written in their own syntax, and a Schema describes the types Effect supports, not every TypeScript type.

If you know algebraic specification, [MetaKit in algebraic terms](./algebra.md) maps operations, laws and models to the code and explains where the analogy stops.

Each consequence below says what is **built** (in `@doeixd/metakit` today, with the API to call) and what is **designed** (written up as a plan, with no code yet).

## 1. Correctness: every reader agrees, or says it cannot

When the rule has several readers, the risk is that they disagree: the database lets through a row the Schema refuses. So running the rule in memory, the reference evaluator, decides the right answer, and every other reader is tested against it. A reader gives the same answer, or it refuses and names the part it could not handle.

A prover answers another question: does a state change keep the rule for every input the guard allows? `Machine.make` groups transitions over one Schema into a machine, keyed by name, and `Prove.machine` checks each one against the Schema's rules. Rules made of comparisons and sums are proved by the built-in checkers: the interval checker tracks each number's lower and upper bound, and the zone checker also tracks differences between two numbers. They run in your process, and the Z3 solver starts only for what they cannot decide. A pin says a transition must stay proved:

```ts
const AccountMachine = Machine.make({ state: Account, transitions: { Withdraw } })
const proof = await Effect.runPromise(
  Prove.machine(AccountMachine, { pin: [AccountMachine.transitions.Withdraw] }),
)
console.log(proof.format())
```

It printed:

```text
PROVED (zone) Withdraw [pinned]
OBLIGATION (walk) Withdraw/Withdraw: answers to Withdraw and Withdraw arriving in either order leave the state their sending order leaves
```

The first line is the proof, found by the zone checker. The second is not a failure, and `proof.ok` is `true`: it names what a proof of one step leaves open. When two withdrawals are sent to a server and its replies come back in the other order, does the account end the same? [Check what a proof of one step cannot](./stores-and-order.md) says how to test it. If someone deletes the guard's last line (`Num.lte(input.amount, …)`), `proof.ok` becomes `false` and `proof.format()` prints the state and input that break the rule, the state after, the rule broken, and a `Transition.run(...)` call that repeats it. [Verify a state machine in CI](./proving-transitions.md) shows that report and how to read it.

- **Built:** `@doeixd/metakit/conformance` tests the readers against the reference on every core operation: evaluation with some inputs missing, the interval and zone checkers, the Postgres and SQLite SQL, and the Z3 solver. Its inputs include null, absent keys, NaN, and the largest and smallest integers JavaScript holds exactly. `Prove.invariant`, `Prove.transition`, `Prove.policy` and `Prove.machine` prove a rule kept or return the input that breaks it. A question they cannot settle comes back as undecided, never as proved.
- **Designed:** a published table, per reader, of what it answers the same, what it refuses when it is built, and what is not yet tested.

## 2. Inspectability: ask a definition what it needs before it runs

A function tells you nothing until it has every argument. Data can be asked questions with some of its inputs missing. `Transition.can` reads the guard with only the state you have, and no input, and answers with a `Verdict`: `True`, `False`, or `Unknown` with the inputs it still needs. `Verdict.isFalse` and `Verdict.isUnknown` test which one came back:

```ts
const frozen = { id: 'a1', balance: 50_000, reserved: 10_000, status: 'frozen' as const }
const open = { ...frozen, status: 'open' as const }

console.log(Verdict.isFalse(Transition.can(Withdraw, { state: frozen })))
// true: disable the button before any amount is typed
console.log(Verdict.isUnknown(Transition.can(Withdraw, { state: open })))
// true: the account is open, and the answer waits on the amount
```

Because every read and write names its field, a program can also ask which values on a page a transition can change. `Path.from(Account)` gives the account's fields to build expressions from, and `bindings` names two values a page shows. `Graph.analyze` answers from the definitions alone:

```ts
const account = Path.from(Account)
const bindings = {
  available: Num.sub(account.balance, account.reserved),
  accountId: account.id,
}
const analysis = Graph.analyze(AccountMachine, bindings)
console.log(analysis.affectedBy.Withdraw, analysis.deadBindings)
// [ 'available' ] [ 'accountId' ]
```

A withdrawal can change `available`, and `accountId` never changes, because no transition writes `id`.

- **Built:** `Transition.can`, `Machine.affordances` (which transitions are available, disabled or waiting on input), `Expr.reads`, `Graph.analyze`, `Graph.pruneStatic` (the fields a server-rendered page must send) and `Machine.diagram`. [Prune SSR payloads and gate dependent queries](./resumability-and-queries.md) shows `Graph.analyze` and `Graph.pruneStatic`.
- **Designed:** a UI runtime that reads these answers to update only what a step changed, MetaKit UI, the project's next stage.

## 3. Portability: one definition, several targets

A rule kept as data can be written out in another language; MetaKit calls that lowering it. The SQL writer lowers the account's rule into a constraint:

```ts
const check = Result.getOrThrow(Sql.toCheck(Account, { dialect: 'postgres' }))
console.log(check)
```

It printed the rule, the limit `Schema.Literals` puts on `status`, and the whole number within ±(2^53−1) that `Schema.Int` asks of `balance` and `reserved`. The constraint ends in `IS TRUE` because SQL lets a `CHECK` pass when its result is null, and here null fails, as it does in the Schema:

```text
CHECK (((("reserved" >= 0) AND ("reserved" <= "balance")) AND (("status" IS NOT NULL) AND ("status" IN ('open', 'frozen'))) AND ("balance" IS NULL OR ("balance" = ROUND("balance") AND "balance" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("reserved" IS NULL OR ("reserved" = ROUND("reserved") AND "reserved" BETWEEN -9007199254740991 AND 9007199254740991))) IS TRUE)
```

A check SQL cannot state the same way, such as a text pattern, makes `toCheck` fail and name it; `Sql.toCheckPartial` writes the constraint without it and lists it in `omitted`.

- **Built:** plain JavaScript (`@doeixd/metakit/compile`, functions over plain objects that load no Effect or Schema). Postgres and SQLite (`@doeixd/metakit/sql`: `toCheck` for a constraint, `toWhere` for a filter, `toUpdate` for a transition). Drizzle, the TypeScript SQL query builder (`@doeixd/metakit-drizzle`). Every target refuses what it cannot lower with one error, `LowerUnsupportedError`, naming the part; [Run one rule as JavaScript, SQL and a proof](./targets.md) shows it.
- **Designed:** a native target that runs a definition outside JavaScript.

## 4. Incrementality: change a little, recompute a little

When one row of a list changes, a total over the list does not need every row again. A derived value, such as that total, is an expression over the state, and a step is data. So MetaKit can decide ahead of time what a step does to a derived value: nothing, a small update from the changed rows, or a full evaluation.

- **Built:** `Rows.sum` and `Rows.count` (`@doeixd/metakit/aggregates`), which add or remove one row's share instead of adding every row again. Kept collections (`@doeixd/metakit/kept`): a filter, map, sort, group, distinct or join of a list, updated from the rows that changed. On rows you hand it fresh, each call costs a copy of them: keep the state or view it gave back rather than building the rows anew. And change plans (`@doeixd/metakit/change`). `Change.plan` decides once, from the definitions, what a transition does to a derived value, and `Change.next` applies that plan at each step without asking a reader. For a fee-free transfer between two accounts of a list keyed by account id, the plan keeps the total of all balances, with no evaluation at all.
- **Designed:** regions. A total over only some rows, chosen by a test on their key (one tenant's accounts, say), would then be touched only by a change to those rows. Today any change to the list counts as a change that may reach it.

## 5. Content identity: name a definition by what it says

A definition kept as data has a hash of its content. Two definitions written the same way have the same hash, whatever they are named, and an edit shows up as a new hash. Work keyed by that hash can be reused until the definition changes.

- **Built:** `fingerprint`, and `encodeExpr`, which writes a definition as JSON another program can read back (`@doeixd/metakit/artifact`). `manifest` lists your named definitions by hash, and `semanticDiff` of two manifests shows what was renamed, what changed, and which definitions use a changed one (`@doeixd/metakit/tooling`). `Artifact.EvidenceStore`, a store of results kept under those hashes, lets `Prove.machine` read back a proof whose transition did not change, and lets `@doeixd/metakit/sql/stored` read back SQL it wrote before. [Verify a state machine in CI](./proving-transitions.md#prove-only-what-changed-since-the-last-run) shows a proof read back.
- **Designed:** a build that keys every compiled output by the hashes it was made from, so only what changed is built again.

## What stays in plain Effect

- **I/O, concurrency, retries and services** stay in Effect. A transition is one synchronous step. It can return records beside the new state (its `emits`, such as "send a receipt") for your Effect program to act on.
- **Converting values both ways** stays in Effect Schema.
- **Rendering and layout** stay in your UI layer.

## Next

- Build the withdrawal, its button state and its proof step by step: [Write a rule once and run it in JS, SQL, forms and proofs](./getting-started.md).
- Write a language for your own domain: [Write your own typed language](../../../docs/guides/write-a-language.md).
- See how a program kept as data makes an application smaller and faster: [How preserved program information makes applications smaller and faster](../../../docs/guides/optimization.md).
