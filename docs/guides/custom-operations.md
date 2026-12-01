# Define an operation and check its laws

Built-in arithmetic and text operations do not cover domain rules like permission bitmasks or clamped scores. `@doeixd/metakit/operation` lets you declare a typed custom operation with its algebraic claims (`commutative`, `associative`, `idempotent`, `identity`, `invertible`, `monotone`), test those claims automatically, and lower the operation to SQL.

## Example

Declare a bitwise OR operation over non-negative 31-bit integers, implement it in memory, and check its claims:

```ts
import { Schema } from 'effect'
import * as Operation from '@doeixd/metakit/operation'
import { checkOperation } from '@doeixd/metakit/conformance'

const Flags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2147483647 }))

export const flagsOr = Operation.define({
  id: 'flags.or',
  args: [Flags, Flags],
  returns: Flags,
  claims: { commutative: true, associative: true, idempotent: true, identity: { value: 0, side: 'both' } },
})

export const impls = Operation.implementations(
  'permissions',
  Operation.implement(flagsOr, (a, b) => a | b),
)

const report = checkOperation(flagsOr, impls)
```

The operation is named `flags.or@1`: a version is 1 unless you give one, and when you change what an operation means you give it a new name or `version: 2`, so a stored expression never runs under a meaning it was not written for.

`checkOperation` samples boundary values, 200 seeded pairs, and 1,000 triples to verify every claim. If you mistakenly claim `idempotent: true` on XOR, `checkOperation` fails with the counterexample (`flags.xor(5, 5) is 0, not 5`).

## Give a checked function an operation name

Use `Operation.derived` when you already have an inspectable function built with `Fn`. Declare the result Schema on the function with `.returns(schema)`. Use `args` to choose the positional order of its named parameters.

Pass one argument per declared slot when calling a primitive or derived operation.

```ts
import { Schema } from 'effect'
import { Expr, Num, Ord } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'

const debit = Fn.params({ balance: Schema.Int, amount: Schema.Int })
  .where(({ balance, amount }) => Ord.gte(balance, amount))
  .returns(Schema.Int)
  .body(({ balance, amount }) => Num.sub(balance, amount))

const debitOp = Operation.derived({
  id: 'ledger.debit',
  definition: debit,
  args: p => [p.balance, p.amount],
})

const foreign = Operation.implementations('ledger', debitOp.implementation)
const balance = Expr.eval(debitOp(100, 30), {}, { foreign })
```

`balance` is `70`. Evaluating `debitOp(10, 30)` refuses because the function's precondition fails. Both operation constructors propagate null arguments by default. To handle nulls in a derived function, use `nulls: 'own'` and give its parameters Schemas that accept null.

Use `Operation.expandDerived(debitOp(100, 30), [debitOp])` to inline the body and its contract checks before translating the expression to SQL. Expansion keeps the named call if it cannot express a check or if the body ignores an argument that may refuse. To translate a retained call, supply a SQL lowering that implements the operation and its contracts.

## Use it in folds and transitions

- **Row folds:** `Arr.reduce($.roles, flagsOr, each => each.bits)` requires `commutative`, `associative`, and a two-sided `identity` at compile time.
- **Commutative writes:** `Transition.combine(state.flags, flagsOr, input.grant)` lets `commutes` and `idempotent` from `@doeixd/metakit/pairs`, and `foldkit-sync` reason about concurrent updates.

## Lower to SQL

Keep SQL lowering out of browser bundles by importing `@doeixd/metakit/operation/sql` on the server only:

```ts
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'

export const sqlLowerings = lowerings(
  lowering(flagsOr, {
    sqlite: (a, b) => piece`(${a} | ${b})`,
    postgres: (a, b) => piece`(${a} | ${b})`,
    aggregate: { postgres: a => piece`bit_or(${a})` },
  }),
)
```

If a dialect lacks a lowering (such as SQLite's missing `bit_or` aggregate), `@doeixd/metakit/sql` refuses by operation name and dialect at compile/query time rather than silently falling back.

## Next

- Group operations into a versioned domain language: [Write your own language, store or protocol](./custom-language-and-protocol.md).
- Reference: [`examples/metakit/src/permissions.ts`](../../examples/metakit/src/permissions.ts).
