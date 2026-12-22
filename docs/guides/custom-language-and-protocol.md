# Write your own language, store or protocol

Applications often need domain-specific operations, custom storage adapters, or multi-step protocol invariants that every Foldkit Plus reader treats as first-class. `@doeixd/metakit/language`, `@doeixd/metakit/store/check`, and `Temporal.protocol` provide the typed extension seams.

## Bundle custom operations into a `Language`

`Language.make` groups operations into named families. Build a JavaScript implementation table, then use `Language.complete` to check that it covers every operation in the language.

```ts
import { Schema } from 'effect'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'

const flagsOr = Operation.define({ id: 'flags.or', args: [Schema.Int, Schema.Int], returns: Schema.Int })
const Permissions = Language.make({ flags: { or: flagsOr } })
const serverImpls = Operation.implementations(
  'server',
  Operation.implement(flagsOr, (a, b) => a | b),
)
const checked = Language.complete(Permissions, serverImpls)
```

`checked` is the same table as `serverImpls`. Pass it to each evaluation as `{ foreign: checked }`, or once to an Effect program with `Interpreter.withForeign(checked)` from `@doeixd/metakit/interpreter`. Omit the `flagsOr` implementation and `Language.complete` reports a missing binding for `flags.or@1`. Build a partial table with `Operation.implementations` alone. To bind a function named with `Operation.derived`, list its `.implementation` so evaluation checks contracts such as `where`. [Give a checked function an operation name](./custom-operations.md#give-a-checked-function-an-operation-name).

- Use `sql(language, dialect)` from `@doeixd/metakit/language/sql` to check the language's default SQL lowerings. Pass a table from `@doeixd/metakit/operation/sql` as the third argument to check that table.
- Use `Language.describe(language)` to compare the operation signatures known to the client and server.
- Use `lawObligations(language, tables)` from `@doeixd/metakit/conformance` to list the laws your implementations must demonstrate.

## Check a custom store adapter

Import `checkStore` from `@doeixd/metakit/store/check` (test-only; never imported by server mains) to probe a custom store against its declared `StoreCapabilities`:

<!-- docs-check
import type { StoreCapabilities } from '@doeixd/metakit/store'
import type { StoreAdapter, StoreRow } from '@doeixd/metakit/store/check'
declare const myStoreCapabilities: StoreCapabilities
declare const openConnection: StoreAdapter['connect']
declare const seedRows: (parent: StoreRow, children: ReadonlyArray<StoreRow>) => Promise<void>
-->
```ts
import { checkStore } from '@doeixd/metakit/store/check'

const report = await checkStore(myStoreCapabilities, {
  connect: async () => openConnection(),
  seed: async ({ parent, children }) => seedRows(parent, children),
})
```

If an adapter claims `isolation: 'serializable'` over transactions but two concurrent writers both read `10` and write `5`, `checkStore` fails with a counterexample naming the broken capability. It also fails when it could not race a declared capability at all, for example because every transaction of your adapter failed.

## Declare typed protocol obligations

Use `Temporal.protocol(['undo-before-expire', ...])` from `@doeixd/metakit/temporal` to create typed `obligation(name, ...)` and `discharge(name, ...)` helpers. Misspelling an obligation name fails to compile, and an undischarged obligation fails your conformance test suite.

## Next

- Define the operations that go inside a `Language`: [Define an operation and check its laws](./custom-operations.md).
- Working example: [`examples/metakit/test/permissionsLanguage.test.ts`](../../examples/metakit/test/permissionsLanguage.test.ts).
