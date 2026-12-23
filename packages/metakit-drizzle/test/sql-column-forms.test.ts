/**
 * The SQL lowerings over the column forms and parameters #855 and #856
 * found, run on PGlite and node:sqlite against evaluation of the rows the
 * driver reads: a Postgres array whose first index is not 1, a Postgres
 * `char(n)` or `citext` column (refused by name where the lowering sees the
 * column's type), text compared by code point on Postgres as on SQLite, `-0`
 * in a SQLite column with no declared type, a symbol or a deep value in a part
 * of the parameters a term does not read, a `Schema.Boolean` column's `CHECK`,
 * and `Eq.is` of a struct.
 */
import { PGlite } from '@electric-sql/pglite'
import {
  customType,
  char,
  integer as pgInteger,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { BigDecimal, Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Str } from '@doeixd/metakit'
import * as Drizzle from '../src/index.js'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { shapeCounts, shapes } from '../../metakit/test/support/shapes.js'

let pg: PGlite
let lite: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
}, 60_000)
afterAll(async () => {
  await pg.close()
  lite.close()
})

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const seed = 20261218
const random = seeded(seed)
const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!

/** Evaluation's answer, with a refusal read as SQL's NULL. */
const evaluated = (expr: Expr.Expr<any, unknown>, row: unknown): unknown =>
  Result.getOrNull(Expr.evalResult(expr, { row }))

const offsetBounds: ReadonlyArray<number> = shapes.offsetArray.lowerBounds

describe('a Postgres array whose first index is not 1 (#855 H2)', () => {
  const Row = Schema.Struct({
    id: Schema.Int,
    nums: Schema.Array(Schema.Number),
    ss: Schema.Array(Schema.String),
    pair: Schema.Tuple([Schema.Number, Schema.Number]),
  })
  const p = Path.forSchema(Schema.Struct({ row: Row })).row
  /** Elements written from `lower`, as Postgres's `'[lower:upper]={…}'` array literal. */
  const arrayLiteral = (lower: number, items: ReadonlyArray<string>) =>
    `'[${lower}:${lower + items.length - 1}]={${items.join(',')}}'`
  const rows = Array.from({ length: 12 }, (_, index) => ({
    id: index,
    lower: pick([1, ...offsetBounds]),
    nums: pick([[7, 8], [9], [1, 2, 3], []]),
    ss: pick([['a', 'b'], ['b'], []]),
    pair: pick([
      [7, 8],
      [0, 1],
    ]),
  }))
  const terms: ReadonlyArray<readonly [label: string, expr: Expr.Expr<any, unknown>]> = [
    ...[0, 1, 2].map(at => [`at nums ${at}`, Arr.at(p.nums, at)] as const),
    ['at nums 0 gt 7', Ord.gt(Arr.at(p.nums, 0), 7)],
    ['at ss 1 equals b', Eq.equals(Arr.at(p.ss, 1), 'b')],
    ['pair 1', Arr.at(p.pair, 1)],
  ]

  it('reads every element where the driver reads it, through toValue and toWhere', async () => {
    await pg.exec(`CREATE TABLE "offs" ("id" int, "nums" float8[], "ss" text[], "pair" float8[])`)
    for (const row of rows) {
      const lit = (items: ReadonlyArray<number | string>) =>
        items.length === 0 ? `'{}'` : arrayLiteral(row.lower, items.map(String))
      await pg.exec(
        `INSERT INTO "offs" VALUES (${row.id}, ${lit(row.nums)}, ${lit(row.ss)}, ${lit(row.pair)})`,
      )
    }
    const read = (await pg.query<Record<string, unknown>>(`SELECT * FROM "offs" ORDER BY "id"`))
      .rows
    const drawn = shapeCounts([shapes.offsetArray])
    for (const [label, expr] of terms) {
      // A predicate is asked as a WHERE too; an element read only as a value.
      const modes = label.startsWith('at nums 0 ') || label.startsWith('at ss')
      for (const mode of modes ? (['value', 'where'] as const) : (['value'] as const)) {
        const lowered =
          mode === 'value'
            ? Sql.toValue(expr, { dialect: 'postgres' })
            : Sql.toWhere(expr as Expr.Expr<any, boolean | null>, { dialect: 'postgres' })
        expect(Result.isSuccess(lowered), `${label} ${mode}`).toBe(true)
        if (Result.isFailure(lowered)) continue
        for (const row of read) {
          const sql =
            mode === 'value'
              ? `SELECT (${lowered.success.text}) AS "v" FROM "offs" WHERE "id" = ${row['id']}`
              : `SELECT ((${lowered.success.text}) IS TRUE) AS "v" FROM "offs" WHERE "id" = ${row['id']}`
          const got = (await pg.query<{ v: unknown }>(sql, [...lowered.success.params])).rows[0]?.v
          const want = evaluated(expr, row)
          expect(got, `${label} ${mode} row ${String(row['id'])}`).toEqual(
            mode === 'value' ? want : want === true,
          )
          if (rows[Number(row['id'])]!.lower !== 1) drawn.drew(shapes.offsetArray)
        }
      }
    }
    expect(drawn.missing()).toEqual([])
  })

  it('checks an element by the index the driver reads (toCheck)', async () => {
    const Checked = Schema.Struct({ nums: Schema.Array(Schema.Number) }).pipe(
      Expr.refine(r => Ord.gt(Arr.at(r.nums, 0), 7)),
    )
    const check = Result.getOrThrow(Sql.toCheck(Checked, { dialect: 'postgres' }))
    await pg.exec(`CREATE TABLE "offs_check" ("nums" float8[], ${check})`)
    for (const [stored, value] of [
      [`'[0:1]={7,8}'`, [7, 8]],
      [`'[0:1]={8,7}'`, [8, 7]],
    ] as const) {
      const admitted = await pg
        .exec(`INSERT INTO "offs_check" VALUES (${stored})`)
        .then(() => true)
        .catch(() => false)
      expect(admitted, stored).toBe(Schema.is(Checked)({ nums: value }))
    }
  })
})

describe('a Postgres column whose type compares text otherwise (#855 H1)', () => {
  const R = Schema.Struct({ id: Schema.Int, c: Schema.String, t: Schema.String })
  const r = Path.forSchema(Schema.Struct({ row: R })).row
  const citext = customType<{ data: string }>({ dataType: () => 'citext' })
  const collated = customType<{ data: string }>({ dataType: () => 'text COLLATE "und-ci"' })
  const tables = [
    pgTable('dz_char', { id: pgInteger('id'), c: char('c', { length: 3 }), t: pgText('t') }),
    pgTable('dz_bpchar', { id: pgInteger('id'), c: char('c'), t: pgText('t') }),
    pgTable('dz_citext', { id: pgInteger('id'), c: citext('c'), t: pgText('t') }),
    pgTable('dz_collated', { id: pgInteger('id'), c: collated('c'), t: pgText('t') }),
  ]
  const textTerms: ReadonlyArray<Expr.Expr<any, boolean | null>> = [
    Eq.equals(r.c, 'a'),
    Eq.is(r.c, 'a'),
    Eq.in(r.c, ['a', 'b']),
    Ord.gt(Str.len(r.c), 1),
    Str.startsWith(r.c, 'a'),
    Str.endsWith(r.c, 'b'),
  ]

  it('Drizzle refuses each such column a term reads, naming it, the reason and the fix', () => {
    const drawn = shapeCounts([shapes.paddedText])
    for (const table of tables) {
      for (const term of textTerms) {
        const where = Drizzle.toWhere(term, table, { dialect: 'postgres' })
        expect(Result.isFailure(where), Expr.show(term)).toBe(true)
        if (Result.isSuccess(where)) continue
        const [part] = where.failure.parts
        expect(part.at).toEqual(['c'])
        expect(part.detail).toMatch(/compares text otherwise than the driver reads it/)
        expect(part.fix).toMatch(/declare the column text or varchar/)
        drawn.drew(shapes.paddedText)
      }
      // A term that reads only the text column lowers.
      expect(Result.isSuccess(Drizzle.toWhere(Eq.equals(r.t, 'a'), table))).toBe(true)
      expect(
        Result.isFailure(Drizzle.toCheck(Schema.Struct({ c: Schema.Literals(['a', 'b']) }), table)),
      ).toBe(true)
    }
    expect(drawn.missing()).toEqual([])
  })

  it('Drizzle refuses a relation joined on such a column', () => {
    const Parent = Schema.Struct({ id: Schema.String })
    const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, v: Schema.Int })
    const rel = Relation.define({
      name: 'dz_rel',
      parent: Parent,
      child: Child,
      foreignKey: c => c.pid,
    })
    const P = Path.forEnv({ row: Parent }).row
    const parent = pgTable('dz_p', { id: pgText('id') })
    const child = pgTable('dz_c', {
      id: pgText('id'),
      pid: char('pid', { length: 3 }),
      v: pgInteger('v'),
    })
    const where = Drizzle.toWhere(
      Relation.any(P, rel, c => Ord.gt(c.v, 0)),
      parent,
      {
        relations: [[rel, { table: child, foreignKey: child.pid }]],
      },
    )
    expect(Result.isFailure(where)).toBe(true)
    if (Result.isFailure(where)) expect(where.failure.parts[0].at).toEqual(['pid'])
  })

  it('answers from a text column of the same table, where the padded column would not', async () => {
    await pg.exec(
      `CREATE TABLE "dz_char" ("id" int, "c" char(3), "t" text); INSERT INTO "dz_char" VALUES (1, 'a', 'a'), (2, 'b', 'a  ');`,
    )
    const table = tables[0]!
    const where = Result.getOrThrow(Drizzle.toWhere(Eq.equals(r.t, 'a'), table))
    const found = await drizzlePg({ client: pg }).select().from(table).where(where)
    expect(found.map(row => row.id)).toEqual(
      found.filter(row => evaluated(Eq.equals(r.t, 'a'), row) === true).map(row => row.id),
    )
    expect(found.map(row => row.id)).toEqual([1])
  })

  it('leaves an index of the column’s own collation able to serve an equality or membership', async () => {
    const K = Schema.Struct({ k: Schema.String })
    const k = Path.forSchema(Schema.Struct({ row: K })).row
    await pg.exec(
      `CREATE TABLE "keyed" ("k" text); CREATE INDEX "keyed_k" ON "keyed" ("k"); SET enable_seqscan = off;`,
    )
    for (const term of [Eq.equals(k.k, 'a'), Eq.in(k.k, ['a', 'b'])]) {
      const where = Result.getOrThrow(Sql.toWhere(term, { dialect: 'postgres' }))
      const plan = await pg.query<Record<string, string>>(
        `EXPLAIN SELECT * FROM "keyed" WHERE ${where.text}`,
        [...where.params],
      )
      expect(
        plan.rows.map(row => Object.values(row).join('')).join(' | '),
        Expr.show(term),
      ).toContain('keyed_k')
    }
    await pg.exec(`SET enable_seqscan = on;`)
  })

  it('compares text by code point on Postgres where a value meets a term', async () => {
    const S = Schema.Struct({ s: Schema.String })
    const s = Path.forSchema(Schema.Struct({ row: S })).row
    const pinned: ReadonlyArray<readonly [Expr.Expr<any, boolean | null>, string]> = [
      // Beside the plain test, which an index of the column's own collation serves.
      [Eq.equals(s.s, 'a'), '(("s" = $1) AND ("s" = $2 COLLATE "C"))'],
      [
        Eq.is(s.s, 'a'),
        '(("s" IS NOT DISTINCT FROM $1) AND ("s" IS NOT DISTINCT FROM $2 COLLATE "C"))',
      ],
      [
        Eq.among(s.s, ['a', 'b']),
        '(("s" IN ($1, $2)) AND ("s" IN ($3 COLLATE "C", $4 COLLATE "C")))',
      ],
      [Str.startsWith(s.s, 'a'), 'LEFT("s", char_length($1)) COLLATE "C" = $2'],
      [Str.endsWith(s.s, 'a'), 'RIGHT("s", char_length($1)) COLLATE "C" = $2'],
      [Str.contains(s.s, 'a'), 'strpos("s" COLLATE "C", $1)'],
      [Expr.matchOrElse(s.s, { a: true }, false), 'WHEN $1 COLLATE "C" THEN'],
    ]
    await pg.exec(
      `CREATE TABLE "pinned" ("s" text); INSERT INTO "pinned" VALUES ('a'), ('ab'), ('b');`,
    )
    for (const [term, text] of pinned) {
      const where = Result.getOrThrow(Sql.toWhere(term, { dialect: 'postgres' }))
      expect(where.text, Expr.show(term)).toContain(text)
      const kept = await pg.query<{ s: string }>(
        `SELECT "s" FROM "pinned" WHERE ${where.text} ORDER BY "s"`,
        [...where.params],
      )
      expect(kept.rows.map(row => row.s)).toEqual(
        ['a', 'ab', 'b'].filter(each => evaluated(term, { s: each }) === true),
      )
    }
  })
})

describe('-0 in a SQLite column with no declared type (#856 M1)', () => {
  const R = Schema.Struct({
    x: Schema.Number,
    i: Schema.Int,
    u: Schema.Unknown,
    d: Schema.BigDecimal,
  })
  const z = Path.forSchema(Schema.Struct({ row: R })).row
  const [negativeZero] = shapes.untypedNegativeZero.values

  it('reads it as 0, as evaluation does, or refuses by name where the kind is unknown', () => {
    lite.exec(`CREATE TABLE "nz" ("x", "i", "u", "d")`)
    lite
      .prepare(`INSERT INTO "nz" VALUES (?, ?, ?, ?)`)
      .run(negativeZero, negativeZero, negativeZero, '-0')
    const drawn = shapeCounts([shapes.untypedNegativeZero])
    for (const term of [z.x, z.i, Num.mul(z.i, 1), Num.add(z.i, 0), Opt.getOrElse(z.x, 1)]) {
      const lowered = Result.getOrThrow(Sql.toValue(term, { dialect: 'sqlite' }))
      const got = lite
        .prepare(`SELECT (${lowered.text}) AS "v" FROM "nz"`)
        .get(...(lowered.params as Array<SQLInputValue>))!['v']
      const want = evaluated(term, { x: -0, i: -0, u: -0, d: BigDecimal.fromStringUnsafe('-0') })
      expect(Object.is(got, want), `${Expr.show(term)}: ${String(got)}`).toBe(true)
      drawn.drew(shapes.untypedNegativeZero)
    }
    for (const term of [z.u, z.d]) {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        const lowered = Sql.toValue(term, { dialect })
        expect(Result.isFailure(lowered), `${dialect} ${Expr.show(term)}`).toBe(true)
        if (Result.isFailure(lowered)) {
          expect(lowered.failure.message).toMatch(/cannot tell whether to normalize -0/)
        }
      }
    }
    expect(drawn.missing()).toEqual([])
  })
})

describe('the parameters a term reads (#856 M2)', () => {
  const { row, input } = Path.forEnv({
    row: Schema.Struct({ n: Schema.Int }),
    input: Schema.Struct({ n: Schema.Int, other: Schema.Unknown }),
  })
  const pred = Eq.equals(row.n, input.n)
  const deep = (): Record<string, unknown> => {
    const root: Record<string, unknown> = {}
    let at = root
    for (let level = 0; level < shapes.unreadParameter.depth; level++) {
      const next: Record<string, unknown> = {}
      at['next'] = next
      at = next
    }
    return root
  }
  /** Each door, its lowering reduced to whether it lowered and, if not, why. */
  type Door = readonly [
    name: string,
    lower: (env: Record<string, unknown>) => Result.Result<unknown, { readonly message: string }>,
  ]
  const doors: ReadonlyArray<Door> = [
    ['Sql.toWhere', env => Sql.toWhere(pred, { dialect: 'sqlite', env })],
    ['Sql.toValue', env => Sql.toValue(pred, { dialect: 'sqlite', env })],
    [
      'Drizzle.toWhere',
      env =>
        Drizzle.toWhere(pred, pgTable('t', { n: pgInteger('n') }), { dialect: 'postgres', env }),
    ],
  ]

  it('reads each value it reads once, and nothing it does not read', () => {
    const drawn = shapeCounts([shapes.unreadParameter])
    for (const [door, lower] of doors) {
      let reads = 0
      const counted = {
        get n() {
          reads++
          return 3
        },
        other: null,
      }
      expect(Result.isSuccess(lower({ input: counted })), door).toBe(true)
      expect(reads, door).toBe(1)
      for (const other of [{ tag: Symbol('x') }, deep()]) {
        expect(Result.isSuccess(lower({ input: { n: 3, other } })), door).toBe(true)
        drawn.drew(shapes.unreadParameter)
      }
      // A parameter two reads pass through is read once too.
      let passes = 0
      const both = Sql.toWhere(Bool.and(pred, Opt.isNone(input.other)), {
        dialect: 'sqlite',
        env: {
          get input() {
            passes++
            return { n: 3, other: null }
          },
        },
      })
      expect(Result.isSuccess(both)).toBe(true)
      expect(passes).toBe(1)
      const read = lower({ input: { n: Symbol('n'), other: null } })
      expect(Result.isFailure(read), door).toBe(true)
      if (Result.isFailure(read)) expect(read.failure.message, door).toMatch(/holds a symbol/)
    }
    expect(drawn.missing()).toEqual([])
  })
})

describe('the CHECK of a Schema.Boolean column (#856 L1)', () => {
  it('admits what Schema.is admits on SQLite and Postgres', async () => {
    for (const schema of [
      Schema.Struct({ f: Schema.Boolean }),
      Schema.Struct({ f: Schema.NullOr(Schema.Boolean) }),
    ]) {
      const is = Schema.is(schema)
      const sqlite = Result.getOrThrow(Sql.toCheck(schema, { dialect: 'sqlite' }))
      const table = `b${String(Math.floor(random() * 1e9))}`
      lite.exec(`CREATE TABLE "${table}" ("f", ${sqlite})`)
      for (const [stored, value] of [
        [1, true],
        [0, false],
        [2, 2],
        ['true', 'true'],
        [null, null],
      ] as const) {
        const admitted = (() => {
          try {
            lite.prepare(`INSERT INTO "${table}" VALUES (?)`).run(stored)
            return true
          } catch {
            return false
          }
        })()
        expect(admitted, `sqlite ${sqlite} ${String(stored)}`).toBe(is({ f: value }))
      }
      const postgres = Result.getOrThrow(Sql.toCheck(schema, { dialect: 'postgres' }))
      await pg.exec(`CREATE TABLE "${table}" ("f" boolean, ${postgres})`)
      for (const value of [true, false, null]) {
        const admitted = await pg
          .query(`INSERT INTO "${table}" VALUES ($1)`, [value])
          .then(() => true)
          .catch(() => false)
        expect(admitted, `postgres ${postgres} ${String(value)}`).toBe(is({ f: value }))
      }
    }
  })
})

describe('Eq.is of a struct (#856 L2)', () => {
  const Addr = Schema.Struct({ city: Schema.String, n: Schema.NullOr(Schema.Number) })
  const p = Path.forSchema(
    Schema.Struct({
      row: Schema.Struct({ addr: Schema.NullOr(Addr), addr2: Schema.NullOr(Addr) }),
    }),
  ).row

  it('is refused for the reason a struct read is, while Opt.isNone of it lowers', () => {
    for (const dialect of ['sqlite', 'postgres'] as const) {
      expect(Result.isSuccess(Sql.toWhere(Opt.isNone(p.addr), { dialect }))).toBe(true)
      for (const term of [
        Eq.is(p.addr, null),
        Eq.equals(p.addr, p.addr2),
        Eq.is(p.addr, p.addr2),
      ]) {
        const lowered = Sql.toWhere(term, { dialect })
        expect(Result.isFailure(lowered), Expr.show(term)).toBe(true)
        if (Result.isFailure(lowered)) {
          expect(lowered.failure.message, Expr.show(term)).toMatch(
            /a flattened table has a column for each of its fields and none for the struct/,
          )
        }
      }
    }
  })
})
