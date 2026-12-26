/**
 * Text holding a lone surrogate crossing to SQL (L2 of the reader review of
 * `Sql.toValue`, 2026-12-14; `docs/semantics.md`, "Text normalization"). A
 * statement binds what evaluation reads, U+FFFD for the surrogate, whatever
 * the text came from and whichever door wrote the statement, so its answer
 * does not rest on what a driver makes of the surrogate.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { sqliteTable, text as sqText } from 'drizzle-orm/sqlite-core'
import { Arr, Eq, Expr, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Drizzle from '../src/index.js'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Sql from '@doeixd/metakit/sql'
import * as Stored from '@doeixd/metakit/sql/stored'

const { p } = Path.forEnv({ p: Schema.NullOr(Schema.String) })
const lone = '\ud800'
const read = '\uFFFD'
const dialects = ['sqlite', 'postgres'] as const

const Row = Schema.Struct({ id: Schema.String, p: Schema.String })
const env = Path.forEnv({ row: Row, v: Schema.String, vs: Schema.Array(Schema.String) })
const write = Transition.make({
  state: Row,
  input: Schema.Struct({ p: Schema.String }),
  when: ({ state }) => Eq.isNot(state.p, lone),
  apply: ({ state, input }) => [Transition.set(state.p, input.p), Transition.set(state.id, lone)],
})

/** Every text among a statement's parameters, those of a list bound as JSON, as an array or as the text of one included. */
const textsOf = (params: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  params
    .flatMap(param =>
      typeof param === 'string' && /^[[{]/.test(param)
        ? JSON.parse(`[${param.slice(1, -1)}]`)
        : param,
    )
    .filter(text => typeof text === 'string')

describe('text with a lone surrogate crossing to SQL', () => {
  it('is bound as evaluation reads it, U+FFFD, and read back so, on SQLite', () => {
    const lowered = Result.getOrThrow(Sql.toValue(p, { dialect: 'sqlite', env: { p: lone } }))
    expect(lowered.params).toEqual([read])
    const lite = new DatabaseSync(':memory:')
    expect(lite.prepare(`SELECT ${lowered.text} AS "v"`).get(...lowered.params)).toEqual({
      v: read,
    })
    lite.close()
  })

  it('is read back as U+FFFD, on Postgres', async () => {
    const lowered = Result.getOrThrow(Sql.toValue(p, { dialect: 'postgres', env: { p: lone } }))
    const pg = await PGlite.create()
    const { rows } = await pg.query<{ v: string }>(`SELECT ${lowered.text} AS "v"`, [
      ...lowered.params,
    ])
    expect(rows).toEqual([{ v: read }])
    await pg.close()
  })

  it('is normalized to U+FFFD by evaluation at ingress (Row 296 Decision 4)', () => {
    expect(Expr.evalResult(p, { p: lone })).toEqual(Result.succeed(read))
  })

  it.each(dialects)(
    'is bound so by every statement that takes a parameter, on %s',
    async dialect => {
      const kept = async <A, E>(
        door: Effect.Effect<Stored.StoredSql<A>, E, Artifact.EvidenceStore>,
      ) => (await Effect.runPromise(Effect.provide(door, Artifact.EvidenceStore.layerMemory))).sql
      const statements = {
        'toValue, a parameter': Result.getOrThrow(
          Sql.toValue(env.v, { dialect, env: { v: lone } }),
        ),
        'toWhere, a literal': Result.getOrThrow(Sql.toWhere(Eq.is(env.row.p, lone), { dialect })),
        'toWhere, a literal list': Result.getOrThrow(
          Sql.toWhere(Eq.in(env.row.p, [lone, 'b']), { dialect }),
        ),
        'toWhere, a parameter list': Result.getOrThrow(
          Sql.toWhere(Arr.has(env.vs, env.row.p), { dialect, env: { vs: [lone, 'b'] } }),
        ),
        'toUpdate, its input, its literals and its key': Result.getOrThrow(
          Sql.toUpdate(
            't',
            write,
            { p: lone },
            { dialect, whereId: { field: state => state.id, value: lone } },
          ),
        ),
        'sql/stored toWhere': await kept(
          Stored.toWhere(Eq.is(env.row.p, env.v), { dialect, env: { v: lone } }),
        ),
        'sql/stored toUpdate': await kept(
          Stored.toUpdate(
            't',
            write,
            { p: lone },
            { dialect, whereId: { field: state => state.id, value: lone } },
          ),
        ),
      }
      for (const [door, { params }] of Object.entries(statements)) {
        expect(textsOf(params), door).toContain(read)
        expect(textsOf(params), door).not.toContain(lone)
      }
    },
  )

  it('is bound so by the Drizzle adapter, on both dialects', async () => {
    const lite = drizzleSqlite({ client: new DatabaseSync(':memory:') })
    const pg = drizzlePg({ client: await PGlite.create() })
    const liteTable = sqliteTable('t', { id: sqText('id').notNull(), p: sqText('p').notNull() })
    const pgT = pgTable('t', { id: pgText('id').notNull(), p: pgText('p').notNull() })
    const where = Eq.is(env.row.p, lone)
    const inLite = Result.getOrThrow(
      Drizzle.toUpdate(write, { p: lone }, liteTable, { dialect: 'sqlite' }),
    )
    const inPg = Result.getOrThrow(
      Drizzle.toUpdate(write, { p: lone }, pgT, { dialect: 'postgres' }),
    )
    const statements = [
      lite
        .select()
        .from(liteTable)
        .where(Result.getOrThrow(Drizzle.toWhere(where, liteTable, { dialect: 'sqlite' }))),
      lite.update(liteTable).set(inLite.set).where(inLite.where),
      pg
        .select()
        .from(pgT)
        .where(Result.getOrThrow(Drizzle.toWhere(where, pgT, { dialect: 'postgres' }))),
      pg.update(pgT).set(inPg.set).where(inPg.where),
    ].map(statement => statement.toSQL())
    for (const { sql, params } of statements) {
      expect(textsOf(params), sql).toContain(read)
      expect(textsOf(params), sql).not.toContain(lone)
    }
  })
})
