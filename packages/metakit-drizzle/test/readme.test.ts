/** The examples of the README, run on Postgres (PGlite): what each says it gives. */
import { PGlite } from '@electric-sql/pglite'
import { and, asc, eq } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Relation from '@doeixd/metakit/relation'
import * as Drizzle from '../src/index.js'

const Account = Schema.Struct({ id: Schema.String, balance: Schema.Int })
const accounts = pgTable('accounts', { id: text('id'), balance: integer('balance') })
const { row } = Path.forEnv({ row: Account })
const Withdraw = Transition.make({
  state: Account,
  input: Schema.Struct({ amount: Schema.Int }),
  when: ({ state, input }) => Ord.gte(state.balance, input.amount),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.sub(state.balance, input.amount)),
  ],
})
const Entry = Schema.Struct({ id: Schema.String, account: Schema.String, amount: Schema.Int })
const entries = pgTable('entries', {
  id: text('id'),
  account: text('account'),
  amount: integer('amount'),
})
const Entries = Relation.make('Entry.account', Entry)

const client = new PGlite()
const db = drizzle({ client })
beforeAll(async () => {
  await client.exec(`CREATE TABLE accounts (id text, balance integer);
    CREATE TABLE entries (id text, account text, amount integer);
    INSERT INTO accounts VALUES ('a', 50), ('b', 250);
    INSERT INTO entries VALUES ('1', 'a', 5000), ('2', 'b', 10)`)
}, 60_000)
afterAll(() => client.close())

it('selects the rows a rule holds of', async () => {
  const where = Result.getOrThrow(Drizzle.toWhere(Ord.gt(row.balance, 100), accounts))
  const query = db.select().from(accounts).where(where)
  expect(await query).toEqual([{ id: 'b', balance: 250 }])
  expect(query.toSQL()).toMatchObject({
    sql: expect.stringContaining('("accounts"."balance" > $1::bigint)'),
    params: [100],
  })
})

it('selects a value', async () => {
  const twice = Result.getOrThrow(Drizzle.toValue(Num.mul(row.balance, 2), accounts))
  const read = await db.select({ twice }).from(accounts).orderBy(asc(accounts.id))
  expect(read.map(each => Number(each.twice))).toEqual([100, 500])
})

it('asks about rows in another table', async () => {
  const large = Drizzle.toWhere(
    Relation.any(row, Entries, entry => Ord.gt(entry.amount, 1000)),
    accounts,
    { relations: [[Entries, { table: entries, foreignKey: entries.account }]] },
  )
  const read = await db.select({ id: accounts.id }).from(accounts).where(Result.getOrThrow(large))
  expect(read).toEqual([{ id: 'a' }])
})

it('updates a row only where the change is allowed', async () => {
  const withdraw = (amount: number) => {
    const { set, where } = Result.getOrThrow(Drizzle.toUpdate(Withdraw, { amount }, accounts))
    return db
      .update(accounts)
      .set(set)
      .where(and(eq(accounts.id, 'a'), where))
      .returning()
  }
  expect(await withdraw(30)).toEqual([{ id: 'a', balance: 20 }])
  expect(await withdraw(30)).toEqual([])
})
