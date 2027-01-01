/**
 * Soundness regressions and seeded class-wide tests for H1–H8 of the fourth SQL
 * and Drizzle soundness pass (2026-12-06). Each High is tested against its
 * reference (`Expr.evalResult`, `Expr.holds`, `Schema.is`, or `Transition.step`)
 * on SQLite (`node:sqlite`) and Postgres (`@electric-sql/pglite`), through both
 * `@doeixd/metakit/sql` and `@doeixd/metakit-drizzle`, followed by seeded
 * position-matrix tests per emitter class.
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql4.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import {
  bigint as pgBigint,
  boolean as pgBool,
  doublePrecision as pgDouble,
  integer as pgInt,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import {
  integer as sqInt,
  real as sqReal,
  sqliteTable,
  text as sqText,
} from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Ord, Path, Str, Transition } from '@doeixd/metakit'
import * as Domain from '@doeixd/metakit/domain'
import * as Drizzle from '../src/index.js'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const MAX_SAFE = Number.MAX_SAFE_INTEGER

let pg: PGlite
let lite: DatabaseSync

beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
}, 60_000)

afterAll(async () => {
  await pg?.close()
  lite?.close()
})

const runSqliteParams = (params: ReadonlyArray<Sql.SqlParam<'sqlite'>>): Array<SQLInputValue> => [
  ...params,
]

describe('H1: covered Relation.any and Relation.every keep refusal guards in body subqueries', () => {
  const Parent = Schema.Struct({ id: Schema.String, flag: Schema.Boolean })
  const Child = Schema.Struct({
    id: Schema.String,
    pid: Schema.String,
    n: Schema.NullOr(Schema.Int),
  })
  const rel = Relation.define({
    name: 'r4_h1',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  type ParentRow = typeof Parent.Type
  type ChildRow = typeof Child.Type
  const P = Path.forEnv({ row: Parent }).row

  const pgP = pgTable('r4_h1_p', {
    id: pgText('id').primaryKey(),
    flag: pgBool('flag').notNull(),
  })
  const pgC = pgTable('r4_h1_c', {
    id: pgText('id').primaryKey(),
    pid: pgText('pid').notNull(),
    n: pgBigint('n', { mode: 'number' }),
  })

  const parentRows: ReadonlyArray<{
    readonly parent: ParentRow
    readonly children: ReadonlyArray<ChildRow>
  }> = [
    // p1: c1 refuses n*n, c2 settles `any` to true and `every (< 10)` to false
    {
      parent: { id: 'p1', flag: false },
      children: [
        { id: 'c1', pid: 'p1', n: MAX_SAFE },
        { id: 'c2', pid: 'p1', n: 5 },
      ],
    },
    // p2: c3 refuses n*n, c4 does NOT settle `any (> 0)` (0*0 = 0) and does NOT settle `every (< 10)` (1*1 = 1)
    {
      parent: { id: 'p2', flag: true },
      children: [
        { id: 'c3', pid: 'p2', n: MAX_SAFE },
        { id: 'c4', pid: 'p2', n: 0 },
      ],
    },
    // p3: all safe children
    {
      parent: { id: 'p3', flag: false },
      children: [{ id: 'c5', pid: 'p3', n: 2 }],
    },
    // p4: null child + refusing child
    {
      parent: { id: 'p4', flag: true },
      children: [
        { id: 'c6', pid: 'p4', n: MAX_SAFE },
        { id: 'c7', pid: 'p4', n: null },
      ],
    },
  ]

  const envOf = (entry: (typeof parentRows)[number]) => ({
    row: Relation.withRows(entry.parent, rel, entry.children),
  })

  it('matches Expr.evalResult across covered any/every in Eq.is, Opt.isNone, Bool.or, Bool.and, and If on Postgres', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "r4_h1_c";
      DROP TABLE IF EXISTS "r4_h1_p";
      CREATE TABLE "r4_h1_p" ("id" TEXT PRIMARY KEY, "flag" BOOLEAN NOT NULL);
      CREATE TABLE "r4_h1_c" ("id" TEXT PRIMARY KEY, "pid" TEXT NOT NULL, "n" BIGINT);
      INSERT INTO "r4_h1_p" VALUES ('p1', false), ('p2', true), ('p3', false), ('p4', true);
      INSERT INTO "r4_h1_c" VALUES
        ('c1', 'p1', 9007199254740991), ('c2', 'p1', 5),
        ('c3', 'p2', 9007199254740991), ('c4', 'p2', 0),
        ('c5', 'p3', 2),
        ('c6', 'p4', 9007199254740991), ('c7', 'p4', NULL);
    `)
    const orm = drizzlePg({ client: pg })
    const anyGt0 = Relation.any(P, rel, c => Ord.gt(Num.mul(c.n, c.n), 0))
    const everyLt10 = Relation.every(P, rel, c => Ord.lt(Num.mul(c.n, c.n), 10))
    const anyIsNone = Relation.any(P, rel, c => Opt.isNone(Num.mul(c.n, c.n)))
    const everyIsNone = Relation.every(P, rel, c => Opt.isNone(Num.mul(c.n, c.n)))

    const cases: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: ParentRow }, boolean | null>]
    > = [
      ['Eq.is(any, true)', Eq.is(anyGt0, true)],
      ['Eq.is(every, false)', Eq.is(everyLt10, false)],
      ['Opt.isNone(any)', Opt.isNone(anyGt0)],
      ['Bool.or(flag, any)', Bool.or(P.flag, anyGt0)],
      ['Bool.and(every, flag)', Bool.and(everyLt10, P.flag)],
      ['Bool.not(Bool.and(every, true))', Bool.not(Bool.and(everyLt10, true))],
      ['Eq.is(any(isNone), true)', Eq.is(anyIsNone, true)],
      ['Eq.is(every(isNone), false)', Eq.is(everyIsNone, false)],
      ['If(any, true, false)', Expr.when(anyGt0, { then: true, else: false })],
    ]

    for (const [label, expr] of cases) {
      const expectedWhere = parentRows.filter(e => Expr.holds(expr, envOf(e))).map(e => e.parent.id)
      const w = Result.getOrThrow(
        Sql.toWhere(expr, {
          dialect: 'postgres',
          table: 'r4_h1_p',
          relations: [[rel, { table: 'r4_h1_c', foreignKey: 'pid' }]],
        }),
      )
      const sqlIds = (
        await pg.query<{ id: string }>(`SELECT "id" FROM "r4_h1_p" WHERE ${w.text} ORDER BY "id"`, [
          ...w.params,
        ])
      ).rows.map(r => r.id)
      expect(sqlIds, `Sql.toWhere ${label}`).toEqual(expectedWhere)

      const dw = Result.getOrThrow(
        Drizzle.toWhere(expr, pgP, {
          dialect: 'postgres',
          relations: [[rel, { table: pgC, foreignKey: pgC.pid }]],
        }),
      )
      const drIds = (await orm.select({ id: pgP.id }).from(pgP).where(dw)).map(r => r.id).sort()
      expect(drIds, `Drizzle.toWhere ${label}`).toEqual(expectedWhere)

      const v = Result.getOrThrow(
        Sql.toValue(expr, {
          dialect: 'postgres',
          table: 'r4_h1_p',
          relations: [[rel, { table: 'r4_h1_c', foreignKey: 'pid' }]],
        }),
      )
      const valRows = (
        await pg.query<{ id: string; v: boolean | null }>(
          `SELECT "id", ${v.text} AS "v" FROM "r4_h1_p" ORDER BY "id"`,
          [...v.params],
        )
      ).rows
      for (let i = 0; i < parentRows.length; i++) {
        const ref = Expr.evalResult(expr, envOf(parentRows[i]!))
        const got = valRows[i]!.v
        if (Result.isFailure(ref)) expect(got, `Sql.toValue ${label} ${valRows[i]!.id}`).toBeNull()
        else expect(got, `Sql.toValue ${label} ${valRows[i]!.id}`).toBe(ref.success)
      }
    }
  })
})

describe('H2: markUntyped casts column-free bodies even when refusal checks or Match branches read columns', () => {
  const Row = Schema.Struct({ id: Schema.String, t: Domain.Text.schema, i: Schema.Int })
  type RowType = typeof Row.Type
  const P = Path.forEnv({ row: Row }).row
  const pgT = pgTable('r4_h2', {
    id: pgText('id').primaryKey(),
    t: pgText('t').notNull(),
    i: pgInt('i').notNull(),
  })
  const rows: ReadonlyArray<RowType> = [
    { id: 'r1', t: 'Alpha', i: 1 },
    { id: 'r2', t: 'Beta', i: MAX_SAFE },
  ]

  it('types Postgres parameters in column-free absorb bodies and literal-subject Match expressions', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "r4_h2";
      CREATE TABLE "r4_h2" ("id" TEXT PRIMARY KEY, "t" TEXT NOT NULL, "i" BIGINT NOT NULL);
      INSERT INTO "r4_h2" VALUES ('r1', 'Alpha', 1), ('r2', 'Beta', 9007199254740991);
    `)
    const orm = drizzlePg({ client: pg })
    const matchNull = Expr.fromNode<{ readonly row: RowType }, string | null>(
      Node.Match({
        on: Path.nodeOf(P.t),
        cases: [['Alpha', Node.Lit({ value: null })]],
        otherwise: Option.none(),
      }),
    )
    const ifNull = Expr.fromNode<{ readonly row: RowType }, string | null>(
      Node.If({
        cond: Path.nodeOf(Ord.gt(Num.add(P.i, 1), 0)),
        then: Node.Lit({ value: null }),
        otherwise: Node.Lit({ value: null }),
      }),
    )
    const matchLitOnColArm = Expr.fromNode<{ readonly row: RowType }, number | null>(
      Node.Match({
        on: Node.Lit({ value: 'Alpha' }),
        cases: [['Alpha', Path.nodeOf(P.i)]],
        otherwise: Option.none(),
      }),
    )
    const matchLitUnmatched = Expr.fromNode<{ readonly row: RowType }, number | null>(
      Node.Match({
        on: Node.Lit({ value: 'Gamma' }),
        cases: [['Alpha', Path.nodeOf(P.i)]],
        otherwise: Option.none(),
      }),
    )

    const matchLitRefusingArm = Expr.fromNode<{ readonly row: RowType }, number | null>(
      Node.Match({
        on: Node.Lit({ value: 'Gamma' }),
        cases: [['Alpha', Path.nodeOf(Num.add(P.i, 1))]],
        otherwise: Option.none(),
      }),
    )

    const boolCases: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: RowType }, boolean | null>]
    > = [
      ['Eq.is(lit, Match->null)', Eq.is(Expr.lit<string>('hello'), matchNull)],
      ['Eq.is(lit, If->null)', Eq.is(Expr.lit<string>('hello'), ifNull)],
      ['Eq.inSet(Match->null, [a,b])', Eq.inSet(matchNull, ['a', 'b'])],
      ['Opt.isNone(coalesce(Match->null, fallback))', Opt.isNone(Opt.getOrElse(matchNull, 'fb'))],
      ['Eq.is(Match(lit, col), 1)', Eq.is(matchLitOnColArm, 1)],
      ['Eq.is(Match(lit unmatched, col), 1)', Eq.is(matchLitUnmatched, 1)],
      ['Eq.is(Match(lit unmatched, refusing arm), 1)', Eq.is(matchLitRefusingArm, 1)],
    ]

    for (const [label, expr] of boolCases) {
      const expectedWhere = rows.filter(r => Expr.holds(expr, { row: r })).map(r => r.id)
      const w = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'postgres' }))
      const sqlIds = (
        await pg.query<{ id: string }>(`SELECT "id" FROM "r4_h2" WHERE ${w.text} ORDER BY "id"`, [
          ...w.params,
        ])
      ).rows.map(r => r.id)
      expect(sqlIds, `Sql.toWhere ${label}`).toEqual(expectedWhere)

      const dw = Result.getOrThrow(Drizzle.toWhere(expr, pgT, { dialect: 'postgres' }))
      const drIds = (await orm.select({ id: pgT.id }).from(pgT).where(dw)).map(r => r.id).sort()
      expect(drIds, `Drizzle.toWhere ${label}`).toEqual(expectedWhere)

      const v = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      const valRows = (
        await pg.query<{ id: string; v: boolean | null }>(
          `SELECT "id", ${v.text} AS "v" FROM "r4_h2" ORDER BY "id"`,
          [...v.params],
        )
      ).rows
      for (let i = 0; i < rows.length; i++) {
        const ref = Expr.evalResult(expr, { row: rows[i]! })
        if (Result.isFailure(ref)) expect(valRows[i]!.v, `Sql.toValue ${label}`).toBeNull()
        else expect(valRows[i]!.v, `Sql.toValue ${label}`).toBe(ref.success)
      }
    }

    // Also test Opt.getOrElse(matchNull, 'fallback') directly in Sql.toValue
    const coal = Opt.getOrElse(matchNull, 'fallback')
    const cv = Result.getOrThrow(Sql.toValue(coal, { dialect: 'postgres' }))
    const cRows = (
      await pg.query<{ id: string; v: string | null }>(
        `SELECT "id", ${cv.text} AS "v" FROM "r4_h2" ORDER BY "id"`,
        [...cv.params],
      )
    ).rows
    expect(cRows).toEqual([
      { id: 'r1', v: 'fallback' },
      { id: 'r2', v: null },
    ])
  })
})

describe('H3: Postgres -0 normalization covers updates, whole-struct writes, related min/max, and refuses untyped paths', () => {
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), f: Schema.Finite })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), s: Domain.Text.schema })
  const State = Schema.Struct({
    id: Schema.String,
    f: Schema.Finite,
    g: Schema.Finite,
    phase: Schema.Union([VarA, VarB]),
  })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, v: Schema.Finite })
  const rel = Relation.define({
    name: 'r4_h3',
    parent: State,
    child: Child,
    foreignKey: c => c.pid,
  })
  type StateType = typeof State.Type
  const P = Path.forEnv({ row: State }).row

  const pgT = pgTable('r4_h3', {
    id: pgText('id').primaryKey(),
    f: pgDouble('f').notNull(),
    g: pgDouble('g').notNull(),
    phase__tag: pgText('phase__tag').notNull(),
    phase_f: pgDouble('phase_f'),
    phase_s: pgText('phase_s'),
  })

  const reset = async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "r4_h3_c";
      DROP TABLE IF EXISTS "r4_h3";
      CREATE TABLE "r4_h3" (
        "id" TEXT PRIMARY KEY,
        "f" DOUBLE PRECISION NOT NULL,
        "g" DOUBLE PRECISION NOT NULL,
        "phase__tag" TEXT NOT NULL,
        "phase_f" DOUBLE PRECISION,
        "phase_s" TEXT
      );
      CREATE TABLE "r4_h3_c" ("id" TEXT PRIMARY KEY, "pid" TEXT NOT NULL, "v" DOUBLE PRECISION NOT NULL);
      INSERT INTO "r4_h3" VALUES ('r1', '-0.0'::float8, 1.0, 'A', '-0.0'::float8, NULL);
      INSERT INTO "r4_h3_c" VALUES ('c1', 'r1', '-0.0'::float8);
    `)
  }

  it('normalizes -0 to +0 in Sql.toUpdate and Drizzle.toUpdate for direct, compound, variant, and whole-struct writes', async () => {
    const orm = drizzlePg({ client: pg })
    const start: StateType = { id: 'r1', f: -0, g: 1, phase: { _tag: 'A', f: -0 } }

    const copyF = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.g, state.f)],
    })
    const minF = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.g, Num.min(state.f, 1))],
    })
    const copyVariantF = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => {
        const pf = Path.compose(state.phase, Path.make<StateType['phase'], number>(['f']))
        return [Transition.set(state.g, pf)]
      },
    })
    const replacePhase = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.replace(state.phase, VarA, { f: state.f })],
    })

    for (const [label, tr, col] of [
      ['copy state.f', copyF, 'g'],
      ['Num.min(state.f, 1)', minF, 'g'],
      ['copy union-variant phase.f', copyVariantF, 'g'],
      ['replace(state.phase, VarA, { f: state.f })', replacePhase, 'phase_f'],
    ] as const) {
      const stepped = Result.getOrThrow(Transition.step(tr, start, {})).state
      const expectedVal =
        col === 'g' ? stepped.g : stepped.phase._tag === 'A' ? stepped.phase.f : null
      expect(Object.is(expectedVal, 0), `step ${label}`).toBe(true)

      await reset()
      const u = Result.getOrThrow(Sql.toUpdate('r4_h3', tr, {}, { dialect: 'postgres' }))
      await pg.query(u.text, [...u.params])
      const sqlVal = (
        await pg.query<Record<string, number>>(`SELECT "${col}" FROM "r4_h3" WHERE "id" = 'r1'`)
      ).rows[0]![col]!
      expect(Object.is(sqlVal, 0), `Sql.toUpdate ${label} must write +0, not -0`).toBe(true)

      await reset()
      const du = Result.getOrThrow(Drizzle.toUpdate(tr, {}, pgT, { dialect: 'postgres' }))
      await orm.update(pgT).set(du.set).where(du.where)
      const drVal = (
        await pg.query<Record<string, number>>(`SELECT "${col}" FROM "r4_h3" WHERE "id" = 'r1'`)
      ).rows[0]![col]!
      expect(Object.is(drVal, 0), `Drizzle.toUpdate ${label} must write +0, not -0`).toBe(true)
    }
  })

  it('refuses untyped/unknown-kind paths in Postgres Sql.toValue and normalizes typed union-variant float paths and related min/max', async () => {
    await reset()
    // Untyped union-variant path (ast: Option.none()) -> refused on Postgres Sql.toValue
    const phaseFUntyped = Path.compose(P.phase, Path.make<StateType['phase'], number | null>(['f']))
    const untypedRes = Sql.toValue(phaseFUntyped, { dialect: 'postgres' })
    expect(Result.isFailure(untypedRes)).toBe(true)
    if (Result.isFailure(untypedRes)) expect(untypedRes.failure._tag).toBe('LowerUnsupportedError')

    // Untyped Path.of -> refused on Postgres Sql.toValue
    const bareUntyped = Path.of<{ readonly row: { readonly f: number } }>().row.f
    expect(Result.isFailure(Sql.toValue(bareUntyped, { dialect: 'postgres' }))).toBe(true)

    // Typed union-variant path -> lowers and normalizes -0 to +0
    const phaseFTyped = Path.compose(
      P.phase,
      Path.make<StateType['phase'], number | null>(['f'], Option.some(Schema.Finite.ast)),
    )
    const typedFrag = Result.getOrThrow(Sql.toValue(phaseFTyped, { dialect: 'postgres' }))
    const gotTyped = (await pg.query<{ v: number }>(`SELECT ${typedFrag.text} AS "v" FROM "r4_h3"`))
      .rows[0]!.v
    expect(Object.is(gotTyped, 0)).toBe(true)

    // relatedSubquery min/max normalizes -0 at the subquery level directly
    const minSub = Result.getOrThrow(
      Sql.relatedSubquery(
        'min',
        {
          dialect: 'postgres',
          from: '"r4_h3_c"',
          matches: '"r4_h3_c"."pid" = "r4_h3"."id"',
          where: Option.none(),
          value: Option.some('"r4_h3_c"."v"'),
        },
        s => s,
        xs => xs.join(''),
      ),
    )
    const gotMin = (await pg.query<{ v: number }>(`SELECT ${minSub} AS "v" FROM "r4_h3"`)).rows[0]!
      .v
    expect(Object.is(gotMin, 0), `relatedSubquery min must normalize -0: ${minSub}`).toBe(true)

    const relMin = Relation.min(P, rel, c => c.v)
    const relMinFrag = Result.getOrThrow(
      Sql.toValue(relMin, {
        dialect: 'postgres',
        table: 'r4_h3',
        relations: [[rel, { table: 'r4_h3_c', foreignKey: 'pid' }]],
      }),
    )
    const gotRelMin = (
      await pg.query<{ v: number }>(`SELECT ${relMinFrag.text} AS "v" FROM "r4_h3"`)
    ).rows[0]!.v
    expect(Object.is(gotRelMin, 0)).toBe(true)
  })
})

describe('H4: every boolean predicate position enforces checkArgDomain(..., "boolean")', () => {
  const Parent = Schema.Struct({ id: Schema.String, n: Schema.Int, big: Schema.Int })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, n: Schema.Int })
  const rel = Relation.define({
    name: 'r4_h4',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  type ParentType = typeof Parent.Type
  const P = Path.forEnv({ row: Parent }).row
  const nonBoolRow = Expr.fromNode<{ readonly row: ParentType }, boolean>(Path.nodeOf(P.n))

  const sqP = sqliteTable('r4_h4_p', {
    id: sqText('id').primaryKey(),
    n: sqInt('n').notNull(),
    big: sqInt('big').notNull(),
  })
  const sqC = sqliteTable('r4_h4_c', {
    id: sqText('id').primaryKey(),
    pid: sqText('pid').notNull(),
    n: sqInt('n').notNull(),
  })

  it('refuses non-boolean terms in toWhere, Drizzle.toWhere, rows.where, transition.when, emit.when, and toCheck on both dialects', () => {
    const asBool = (node: Node.Node) => Expr.fromNode<unknown, boolean>(node)
    const rAny = Relation.any(P, rel, c => asBool(Path.nodeOf(c.n)))
    const rEvery = Relation.every(P, rel, c => asBool(Path.nodeOf(c.n)))
    const rCount = Relation.count(P, rel, c => asBool(Path.nodeOf(c.n)))
    const rSum = Relation.sum(
      P,
      rel,
      c => c.n,
      c => asBool(Path.nodeOf(c.n)),
    )
    const rMin = Relation.min(
      P,
      rel,
      c => c.n,
      c => asBool(Path.nodeOf(c.n)),
    )

    const tGuard = Transition.make({
      state: Parent,
      input: Schema.Struct({}),
      when: ({ state }) => asBool(Path.nodeOf(state.n)),
      apply: ({ state }) => [Transition.set(state.n, 99)],
    })
    const tEmit = Transition.make({
      state: Parent,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.n, 42)],
      emits: ({ state }) => [
        Transition.emit('E', { x: Num.add(state.big, 1) }, { when: asBool(Path.nodeOf(state.n)) }),
      ],
    })
    const tEmitSafeField = Transition.make({
      state: Parent,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.n, 42)],
      emits: ({ state }) => [
        Transition.emit('E', { x: state.n }, { when: asBool(Path.nodeOf(state.n)) }),
      ],
    })
    const BadChk = Schema.Struct({ n: Schema.Int }).pipe(Expr.refine(r => asBool(Path.nodeOf(r.n))))
    const sqChk = sqliteTable('r4_h4_chk', { n: sqInt('n').notNull() })

    for (const dialect of ['sqlite', 'postgres'] as const) {
      const sqlRelOpts = {
        dialect,
        table: 'r4_h4_p',
        relations: [[rel, { table: 'r4_h4_c', foreignKey: 'pid' }]] as const,
      }
      const drRelOpts = {
        dialect,
        relations: [[rel, { table: sqC, foreignKey: sqC.pid }]] as const,
      }

      // 1. toWhere & Drizzle.toWhere
      expect(Result.isFailure(Sql.toWhere(nonBoolRow, { dialect })), `Sql.toWhere ${dialect}`).toBe(
        true,
      )
      expect(
        Result.isFailure(Drizzle.toWhere(nonBoolRow, sqP, { dialect })),
        `Drizzle.toWhere ${dialect}`,
      ).toBe(true)

      // 2. rows.where across any / every / count / sum / min
      for (const [tag, expr] of [
        ['any', rAny],
        ['every', rEvery],
        ['count', rCount],
        ['sum', rSum],
        ['min', rMin],
      ] as const) {
        expect(
          Result.isFailure(Sql.toValue(expr, sqlRelOpts)),
          `Sql.toValue rows.${tag}.where ${dialect}`,
        ).toBe(true)
      }
      expect(
        Result.isFailure(Drizzle.toWhere(rAny, sqP, drRelOpts)),
        `Drizzle.toWhere rows.any.where ${dialect}`,
      ).toBe(true)

      // 3. transition.when
      expect(
        Result.isFailure(Sql.toUpdate('r4_h4_p', tGuard, {}, { dialect })),
        `Sql.toUpdate guard ${dialect}`,
      ).toBe(true)
      expect(
        Result.isFailure(Drizzle.toUpdate(tGuard, {}, sqP, { dialect })),
        `Drizzle.toUpdate guard ${dialect}`,
      ).toBe(true)

      // 4. emit.when (both refusing and non-refusing emit fields)
      expect(
        Result.isFailure(Sql.toUpdate('r4_h4_p', tEmit, {}, { dialect })),
        `Sql.toUpdate emit.when ${dialect}`,
      ).toBe(true)
      expect(
        Result.isFailure(Drizzle.toUpdate(tEmit, {}, sqP, { dialect })),
        `Drizzle.toUpdate emit.when ${dialect}`,
      ).toBe(true)
      expect(
        Result.isFailure(Sql.toUpdate('r4_h4_p', tEmitSafeField, {}, { dialect })),
        `Sql.toUpdate emit.when safe field ${dialect}`,
      ).toBe(true)

      // 5. toCheckPartial / toCheck / Drizzle.toCheck
      expect(
        Result.isFailure(Sql.toCheckPartial(BadChk, { dialect })),
        `Sql.toCheckPartial ${dialect}`,
      ).toBe(true)
      expect(
        Result.isFailure(Drizzle.toCheck(BadChk, sqChk, { dialect })),
        `Drizzle.toCheck ${dialect}`,
      ).toBe(true)
    }
  })
})

describe('H5: checkArgDomain refuses unknown-kind operands (untyped and union-variant paths without AST)', () => {
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), s: Schema.String, n: Schema.Int })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), flag: Schema.Boolean })
  const Row = Schema.Struct({ id: Schema.String, phase: Schema.Union([VarA, VarB]) })
  type RowType = typeof Row.Type
  const P = Path.forEnv({ row: Row }).row
  const phaseS = Path.nodeOf(
    Path.compose(P.phase, Path.make<RowType['phase'], string | null>(['s'])),
  )
  const phaseN = Path.nodeOf(
    Path.compose(P.phase, Path.make<RowType['phase'], number | null>(['n'])),
  )
  const untyped = Path.nodeOf(Path.of<{ readonly row: { readonly x: unknown } }>().row.x)

  const sqT = sqliteTable('r4_h5', {
    id: sqText('id').primaryKey(),
    phase__tag: sqText('phase__tag'),
    phase_s: sqText('phase_s'),
    phase_n: sqInt('phase_n'),
  })

  it('refuses unknown-kind operands in Ord, Arr, Str, Bool, Num, If, Match, and toWhere on both dialects', () => {
    const call = (op: Node.Op, args: ReadonlyArray<Node.Node>) =>
      Expr.fromNode<{ readonly row: RowType }, boolean | null>(Node.Call({ op, args }))
    const badPreds: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: RowType }, boolean | null>]
    > = [
      ['Ord.lte(phaseS, phaseS)', call(Ord.lteOp, [phaseS, phaseS])],
      ['Str.startsWith(phaseN, "1")', call(Str.startsWithOp, [phaseN, Node.Lit({ value: '1' })])],
      ['Bool.and(phaseN, phaseN)', call(Bool.andOp, [phaseN, phaseN])],
      ['Arr.isEmpty(phaseS)', call(Arr.isEmptyOp, [phaseS])],
      ['toWhere(phaseN)', Expr.fromNode(phaseN)],
      [
        'If(phaseN, true, false)',
        Expr.fromNode(
          Node.If({
            cond: phaseN,
            then: Node.Lit({ value: true }),
            otherwise: Node.Lit({ value: false }),
          }),
        ),
      ],
      [
        'Match(phaseN, { "1": true })',
        Expr.fromNode(
          Node.Match({
            on: phaseN,
            cases: [['1', Node.Lit({ value: true })]],
            otherwise: Option.none(),
          }),
        ),
      ],
    ]
    const badVals: ReadonlyArray<readonly [string, Expr.Expr<unknown, unknown>]> = [
      ['Arr.count(phaseS)', Expr.fromNode(Node.Call({ op: Arr.countOp, args: [phaseS] }))],
      ['Str.len(phaseN)', Expr.fromNode(Node.Call({ op: Str.lenOp, args: [phaseN] }))],
      ['Num.neg(untyped)', Expr.fromNode(Node.Call({ op: Num.negOp, args: [untyped] }))],
      [
        'Ord.lt(untyped, 1)',
        Expr.fromNode(Node.Call({ op: Ord.ltOp, args: [untyped, Node.Lit({ value: 1 })] })),
      ],
      ['Str.len(untyped)', Expr.fromNode(Node.Call({ op: Str.lenOp, args: [untyped] }))],
    ]

    for (const dialect of ['sqlite', 'postgres'] as const) {
      for (const [label, pred] of badPreds) {
        expect(
          Result.isFailure(Sql.toWhere(pred, { dialect })),
          `Sql.toWhere ${label} ${dialect}`,
        ).toBe(true)
        expect(
          Result.isFailure(Drizzle.toWhere(pred, sqT, { dialect })),
          `Drizzle.toWhere ${label} ${dialect}`,
        ).toBe(true)
      }
      for (const [label, val] of badVals) {
        expect(
          Result.isFailure(Sql.toValue(val, { dialect })),
          `Sql.toValue ${label} ${dialect}`,
        ).toBe(true)
      }
    }

    // Valid list conditionals still pass domain === 'list'
    const ListRow = Schema.Struct({
      b: Schema.Boolean,
      xs: Schema.Array(Schema.Int),
    })
    const PL = Path.forEnv({ row: ListRow }).row
    const condList = Arr.count(Expr.when(PL.b, { then: PL.xs, else: [] }))
    for (const dialect of ['sqlite', 'postgres'] as const) {
      expect(Result.isSuccess(Sql.toValue(condList, { dialect })), `condList ${dialect}`).toBe(true)
    }
  })
})

describe('H6: Schema.Enum containing NUL triggers SQLite NUL screens', () => {
  const BadEnum = Schema.Enum({ Bad: 'a\u0000b', Ok: 'ok' } as const)
  const Row = Schema.Struct({ id: Schema.String, e: BadEnum, es: Schema.Array(BadEnum) })
  const P = Path.forEnv({ row: Row }).row
  const sqT = sqliteTable('r4_h6', {
    id: sqText('id').primaryKey(),
    e: sqText('e').notNull(),
    es: sqText('es').notNull(),
  })

  it('screens NUL in Schema.Enum for Str.*, Eq.*, Match, and Arr.has on SQLite', () => {
    lite.exec(`
      DROP TABLE IF EXISTS "r4_h6";
      CREATE TABLE "r4_h6" ("id" TEXT PRIMARY KEY, "e" TEXT NOT NULL, "es" TEXT NOT NULL);
      INSERT INTO "r4_h6" VALUES
        ('r1', 'a' || char(0) || 'b', '["a\\u0000b","ok"]'),
        ('r2', 'ok', '["ok"]');
    `)
    const orm = drizzleSqlite({ client: lite })
    const rows: ReadonlyArray<typeof Row.Type> = [
      { id: 'r1', e: 'a\u0000b', es: ['a\u0000b', 'ok'] },
      { id: 'r2', e: 'ok', es: ['ok'] },
    ]
    const preds: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: typeof Row.Type }, boolean | null>]
    > = [
      ['Str.startsWith(P.e, "a")', Str.startsWith(P.e, 'a')],
      ['Eq.is(P.e, "ok")', Eq.is(P.e, 'ok')],
      ['Str.lt(P.e, "z")', Str.lt(P.e, 'z')],
      ['Arr.has(P.es, "ok")', Arr.has(P.es, 'ok')],
      ['Match(P.e, { ok: true })', Expr.matchOrElse(P.e, { ok: true }, true)],
    ]
    for (const [label, pred] of preds) {
      const expected = rows.filter(r => Expr.holds(pred, { row: r })).map(r => r.id)
      const w = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'sqlite' }))
      const got = lite
        .prepare(`SELECT "id" FROM "r4_h6" WHERE ${w.text} ORDER BY "id"`)
        .all(...runSqliteParams(w.params))
        .map(r => String(r['id']))
      expect(got, `Sql.toWhere ${label}`).toEqual(expected)

      const dw = Result.getOrThrow(Drizzle.toWhere(pred, sqT, { dialect: 'sqlite' }))
      const drGot = orm
        .select({ id: sqT.id })
        .from(sqT)
        .where(dw)
        .all()
        .map(r => r.id)
        .sort()
      expect(drGot, `Drizzle.toWhere ${label}`).toEqual(expected)
    }
  })
})

describe('H7: foreign ops and Relation.reduce check input Schemas against op.args and never skip screens on wider inputs', () => {
  const DoubleFinite = Operation.define({
    id: 'r4h7.dbl',
    args: [Schema.Finite],
    returns: Schema.Finite,
  })
  const EchoText = Operation.define({
    id: 'r4h7.echo',
    args: [Domain.Text.schema],
    returns: Domain.Text.schema,
  })
  const SumFinite = Operation.define({
    id: 'r4h7.sumF',
    args: [Schema.Finite, Schema.Finite],
    returns: Schema.Finite,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  const WideNumReturnsFinite = Operation.define({
    id: 'r4h7.wideF',
    args: [Schema.Number],
    returns: Schema.Finite,
  })
  const lower = OperationSql.lowerings(
    OperationSql.lowering(DoubleFinite, {
      postgres: x => OperationSql.piece`(${x} * 2)`,
      sqlite: x => OperationSql.piece`(${x} * 2)`,
    }),
    OperationSql.lowering(EchoText, {
      postgres: s => s,
      sqlite: s => s,
    }),
    OperationSql.lowering(SumFinite, {
      postgres: (a, b) => OperationSql.piece`(${a} + ${b})`,
      sqlite: (a, b) => OperationSql.piece`(${a} + ${b})`,
      aggregate: {
        postgres: v => OperationSql.piece`SUM(${v})`,
        sqlite: v => OperationSql.piece`SUM(${v})`,
      },
    }),
    OperationSql.lowering(WideNumReturnsFinite, {
      postgres: x => OperationSql.piece`(${x} * 2)`,
      sqlite: x => OperationSql.piece`(${x} * 2)`,
    }),
  )
  const impls = Operation.implementations(
    'r4h7',
    Operation.implement(DoubleFinite, x => x * 2),
    Operation.implement(EchoText, s => s),
    Operation.implement(SumFinite, (a, b) => a + b),
    Operation.implement(WideNumReturnsFinite, x => x * 2),
  )

  const Parent = Schema.Struct({
    id: Schema.String,
    x: Schema.Number,
    f: Schema.Finite,
    s: Schema.String,
    t: Domain.Text.schema,
  })
  const Child = Schema.Struct({
    id: Schema.String,
    pid: Schema.String,
    x: Schema.Number,
    f: Schema.Finite,
  })
  const rel = Relation.define({
    name: 'r4_h7_kids',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row

  it('refuses foreign calls and Relation.reduce when inputs are wider than op.args, and screens wide-input ops even when op.result is narrow', async () => {
    const badDbl = Bool.not(
      Ord.lt(
        DoubleFinite(Expr.fromNode<{ readonly row: typeof Parent.Type }, number>(Path.nodeOf(P.x))),
        0,
      ),
    )
    const badEcho = Str.startsWith(
      EchoText(Expr.fromNode<{ readonly row: typeof Parent.Type }, string>(Path.nodeOf(P.s))),
      'a',
    )
    const badRed = Bool.not(
      Ord.lt(
        Relation.reduce(P, rel, SumFinite, c => Expr.fromNode<unknown, number>(Path.nodeOf(c.x))),
        0,
      ),
    )

    for (const dialect of ['sqlite', 'postgres'] as const) {
      expect(
        Result.isFailure(Sql.toWhere(badDbl, { dialect, foreign: lower })),
        `DoubleFinite(Schema.Number) ${dialect}`,
      ).toBe(true)
      expect(
        Result.isFailure(Sql.toWhere(badEcho, { dialect, foreign: lower })),
        `EchoText(Schema.String) ${dialect}`,
      ).toBe(true)
      expect(
        Result.isFailure(
          Sql.toWhere(badRed, {
            dialect,
            table: 'r4_h7_p',
            relations: [[rel, { table: 'r4_h7_c', foreignKey: 'pid' }]],
            foreign: lower,
            rewritePolicy: Expr.RewritePolicy.trusted,
          }),
        ),
        `Relation.reduce(SumFinite, Schema.Number) ${dialect}`,
      ).toBe(true)
    }

    // Valid inputs within op.args still lower cleanly
    expect(
      Result.isSuccess(
        Sql.toWhere(Bool.not(Ord.lt(DoubleFinite(P.f), 0)), {
          dialect: 'postgres',
          foreign: lower,
        }),
      ),
    ).toBe(true)
    expect(
      Result.isSuccess(
        Sql.toWhere(Str.startsWith(EchoText(P.t), 'a'), { dialect: 'sqlite', foreign: lower }),
      ),
    ).toBe(true)
    expect(
      Result.isSuccess(
        Sql.toWhere(
          Bool.not(
            Ord.lt(
              Relation.reduce(P, rel, SumFinite, c => c.f),
              0,
            ),
          ),
          {
            dialect: 'postgres',
            table: 'r4_h7_p',
            relations: [[rel, { table: 'r4_h7_c', foreignKey: 'pid' }]],
            foreign: lower,
            rewritePolicy: Expr.RewritePolicy.trusted,
          },
        ),
      ),
    ).toBe(true)

    // Wide input (Schema.Number -> fits op.args = [Schema.Number]) with narrow op.result (Schema.Finite):
    // Postgres MUST still screen NaN on the result because SQL lowering can propagate NaN!
    await pg.exec(`
      DROP TABLE IF EXISTS "r4_h7_w";
      CREATE TABLE "r4_h7_w" ("id" TEXT PRIMARY KEY, "x" DOUBLE PRECISION NOT NULL);
      INSERT INTO "r4_h7_w" VALUES ('p_nan', 'NaN'::float8), ('p_ok', 5.0);
    `)
    const widePred = Bool.not(Ord.lt(WideNumReturnsFinite(P.x), 0))
    expect(
      Result.isFailure(
        Expr.evalResult(
          widePred,
          { row: { id: 'p_nan', x: Number.NaN, f: 0, s: '', t: '' } },
          { foreign: impls },
        ),
      ),
    ).toBe(true)
    const wWide = Result.getOrThrow(Sql.toWhere(widePred, { dialect: 'postgres', foreign: lower }))
    const gotWide = (
      await pg.query<{ id: string }>(
        `SELECT "id" FROM "r4_h7_w" WHERE ${wWide.text} ORDER BY "id"`,
        [...wWide.params],
      )
    ).rows.map(r => r.id)
    expect(gotWide).toEqual(['p_ok'])
  })
})

describe('H8: lowerRem validates onZero even when divisor is a non-zero literal', () => {
  const Row = Schema.Struct({ id: Schema.String, a: Schema.Int })
  const P = Path.forEnv({ row: Row }).row

  it('refuses null, invalid, and non-literal onZero for num.rem (and accepts omitted or valid literal onZero)', () => {
    const dividend = Path.nodeOf(P.a)
    const eNull = Expr.fromNode<{ readonly row: typeof Row.Type }, number | null>(
      Node.Call({
        op: Num.remOp,
        args: [dividend, Node.Lit({ value: 2 }), Node.Lit({ value: null })],
      }),
    )
    const eBogus = Expr.fromNode<{ readonly row: typeof Row.Type }, number | null>(
      Node.Call({
        op: Num.remOp,
        args: [dividend, Node.Lit({ value: 2 }), Node.Lit({ value: 'bogus' })],
      }),
    )
    const eDynamic = Expr.fromNode<{ readonly row: typeof Row.Type }, number | null>(
      Node.Call({ op: Num.remOp, args: [dividend, Node.Lit({ value: 2 }), Path.nodeOf(P.id)] }),
    )
    const eOmitted = Expr.fromNode<{ readonly row: typeof Row.Type }, number | null>(
      Node.Call({ op: Num.remOp, args: [dividend, Node.Lit({ value: 2 })] }),
    )
    const eValid = Num.rem(P.a, 2)

    // Reference check: null yields null, bogus refuses
    expect(Result.getOrThrow(Expr.evalResult(eNull, { row: { id: 'r1', a: 7 } }))).toBeNull()
    expect(Result.isFailure(Expr.evalResult(eBogus, { row: { id: 'r1', a: 7 } }))).toBe(true)

    for (const dialect of ['sqlite', 'postgres'] as const) {
      for (const [label, expr] of [
        ['null onZero', eNull],
        ['bogus onZero', eBogus],
        ['dynamic onZero', eDynamic],
      ] as const) {
        expect(
          Result.isFailure(Sql.toValue(expr, { dialect })),
          `${label} toValue ${dialect}`,
        ).toBe(true)
        expect(
          Result.isFailure(Sql.toWhere(Eq.is(expr, 1), { dialect })),
          `${label} absorb ${dialect}`,
        ).toBe(true)
      }
      expect(Result.isSuccess(Sql.toValue(eOmitted, { dialect })), `omitted ${dialect}`).toBe(true)
      expect(Result.isSuccess(Sql.toValue(eValid, { dialect })), `valid ${dialect}`).toBe(true)

      // Emit-field refusal check uses mayRefuse without lowering the field itself
      const tEmitBadRem = Transition.make({
        state: Row,
        input: Schema.Struct({}),
        when: () => Expr.lit(true),
        apply: ({ state }) => [Transition.set(state.a, 1)],
        emits: ({ state }) => [
          Transition.emit('E', {
            r: Expr.fromNode<unknown, number | null>(
              Node.Call({
                op: Num.remOp,
                args: [Path.nodeOf(state.a), Node.Lit({ value: 2 }), Node.Lit({ value: 'bogus' })],
              }),
            ),
          }),
        ],
      })
      expect(
        Result.isFailure(Sql.toUpdate('vh8', tEmitBadRem, {}, { dialect })),
        `emit bogus rem ${dialect}`,
      ).toBe(true)
    }
  })
})

describe('Seeded position-matrix sweeps per emitter class (where, value, update, check, when, emits, rows.where)', () => {
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), f: Schema.Finite, i: Schema.Int })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), s: Domain.Text.schema })
  const State = Schema.Struct({
    id: Schema.String,
    f: Schema.Finite,
    g: Schema.Finite,
    i: Schema.Int,
    t: Domain.Text.schema,
    b: Schema.Boolean,
    e: Schema.Enum({ Bad: 'a\u0000b', Ok: 'ok' } as const),
    phase: Schema.Union([VarA, VarB]),
  })
  const Child = Schema.Struct({
    id: Schema.String,
    pid: Schema.String,
    n: Schema.Int,
    f: Schema.Finite,
  })
  const rel = Relation.define({
    name: 'r4_mat',
    parent: State,
    child: Child,
    foreignKey: c => c.pid,
  })
  type StateType = typeof State.Type
  const P = Path.forEnv({ row: State }).row

  it('seeded sweep over all positions for -0 normalization, boolean predicates, unknown operands, and parameter typing', async () => {
    const rand = seeded(20261207)
    const pick = <A>(xs: ReadonlyArray<A>): A => xs[Math.floor(rand() * xs.length)]!

    await pg.exec(`
      DROP TABLE IF EXISTS "r4_mat_c";
      DROP TABLE IF EXISTS "r4_mat";
      CREATE TABLE "r4_mat" (
        "id" TEXT PRIMARY KEY,
        "f" DOUBLE PRECISION NOT NULL,
        "g" DOUBLE PRECISION NOT NULL,
        "i" BIGINT NOT NULL,
        "t" TEXT NOT NULL,
        "b" BOOLEAN NOT NULL,
        "e" TEXT NOT NULL,
        "phase__tag" TEXT NOT NULL,
        "phase_f" DOUBLE PRECISION,
        "phase_i" BIGINT,
        "phase_s" TEXT
      );
      CREATE TABLE "r4_mat_c" (
        "id" TEXT PRIMARY KEY,
        "pid" TEXT NOT NULL,
        "n" BIGINT NOT NULL,
        "f" DOUBLE PRECISION NOT NULL
      );
      INSERT INTO "r4_mat" VALUES
        ('r1', '-0.0'::float8, 1.0, 1, 'Alpha', true, 'ok', 'A', '-0.0'::float8, 2, NULL),
        ('r2', 2.5, '-0.0'::float8, 9007199254740991, 'Beta', false, 'ok', 'B', NULL, NULL, 'hi');
      INSERT INTO "r4_mat_c" VALUES
        ('c1', 'r1', 9007199254740991, '-0.0'::float8),
        ('c2', 'r1', 3, 1.5),
        ('c3', 'r2', 9007199254740991, 2.0);
    `)
    lite.exec(`
      DROP TABLE IF EXISTS "r4_mat_c";
      DROP TABLE IF EXISTS "r4_mat";
      CREATE TABLE "r4_mat" (
        "id" TEXT PRIMARY KEY,
        "f" REAL NOT NULL,
        "g" REAL NOT NULL,
        "i" INTEGER NOT NULL,
        "t" TEXT NOT NULL,
        "b" INTEGER NOT NULL,
        "e" TEXT NOT NULL,
        "phase__tag" TEXT NOT NULL,
        "phase_f" REAL,
        "phase_i" INTEGER,
        "phase_s" TEXT
      );
      CREATE TABLE "r4_mat_c" ("id" TEXT PRIMARY KEY, "pid" TEXT NOT NULL, "n" INTEGER NOT NULL, "f" REAL NOT NULL);
      INSERT INTO "r4_mat" VALUES
        ('r1', 0.0, 1.0, 1, 'Alpha', 1, 'a' || char(0) || 'b', 'A', 0.0, 2, NULL),
        ('r2', 2.5, 0.0, 5, 'Beta', 0, 'ok', 'B', NULL, NULL, 'hi');
      INSERT INTO "r4_mat_c" VALUES ('c1', 'r1', 5, 0.0), ('c2', 'r2', 3, 1.5);
    `)

    const pgTbl = pgTable('r4_mat', {
      id: pgText('id').primaryKey(),
      f: pgDouble('f').notNull(),
      g: pgDouble('g').notNull(),
      i: pgBigint('i', { mode: 'number' }).notNull(),
      t: pgText('t').notNull(),
      b: pgBool('b').notNull(),
      e: pgText('e').notNull(),
      phase__tag: pgText('phase__tag').notNull(),
      phase_f: pgDouble('phase_f'),
      phase_i: pgBigint('phase_i', { mode: 'number' }),
      phase_s: pgText('phase_s'),
    })
    const sqTbl = sqliteTable('r4_mat', {
      id: sqText('id').primaryKey(),
      f: sqReal('f').notNull(),
      g: sqReal('g').notNull(),
      i: sqInt('i').notNull(),
      t: sqText('t').notNull(),
      b: sqInt('b').notNull(),
      e: sqText('e').notNull(),
      phase__tag: sqText('phase__tag').notNull(),
      phase_f: sqReal('phase_f'),
      phase_i: sqInt('phase_i'),
      phase_s: sqText('phase_s'),
    })
    const ormPg = drizzlePg({ client: pg })

    const phaseFTyped = Path.compose(
      P.phase,
      Path.make<StateType['phase'], number | null>(['f'], Option.some(Schema.Finite.ast)),
    )
    const phaseFUntyped = Path.compose(P.phase, Path.make<StateType['phase'], number | null>(['f']))
    const untypedPath = Path.of<{
      readonly row: { readonly f: number; readonly i: number; readonly b: boolean }
    }>().row

    // 1) Seeded -0 normalization across value, update (Sql + Drizzle), and related min/max (24 cases)
    const floatTerms: ReadonlyArray<Expr.Expr<{ readonly row: StateType }, number | null>> = [
      P.f,
      Num.min(P.f, 1),
      Num.max(P.f, -1),
      Opt.getOrElse(P.f, 0),
      Expr.when(P.b, { then: P.f, else: 0 }),
      phaseFTyped,
      Relation.min(P, rel, c => c.f),
      Relation.max(P, rel, c => c.f),
    ]
    for (let k = 0; k < 24; k++) {
      const term = pick(floatTerms)
      const vf = Result.getOrThrow(
        Sql.toValue(term, {
          dialect: 'postgres',
          table: 'r4_mat',
          relations: [[rel, { table: 'r4_mat_c', foreignKey: 'pid' }]],
        }),
      )
      const vRows = (
        await pg.query<{ v: number | null }>(`SELECT ${vf.text} AS "v" FROM "r4_mat"`, [
          ...vf.params,
        ])
      ).rows
      for (const r of vRows) {
        if (r.v !== null) expect(Object.is(r.v, -0), `toValue case ${k}`).toBe(false)
      }
    }
    // Updates writing float expressions from state (Sql + Drizzle)
    for (let k = 0; k < 12; k++) {
      const pickKind = k % 4
      const tr = Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: ({ state }) => (pickKind === 2 ? Eq.is(state.phase._tag, 'A') : Expr.lit(true)),
        apply: ({ state }) => {
          const pf = Path.compose(state.phase, Path.make<StateType['phase'], number>(['f']))
          if (pickKind === 0) return [Transition.set(state.g, state.f)]
          if (pickKind === 1) return [Transition.set(state.g, Num.min(state.f, 1))]
          if (pickKind === 2) return [Transition.set(state.g, pf)]
          return [Transition.replace(state.phase, VarA, { f: state.f, i: 1 })]
        },
      })
      const u = Result.getOrThrow(Sql.toUpdate('r4_mat', tr, {}, { dialect: 'postgres' }))
      await pg.query(u.text, [...u.params])
      const du = Result.getOrThrow(Drizzle.toUpdate(tr, {}, pgTbl, { dialect: 'postgres' }))
      await ormPg.update(pgTbl).set(du.set).where(du.where)
      const checkRows = (
        await pg.query<{ g: number; phase_f: number | null }>(`SELECT "g", "phase_f" FROM "r4_mat"`)
      ).rows
      for (const r of checkRows) {
        if (pickKind !== 3) expect(Object.is(r.g, -0), `update g case ${k}`).toBe(false)
        else if (r.phase_f !== null)
          expect(Object.is(r.phase_f, -0), `update phase_f case ${k}`).toBe(false)
      }
    }

    // 2) Seeded non-boolean & unknown-kind refusal across ALL 7 positions (where, value, update.when, emit.when, check, rows.where, If/Match)
    const state = Path.forEnv({ state: State }).state
    const missing = Path.nodeOf(
      Path.of<{ readonly state: { readonly missing: boolean } }>().state.missing,
    )
    const badPredNodes = [
      [Path.nodeOf(P.i), Path.nodeOf(state.i)],
      [Path.nodeOf(P.t), Path.nodeOf(state.t)],
      [Path.nodeOf(P.f), Path.nodeOf(state.f)],
      [Path.nodeOf(phaseFUntyped), missing],
      [Path.nodeOf(untypedPath.b), missing],
      [Path.nodeOf(untypedPath.i), missing],
    ] as const
    for (let k = 0; k < 30; k++) {
      const [bad, stateBadNode] = pick(badPredNodes)
      const dialect = k % 2 === 0 ? 'sqlite' : 'postgres'
      const asPred = Expr.fromNode<{ readonly row: StateType }, boolean>(bad)

      expect(Result.isFailure(Sql.toWhere(asPred, { dialect })), `pos=where k=${k}`).toBe(true)
      expect(
        Result.isFailure(
          Drizzle.toWhere(asPred, dialect === 'sqlite' ? sqTbl : pgTbl, { dialect }),
        ),
        `pos=drizzle.where k=${k}`,
      ).toBe(true)

      const relPred = Relation.any(P, rel, c =>
        Expr.fromNode<unknown, boolean>(
          k % 2 === 0 ? Path.nodeOf(c.n) : Path.nodeOf(Path.compose(c, Path.make(['n']))),
        ),
      )
      expect(
        Result.isFailure(
          Sql.toWhere(relPred, {
            dialect,
            table: 'r4_mat',
            relations: [[rel, { table: 'r4_mat_c', foreignKey: 'pid' }]],
          }),
        ),
        `pos=rows.where k=${k}`,
      ).toBe(true)

      const trWhen = Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: () => Expr.fromNode(stateBadNode),
        apply: ({ state }) => [Transition.set(state.i, 2)],
      })
      expect(
        Result.isFailure(Sql.toUpdate('r4_mat', trWhen, {}, { dialect })),
        `pos=update.when k=${k}`,
      ).toBe(true)

      const trEmit = Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: () => Expr.lit(true),
        apply: ({ state }) => [Transition.set(state.i, 2)],
        emits: ({ state }) => [
          Transition.emit(
            'Ev',
            { x: Num.add(state.i, 1) },
            { when: Expr.fromNode<unknown, boolean>(stateBadNode) },
          ),
        ],
      })
      expect(
        Result.isFailure(Sql.toUpdate('r4_mat', trEmit, {}, { dialect })),
        `pos=emit.when k=${k}`,
      ).toBe(true)

      const badChk = Schema.Struct({ i: Schema.Int }).pipe(
        Expr.refine(r =>
          Expr.fromNode<unknown, boolean>(
            k % 2 === 0 ? Path.nodeOf(r.i) : Path.nodeOf(Path.of<{ readonly i: number }>().i),
          ),
        ),
      )
      expect(Result.isFailure(Sql.toCheckPartial(badChk, { dialect })), `pos=check k=${k}`).toBe(
        true,
      )
    }

    // 3) Seeded parameter-typing sweep over absorb(Match/If -> null) + string literal on Postgres (20 cases)
    const nullProducers: ReadonlyArray<Expr.Expr<{ readonly row: StateType }, string | null>> = [
      Expr.fromNode(
        Node.Match({
          on: Path.nodeOf(P.t),
          cases: [['Alpha', Node.Lit({ value: null })]],
          otherwise: Option.none(),
        }),
      ),
      Expr.fromNode(
        Node.If({
          cond: Path.nodeOf(Ord.gt(Num.add(P.i, 1), 0)),
          then: Node.Lit({ value: null }),
          otherwise: Node.Lit({ value: null }),
        }),
      ),
    ]
    for (let k = 0; k < 20; k++) {
      const np = pick(nullProducers)
      const lit = `str_${k}`
      const expr: Expr.Expr<{ readonly row: StateType }, boolean | null> =
        k % 3 === 0
          ? Eq.is(Expr.lit(lit), np)
          : k % 3 === 1
            ? Eq.inSet(np, [lit, 'other'])
            : Opt.isNone(Opt.getOrElse(np, lit))
      const w = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'postgres' }))
      await pg.query(`SELECT "id" FROM "r4_mat" WHERE ${w.text}`, [...w.params])
      const v = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      await pg.query(`SELECT ${v.text} AS "v" FROM "r4_mat"`, [...v.params])
    }
  })
})
