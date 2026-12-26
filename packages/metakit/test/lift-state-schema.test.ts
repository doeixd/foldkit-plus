/**
 * A transition lifted along a path from `Path.from(schema)` carries `schema`
 * as its state Schema, so `Sql.toUpdate` can tell whether the field it lifts
 * along may hold null and guard the write; along a path made from raw
 * segments the Schema stays unknown and the write is refused. The lift's guard
 * tests whether the child holds a value through a field under it, since a
 * flattened row has no column of the struct. Each update runs on Postgres
 * (PGlite) and SQLite (`node:sqlite`) against `Transition.step`.
 * `pnpm mutate packages/metakit/test/lift-state-schema.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Opt, Num, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'

const Counter = Schema.Struct({ n: Schema.Int })
const Outer = Schema.Struct({ id: Schema.String, child: Schema.NullOr(Counter) })
type Outer = typeof Outer.Type

const bump = Transition.make({
  state: Counter,
  input: Schema.Struct({ by: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
})

const lifts = [
  { name: 'Transition.lift', lifted: Transition.lift(Path.from(Outer).child, bump) },
  {
    name: 'Machine.lift',
    lifted: Machine.lift(
      Path.from(Outer).child,
      Machine.make({ state: Counter, transitions: { bump } }),
    ).transitions.bump,
  },
] as const

let pg: PGlite
let lite: DatabaseSync

const dialects = ['postgres', 'sqlite'] as const

const run = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown> = [],
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : lite.prepare(text).all(...(params as Array<SQLInputValue>))

beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
}, 60_000)

afterAll(async () => {
  await pg.close()
  lite.close()
})

const states: ReadonlyArray<Outer> = [
  { id: 'a-held', child: { n: 1 } },
  { id: 'b-none', child: null },
]

describe('a lifted transition carries the Schema its path is read from', () => {
  it.each(lifts)('$name', ({ lifted }) => {
    expect(Option.getOrUndefined(lifted.stateSchema)?.ast).toBe(Outer.ast)
  })

  it('a path composed onto one from Path.from keeps the outer Schema', () => {
    const Inner = Schema.Struct({ child: Schema.NullOr(Counter) })
    const Deep = Schema.Struct({ inner: Inner })
    const composed = Path.compose(Path.from(Deep).inner, Path.from(Inner).child)
    const lifted = Transition.lift(composed, bump)
    expect(Option.getOrUndefined(lifted.stateSchema)?.ast).toBe(Deep.ast)
    const update = Result.getOrThrow(Sql.toUpdate('deep', lifted, { by: 5 }))
    expect(update.text).toContain('"inner_child_n" IS NULL')
  })

  it('a path made from raw segments leaves it unknown', () => {
    expect(
      Option.isNone(
        Transition.lift(Path.make<Outer, typeof Counter.Type>(['child']), bump).stateSchema,
      ),
    ).toBe(true)
  })
})

describe('a write lifted along a nullable child leaves a row whose child is null', () => {
  for (const dialect of dialects) {
    it.each(lifts)(`${dialect}: $name`, async ({ lifted }) => {
      const update = Result.getOrThrow(Sql.toUpdate('lifted', lifted, { by: 5 }, { dialect }))
      expect(update.text).toContain('"child_n" IS NULL')
      await run(dialect, `DROP TABLE IF EXISTS "lifted"`)
      await run(dialect, `CREATE TABLE "lifted" ("id" TEXT, "child_n" BIGINT)`)
      for (const state of states) {
        await run(
          dialect,
          dialect === 'postgres'
            ? `INSERT INTO "lifted" VALUES ($1, $2)`
            : `INSERT INTO "lifted" VALUES (?, ?)`,
          [state.id, state.child?.n ?? null],
        )
      }
      await run(dialect, update.text, update.params)
      const after = await run(dialect, `SELECT "child_n" FROM "lifted" ORDER BY "id"`)
      const expected = states.map(state => {
        const stepped = Transition.step(lifted, state, { by: 5 })
        return (Result.isSuccess(stepped) ? stepped.success.state : state).child?.n ?? null
      })
      expect(expected).toEqual([6, null])
      expect(after.map(row => (row['child_n'] === null ? null : Number(row['child_n'])))).toEqual(
        expected,
      )
    })
  }
})

describe('a write lifted along a path with no Schema is refused', () => {
  it.each([
    {
      name: 'Transition.lift',
      lifted: Transition.lift(Path.make<Outer, typeof Counter.Type>(['child']), bump),
    },
    {
      name: 'Machine.lift',
      lifted: Machine.lift(
        Path.make<Outer, typeof Counter.Type | null>(['child']),
        Machine.make({ state: Counter, transitions: { bump } }),
      ).transitions.bump,
    },
  ])('$name', ({ lifted }) => {
    const lowered = Sql.toUpdate('lifted', lifted, { by: 5 })
    expect(
      Result.isFailure(lowered) &&
        lowered.failure._tag === 'LowerUnsupportedError' &&
        lowered.failure.message,
    ).toMatch(/does not say whether "child" may hold no value/)
  })
})

describe('whether a struct holds a value is read from a field under it', () => {
  it('a field never null where the struct holds a value', () => {
    const { row } = Path.forEnv({ row: Outer })
    const lowered = Result.getOrThrow(Sql.toValue(Opt.isNone(row.child)))
    expect(lowered.text).toBe('("child_n" IS NULL)')
  })

  it('a struct whose every field may be null is refused', () => {
    const Loose = Schema.Struct({
      child: Schema.NullOr(Schema.Struct({ m: Schema.NullOr(Schema.Int) })),
    })
    const { row } = Path.forEnv({ row: Loose })
    const lowered = Sql.toValue(Opt.isNone(row.child))
    expect(
      Result.isFailure(lowered) &&
        lowered.failure._tag === 'LowerUnsupportedError' &&
        lowered.failure.message,
    ).toMatch(/whether "row.child" holds no value/)
  })
})
