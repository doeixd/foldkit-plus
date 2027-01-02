/**
 * Regressions for H1–H5 of the sixth SQL and Drizzle soundness pass
 * (`docs/design/metakit/probes/soundness-sql6-2026-12-11.md`), each against its
 * reference (`Expr.evalResult` or `Transition.step`) on SQLite (`node:sqlite`)
 * and Postgres (`@electric-sql/pglite`), through `@doeixd/metakit/sql` and
 * `@doeixd/metakit-drizzle`.
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql6.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { integer as pgInt, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer as sqInt, sqliteTable, text as sqText } from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Opt, Path, Transition } from '@doeixd/metakit'
import { Facts, wrap } from '@doeixd/metakit/build'
import * as Drizzle from '../src/index.js'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { eachGuardFold } from '../../metakit/src/machineEachFold.js'

type Dialect = 'sqlite' | 'postgres'
const dialects: ReadonlyArray<Dialect> = ['sqlite', 'postgres']

let pg: PGlite

beforeAll(async () => {
  pg = await PGlite.create()
}, 60_000)

afterAll(async () => {
  await pg?.close()
})

/** One fresh database per dialect, and a query over it that returns rows. */
const database = (dialect: Dialect) => {
  const lite = dialect === 'sqlite' ? new DatabaseSync(':memory:') : undefined
  const query = async (
    text: string,
    params: ReadonlyArray<unknown> = [],
  ): Promise<ReadonlyArray<Record<string, unknown>>> =>
    lite === undefined
      ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
      : (lite.prepare(text).all(...(params as Array<never>)) as Array<Record<string, unknown>>)
  return { lite, query }
}

const ids = (rows: ReadonlyArray<Record<string, unknown>>) => rows.map(row => Number(row['id']))

describe('H1: a field whose Schema admits null is never a nullable struct presence column', () => {
  const Row = Schema.Struct({
    id: Schema.Int,
    obj: Schema.NullOr(Schema.Struct({ a: Schema.Unknown, n: Schema.Int })),
  })
  const value = { id: 1, obj: { a: null, n: 1 } }
  const isNone = Opt.isNone(Path.forEnv({ row: Row }).row.obj)
  const setN = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.obj.n, 2)],
  })

  for (const dialect of dialects) {
    it(`agrees with evaluation and the step on ${dialect}`, async () => {
      const name = `r6_h1_${dialect}`
      const { lite, query } = database(dialect)
      await query(`DROP TABLE IF EXISTS "${name}"`)
      await query(`CREATE TABLE "${name}" (id integer, obj_a text, obj_n integer)`)
      await query(`INSERT INTO "${name}" VALUES (1, NULL, 1)`)
      expect(Result.getOrThrow(Expr.evalResult(isNone, { row: value }))).toBe(false)

      const where = Result.getOrThrow(Sql.toWhere(isNone, { dialect }))
      expect(
        ids(await query(`SELECT id FROM "${name}" WHERE ${where.text}`, where.params)),
      ).toEqual([])
      const columns = { id: 'id', obj_a: 'obj_a', obj_n: 'obj_n' } as const
      const orm =
        lite === undefined
          ? (() => {
              const t = pgTable(name, {
                id: pgInt(columns.id),
                obj_a: pgText(columns.obj_a),
                obj_n: pgInt(columns.obj_n),
              })
              return { t, rows: () => drizzlePg({ client: pg }).select({ id: t.id }).from(t) }
            })()
          : (() => {
              const t = sqliteTable(name, {
                id: sqInt(columns.id),
                obj_a: sqText(columns.obj_a),
                obj_n: sqInt(columns.obj_n),
              })
              return { t, rows: () => drizzleSqlite({ client: lite }).select({ id: t.id }).from(t) }
            })()
      const drizzleWhere = Result.getOrThrow(Drizzle.toWhere(isNone, orm.t, { dialect }))
      expect((await orm.rows().where(drizzleWhere)).map(row => row.id)).toEqual([])

      const stepped = Result.getOrThrow(Transition.step(setN, value, {}))
      const update = Result.getOrThrow(Sql.toUpdate(name, setN, {}, { dialect }))
      await query(update.text, update.params)
      const [stored] = await query(`SELECT obj_n FROM "${name}"`)
      expect(Number(stored!['obj_n'])).toBe(stepped.state.obj?.n)
      lite?.close()
    })
  }

  it('refuses where no field under the struct provably holds a value', () => {
    const Bare = Schema.Struct({
      obj: Schema.NullOr(Schema.Struct({ a: Schema.Unknown, b: Schema.Any })),
    })
    expect(Result.isFailure(Sql.toWhere(Opt.isNone(Path.forEnv({ row: Bare }).row.obj)))).toBe(true)
  })

  it('a declaration can admit only values and still encode one as SQL NULL', () => {
    const Declared = Schema.Struct({ obj: Schema.NullOr(Schema.Struct({ date: Schema.Date })) })
    const absent = Opt.isNone(Path.forEnv({ row: Declared }).row.obj)
    for (const dialect of dialects)
      expect(Result.isFailure(Sql.toWhere(absent, { dialect }))).toBe(true)
  })
})

describe('H2: SQL refuses a write under a union whose tags the database stores as one', () => {
  const Collapsing = Schema.Union([
    Schema.Struct({ _tag: Schema.Literal('\ud800'), k: Schema.Int }),
    Schema.Struct({ _tag: Schema.Literal('\udc00'), j: Schema.Int }),
  ])
  const Distinct = Schema.Union([
    Schema.Struct({ _tag: Schema.Literal('\ud800'), k: Schema.Int }),
    Schema.Struct({ _tag: Schema.Literal('x'), j: Schema.Int }),
  ])
  const Row = Schema.Struct({ p: Collapsing })
  type P = (typeof Row.Type)['p']
  const collapsing = [
    [
      'a tag write',
      Transition.make({
        state: Row,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(Path.compose(state.p, Path.make<P, string>(['_tag'])), '\ud800'),
        ],
      }),
    ],
    [
      'a field write',
      Transition.make({
        state: Row,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(Path.compose(state.p, Path.make<P, number>(['k'])), 5),
        ],
      }),
    ],
  ] as const
  const DistinctRow = Schema.Struct({ p: Distinct })
  const distinctTagWrite = Transition.make({
    state: DistinctRow,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(
        Path.compose(state.p, Path.make<(typeof DistinctRow.Type)['p'], string>(['_tag'])),
        '\ud800',
      ),
    ],
  })

  for (const dialect of dialects) {
    it(`refuses both writes on ${dialect}, where the step tells the tags apart`, () => {
      const t =
        dialect === 'sqlite'
          ? sqliteTable('r6_h2', { p__tag: sqText('p__tag'), p_k: sqInt('p_k'), p_j: sqInt('p_j') })
          : pgTable('r6_h2', { p__tag: pgText('p__tag'), p_k: pgInt('p_k'), p_j: pgInt('p_j') })
      for (const [label, tr] of collapsing) {
        expect(
          Result.isFailure(Transition.step(tr, { p: { _tag: '\udc00', j: 0 } }, {})),
          `step ${label}`,
        ).toBe(true)
        const sql = Sql.toUpdate('r6_h2', tr, {}, { dialect })
        expect(Result.isFailure(sql), `Sql.toUpdate ${label}`).toBe(true)
        if (Result.isFailure(sql)) expect(sql.failure.message).toMatch(/stores as one/)
        expect(
          Result.isFailure(Drizzle.toUpdate(tr, {}, t, { dialect })),
          `Drizzle.toUpdate ${label}`,
        ).toBe(true)
      }
      expect(Result.isSuccess(Sql.toUpdate('r6_h2', distinctTagWrite, {}, { dialect }))).toBe(true)
    })
  }
})

describe('H3: an owned fold in an emit is refused, as everywhere else SQL meets it', () => {
  const Row = Schema.Struct({
    items: Schema.Array(Schema.Struct({ id: Schema.Int })),
    n: Schema.Int,
  })
  const value = { items: [{ id: 1 }, { id: 1 }], n: 0 }
  /** `Arr.any` with `Machine.each`'s guard fold, which refuses a repeated key. */
  const owned = <Env>(items: Expr.Expr<Env, ReadonlyArray<{ readonly id: number }>>) => {
    const node = Path.nodeOf(
      Arr.any(items, item => Expr.when(Eq.is(item.id, 1), { then: true, else: false })),
    )
    return wrap<Env, boolean>(
      Node.$is('Rows')(node) ? Node.Rows({ ...node, fold: eachGuardFold('id') }) : node,
    )
  }
  const inFields = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 1)],
    emits: ({ state }) => [Transition.emit('Seen', { x: owned(state.items) })],
  })
  const inWhen = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 1)],
    emits: ({ state }) => [Transition.emit('Seen', { x: true }, { when: owned(state.items) })],
  })

  it('counts an owned any as a term that may refuse, and the kernel any over the same list not', () => {
    const items = Path.forEnv({ state: Row }).state.items
    const kernel = Arr.any(items, item => Expr.when(Eq.is(item.id, 1), { then: true, else: false }))
    expect(Facts.cannotRefuse(Path.nodeOf(kernel))).toBe(true)
    expect(Facts.cannotRefuse(Path.nodeOf(owned(items)))).toBe(false)
  })

  for (const dialect of dialects) {
    it(`refuses the update on ${dialect}, where the step refuses a repeated key`, () => {
      const t =
        dialect === 'sqlite'
          ? sqliteTable('r6_h3', { items: sqText('items'), n: sqInt('n') })
          : pgTable('r6_h3', { items: pgText('items'), n: pgInt('n') })
      for (const [label, tr] of [
        ['fields', inFields],
        ['when', inWhen],
      ] as const) {
        expect(Result.isFailure(Transition.step(tr, value, {})), `step ${label}`).toBe(true)
        const sql = Sql.toUpdate('r6_h3', tr, {}, { dialect })
        expect(Result.isFailure(sql), `Sql.toUpdate ${label}`).toBe(true)
        if (Result.isFailure(sql)) expect(sql.failure.message).toMatch(/Machine\.each/)
        expect(
          Result.isFailure(Drizzle.toUpdate(tr, {}, t, { dialect })),
          `Drizzle.toUpdate ${label}`,
        ).toBe(true)
      }
    })
  }
})

describe('H4: a self-relation over a table named like the generated alias', () => {
  const Row = Schema.Struct({ id: Schema.Int, parent: Schema.Int })
  const Children = Relation.make('children', Row)
  const childless = Eq.is(Relation.count(Path.forEnv({ row: Row }).row, Children), 0)

  for (const dialect of dialects) {
    it(`selects what evaluation does on ${dialect}`, async () => {
      const { lite, query } = database(dialect)
      await query('DROP TABLE IF EXISTS "__rel_0"')
      await query('CREATE TABLE "__rel_0" (id integer, parent integer)')
      await query('INSERT INTO "__rel_0" VALUES (1, 0), (2, 1)')
      const expected = [
        { id: 1, parent: 0, kids: [{ id: 2, parent: 1 }] },
        { id: 2, parent: 1, kids: [] },
      ]
        .filter(({ kids, ...row }) =>
          Result.getOrThrow(
            Expr.evalResult(childless, { row: Relation.withRows(row, Children, kids) }),
          ),
        )
        .map(row => row.id)
      expect(expected).toEqual([2])

      const where = Result.getOrThrow(
        Sql.toWhere(childless, {
          dialect,
          table: '__rel_0',
          relations: [[Children, { table: '__rel_0', foreignKey: 'parent' }]],
        }),
      )
      expect(
        ids(await query(`SELECT id FROM "__rel_0" WHERE ${where.text}`, where.params)),
      ).toEqual(expected)

      if (lite === undefined) {
        const t = pgTable('__rel_0', { id: pgInt('id'), parent: pgInt('parent') })
        const w = Result.getOrThrow(
          Drizzle.toWhere(childless, t, {
            dialect,
            relations: [[Children, { table: t, foreignKey: t.parent }]],
          }),
        )
        const rows = await drizzlePg({ client: pg }).select({ id: t.id }).from(t).where(w)
        expect(rows.map(row => row.id)).toEqual(expected)
      } else {
        const t = sqliteTable('__rel_0', { id: sqInt('id'), parent: sqInt('parent') })
        const w = Result.getOrThrow(
          Drizzle.toWhere(childless, t, {
            dialect,
            relations: [[Children, { table: t, foreignKey: t.parent }]],
          }),
        )
        const rows = await drizzleSqlite({ client: lite }).select({ id: t.id }).from(t).where(w)
        expect(rows.map(row => row.id)).toEqual(expected)
        lite.close()
      }
    })
  }
})

describe('H5: a CHECK holds a literal set, or names it in omitted', () => {
  let seq = 0
  /** Whether a table holding `check` over the one column `v` stores `value`. */
  const stores = async (
    dialect: Dialect,
    check: string,
    value: string | number | null,
    pgType: 'integer' | 'text',
  ): Promise<boolean> => {
    const name = `r6_h5_${++seq}`
    const { lite, query } = database(dialect)
    try {
      await query(`CREATE TABLE "${name}" ("v" ${dialect === 'sqlite' ? '' : pgType}, ${check})`)
      await query(`INSERT INTO "${name}" ("v") VALUES (${dialect === 'sqlite' ? '?' : '$1'})`, [
        value,
      ])
      return true
    } catch {
      return false
    } finally {
      lite?.close()
    }
  }
  const cases: ReadonlyArray<
    readonly [
      label: string,
      v: Schema.Top,
      pgType: 'integer' | 'text',
      accepted: ReadonlyArray<string | number | null>,
      refused: ReadonlyArray<string | number | null>,
    ]
  > = [
    ['Literals', Schema.Literals(['a', "O'Brien"]), 'text', ['a', "O'Brien"], ['other', 'A', null]],
    ['Literal', Schema.Literal('a'), 'text', ['a'], ['b']],
    ['Enum', Schema.Enum({ A: 'a', B: 'b' }), 'text', ['a', 'b'], ['A', 'c']],
    ['numeric Literals', Schema.Literals([1, 2]), 'integer', [1, 2], [3]],
    ['NullOr(Literals)', Schema.NullOr(Schema.Literals(['a', 'b'])), 'text', ['a', null], ['c']],
  ]

  for (const dialect of dialects) {
    for (const [label, v, pgType, accepted, refused] of cases) {
      it(`toCheckPartial and toCheck write ${label} on ${dialect}`, async () => {
        const schema = Schema.Struct({ v })
        const exact = Result.getOrThrow(Sql.toCheckPartial(schema, { dialect }))
        expect(exact.omitted).toEqual([])
        expect(Result.getOrThrow(Sql.toCheck(schema, { dialect }))).toBe(exact.sql)
        for (const value of accepted) {
          expect(await stores(dialect, exact.sql, value, pgType), String(value)).toBe(true)
        }
        for (const value of refused) {
          expect(await stores(dialect, exact.sql, value, pgType), String(value)).toBe(false)
        }
      })
    }

    it(`names a literal it cannot write in omitted on ${dialect}`, () => {
      const mixed = Schema.Struct({ v: Schema.Union([Schema.Literal('a'), Schema.Number]) })
      const exact = Result.getOrThrow(Sql.toCheckPartial(mixed, { dialect }))
      expect(exact.omitted.map(each => each.at)).toEqual([['v']])
      const subsumed = Schema.Struct({ v: Schema.Union([Schema.Literal('a'), Schema.String]) })
      expect(Result.getOrThrow(Sql.toCheckPartial(subsumed, { dialect })).omitted).toEqual([])
    })
  }

  it('Drizzle.toCheck writes the literal set', () => {
    const t = sqliteTable('r6_h5', { v: sqText('v') })
    const built = Result.getOrThrow(
      Drizzle.toCheck(Schema.Struct({ v: Schema.Literals(['a', 'b']) }), t, { dialect: 'sqlite' }),
    )
    const rendered = built.toQuery({
      escapeName: name => `"${name}"`,
      escapeParam: () => {
        throw new Error('a CHECK takes no parameter')
      },
      escapeString: value => `'${value.replaceAll("'", "''")}'`,
    })
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE "r6_h5" ("v", CHECK (${rendered.sql}))`)
    const insert = db.prepare('INSERT INTO "r6_h5" ("v") VALUES (?)')
    expect(() => insert.run('a')).not.toThrow()
    expect(() => insert.run('other')).toThrow()
    db.close()
  })
})
