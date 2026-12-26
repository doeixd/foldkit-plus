# @doeixd/metakit-drizzle

You check in your code that an account holds enough money, then write the same condition again in the database query. When one of them changes and the other does not, the page and the database disagree.

[MetaKit](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/README.md) lets you write a condition once, as data over an [Effect Schema](https://effect.website/docs/schema/introduction/). This package turns that condition into a query for [Drizzle](https://orm.drizzle.team), over the tables you already have. You get ordinary Drizzle `SQL` back, so it goes into `.where(...)`, `check(...)`, `.select(...)` and `.set(...)` beside anything else you write there.

It is not on npm yet. For now it is used inside its own repository.

## Select the rows a rule holds of

```ts
import { drizzle } from 'drizzle-orm/pglite'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { Result, Schema } from 'effect'
import { Ord, Path } from '@doeixd/metakit'
import * as Drizzle from '@doeixd/metakit-drizzle'

const Account = Schema.Struct({ id: Schema.String, balance: Schema.Int })
const accounts = pgTable('accounts', { id: text('id'), balance: integer('balance') })

// `row` stands for one account: `row.balance` is its balance.
const { row } = Path.forEnv({ row: Account })
const overHundred = Ord.gt(row.balance, 100)

const db = drizzle()
const where = Result.getOrThrow(Drizzle.toWhere(overHundred, accounts))
const rich = await db.select().from(accounts).where(where)
```

With accounts of 50 and 250 in the table, `rich` is the one of 250. Drizzle sends `("accounts"."balance" > $1::bigint)`, and 100 as a parameter.

`toWhere` returns an Effect `Result`, which is either the query or the reason there is none. `Result.getOrThrow` throws that reason. A rule that SQL cannot express in the same way is never turned into something close to it.

## Update a row only where the change is allowed

A **transition** is MetaKit's name for a change of state: the condition under which it may happen, and the fields it writes.

```ts
import { eq, and } from 'drizzle-orm'
import { Num, Transition } from '@doeixd/metakit'

const Withdraw = Transition.make({
  state: Account,
  input: Schema.Struct({ amount: Schema.Int }),
  when: ({ state, input }) => Ord.gte(state.balance, input.amount),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.sub(state.balance, input.amount)),
  ],
})

const update = Result.getOrThrow(Drizzle.toUpdate(Withdraw, { amount: 30 }, accounts))
await db
  .update(accounts)
  .set(update.set)
  .where(and(eq(accounts.id, 'a'), update.where))
```

The database checks the balance in the statement that lowers it, so two withdrawals at once cannot take the account below zero. An account that holds less than 30 is left as it is, and no row is returned as updated. `update.where` says nothing about which account you mean: add that yourself, as above.

## What each function gives

| Function | Gives | Use it in |
| --- | --- | --- |
| `toWhere(condition, table, options?)` | `SQL` that is true of the rows the condition holds of | `.where(...)` |
| `toValue(expression, table, options?)` | `SQL` for the value, `NULL` where there is none | `.select({ ... })` |
| `toCheck(schema, table, options?)` | `SQL` for a Schema's rules | `check('name', ...)` |
| `toCheckPartial(schema, table, options?)` | `{ sql, omitted }`: the rules it could write, and a list of the ones it could not | `check('name', ...)`, when a weaker one will do |
| `toUpdate(transition, input, table, options?)` | `{ set, where }` | `.update(table).set(set).where(where)` |

Pass `{ dialect: 'sqlite' }` for a SQLite table. The default is Postgres. On Cloudflare D1, which takes at most 100 parameters in a statement, pass `parameterLimit: 100` as well: a statement that needs more is refused when you write it. A list, as in `Eq.in(row.id, ids)`, is one parameter however long it is.

## Ask about rows in another table

A **relation** says which field of one row holds the id of another. Give the table those rows are in, and the column that holds the id:

```ts
import * as Relation from '@doeixd/metakit/relation'

const Entry = Schema.Struct({ id: Schema.String, account: Schema.String, amount: Schema.Int })
const entries = pgTable('entries', {
  id: text('id'),
  account: text('account'),
  amount: integer('amount'),
})
const Entries = Relation.make('Entry.account', Entry)

const hasLargeEntry = Relation.any(row, Entries, entry => Ord.gt(entry.amount, 1000))
const large = Drizzle.toWhere(hasLargeEntry, accounts, {
  relations: [[Entries, { table: entries, foreignKey: entries.account }]],
})
```

`foreignKey` is a Drizzle column, so a misspelt one is a type error. The account's own column is its `id`, unless you name another as `key`.

## When it refuses

- **`table has no column "…"`**: a field of the Schema has no column under that key in the Drizzle table. A nested field `address.city` is read from the key `address_city`.
- **`… compares text otherwise than the driver reads it`**: the column is a `char(n)`, a `citext` or has a collation of its own on Postgres. Its `=` would not agree with the rule. Declare it `text` or `varchar`.
- **`the column "…" is …, which …, under the Schema of "…"`**: the column's type does not hold each value of the field as itself, or Drizzle reads it as another type. A `real` column holds `0.1` as another number, so a rule about `0.1` finds no row. The message gives a value the column loses, and the types that fit. [What a column holds](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/docs/targets.md) has the table.
- **`… is a Drizzle alias; pass the base table`**: give the table itself as the related table. This package makes the aliases it needs.

## Another query library

The functions here come from [`@doeixd/metakit/sql/writer`](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/src/sqlWriter.ts), which knows no library. You describe what a table, a column and a parameter are, and `make` gives you the same five functions. [This package's source](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit-drizzle/src/index.ts) is one such description, of about 120 lines.
