# Adopt MetaKit one problem at a time

You already use Effect Schema to check the shape of your data. You can keep your Schemas and start with the problem that costs you time today.

- [A reference points to something that has been deleted.](#find-references-that-no-longer-resolve)
- [Nobody can read the rule inside my validation function.](#make-a-rule-readable)
- [A state change half happened before it failed.](#make-a-state-change-atomic)
- [We were waiting for an answer, and a deploy lost the wait.](#save-and-restore-a-waiting-state)
- [My configuration files pass individually, but nobody checks how they fit together.](#check-a-folder-as-one-value)

Each example stands on its own. Install the packages with `pnpm add @doeixd/metakit effect` and run each TypeScript block as an ES module with your TypeScript runner. The folder example uses the repository's sample application.

## Find references that no longer resolve

Suppose you have a list of product identifiers and a list of identifiers assigned to orders. A product can be deleted while an order still refers to it.

With the main `@doeixd/metakit` entry, write the query over an ordinary Effect Schema.

```ts standalone
import { Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Path } from '@doeixd/metakit'

const Catalog = Schema.Struct({
  products: Schema.Array(Schema.String),
  orderProducts: Schema.Array(Schema.String),
})
const p = Path.from(Catalog)
const dangling = Arr.keep(p.orderProducts, id =>
  Bool.not(Arr.any(p.products, product => Eq.is(product, id))),
)

console.log(Expr.eval(dangling, {
  products: ['tea'],
  orderProducts: ['tea', 'coffee'],
}))
// ['coffee']
```

This is a rule written with the existing list operators. A dedicated helper for declaring that every reference across a typed relation resolves is still planned. For a real example of today's approach, see the [document-folder build](../../examples/metakit/src/dogfood-docs-folder/index.ts), which includes the file and line of each broken reference.

## Make a rule readable

A filter written as a JavaScript function tells Effect whether a value passes. When you need the rule's description for an error message or to share it with another reader, describe the comparison as a MetaKit expression.

Use `@doeixd/metakit` alongside your existing Schema.

```ts standalone
import { Schema } from 'effect'
import { Expr, Ord, Path } from '@doeixd/metakit'

const Purchase = Schema.Struct({ total: Schema.Int, budget: Schema.Int })
const p = Path.from(Purchase)
const withinBudget = Ord.lte(p.total, p.budget)

console.log(Expr.show(withinBudget))
console.log(Expr.eval(withinBudget, { total: 12, budget: 10 }))
// (total <= budget)
// false
```

The expression still contains the field names and comparison that originally described the rule. The same expression can be attached to a Schema with `Expr.refine` and read by other tools. [Write a business rule once](../../packages/metakit/docs/getting-started.md) shows how to reuse a rule with SQL and proofs.

## Make a state change atomic

A reservation must decrease available stock and increase reserved stock together. If a reservation would leave negative stock, the caller should receive a refusal and the original state should still be available.

Start with `Transition` in `@doeixd/metakit`.

```ts standalone
import { Result, Schema } from 'effect'
import { Num, Transition } from '@doeixd/metakit'

const Stock = Schema.Struct({
  available: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  reserved: Schema.Int,
})
const Reserve = Transition.make({
  state: Stock,
  input: Schema.Struct({ amount: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.set(state.available, Num.sub(state.available, input.amount)),
    Transition.set(state.reserved, Num.add(state.reserved, input.amount)),
  ],
})

const start = { available: 2, reserved: 0 }
console.log(Result.isFailure(Transition.step(Reserve, start, { amount: 3 })))
console.log(start)
console.log(Result.getOrThrow(Transition.step(Reserve, start, { amount: 1 })).state)
// true
// { available: 2, reserved: 0 }
// { available: 1, reserved: 1 }
```

The step derives all writes and checks the resulting state before returning it. Keep that returned state when the step succeeds. This covers changes to an application value. Committing changes to an external database still requires a transaction.

## Save and restore a waiting state

A checkout can be idle or waiting for payment. Store the order identifier in the waiting state so you know which answer you expect after a restart.

Use `@doeixd/metakit/journal` to keep steps and restore the state they produce. This example exports the journal as text and restores it into a fresh memory store.

```ts standalone
import { Effect, Option, Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'
import * as Journal from '@doeixd/metakit/journal'

const Checkout = Machine.make({
  states: Machine.states({ Idle: {}, Paying: { orderId: Schema.String } }),
  start: ({ state }) => state.Idle(),
  transitions: ({ state, on }) => ({
    Pay: on(Schema.Struct({ orderId: Schema.String }))
      .from(state.Idle).to(state.Paying, ({ input }) => input),
  }),
})
const stream = Journal.stream('checkout')
const text = await Effect.runPromise(Effect.gen(function* () {
  yield* Journal.open(stream, Checkout, Option.getOrThrow(Checkout.start))
  yield* Journal.append(stream, Checkout, { _tag: 'Pay', input: { orderId: 'o-1' } })
  const store = yield* Journal.JournalStore
  return Journal.encode(yield* store.read(stream))
}).pipe(Effect.provide(Journal.memoryStore)))
const restored = await Effect.runPromise(Effect.gen(function* () {
  const store = yield* Journal.JournalStore
  yield* store.create(yield* Journal.restore(text, { maxBytes: 100_000, maxDepth: 64 }))
  return yield* Journal.replay(stream, { schema: Checkout.stateSchema })
}).pipe(Effect.provide(Journal.memoryStore)))
console.log(restored.state) // { _tag: 'Paying', orderId: 'o-1' }
```

In production, provide a durable journal store or persist the exported text so it survives a deploy. The journal restores the state and its request identifier. A runner that restarts outstanding work is part of MetaKit UI, the next stage of the project. For now, your application handles starting work and delivering answers.

## Check a folder as one value

Suppose your documents each contain well-formed metadata, yet an index lists a document's status as open when the document itself says decided. Validating each file separately cannot find that disagreement.

The [document-folder build](../../examples/metakit/src/dogfood-docs-folder/index.ts) supplies a small application-specific folder reader built on Effect Schema and MetaKit expressions. It reads rows with file and line information, then checks the resulting collection as one value. The folder reader belongs to the example application, which uses ordinary filesystem calls.

From `examples/metakit`, save this block as `adoption-folder.ts` and run `pnpm exec tsx --tsconfig tsconfig.json adoption-folder.ts`. It creates its own temporary folder and checks an intentionally stale index.

```ts standalone
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Expr } from '@doeixd/metakit'
import { readDocsFolder, staleIndexEntriesExpr } from './src/dogfood-docs-folder/index.js'

const folder = mkdtempSync(join(tmpdir(), 'docs-check-'))
try {
  mkdirSync(join(folder, 'decisions'))
  writeFileSync(join(folder, 'decisions/1.md'), '# Decision 1: Progress\nStatus: decided\n')
  writeFileSync(join(folder, 'decisions/README.md'), '| row 1 | open |\n')
  const { state } = readDocsFolder(folder)
  const stale = Expr.eval(staleIndexEntriesExpr, state)
  console.log(Array.from(stale, row => `${row.file}:${row.line} (row ${row.number})`))
} finally {
  rmSync(folder, { recursive: true, force: true })
}
// ['decisions/README.md:1 (row 1)']
```

The [folder build's tests](../../examples/metakit/test/dogfood-docs-folder.test.ts) also exercise broken references, rules across files, and a dry-run plan for changes. Your own layout and file codecs can be different while the check over their values follows the same approach.
