/**
 * A write to a column whose check is more than a kind and a bound: a copy of
 * another column of the same Schema, a literal, and a computed term. Each
 * `UPDATE` runs on PGlite and node:sqlite over every pair of a Schema's values
 * and leaves what `Transition.step` does, or is refused by name where SQL
 * states no such check.
 * `pnpm mutate packages/metakit-drizzle/test/written-checks.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { drizzle as drizzleLite } from 'drizzle-orm/node-sqlite'
import * as lite from 'drizzle-orm/sqlite-core'
import { sql } from 'drizzle-orm'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Num, Str, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Drizzle from '../src/index.js'

const Five = Schema.Int.check(Schema.isMultipleOf(5))
const Short = Schema.String.check(Schema.isMaxLength(3))
const Named = Text.schema.check(Schema.isStartingWith('a'))
const Points = Text.schema.check(Schema.isMaxCodePoints(2))
const Odd = Schema.Int.check(Schema.makeFilter(value => value % 2 !== 0))

type Written = 'stated' | 'refused'
interface Case<S extends Schema.Top> {
  readonly schema: S
  readonly values: ReadonlyArray<S['Type']>
  /** A literal the Schema takes, and one it does not. */
  readonly literals: readonly [Exclude<S['Type'], undefined> | null, Exclude<S['Type'], undefined>]
  /** Whether a computed term's fit is stated. */
  readonly computed: Written
}

const numbers = <
  const S extends Schema.Codec<number | null | undefined, number | null | undefined>,
>(
  each: Case<S>,
) => ({ kind: 'number' as const, ...each })
const texts = <const S extends Schema.Codec<string | null | undefined, string | null | undefined>>(
  each: Case<S>,
) => ({ kind: 'text' as const, ...each })

const cases = {
  'a required integer in a singleton union': {
    kind: 'number',
    member: Schema.Int,
    before: 3,
    copied: 7,
  },
  'required text in a singleton union': {
    kind: 'text',
    member: Schema.String,
    before: 'old',
    copied: 'new',
  },
  'a multiple of 5': numbers({
    schema: Five,
    values: [0, 5, -10],
    literals: [15, 7],
    computed: 'stated',
  }),
  'a multiple of 5 under 20': numbers({
    schema: Five.check(Schema.isLessThan(20)),
    values: [0, 5, 15],
    literals: [10, 20],
    computed: 'stated',
  }),
  'a multiple of 5, or null': numbers({
    schema: Schema.NullOr(Five),
    values: [0, 5, null],
    literals: [null, 7],
    computed: 'stated',
  }),
  'an integer, or undefined': numbers({
    schema: Schema.UndefinedOr(Schema.Int),
    values: [1, 2, undefined],
    literals: [null, 0.5],
    computed: 'stated',
  }),
  'a bounded integer, or undefined': numbers({
    schema: Schema.UndefinedOr(Schema.Int.check(Schema.isLessThan(3))),
    values: [1, 2, undefined],
    literals: [null, 3],
    computed: 'stated',
  }),
  'an odd number, by a filter of its own': numbers({
    schema: Odd,
    values: [1, 3, -5],
    literals: [7, 8],
    computed: 'refused',
  }),
  'text not empty': texts({
    schema: Schema.NonEmptyString,
    values: ['a', ' ', 'é'],
    literals: ['b', ''],
    computed: 'stated',
  }),
  'text not empty, or null': texts({
    schema: Schema.NullOr(Schema.NonEmptyString),
    values: ['a', ' ', null],
    literals: [null, ''],
    computed: 'stated',
  }),
  'text of at least 2 units': texts({
    schema: Schema.String.check(Schema.isMinLength(2)),
    values: ['ab', 'abc'],
    literals: ['cd', 'a'],
    computed: 'refused',
  }),
  'well-formed text': texts({
    schema: Text.wellFormed,
    values: ['', 'a', '😀'],
    literals: ['b', '\ud800'],
    computed: 'stated',
  }),
  'text that begins with a': texts({
    schema: Named,
    values: ['a', 'ab', 'a '],
    literals: ['ac', 'b'],
    computed: 'stated',
  }),
  'text of at most 2 code points': texts({
    schema: Points,
    values: ['', '😀', 'ab'],
    literals: ['😀😀', 'abc'],
    computed: 'stated',
  }),
  'text of at most 3 units': texts({
    schema: Short,
    values: ['', '😀', 'abc'],
    literals: ['ab', '😀😀'],
    computed: 'refused',
  }),
}
type Name = keyof typeof cases
const names = [
  'a required integer in a singleton union',
  'required text in a singleton union',
  'a multiple of 5',
  'a multiple of 5 under 20',
  'a multiple of 5, or null',
  'an integer, or undefined',
  'a bounded integer, or undefined',
  'an odd number, by a filter of its own',
  'text not empty',
  'text not empty, or null',
  'text of at least 2 units',
  'well-formed text',
  'text that begins with a',
  'text of at most 2 code points',
  'text of at most 3 units',
] as const satisfies ReadonlyArray<Name>

const none = Schema.Struct({})

type Row = { readonly id: number; readonly a: unknown; readonly b: unknown }
type AnyTable = Parameters<typeof Drizzle.toUpdate>[2]

/** A step over the rows of its case: whether SQL states it, its update, and what it leaves of each row. */
const over = <State extends Row, Emit>(
  wanted: Written,
  step: Transition.Transition<State, {}, Emit>,
  rows: ReadonlyArray<State>,
) => ({
  wanted,
  update: (table: AnyTable, dialect: 'postgres' | 'sqlite') =>
    Drizzle.toUpdate(step, {}, table, { dialect }),
  rows,
  left: rows.map((row): Row =>
    Result.match(Transition.step(step, row, {}), {
      onFailure: () => row,
      onSuccess: ({ state }) => state,
    }),
  ),
})

/** The steps of a case: a copy, each literal, and two computed terms. */
const stepsOf = (name: Name) => {
  const one = cases[name]
  if ('member' in one) {
    const state = Schema.Struct({
      id: Schema.Int,
      a: Schema.Union([one.member]),
      b: Schema.NullishOr(one.member),
    })
    const copy = Transition.make({
      state,
      input: none,
      // @ts-expect-error A stored step can copy an absent value into a required column.
      apply: ({ state: row }) => [Transition.set(row.a, row.b)],
    })
    const rows = [one.copied, null, undefined].map((b, id) => ({ id, a: one.before, b }))
    return [over('stated', copy, rows)]
  }
  if (one.kind === 'number') {
    const state = Schema.Struct({ id: Schema.Int, a: one.schema, b: one.schema })
    const rows = one.values.map((b, id, [a = b]) => ({ id, a, b }))
    return [
      over(
        'stated',
        Transition.make({
          state,
          input: none,
          apply: ({ state: row }) => [Transition.set(row.a, row.b)],
        }),
        rows,
      ),
      ...one.literals.map(value =>
        over(
          'stated',
          Transition.make({
            state,
            input: none,
            apply: ({ state: row }) => [Transition.set(row.a, value)],
          }),
          rows,
        ),
      ),
      over(
        one.computed,
        Transition.make({
          state,
          input: none,
          apply: ({ state: row }) => [Transition.set(row.a, Num.add(row.b, 1))],
        }),
        rows,
      ),
      over(
        one.computed,
        Transition.make({
          state,
          input: none,
          apply: ({ state: row }) => [Transition.set(row.a, Num.mul(row.b, 5))],
        }),
        rows,
      ),
    ]
  }
  const state = Schema.Struct({ id: Schema.Int, a: one.schema, b: one.schema })
  const rows = one.values.map((b, id, [a = b]) => ({ id, a, b }))
  return [
    over(
      'stated',
      Transition.make({
        state,
        input: none,
        apply: ({ state: row }) => [Transition.set(row.a, row.b)],
      }),
      rows,
    ),
    ...one.literals.map(value =>
      over(
        'stated',
        Transition.make({
          state,
          input: none,
          apply: ({ state: row }) => [Transition.set(row.a, value)],
        }),
        rows,
      ),
    ),
    over(
      one.computed,
      Transition.make({
        state,
        input: none,
        apply: ({ state: row }) => [Transition.set(row.a, Str.trim(row.b))],
      }),
      rows,
    ),
    over(
      one.computed,
      Transition.make({
        state,
        input: none,
        apply: ({ state: row }) => [Transition.set(row.a, Str.concat(row.b, 'z'))],
      }),
      rows,
    ),
  ]
}

/** The steps of a case whose update leaves another row than the step, or is refused where it need not be. */
const faults = async (
  dialect: 'postgres' | 'sqlite',
  name: Name,
  table: AnyTable,
  db: {
    readonly fill: (rows: ReadonlyArray<Row>) => Promise<void>
    readonly update: (written: Drizzle.DrizzleUpdate) => Promise<unknown>
    readonly rows: () => Promise<ReadonlyArray<Row>>
  },
) => {
  const plain = (row: Row): Row => ({ id: row.id, a: row.a ?? null, b: row.b ?? null })
  const found: Array<unknown> = []
  for (const [index, { wanted, update, rows, left }] of stepsOf(name).entries()) {
    const written = update(table, dialect)
    if (Result.isSuccess(written) !== (wanted === 'stated')) {
      found.push({ index, wanted, said: Result.isFailure(written) && written.failure.message })
    }
    if (Result.isFailure(written)) continue
    await db.fill(rows.map(plain))
    await db.update(written.success)
    const held = (await db.rows()).map(plain)
    const same = JSON.stringify(held) === JSON.stringify(left.map(plain))
    if (!same) found.push({ index, held, left })
  }
  return found
}

let client: PGlite
beforeAll(async () => {
  client = await PGlite.create()
}, 60_000)
afterAll(() => client.close())

it.each(names)('postgres writes %s as the step does', async name => {
  const column = (of: string) => (cases[name].kind === 'number' ? pg.integer(of) : pg.text(of))
  const table = pg.pgTable('held', {
    id: pg.integer('id').primaryKey(),
    a: column('a'),
    b: column('b'),
  })
  const db = drizzlePg({ client })
  const type = table.a.getSQLType()
  await client.exec(
    `DROP TABLE IF EXISTS "held"; CREATE TABLE "held" ("id" integer PRIMARY KEY, "a" ${type}, "b" ${type})`,
  )
  expect(
    await faults('postgres', name, table, {
      fill: async rows => {
        await client.exec('DELETE FROM "held"')
        for (const { id, a, b } of rows)
          await client.query('INSERT INTO "held" VALUES ($1, $2, $3)', [id, a, b])
      },
      update: ({ set, where }) => db.update(table).set(set).where(where),
      rows: () => db.select().from(table).orderBy(table.id),
    }),
  ).toEqual([])
})

it.each(names)('sqlite writes %s as the step does', async name => {
  const column = (of: string) => (cases[name].kind === 'number' ? lite.integer(of) : lite.text(of))
  const table = lite.sqliteTable('held', {
    id: lite.integer('id').primaryKey(),
    a: column('a'),
    b: column('b'),
  })
  const base = new DatabaseSync(':memory:')
  const db = drizzleLite({ client: base })
  const type = table.a.getSQLType()
  base.exec(`CREATE TABLE "held" ("id" integer PRIMARY KEY, "a" ${type}, "b" ${type})`)
  expect(
    await faults('sqlite', name, table, {
      fill: async rows => {
        await db.delete(table)
        for (const { id, a, b } of rows) {
          await db.run(sql`INSERT INTO "held" VALUES (${id}, ${a}, ${b})`)
        }
      },
      update: async ({ set, where }) => db.update(table).set(set).where(where),
      rows: async () => db.select().from(table).orderBy(table.id),
    }),
  ).toEqual([])
  base.close()
})

it('refuses a copy of a column whose Schema takes more', () => {
  const table = pg.pgTable('held', { id: pg.integer('id'), a: pg.text('a'), b: pg.text('b') })
  const step = Transition.make({
    state: Schema.Struct({ id: Schema.Int, a: Short, b: Schema.String }),
    input: none,
    apply: ({ state }) => [Transition.set(state.a, state.b)],
  })
  const written = Drizzle.toUpdate(step, {}, table, { dialect: 'postgres' })
  expect(Result.isFailure(written) && written.failure.message).toContain(
    'SQL does not state the check of its Schema',
  )
})
