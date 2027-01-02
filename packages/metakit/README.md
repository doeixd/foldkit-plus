# MetaKit

You write a business rule, say "reserved money may never exceed the balance", as a TypeScript function. Then you write it again as a SQL `CHECK` constraint, again as the limits of a form field, and again in your tests. A tool can call a function but cannot read the rule inside it, so each copy is written by hand, and the copies drift apart.

Write the rule as data instead. Data can be run, and it can also be read: the database, the form and a prover (a tool that checks no update can break the rule, or finds one that does) each read the one copy you wrote. [This demo](../../examples/metakit/src/demo.ts) runs one account's rules in memory, in Postgres, in a form and in a proof, in one file.

Each tool that reads a rule is called a **reader**. The answer you get by running the rule in memory is the reference, and every other reader is tested against it. A reader that cannot give the same answer fails with an error naming the part it cannot handle; it never guesses.

`@doeixd/metakit` is a toolkit for building correct, declarative domain-specific languages (DSLs), small typed languages, in TypeScript and Effect. "Correct" here means two things: every reader agrees with the reference or fails with that error, and the prover shows an update keeps your rules or gives the input that breaks them. It comes with its own small language for writing rules and state changes over [Effect Schema](https://effect.website/docs/schema/introduction/), the Effect library's validator, which describes a value's shape once for both types and runtime checks.

## Install

MetaKit needs Effect 4.

```bash
pnpm add @doeixd/metakit effect
```

## One rule, three readers

The example below writes the rule from the top of this page once, attaches it to an ordinary Effect Schema, and hands it to three readers: Effect's own check, the SQL writer, and the writer of the JSON Schema (the standard JSON description of a value's shape) that form libraries read. In it, `Expr.refine` attaches the rule, `Num.gte` and `Num.lte` compare numbers, `Expr.all` holds when every part holds, and `Result` is Effect's value for "succeeded, or failed with an error".

```ts
import { Result, Schema } from 'effect'
import { Expr, Num } from '@doeixd/metakit'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Sql from '@doeixd/metakit/sql'

// Reserved money is never negative and never more than the balance.
const Account = Schema.Struct({
  balance: Schema.Int,
  reserved: Schema.Int,
}).pipe(Expr.refine($ => Expr.all(Num.gte($.reserved, 0), Num.lte($.reserved, $.balance))))

// 1. Run it: Effect Schema applies the rule when it checks a value.
console.log(Schema.is(Account)({ balance: 10, reserved: 20 }))

// 2. Turn it into SQL: a CHECK constraint for your migration.
console.log(Result.getOrThrow(Sql.toCheck(Account, { dialect: 'postgres' })))

// 3. Show it in a form: the JSON Schema a form library reads.
console.log(Inspect.toJsonSchema(Account).properties)
```

What it printed:

```text
false
CHECK (((("reserved" >= 0) AND ("reserved" <= "balance")) AND ("balance" IS NULL OR ("balance" = ROUND("balance") AND "balance" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("reserved" IS NULL OR ("reserved" = ROUND("reserved") AND "reserved" BETWEEN -9007199254740991 AND 9007199254740991))) IS TRUE)
{
  balance: {
    type: 'integer',
    minimum: -9007199254740991,
    maximum: 9007199254740991
  },
  reserved: { type: 'integer', maximum: 9007199254740991, minimum: 0 }
}
```

The value with 20 reserved out of a balance of 10 fails the check. The database gets a constraint it enforces on every insert and update, with the rule and each field's `Schema.Int` (a whole number within the range JavaScript holds exactly). The form learns that `reserved` cannot go below 0, so its input can say so before anything is sent. The bounds of ±9007199254740991 come from `Schema.Int`, which holds only integers JavaScript represents exactly.

## What the example did

- **`Expr.refine`** attached the rule to the Schema as data. Inside it, `$` stands for the value being checked, so `$.reserved` is its `reserved` field. The result is still an Effect Schema: decoding, `Schema.is` and Effect's other tools work on it as before.
- **`Schema.is`** is Effect's own check. It ran the rule because `Expr.refine` also gives the Schema an ordinary filter.
- **`Sql.toCheck`** read the rule and wrote it as SQL, for Postgres here or a [UTF-8 SQLite database](./docs/targets.md#what-does-sql-assume-of-a-column) with `dialect: 'sqlite'`. It returns a `Result`: a rule or Schema check SQL cannot express the same way (a text pattern or length, say) comes back as a failure naming each one, so `Result.getOrThrow` throws instead of storing a weaker constraint. To store the weaker constraint anyway, ask for it: `Sql.toCheckPartial` gives the `CHECK` and an `omitted` list of the checks it leaves out. The `IS TRUE` is there because SQL lets a `CHECK` pass when its result is null, and here null fails, as it does when the Schema checks the value.
- **`Inspect.toJsonSchema`** read the bounds each field can carry on its own, here `reserved >= 0`. The part that relates two fields, `reserved <= balance`, has no place in a field's JSON Schema, so the form leaves it to the Schema check.

Everything this page names is built today.

## Change state, and prove the change keeps your rules

A rule says what a value may be. A **state change**, such as a withdrawal, says how a value becomes the next one: a guard (the condition under which it may run) and the fields it writes. You write it with `Transition.make` from `@doeixd/metakit`, as data like the rule, so more readers apply. `Transition.can` answers "is this allowed?" before the user has typed an amount, which is what a button's `disabled` needs. `Prove.machine`, from `@doeixd/metakit/prove`, checks the state changes of a machine (a named set of them over one Schema). It shows that no allowed withdrawal can break the account's rule, or prints the state and input that break it, with a `Transition.run(...)` line you can run to see it fail again.

[Write a rule once and run it in JS, SQL, forms and proofs](./docs/getting-started.md) builds that withdrawal step by step.

## Build your own language

`Num`, `Expr.all` and the rest are MetaKit's own small language for numbers, text, lists and logic. You can write one for your domain beside it. You declare each operation with `Operation.define`: the Schemas of its arguments and result, and the laws it keeps (for example, that `f(a, b)` equals `f(b, a)`). You give it a JavaScript implementation and, if you want, the SQL to write for it. Evaluation then runs it, the SQL writer uses your SQL, and a test from `@doeixd/metakit/conformance` checks the laws you declared on sampled inputs. A reader you gave no way to handle it fails with an error naming it.

Use `Path.nodeOf` to inspect the node of an expression or path. For a path, `Path.segmentsOf` gives the field names and `Path.astOf` gives the declared Schema AST as an Effect `Option`. Read the declaration from the path when you need to know what the field stores. The node describes what reading it returns.

A field named `node`, `segments`, `ast`, `pipe`, `toString` or `toJSON` is read like any other field. Pass the term to Effect’s standalone `pipe`. Use `Path.at` for a dynamic name, including the two keys Effect uses for equality and hashing. To print a term use `String` or Node inspection. JSON serialization of a bare term gives an empty object. Use `Artifact.encodeExpr` for storage.

A reader can use `Facts.resolvePlace` from `@doeixd/metakit/build` to check a path against a Schema AST. Its `Facts.Place` result distinguishes an undeclared key from an unsupported layout. For a described place, `mayMiss` tracks missing ancestors and `excess` warns that a variant can supply an unchecked value. `Facts.optionAmbiguity` explains when several declarations leave a reader unable to tell a record from an Option.

[Write your own typed language](../../docs/guides/write-a-language.md) builds a small billing language this way, from its first operation to SQL and one test that checks the whole language.

## Where each part lives

Each reader is its own import, so a page that only runs rules does not load the SQL writer or the prover.

| You want to… | Import |
| --- | --- |
| Write rules and state changes | `@doeixd/metakit` |
| Turn a rule into SQL text, or into a query for the Drizzle ORM | `@doeixd/metakit/sql`, or the package [`@doeixd/metakit-drizzle`](../metakit-drizzle/README.md) |
| Read a form's field limits or JSON Schema from a Schema's rules | `@doeixd/metakit/inspect` |
| Group state changes into a machine and ask what each state allows | `@doeixd/metakit/machine` |
| Prove a state change keeps your rules | `@doeixd/metakit/prove` |
| Ship a rule to a page as a plain function, without Effect or Schema | `@doeixd/metakit/compile` |
| Declare your own operations | `@doeixd/metakit/operation` |
| Give your language typed references and pipeable calls | `@doeixd/metakit/kit` |
| Store money, decimals and calendar days as exact integers | `@doeixd/metakit/domain` |

[Which entry to import](./docs/entries.md) describes the entries most applications use, and [the generated list](./docs/inventory.generated.md) names every one.

Install the optional peer only for the entry that needs it:

```bash
pnpm add -D z3-solver     # for proofs the built-in checkers cannot decide
```

The prover first tries its own checkers, which reason from the bounds of each number and run in your process. It starts Z3, a general-purpose solver, only for what they leave undecided.

## When to use something else

- **Time, concurrency, retries and I/O:** use Effect itself. A state change is one synchronous step. It can return records beside the new state, such as "send a receipt", and your Effect program does that work.
- **Converting values both ways, such as a URL or a cookie:** use Effect Schema's transformations. A MetaKit rule is read in one direction.
- **Rendering and layout:** keep them in your UI layer, and read rules and state changes where you need a derived value or a disabled button.

## Next

- How do I write a state change and prove it keeps my rules? [Write a rule once and run it in JS, SQL, forms and proofs](./docs/getting-started.md).
- How do I write a language for my own domain? [Write your own typed language](../../docs/guides/write-a-language.md).
- What does keeping rules as data make possible, and what is built today? [Why keep rules as data](./docs/why-metakit.md).
- How can a program kept as data make an application smaller and faster? [How preserved program information makes applications smaller and faster](../../docs/guides/optimization.md).
- How do I test a machine I wrote: a run, a rule that must always hold, the shortest path to a state? [Test a machine you wrote](./docs/testing.md).
- How do I check a state machine in CI? [Verify a state machine in CI](./docs/proving-transitions.md).
