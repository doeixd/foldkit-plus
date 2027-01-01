/**
 * A flattened row names a column for each place its Schema declares, and every
 * SQL reader and writer takes that answer from one place (`columnOfRows` in
 * `src/sqlPresence.ts`). A table where two places come to one name, and a read
 * of a place with no column, would take one field's value for another's, so
 * each door here is asked of each such row: a door that names columns on its
 * own fails for every shape. Honest rows go through every door, and their
 * answers are SQLite's own.
 *
 * `pnpm mutate packages/metakit/test/sql-row-columns.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Opt, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Aggregates from '@doeixd/metakit/aggregates'
import * as AggregatesSql from '@doeixd/metakit/aggregates/sql'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Migration from '@doeixd/metakit/migration'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as SqlWriter from '@doeixd/metakit/sql/writer'
import { queryReadiness } from '../src/graph/readiness.js'
import { columnNames } from '../src/sqlRender.js'

const dialects = ['sqlite', 'postgres'] as const
type Dialect = (typeof dialects)[number]

/** What every row here holds beside its shape's own fields. */
const common = { n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), m: Schema.Int }
interface Common {
  readonly n: number
  readonly m: number
}
type Row = Schema.Codec<Common>

const A = Schema.Struct({ a: Schema.Int })
const Open = Schema.Record(Schema.String, Schema.Int)
interface Tree {
  readonly v: number
  readonly next: Tree | null
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  v: Schema.Int,
  next: Schema.NullOr(Schema.suspend(() => Tree)),
})

/** Rows where two places are one column, on each dialect named. */
const clashing: Readonly<
  Record<string, { readonly row: Row; readonly on: ReadonlyArray<Dialect> }>
> = {
  'a struct beside the flat name': {
    row: Schema.Struct({ ...common, p: A, p_a: Schema.Int }),
    on: dialects,
  },
  'a struct that may be null': {
    row: Schema.Struct({ ...common, p: Schema.NullOr(A), p_a: Schema.Int }),
    on: dialects,
  },
  'a struct in an Option': {
    row: Schema.Struct({ ...common, p: Schema.Option(A), p_a: Schema.Int }),
    on: dialects,
  },
  'a struct whose key may be left out': {
    row: Schema.Struct({ ...common, p: Schema.optionalKey(A), p_a: Schema.Int }),
    on: dialects,
  },
  'two structs that split one name': {
    row: Schema.Struct({
      ...common,
      p: Schema.Struct({ a_b: Schema.Int }),
      p_a: Schema.Struct({ b: Schema.Int }),
    }),
    on: dialects,
  },
  'a field of one variant': {
    row: Schema.Struct({
      ...common,
      p: Schema.Union([
        Schema.TaggedStruct('A', { a: Schema.Int }),
        Schema.TaggedStruct('B', { b: Schema.Int }),
      ]),
      p_b: Schema.Int,
    }),
    on: dialects,
  },
  'a declared field of an open record': {
    row: Schema.Struct({ ...common, p: Schema.StructWithRest(A, [Open]), p_a: Schema.Int }),
    on: dialects,
  },
  'a list beside a struct': {
    row: Schema.Struct({
      ...common,
      p: Schema.Struct({ a: Schema.Array(Schema.Int) }),
      p_a: Schema.Int,
    }),
    on: dialects,
  },
  'names that differ in case alone': {
    row: Schema.Struct({ ...common, q: Schema.Int, Q: Schema.Int }),
    on: ['sqlite'],
  },
  'names that differ past the 63 bytes Postgres keeps': {
    row: Schema.Struct({
      ...common,
      [`${'c'.repeat(63)}1`]: Schema.Int,
      [`${'c'.repeat(63)}2`]: Schema.Int,
    }),
    on: ['postgres'],
  },
  'names of 40 characters that differ past byte 63': {
    row: Schema.Struct({
      ...common,
      [`${'é'.repeat(39)}1`]: Schema.Int,
      [`${'é'.repeat(39)}2`]: Schema.Int,
    }),
    on: ['postgres'],
  },
}

/** Rows whose every place has a column of its own. */
const honest: Readonly<Record<string, Row>> = {
  'long names that differ in byte 63': Schema.Struct({
    ...common,
    [`${'c'.repeat(62)}1`]: Schema.Int,
    [`${'c'.repeat(62)}2`]: Schema.Int,
  }),
  'flat fields': Schema.Struct({ ...common, p_a: Schema.Int }),
  'one name under two structs': Schema.Struct({ ...common, p: A, q: A }),
  'one field of two variants': Schema.Struct({
    ...common,
    p: Schema.Union([
      Schema.TaggedStruct('A', { a: Schema.Int }),
      Schema.TaggedStruct('B', { a: Schema.Int }),
    ]),
  }),
  'an open record beside a name it might take': Schema.Struct({
    ...common,
    p: Open,
    p_a: Schema.Int,
  }),
}

/** A row with no last column, which only a door that states every column refuses. */
const endless: Row = Schema.Struct({ ...common, tree: Tree, tree_v2: Schema.Int })
const whole = ['Sql.toCheck', 'a library`s toCheckPartial']

const Small = Schema.Struct({ n: Schema.Int })
const NoInput = Schema.Struct({})

const joinedNames = (path: ReadonlyArray<string>) => {
  const name = path.join('_')
  return Result.succeed({ ref: name, name })
}
const Library = SqlWriter.make({
  table: (_: 't') => ({
    at: joinedNames,
    named: (name: string) => joinedNames([name]),
    id: () => joinedNames(['id']),
  }),
  text: sql => sql,
  param: value => JSON.stringify(value),
  join: written => written.join(''),
  column: name => name,
  from: () => Result.succeed('"t"'),
  update: (sets, where) => ({ sets, where }),
})

const setsOne = (state: Row) =>
  Transition.make({
    state,
    input: NoInput,
    when: ({ state }) => Ord.gt(state.n, 0),
    apply: ({ state }) => [Transition.set(state.m, 1)],
  })
const toSmall = (from: Row) =>
  Migration.make({
    from,
    to: Small,
    transform: ({ from }) => Rec.make(Small, { n: from.m }),
  })
const Parent = Schema.Struct({ id: Schema.Int })

const kept = <A, E>(
  effect: Effect.Effect<A, E, Artifact.EvidenceStore>,
): Promise<Result.Result<A, E>> =>
  Effect.runPromise(Effect.result(effect).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)))

/** Every door that writes SQL over a row, asked for a statement that reads `n` or `m` alone. */
const doors: Readonly<
  Record<
    string,
    (
      row: Row,
      dialect: Dialect,
    ) => Result.Result<unknown, unknown> | Promise<Result.Result<unknown, unknown>>
  >
> = {
  'Sql.toWhere': (row, dialect) => Sql.toWhere(Ord.gt(Path.forEnv({ row }).row.n, 0), { dialect }),
  'Sql.toValue': (row, dialect) => Sql.toValue(Path.forEnv({ row }).row.n, { dialect }),
  'Sql.toValue at the root': (row, dialect) =>
    Sql.toValue(Path.from(row).n, { dialect, rowPrefix: Path.root() }),
  'Sql.toCheck': (row, dialect) => Sql.toCheckPartial(row, { dialect }),
  'Sql.toUpdate': (row, dialect) => Sql.toUpdate('t', setsOne(row), {}, { dialect }),
  'Sql.migrationPreflightPartial': (row, dialect) =>
    Sql.migrationPreflightPartial('t', toSmall(row), { dialect, includeFromChecks: false }),
  'Sql.migrationUpdate': (row, dialect) => Sql.migrationUpdate('t', toSmall(row), { dialect }),
  'Sql.migrationSelect': (row, dialect) => Sql.migrationSelect('t', toSmall(row), { dialect }),
  'stored toUpdate': (row, dialect) => kept(SqlStored.toUpdate('t', setsOne(row), {}, { dialect })),
  'stored toWhere': (row, dialect) =>
    kept(SqlStored.toWhere(Ord.gt(Path.forEnv({ row }).row.n, 0), { dialect })),
  'the aggregates': (row, dialect) =>
    AggregatesSql.toSql(
      Aggregates.max(row, each => each.n),
      { dialect },
    ),
  'rows related to a row': (row, dialect) => {
    const Related = Relation.make('Row.parent', row)
    const parent = Path.forEnv({ row: Parent }).row
    return Sql.toValue(
      Relation.count(parent, Related, each => Ord.gt(each.n, 0)),
      {
        dialect,
        table: 'parents',
        relations: [[Related, { table: 't', foreignKey: 'parent' }]],
      },
    )
  },
  'a library`s toWhere': (row, dialect) =>
    Library.toWhere(Ord.gt(Path.forEnv({ row }).row.n, 0), 't', { dialect }),
  'a library`s toUpdate': (row, dialect) => Library.toUpdate(setsOne(row), {}, 't', { dialect }),
  'a library`s toCheckPartial': (row, dialect) => Library.toCheckPartial(row, 't', { dialect }),
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

describe.each(dialects)('columns of a row on %s', dialect => {
  describe.each(Object.entries(doors))('%s', (name, door) => {
    it.each(Object.entries(clashing).filter(([, { on }]) => on.includes(dialect)))(
      'refuses a table with %s, whichever column it reads',
      async (_, { row }) => {
        const found = await door(row, dialect)
        expect(Result.isFailure(found)).toBe(true)
        if (Result.isFailure(found)) {
          expect(reasonOf(found.failure)).toMatch(/both name the column/)
        }
      },
    )

    it.each(Object.entries(honest))('takes a table with %s', async (_, row) => {
      expect(Result.isSuccess(await door(row, dialect))).toBe(true)
    })

    it('states a table whose struct holds itself where the statement does not write it whole', async () => {
      const found = await door(endless, dialect)
      if (Result.isSuccess(found)) return expect(whole).not.toContain(name)
      expect(whole).toContain(name)
      expect(reasonOf(found.failure)).toMatch(/"tree\.next" is a struct inside itself/)
    })
  })

  describe.each([
    ['its own rows', (row: Row) => queryReadiness(Ord.gt(Path.forEnv({ row }).row.n, 0), {}).ready],
    [
      'rows related to a row',
      (row: Row) =>
        queryReadiness(
          Relation.any(Path.forEnv({ row: Parent }).row, Relation.make('Row.parent', row), each =>
            Ord.gt(each.n, 0),
          ),
          {},
        ).ready,
    ],
  ])('answers readiness of %s as the statement does', (_, ready) => {
    // Readiness asks for Postgres.
    const asked = Object.entries(clashing).filter(([, { on }]) => on.includes('postgres'))
    it.each(asked)('with %s', (_, { row }) => {
      expect(ready(row)).toBe(false)
    })
    it.each(Object.entries(honest))('with %s', (_, row) => {
      expect(ready(row)).toBe(true)
    })
  })

  it('is not ready where a relation says no Schema of its rows', () => {
    const { row } = Path.forEnv({ row: Parent })
    const known = Relation.any(row, Relation.make('Row.parent', Small), each => Ord.gt(each.n, 0))
    const node = Path.nodeOf(known)
    if (!Node.$is('Rows')(node)) throw new Error('expected a fold over rows')
    const over = Node.RowsOver.Related({
      of: Path.nodeOf(row),
      relation: Node.relationRef('Row.parent'),
    })
    const bare = Expr.fromNode<unknown, boolean | null>(Node.Rows({ ...node, over }))
    expect(queryReadiness(known, {}).ready).toBe(true)
    const answer = queryReadiness(bare, {})
    expect(answer).toMatchObject({ ready: false })
    if (!answer.ready)
      expect(Option.getOrThrow(answer.unsupported).message).toMatch(/says no Schema of its rows/)
  })

  it('tells a Postgres table`s names apart by case', () => {
    const found = Sql.toValue(
      Path.forEnv({ row: clashing['names that differ in case alone']!.row }).row.n,
      { dialect },
    )
    expect(Result.isSuccess(found)).toBe(dialect === 'postgres')
  })
})

it('names no column for a struct, which no reader asks of a path it cannot tell the kind of', () => {
  const named = columnNames(at => at.join('_'), [{ at: [], ast: Schema.Struct({ s: A }).ast }])
  expect(named(['s', 'a'])).toEqual(Result.succeed('s_a'))
  const found = named(['s'])
  expect(Result.isFailure(found) && found.failure.message).toMatch(/"s" is a struct/)
})

describe.each(dialects)('a place with no column on %s', dialect => {
  const Rows = Schema.Struct({
    p: Open,
    p_a: Schema.Int,
    q: Schema.StructWithRest(A, [Open]),
    groups: Schema.Record(Schema.String, A),
    tree: Tree,
    s: A,
  })
  const { row } = Path.forEnv({ row: Rows })
  const state = Path.from(Rows)
  type Env = { readonly row: typeof Rows.Type }
  const where = (expr: Expr.Expr<Env, boolean | null>) => Sql.toWhere(expr, { dialect })

  it.each([
    ['a key of an open record', Eq.is(row.p['a']!, 99), /"p\.a" is a key of an open record/],
    ['an undeclared key beside a field', Eq.is(row.q['b']!, 1), /"q\.b" is a key of an open/],
    [
      'a field under such a key',
      Eq.is(row.groups['a']!.a, 1),
      /"groups\.a\.a" is a key of an open/,
    ],
    ['whether such a key is there', Opt.isNone(row.p['a']!), /"p\.a" is a key of an open record/],
    ['a struct inside itself', Eq.is(row.tree.next.next.v, 1), /a struct that holds itself/],
    [
      'whether a struct read by a path with no Schema is there',
      Opt.isNone(Path.make<Env, number>(['row', 's'])),
      /whether "row\.s" holds no value: its path carries no Schema/,
    ],
  ])('declines %s by name', (_, expr, why) => {
    const found = where(expr)
    expect(Result.isFailure(found)).toBe(true)
    if (Result.isFailure(found)) expect(found.failure.message).toMatch(why)
  })

  it('declines a step that reads such a key', () => {
    const step = Transition.make({
      state: Rows,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.p_a, Opt.getOrElse(state.p['a']!, 0))],
    })
    const found = Sql.toUpdate('t', step, {}, { dialect })
    expect(Result.isFailure(found)).toBe(true)
    if (Result.isFailure(found)) expect(found.failure.message).toMatch(/key of an open record/)
  })

  it('reads a migration`s rows as they were and names them as they become', () => {
    const Before = Schema.Struct({ n: Schema.Int, p: Open })
    const After = Schema.Struct({ p: A })
    const select = (value: 'field' | 'key') =>
      Sql.migrationSelect(
        't',
        Migration.make({
          from: Before,
          to: After,
          transform: ({ from }) =>
            Rec.make(After, {
              p: Rec.make(A, { a: value === 'field' ? from.n : Opt.getOrElse(from.p['a']!, 0) }),
            }),
        }),
        { dialect },
      )
    expect(Result.isSuccess(select('field'))).toBe(true)
    const found = select('key')
    expect(Result.isFailure(found)).toBe(true)
    if (Result.isFailure(found)) expect(found.failure.message).toMatch(/key of an open record/)
  })

  it('reads the declared places beside them', () => {
    for (const term of [row.p_a, row.q.a!, row.tree.v, row.s.a]) {
      expect(Result.isSuccess(Sql.toValue(term, { dialect }))).toBe(true)
    }
    expect(Result.isSuccess(Sql.toValue(state.q.a!, { dialect, rowPrefix: Path.root() }))).toBe(
      true,
    )
  })
})

it('selects no row that evaluation rejects', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE t (p, p_a, q_a, q_a_b)')
  db.exec(`INSERT INTO t VALUES ('{"a":1}', 99, 1, 2)`)
  const Beside = Schema.Struct({ p: Open, p_a: Schema.Int, q: A, q_a: A })
  const { row } = Path.forEnv({ row: Beside })
  const held = { p: { a: 1 }, p_a: 99, q: { a: 1 }, q_a: { a: 2 } }
  for (const term of [Eq.is(row.p['a']!, 99), Eq.is(row.p_a, 99), Eq.is(row.p_a, 98)]) {
    const found = Sql.toWhere(term, { dialect: 'sqlite' })
    if (Result.isFailure(found)) continue
    const { text, params } = found.success
    const { c } = Option.getOrThrow(
      Option.fromUndefinedOr(
        db.prepare(`SELECT count(*) AS c FROM t WHERE ${text}`).get(...params),
      ),
    )
    expect(c === 1).toBe(Expr.evaluate(term, { row: held }))
  }
  db.close()
})
