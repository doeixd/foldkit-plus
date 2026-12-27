import { is, SQL, type Table } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { DrizzleDatabaseService, DrizzleStatement } from '../src/index.js'

export interface FakeCall {
  selection: Record<string, unknown>
  from: Table | SQL | undefined
  where: unknown
  innerJoin: unknown
  orderBy: ReadonlyArray<unknown> | undefined
  groupBy: ReadonlyArray<unknown> | undefined
  limit: number | undefined
}

/** What a Postgres read of a relation's children, written as one `from`, says and is given. */
export const childRead = ({ from }: FakeCall) => {
  if (!is(from, SQL)) throw new Error('the call reads a table')
  return new PgDialect().sqlToQuery(from)
}

/**
 * A structural fake database: each `select` projects the queued rows to the
 * requested column keys, as Drizzle's typed select would, and records the
 * clauses for assertions.
 */
export const makeDatabase = (rowsAt: (index: number) => ReadonlyArray<Record<string, unknown>>) => {
  const calls: FakeCall[] = []
  let index = 0
  const database: DrizzleDatabaseService = {
    select: selection => {
      const rows = rowsAt(index)
      index += 1
      const call: FakeCall = {
        selection,
        from: undefined,
        where: undefined,
        innerJoin: undefined,
        orderBy: undefined,
        groupBy: undefined,
        limit: undefined,
      }
      calls.push(call)
      const promise = Promise.resolve(
        rows.map(row => Object.fromEntries(Object.keys(selection).map(key => [key, row[key]]))),
      )
      const statement = {
        where: (condition: unknown) => {
          call.where = condition
          return statement
        },
        innerJoin: (table: unknown, on: unknown) => {
          call.innerJoin = { table, on }
          return statement
        },
        orderBy: (...order: ReadonlyArray<unknown>) => {
          call.orderBy = order
          return statement
        },
        groupBy: (...columns: ReadonlyArray<unknown>) => {
          call.groupBy = columns
          return statement
        },
        limit: (count: number) => {
          call.limit = count
          return statement
        },
        then: promise.then.bind(promise),
      } as unknown as DrizzleStatement
      return {
        from: table => {
          call.from = table
          return statement
        },
      }
    },
  }
  return { database, calls }
}

export const fakeDatabase = (rows: ReadonlyArray<Record<string, unknown>>) =>
  makeDatabase(() => rows)

export const fakeDatabaseQueue = (batches: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>) =>
  makeDatabase(index => batches[index] ?? [])
