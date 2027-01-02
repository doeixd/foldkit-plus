/**
 * A record written whole is held to the same rule at every depth: a null only
 * where its place takes one, and each field to its own declaration where the
 * record is there. Its columns cannot say which it was: a null and a record
 * of nulls are the same row. The step, or the migration, is the reference.
 * `pnpm mutate packages/metakit/test/sql-record-depth.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Node, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Migration from '@doeixd/metakit/migration'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'

type Inner = { readonly x: string | null; readonly y: string | null } | null
type Dialect = 'postgres' | 'sqlite'
interface Statement {
  readonly text: string
  readonly params: ReadonlyArray<unknown>
}
interface State {
  readonly p: { readonly inner: Inner; readonly a: number }
  readonly n: number
}

const Nullable = Schema.Struct({ x: Schema.NullOr(Schema.String), y: Schema.NullOr(Schema.String) })
const Mixed = Schema.Struct({ x: Schema.String, y: Schema.NullOr(Schema.String) })

/** The inner struct as its place declares it. */
const places: Readonly<Record<string, Schema.Codec<Inner>>> = {
  'a required struct of nullable fields': Nullable,
  'a nullable struct of nullable fields': Schema.NullOr(Nullable),
  'a required struct with a required field': Mixed,
  'a nullable struct with a required field': Schema.NullOr(Mixed),
}

/** A record of any fields, as a term that was loaded may hold: the types refuse some of these. */
const made = (x: string | null, y: string | null): Node.Node =>
  Path.nodeOf(Rec.make(Nullable, { x, y }))
const none = Node.Lit({ value: null })
type Value = (row: string) => Node.Node
const byRow =
  (then: Node.Node, otherwise: Node.Node): Value =>
  row =>
    Node.If({
      cond: Path.nodeOf(Ord.gt(Path.make<unknown, number>([row, 'n']), 1)),
      then,
      otherwise,
    })
const values: Readonly<Record<string, Value>> = {
  'a null': () => none,
  'a whole record': () => made('a', 'b'),
  'a record of nulls': () => made(null, null),
  'a record without its first field': () => made(null, 'b'),
  'a record or a null, by the row': byRow(made('a', 'b'), none),
  'a null or a record without its first field, by the row': byRow(none, made(null, 'b')),
}

let pg: PGlite
beforeAll(async () => {
  pg = await PGlite.create()
}, 60_000)
afterAll(() => pg.close())

const sqliteValue = (value: unknown): SQLInputValue => {
  if (value === null || typeof value === 'number' || typeof value === 'string') return value
  throw new Error(`no ${typeof value} parameter here`)
}

/** The rows a table holding only `x = y = 'k'`, `a = 7` and `n` has after `statement`, and the rows it gave back. */
const after = async (dialect: Dialect, { text, params }: Statement, n: number) => {
  const make = 'CREATE TABLE t (p_inner_x TEXT, p_inner_y TEXT, p_a INTEGER, n INTEGER)'
  const fill = `INSERT INTO t VALUES ('k', 'k', 7, ${n})`
  if (dialect === 'postgres') {
    await pg.exec(`DROP TABLE IF EXISTS t; ${make}; ${fill}`)
    const given = await pg.query(text, [...params])
    return { given: given.rows, held: (await pg.query('SELECT * FROM t')).rows }
  }
  const db = new DatabaseSync(':memory:')
  db.exec(`${make}; ${fill}`)
  const given = db.prepare(text).all(...params.map(sqliteValue))
  const held = db.prepare('SELECT * FROM t').all()
  db.close()
  return { given: given.map(row => ({ ...row })), held: held.map(row => ({ ...row })) }
}

const flat = (state: State) => ({
  p_inner_x: state.p.inner?.x ?? null,
  p_inner_y: state.p.inner?.y ?? null,
  p_a: state.p.a,
  n: state.n,
})

const structs = (inner: Schema.Codec<Inner>) => {
  const Outer = Schema.Struct({ inner, a: Schema.Int })
  return { Outer, State: Schema.Struct({ p: Outer, n: Schema.Int }) }
}

const step = (inner: Schema.Codec<Inner>, value: Value) => {
  const { Outer, State } = structs(inner)
  return Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.replace(state.p, Outer, {
        inner: Expr.fromNode<unknown, Inner>(value('state')),
        a: state.n,
      }),
    ],
  })
}

const migration = (inner: Schema.Codec<Inner>, value: Value) => {
  const { Outer, State } = structs(inner)
  return Migration.make({
    from: structs(Nullable).State,
    to: State,
    transform: ({ from }) =>
      Rec.make(State, {
        p: Rec.make(Outer, {
          inner: Expr.fromNode<unknown, Inner>(value('from')),
          a: from.n,
        }),
        n: from.n,
      }),
  })
}

/** Each door: its statement, and whether the row it left, or gave back, is as evaluation says. */
interface Door {
  readonly statement: (
    inner: Schema.Codec<Inner>,
    value: Value,
    dialect: Dialect,
  ) => Promise<Result.Result<Statement, unknown>>
  readonly wanted: (
    inner: Schema.Codec<Inner>,
    value: Value,
    before: { p: { inner: { x: string; y: string }; a: number }; n: number },
  ) => { readonly given?: ReadonlyArray<unknown>; readonly held?: ReadonlyArray<unknown> }
}
const stepped: Door['wanted'] = (inner, value, before) => {
  const result = Transition.step(step(inner, value), before, {})
  return { held: [flat(Result.isSuccess(result) ? result.success.state : before)] }
}
const migrated = (inner: Schema.Codec<Inner>, value: Value, before: State) =>
  Migration.run(migration(inner, value), before)
const doors: Readonly<Record<string, Door>> = {
  'Sql.toUpdate': {
    statement: async (inner, value, dialect) =>
      Sql.toUpdate('t', step(inner, value), {}, { dialect }),
    wanted: stepped,
  },
  'the stored toUpdate': {
    statement: (inner, value, dialect) =>
      Effect.runPromise(
        Effect.result(
          Effect.map(
            SqlStored.toUpdate('t', step(inner, value), {}, { dialect }),
            ({ sql }) => sql,
          ),
        ).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
      ),
    wanted: stepped,
  },
  'Sql.migrationUpdate': {
    statement: async (inner, value, dialect) =>
      Sql.migrationUpdate('t', migration(inner, value), { dialect }),
    wanted: (inner, value, before) => {
      const ran = migrated(inner, value, before)
      return { held: [flat(Result.isSuccess(ran) ? ran.success : before)] }
    },
  },
  'Sql.migrationSelect': {
    statement: async (inner, value, dialect) =>
      Sql.migrationSelect('t', migration(inner, value), { dialect }),
    wanted: (inner, value, before) => {
      const ran = migrated(inner, value, before)
      return { given: Result.isSuccess(ran) ? [flat(ran.success)] : [] }
    },
  },
  'Sql.migrationPreflight': {
    statement: async (inner, value, dialect) =>
      Sql.migrationPreflight('t', migration(inner, value), { dialect }),
    wanted: (inner, value, before) => ({
      given: Result.isSuccess(migrated(inner, value, before)) ? [] : [flat(before)],
    }),
  },
}

describe.each(['postgres', 'sqlite'] as const)(
  'a record nested in one written whole, on %s',
  dialect => {
    describe.each(Object.entries(doors))('%s', (_, door) => {
      it.each(Object.entries(places))('%s holds what evaluation gives', async (_, inner) => {
        const stated: Array<string> = []
        for (const [name, value] of Object.entries(values)) {
          const statement = await door.statement(inner, value, dialect)
          // SQL may decline by name; what it states, it states as evaluation does.
          if (Result.isFailure(statement)) continue
          stated.push(name)
          for (const n of [1, 2]) {
            const before = { p: { inner: { x: 'k', y: 'k' }, a: 7 }, n }
            expect(await after(dialect, statement.success, n), `${name}, n = ${n}`).toMatchObject(
              door.wanted(inner, value, before),
            )
          }
        }
        if (inner === Nullable || inner === Mixed) expect(stated).toContain('a whole record')
        if (inner === Nullable) expect(stated).toContain('a record or a null, by the row')
      })
    })
  },
)

it('Postgres can type a parameter for a required literal without a redundant IS NOT NULL', async () => {
  const to = Schema.Struct({ p_inner_x: Schema.String })
  const migration = Migration.make({
    from: Schema.Struct({ n: Schema.Int }),
    to,
    transform: () => Rec.make(to, { p_inner_x: 'fixed' }),
  })
  const statement = Result.getOrThrow(Sql.migrationSelect('t', migration, { dialect: 'postgres' }))
  expect((await after('postgres', statement, 1)).given).toEqual([{ p_inner_x: 'fixed' }])
  const preflight = Result.getOrThrow(
    Sql.migrationPreflight('t', migration, { dialect: 'postgres' }),
  )
  expect((await after('postgres', preflight, 1)).given).toEqual([])
  expect(preflight.params).toEqual([])
})

describe.each(['postgres', 'sqlite'] as const)(
  'a migration to a struct of nullable fields, on %s',
  dialect => {
    it('writes no row whose transform gives a null for the whole of it', async () => {
      const From = Schema.Struct({ n: Schema.Int })
      const value = Expr.fromNode<unknown, { x: string | null; y: string | null }>(
        byRow(made(null, 'b'), none)('from'),
      )
      const whole = Migration.make({ from: From, to: Nullable, transform: () => value })
      const select = Result.getOrThrow(Sql.migrationSelect('t', whole, { dialect }))
      for (const n of [1, 2]) {
        const ran = Migration.run(whole, { n })
        expect(Result.isSuccess(ran)).toBe(n === 2)
        expect((await after(dialect, select, n)).given).toEqual(
          Result.isSuccess(ran) ? [ran.success] : [],
        )
      }
    })
  },
)

describe.each(['postgres', 'sqlite'] as const)('the CHECK of such a struct, on %s', dialect => {
  // Not a loss: a null struct and a struct of nulls are one row, which holds only the columns,
  // so a CHECK has no fact to refuse one by. The write, which still has the term, refuses the null.
  it('takes the row of nulls, which is the row of a struct the Schema takes', async () => {
    const State = Schema.Struct({
      p: structs(Nullable).Outer,
      n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    })
    const nulls = { p: { inner: { x: null, y: null }, a: 7 }, n: 1 }
    const absent: State = { p: { inner: null, a: 7 }, n: 1 }
    expect(flat(absent)).toEqual(flat(nulls))
    expect(Schema.is(State)(nulls)).toBe(true)
    expect(Schema.is(State)(absent)).toBe(false)
    const check = Result.getOrThrow(Sql.toCheckPartial(State, { dialect })).sql
    const made = `CREATE TABLE c (p_inner_x TEXT, p_inner_y TEXT, p_a INTEGER, n INTEGER, ${check})`
    const fill = 'INSERT INTO c VALUES (NULL, NULL, 7, 1)'
    const bad = 'INSERT INTO c VALUES (NULL, NULL, 7, -1)'
    if (dialect === 'postgres') {
      await pg.exec(`DROP TABLE IF EXISTS c; ${made}; ${fill}`)
      await expect(pg.exec(bad)).rejects.toThrow(/check constraint/)
      return
    }
    const db = new DatabaseSync(':memory:')
    db.exec(`${made}; ${fill}`)
    expect(() => db.exec(bad)).toThrow(/CHECK constraint/)
    db.close()
  })
})
