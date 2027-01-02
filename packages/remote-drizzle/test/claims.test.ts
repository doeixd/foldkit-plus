/**
 * A computed assignment landed without a revision on tested claims (#941): the
 * evidence `Conformance.claims` issues for the table a binding runs is taken by
 * the writer, and evidence of another implementation is not.
 */
import { DatabaseSync } from 'node:sqlite'
import { Expr as MetaKit } from '@doeixd/metakit'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity, Expr, Operators, Write, type MemoryOperators } from 'foldkit-entity'
import { Conformance } from 'foldkit-entity/conformance'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { DrizzleOperators, bind, databaseLayer, source, writer } from '../src/index.js'

const Part = Entity.define('Part', Schema.Struct({ id: Schema.String, score: Schema.Int }))
/** The larger of two, which stays an integer: it commutes and associates. */
const larger = Expr.operator('acme.larger', {
  input: [Schema.Int, Schema.Int],
  output: Schema.Int,
  claims: { commutative: true, associative: true },
})
const tableOf = () =>
  Operators.memory(Operators.implement(larger, (left, right) => (left > right ? left : right)))
const memory = tableOf()
const operators = {
  memory,
  sql: DrizzleOperators.make(
    DrizzleOperators.implement(larger, ({ args: [left, right] }) => sql`max(${left}, ${right})`),
  ),
}
const parts = sqliteTable('parts', {
  id: text('id').primaryKey(),
  score: integer('score').notNull(),
})
const ledger = sqliteTable(
  'write_ledger',
  {
    scope: text('scope').notNull(),
    operation: text('operation').notNull(),
    target: text('target').notNull(),
    answer: text('answer').notNull(),
    at: integer('at').notNull(),
    request: text('request'),
  },
  table => [primaryKey({ columns: [table.scope, table.operation, table.target] })],
)
const binding = bind({ Part }, { Part: { table: parts } }, { operators }).Part
const Raise = Mutation.write(
  'Raise',
  Write.update(
    Entity.input(Part, Schema.Struct({ id: Schema.String, to: Schema.Int }), {
      to: Entity.unmapped,
    }),
    { id: 'id', compute: { score: ({ row, input }) => larger(row.score, input.to) } },
  ),
)
const evidenceOf = (table: MemoryOperators) => {
  const report = Conformance.claims(larger, table)
  expect(report).toMatchObject({ ok: true, failures: [] })
  return report.evidence
}
const served = (table: MemoryOperators) =>
  RemoteServer.write(
    Raise,
    writer<string>(binding, {
      ledger: { table: ledger, scope: principal => principal },
      rewritePolicy: MetaKit.RewritePolicy.verified(evidenceOf(table)),
    }),
  )

describe('a computed assignment without a revision, on tested claims', () => {
  it('is served and lands in either order as one result', async () => {
    const mutation = served(memory)
    const after = async (order: ReadonlyArray<number>) => {
      const client = new DatabaseSync(':memory:')
      client.exec(`create table parts (id text primary key, score integer not null);
        insert into parts values ('p1', 4);
        create table write_ledger (scope text not null, operation text not null, target text not null,
          answer text not null, at integer not null, request text,
          primary key (scope, operation, target))`)
      const handlers = RemoteServer.handlers(
        RemoteServer.make({ entities: [source<string>(binding)], mutations: [mutation] }),
        'ada',
      )
      for (const to of order) {
        const answer = await Effect.runPromise(
          handlers
            .FoldkitRemoteMutate({
              requestId: `r${to}`,
              operation: `op-${to}`,
              mutation: 'Raise',
              input: { id: 'p1', to },
            })
            .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
        )
        expect(answer).toMatchObject({ _tag: 'Success' })
      }
      return client.prepare('select score from parts').get()
    }
    expect(await after([9, 6])).toEqual({ score: 9 })
    expect(await after([6, 9])).toEqual({ score: 9 })
  })

  it('is refused on evidence of an implementation its binding does not run', () => {
    expect(() => served(tableOf())).toThrow('computes "score" and expects no revision')
  })

  it('is refused on evidence of the table that checks answers, which is another way to run it', () => {
    expect(() => served(Operators.checked(memory))).toThrow(
      'computes "score" and expects no revision',
    )
  })
})

describe('Conformance.claims', () => {
  it('reports a claim its implementation breaks, and issues no evidence of it', () => {
    const first = Operators.memory(Operators.implement(larger, left => left))
    const report = Conformance.claims(larger, first)
    expect(report.ok).toBe(false)
    expect(report.failures.join('\n')).toContain('commut')
  })

  it('refuses a table without the operator, and an operator an expression defines', () => {
    const twice = Expr.operator('acme.twice', {
      input: [Schema.Int],
      output: Schema.Int,
      definedAs: each => larger(each, each),
    })
    expect(() => Conformance.claims(larger, Operators.kernel)).toThrow(
      'the table does not implement acme.larger',
    )
    expect(() => Conformance.claims(twice, memory)).toThrow(
      'acme.twice is defined by an expression',
    )
  })
})
