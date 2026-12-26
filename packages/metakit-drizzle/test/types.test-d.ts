import type { SQL } from 'drizzle-orm'
import { pgTable, text, integer } from 'drizzle-orm/pg-core'
import { Schema, type Result } from 'effect'
import { expectTypeOf, test } from 'vitest'
import { Ord, Path, Transition, Num } from '@doeixd/metakit'
import type { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Relation from '@doeixd/metakit/relation'
import * as Drizzle from '../src/index.js'

const Account = Schema.Struct({ id: Schema.String, balance: Schema.Int })
const Entry = Schema.Struct({ id: Schema.String, account: Schema.String, amount: Schema.Int })
const Entries = Relation.make('Entry.account', Entry)
const { row } = Path.forEnv({ row: Account })
const accounts = pgTable('accounts', { id: text('id'), balance: integer('balance') })
const entries = pgTable('entries', {
  id: text('id'),
  account: text('account'),
  amount: integer('amount'),
})
const Deposit = Transition.make({
  state: Account,
  input: Schema.Struct({ amount: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.add(state.balance, input.amount)),
  ],
})

test('each call answers in Drizzle’s own types, with nothing annotated', () => {
  expectTypeOf(Drizzle.toWhere(Ord.gt(row.balance, 0), accounts)).toEqualTypeOf<
    Result.Result<SQL, LowerUnsupportedError>
  >()
  expectTypeOf(Drizzle.toValue(row.balance, accounts)).toEqualTypeOf<
    Result.Result<SQL, LowerUnsupportedError>
  >()
  expectTypeOf(Drizzle.toCheck(Account, accounts)).toEqualTypeOf<
    Result.Result<SQL, LowerUnsupportedError>
  >()
  const update = Drizzle.toUpdate(Deposit, { amount: 5 }, accounts)
  expectTypeOf<Result.Result.Success<typeof update>>().toEqualTypeOf<Drizzle.DrizzleUpdate>()
})

test('a relation is given by a table and its columns', () => {
  const positive = Relation.any(row, Entries, entry => Ord.gt(entry.amount, 0))
  void Drizzle.toWhere(positive, accounts, {
    relations: [[Entries, { table: entries, foreignKey: entries.account }]],
  })
  void Drizzle.toWhere(positive, accounts, {
    // @ts-expect-error: a key is a column of the table, not its name
    relations: [[Entries, { table: entries, foreignKey: 'account' }]],
  })
})

test('a wrong input is an error at the input', () => {
  // @ts-expect-error: `amount` is a number
  void Drizzle.toUpdate(Deposit, { amount: 'five' }, accounts)
  // @ts-expect-error: a table is a Drizzle table, not its name
  void Drizzle.toWhere(Ord.gt(row.balance, 0), 'accounts')
})
