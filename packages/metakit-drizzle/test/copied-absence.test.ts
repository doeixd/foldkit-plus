/**
 * A value copied from a place that may hold none into another place. Each way
 * a Schema says a place may hold none (null, undefined, a key left out, an
 * `Option`) is copied into each, for each kind of value a column holds, by
 * every statement that writes: an update of a step, by text, by Drizzle and
 * stored, and a migration's update and select. Where the step or the migration
 * refuses the copy, the statement writes nothing; where it takes it, the column
 * holds what it leaves.
 * `pnpm mutate packages/metakit-drizzle/test/copied-absence.mutations.ts`.
 */
import { sql } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import * as lite from 'drizzle-orm/sqlite-core'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Rec, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Migration from '@doeixd/metakit/migration'
import * as Sql from '@doeixd/metakit/sql'
import * as Stored from '@doeixd/metakit/sql/stored'
import * as Drizzle from '../src/index.js'
import { dialects, open, type Database } from '../../metakit/test/support/sqlStress.js'
import { drizzleQuery } from './support/drizzleQuery.js'

type Scalar = boolean | number | string

/** A kind of value, its column on each database, and two values of it. */
const kinds = {
  boolean: { schema: Schema.Boolean, column: 'boolean', copied: true, before: false },
  integer: { schema: Schema.Int, column: 'bigint', copied: 7, before: 3 },
  bounded: {
    schema: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
    column: 'bigint',
    copied: 7,
    before: 3,
  },
  text: { schema: Schema.String, column: 'text', copied: 'x', before: 'y' },
  literal: { schema: Schema.Literals(['x', 'y']), column: 'text', copied: 'x', before: 'y' },
} as const
type Kind = keyof typeof kinds

const leftOut = Symbol('a key left out')
const same = (value: Scalar): unknown => value

/** Each way a place says it may hold none: its Schema, how it holds a value, and what holds none. */
const forms = {
  required: { of: (schema: Schema.Top) => schema, holds: same, none: [] },
  nullOr: { of: (schema: Schema.Top) => Schema.NullOr(schema), holds: same, none: [null] },
  undefinedOr: {
    of: (schema: Schema.Top) => Schema.UndefinedOr(schema),
    holds: same,
    none: [undefined],
  },
  nullishOr: {
    of: (schema: Schema.Top) => Schema.NullishOr(schema),
    holds: same,
    none: [null, undefined],
  },
  optionalKey: {
    of: (schema: Schema.Top) => Schema.optionalKey(schema),
    holds: same,
    none: [leftOut],
  },
  optional: {
    of: (schema: Schema.Top) => Schema.optional(schema),
    holds: same,
    none: [leftOut, undefined],
  },
  option: {
    of: (schema: Schema.Top) => Schema.Option(schema),
    holds: (value: Scalar): unknown => Option.some(value),
    none: [Option.none()],
  },
} as const
type Form = keyof typeof forms
// cast: the keys of a constant of this file.
const formNames = Object.keys(forms) as ReadonlyArray<Form>
const kindNames = Object.keys(kinds) as ReadonlyArray<Kind>

/** The source's state. */
const holding = (value: unknown): { readonly a: unknown } =>
  // cast: a key is left out only under a form that lets it be, which the form's type does not say.
  (value === leftOut ? {} : { a: value }) as { readonly a: unknown }

/** What a column holds of a place's value, a boolean and an integer as each driver gives them. */
const stored = (value: unknown): unknown => {
  const held = Option.isOption(value) ? Option.getOrNull(value) : (value ?? null)
  return typeof held === 'boolean' || typeof held === 'bigint' ? Number(held) : held
}

interface Statement {
  readonly text: string
  readonly params: ReadonlyArray<unknown>
}
type Lowered = Result.Result<Statement, { readonly message: string }>

describe.each(dialects)('%s', dialect => {
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
  }, 60_000)
  afterAll(() => db.close())

  const run = async ({ text, params }: Statement) => Result.getOrThrow(await db.run(text, params))
  const columnB = async () => (await run({ text: 'SELECT "b" FROM "t"', params: [] }))[0]!['b']

  const drizzleTable = (kind: Kind) => {
    const column = kinds[kind].column
    const inPostgres = {
      boolean: pg.boolean,
      bigint: () => pg.bigint({ mode: 'number' }),
      text: pg.text,
    }
    const inSqlite = {
      boolean: () => lite.integer({ mode: 'boolean' }),
      bigint: () => lite.integer(),
      text: () => lite.text(),
    }
    return dialect === 'postgres'
      ? pg.pgTable('t', { a: inPostgres[column](), b: inPostgres[column]() })
      : lite.sqliteTable('t', { a: inSqlite[column](), b: inSqlite[column]() })
  }

  describe.each(kindNames)('%s', kind => {
    const { schema, column, copied, before } = kinds[kind]
    it.each(formNames.flatMap(from => formNames.map(to => [from, to] as const)))(
      '%s copied into %s',
      async (from, to) => {
        const A = forms[from].of(schema)
        const B = forms[to].of(schema)
        const State = Schema.Struct({ a: A, b: B })
        const copy = Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.b, state.a)],
        })
        const migration = Migration.make({
          from: Schema.Struct({ a: A }),
          to: Schema.Struct({ b: B }),
          transform: read => Rec.make(Schema.Struct({ b: B }), { b: read.from.a }),
        })
        const kept = await Effect.runPromise(
          Stored.toUpdate('t', copy, {}, { dialect }).pipe(
            Effect.map(({ sql }) => sql),
            Effect.result,
            Effect.provide(Artifact.EvidenceStore.layerMemory),
          ),
        )
        const table = drizzleTable(kind)
        const updates: Readonly<Record<string, Lowered>> = {
          'Sql.toUpdate': Sql.toUpdate('t', copy, {}, { dialect }),
          'Drizzle.toUpdate': Result.map(
            Drizzle.toUpdate(copy, {}, table, { dialect }),
            ({ set, where }) =>
              drizzleQuery(dialect, sql`UPDATE ${table} SET "b" = ${set['b']} WHERE ${where}`),
          ),
          'stored toUpdate': kept,
          migrationUpdate: Sql.migrationUpdate('t', migration, { dialect }),
        }
        for (const none of [forms[from].holds(copied), ...forms[from].none]) {
          const given = holding(none)
          const stepped = Transition.step(copy, { ...given, b: forms[to].holds(before) }, {})
          const migrated = Migration.run(migration, given)
          const left = Result.isSuccess(stepped) ? stored(stepped.success.state.b) : stored(before)
          const moved = Result.isSuccess(migrated) ? stored(migrated.success.b) : stored(before)
          const reset = async () => {
            await db.exec('DROP TABLE IF EXISTS "t"')
            await db.exec(`CREATE TABLE "t" ("a" ${column}, "b" ${column})`)
            const at = dialect === 'postgres' ? ['$1', '$2'] : ['?', '?']
            const a = Option.isOption(none)
              ? Option.getOrNull(none)
              : none === leftOut
                ? null
                : (none ?? null)
            await run({ text: `INSERT INTO "t" VALUES (${at.join()})`, params: [a, before] })
          }
          for (const [door, lowered] of Object.entries(updates)) {
            await reset()
            await run(Result.getOrThrow(lowered))
            const wanted = door === 'migrationUpdate' ? moved : left
            expect({ [door]: stored(await columnB()) }).toEqual({ [door]: wanted })
          }
          await reset()
          const select = Result.getOrThrow(Sql.migrationSelect('t', migration, { dialect }))
          expect((await run(select)).map(each => stored(each['b']))).toEqual(
            Result.isSuccess(migrated) ? [moved] : [],
          )
        }
      },
    )
  })
})
