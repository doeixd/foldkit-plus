/**
 * The Drizzle rendering of a fold over related rows by a custom operation's
 * aggregate lowering, held to evaluation: over seeded owners and parts, the
 * rows `Drizzle.toWhere`, and its sibling `Sql.toWhere`, select on SQLite
 * (`node:sqlite`) are the rows the predicate is true of in memory. The lowering writes its argument twice and
 * the argument and the filter each hold a parameter, so a parameter bound in
 * argument order rather than where the text writes it selects other rows
 * (`#691`, `11b6c61cb`).
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { doublePrecision as pgDouble, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Opt, Num, Ord, Path } from '@doeixd/metakit'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { boundary, shapeCounts, shapes, sqlBoundary, type Shape } from './support/shapes.js'

const seed = 20261130
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values
const count = 60

const Total = Operation.define({
  id: 'app.total',
  version: 1,
  args: [Schema.Number, Schema.Number],
  returns: Schema.Number,
  nulls: 'strict',
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})
const foreign = lowerings(
  lowering(Total, {
    sqlite: (a, b) => piece`(${a} + ${b})`,
    // The sum, with its argument written twice.
    aggregate: { sqlite: x => piece`(2 * SUM(${x}) - SUM(${x}))` },
  }),
)
const memory: Expr.ForeignImplementations = {
  'app.total@1': { run: ([a, b]) => Number(a) + Number(b) },
}

const dotted = shapes.delimiterKey.keys[0]
const controls: ReadonlyArray<string> = shapes.controlText.values
const Part = Schema.Struct({
  id: Schema.String,
  ownerId: Schema.String,
  // Finite, not Int: `Schema.Int` refuses a count past the safe range, which the rows hold.
  n: Schema.Finite,
  value: Schema.NullOr(Schema.Int),
  [dotted]: Schema.Int,
  t: Schema.String,
})
type PartPaths = Path.PathAccessor<unknown, typeof Part.Type>
const Owner = Schema.Struct({ id: Schema.String })
const Parts = Relation.make('Part.ownerId', Part)
const owner = Path.forSchema(Schema.Struct({ row: Owner })).row

const owners = sqliteTable('owners', { id: text('id').primaryKey() })
const parts = sqliteTable('parts', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id'),
  n: integer('n'),
  value: integer('value'),
  [dotted]: integer(dotted),
  t: text('t'),
})

/** A parameter `node:sqlite` binds; the lowering here passes numbers and text. */
const isBound = (param: unknown): param is number | string =>
  typeof param === 'number' || typeof param === 'string'

// Mulberry32, as in generate.ts.
const seeded = (from: number) => () => {
  from = (from + 0x6d2b79f5) | 0
  let t = Math.imul(from ^ (from >>> 15), 1 | from)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

it(`selects on SQLite through Drizzle the owners evaluation selects (seed ${seed}, ${count} cases)`, async () => {
  const random = seeded(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE "owners" ("id" TEXT PRIMARY KEY)')
  db.exec(
    `CREATE TABLE "parts" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "n" INTEGER, "value" INTEGER, "${dotted}" INTEGER, "t" TEXT)`,
  )
  const orm = drizzle({ client: db })
  let selected = 0
  // Row 78's shapes in the related rows the fold reads: counts past the safe range, the key
  // "p.q", a column named as json_each names its own, control text and a branch under a null
  // condition. The reader composes the aggregate round an argument and a filter that the term
  // lowerings write (held by sql-shapes and sql-parity-rows over a list of lists, the calendar's
  // ends and a null container); it reads no Schema and writes nothing.
  const drawn = shapeCounts([
    ...boundary(sqlBoundary),
    shapes.delimiterKey,
    shapes.targetColumn,
    shapes.controlText,
    shapes.pastSafeRange,
    shapes.untakenBranch,
  ])
  for (let index = 0; index < count; index++) {
    db.exec('DELETE FROM "owners"; DELETE FROM "parts"')
    const held = Array.from({ length: 1 + Math.floor(random() * 4) }, (_, o) => {
      const id = `o${o}`
      const rows = Array.from({ length: Math.floor(random() * 5) }, (_, p) => ({
        id: `${id}p${p}`,
        ownerId: id,
        n: pick([-5, -1, 0, 1, 2, 3, 7, 10, ...pastSafe]),
        value: pick([null, 0, 2]),
        [dotted]: pick([-1, 0, 3]),
        t: pick(['', 'ab', ...controls]),
      }))
      db.prepare('INSERT INTO "owners" VALUES (?)').run(id)
      for (const row of rows) {
        db.prepare('INSERT INTO "parts" VALUES (?, ?, ?, ?, ?, ?)').run(
          row.id,
          row.ownerId,
          row.n,
          row.value,
          row[dotted],
          row.t,
        )
      }
      if (rows.some(row => pastSafe.includes(row.n))) drawn.drew(shapes.pastSafeRange)
      return { id, parts: rows }
    })
    const added = pick([0, 1, 10])
    const above = pick([-2, 0, 2])
    const threshold = pick([-1, 0, 5, 15, 30])
    const control = pick(controls)
    // The argument reads the key "p.q" or the column named `value`; the filter holds control
    // text, chosen by a condition that is null where `value` is.
    const [argument, argued] = pick<
      readonly [(each: PartPaths) => Expr.Expr<unknown, number | null>, ReadonlyArray<Shape>]
    >([
      [each => Num.add(each.n, added), []],
      [each => Num.add(each.n, each[dotted]), [shapes.delimiterKey]],
      [each => Num.add(each.n, Opt.getOrElse(each.value, added)), [shapes.targetColumn]],
    ])
    const [filter, filtered] = pick<
      readonly [(each: PartPaths) => Expr.Expr<unknown, boolean | null>, ReadonlyArray<Shape>]
    >([
      [each => Ord.gt(each.n, above), []],
      [each => Bool.not(Eq.is(each.t, control)), [shapes.controlText]],
      [
        each =>
          Bool.not(
            Eq.is(
              Opt.getOrElse(
                Expr.when(Ord.gt(each.value, 0), { then: control, else: pick(controls) }),
                'ab',
              ),
              each.t,
            ),
          ),
        [shapes.untakenBranch, shapes.targetColumn],
      ],
    ])
    const parts78 = held.flatMap(row => row.parts)
    for (const shape of [...argued, ...filtered]) {
      const shown =
        (shape !== shapes.untakenBranch || parts78.some(part => part.value === null)) &&
        (shape !== shapes.controlText || parts78.some(part => controls.includes(part.t)))
      if (shown) drawn.drew(shape)
    }
    const predicate = Ord.gt(Relation.reduce(owner, Parts, Total, argument, filter), threshold)
    const expected = held
      .filter(row =>
        Result.match(
          Expr.evalResult(
            predicate,
            { row: Relation.withRows({ id: row.id }, Parts, row.parts) },
            { foreign: memory },
          ),
          {
            onSuccess: holds => holds === true,
            onFailure: () => false,
          },
        ),
      )
      .map(row => row.id)
    const where = Result.getOrThrow(
      Drizzle.toWhere(predicate, owners, {
        dialect: 'sqlite',
        foreign,
        relations: [[Parts, { table: parts, foreignKey: parts.ownerId }]],
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    const found = (await orm.select({ id: owners.id }).from(owners).where(where)).map(row => row.id)
    // The SQL text, its sibling, from the same lowering.
    const text = Result.getOrThrow(
      Sql.toWhere(predicate, {
        dialect: 'sqlite',
        table: 'owners',
        foreign,
        relations: [[Parts, { table: 'parts', foreignKey: 'owner_id' }]],
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    expect(text.params.every(isBound)).toBe(true)
    const foundByText = db
      .prepare(`SELECT "id" FROM "owners" WHERE ${text.text}`)
      .all(...text.params.filter(isBound))
      .map(row => row['id'])
    selected += expected.length
    const context = `seed ${seed}, case ${index}: ${Expr.show(predicate)}, over ${JSON.stringify(held)}`
    // Each select reads the owners in insertion order, as `held` lists them.
    expect(found, `Drizzle, ${context}`).toEqual(expected)
    expect(foundByText, `SQL text, ${context}`).toEqual(expected)
  }
  // Some cases select an owner and some leave one out, or equal answers would show little.
  expect(selected).toBeGreaterThan(0)
  expect(drawn.missing(), JSON.stringify(drawn.report())).toEqual([])
})

it('preserves aggregate refusals (H5) and screens NaN on Postgres (H3) across Drizzle and Sql (seed 202612065, 30 cases)', async () => {
  const random = seeded(202612065)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const BoundedSum = Operation.define({
    id: 'app.boundedSum',
    version: 1,
    args: [Schema.Number, Schema.Number],
    returns: Schema.Number,
    nulls: 'strict',
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  const boundedForeign = lowerings(
    lowering(BoundedSum, {
      sqlite: (a, b) => piece`CASE WHEN (${a} + ${b}) > 20 THEN NULL ELSE (${a} + ${b}) END`,
      postgres: (a, b) => piece`CASE WHEN (${a} + ${b}) > 20 THEN NULL ELSE (${a} + ${b}) END`,
      aggregate: {
        sqlite: x => piece`CASE WHEN SUM(${x}) > 20 THEN NULL ELSE SUM(${x}) END`,
        postgres: x => piece`CASE WHEN SUM(${x}) > 20 THEN NULL ELSE SUM(${x}) END`,
      },
    }),
  )
  const boundedMemory: Expr.ForeignImplementations = {
    'app.boundedSum@1': {
      run: ([a, b]) => {
        const s = Number(a) + Number(b)
        if (!Number.isFinite(s)) {
          return new Node.Refusal({ reason: 'non-finite', at: 'app.boundedSum@1', detail: 'nan' })
        }
        return s > 20
          ? new Node.Refusal({ reason: 'failed', at: 'app.boundedSum@1', detail: 'over 20' })
          : s
      },
    },
  }

  const BPart = Schema.Struct({
    id: Schema.String,
    ownerId: Schema.String,
    n: Schema.NullOr(Schema.Number),
  })
  const BParts = Relation.make('BPart.ownerId', BPart)
  const bOwner = Path.forSchema(Schema.Struct({ row: Owner })).row
  const sqO = sqliteTable('bo', { id: text('id').primaryKey() })
  const sqP = sqliteTable('bp', {
    id: text('id').primaryKey(),
    ownerId: text('owner_id'),
    n: integer('n'),
  })
  const pgO = pgTable('bo', { id: pgText('id').primaryKey() })
  const pgP = pgTable('bp', {
    id: pgText('id').primaryKey(),
    ownerId: pgText('owner_id'),
    n: pgDouble('n'),
  })

  const db = new DatabaseSync(':memory:')
  const pg = await PGlite.create()
  try {
    db.exec(
      'CREATE TABLE "bo" ("id" TEXT PRIMARY KEY); CREATE TABLE "bp" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "n" INTEGER)',
    )
    await pg.exec(
      'CREATE TABLE "bo" ("id" TEXT PRIMARY KEY); CREATE TABLE "bp" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "n" DOUBLE PRECISION)',
    )
    const sqOrm = drizzle({ client: db })
    const pgOrm = drizzlePg({ client: pg })
    let checked = 0
    for (let i = 0; i < 30; i++) {
      db.exec('DELETE FROM "bo"; DELETE FROM "bp"')
      await pg.exec('DELETE FROM "bo"; DELETE FROM "bp"')
      const sqHeld: Array<{
        id: string
        parts: Array<{ id: string; ownerId: string; n: number | null }>
      }> = []
      const pgHeld: Array<{
        id: string
        parts: Array<{ id: string; ownerId: string; n: number | null }>
      }> = []
      for (let o = 0; o < 4; o++) {
        const id = `o${o}`
        db.prepare('INSERT INTO "bo" VALUES (?)').run(id)
        await pg.query('INSERT INTO "bo" VALUES ($1)', [id])
        const countParts = o === 0 ? 0 : 1 + Math.floor(random() * 3)
        const sp: Array<{ id: string; ownerId: string; n: number | null }> = []
        const pp: Array<{ id: string; ownerId: string; n: number | null }> = []
        for (let p = 0; p < countParts; p++) {
          const sv = pick([null, 0, 5, 12, 15])
          const pv = o === 3 && p === 0 ? Number.NaN : sv
          sp.push({ id: `${id}p${p}`, ownerId: id, n: sv })
          pp.push({ id: `${id}p${p}`, ownerId: id, n: pv })
          db.prepare('INSERT INTO "bp" VALUES (?, ?, ?)').run(`${id}p${p}`, id, sv)
          await pg.query('INSERT INTO "bp" VALUES ($1, $2, $3)', [`${id}p${p}`, id, pv])
        }
        sqHeld.push({ id, parts: sp })
        pgHeld.push({ id, parts: pp })
      }
      const threshold = pick([0, 5, 10])
      const red = Relation.reduce(bOwner, BParts, BoundedSum, p => p.n)
      const pred = i % 2 === 0 ? Eq.equals(red, threshold) : Bool.not(Ord.gt(red, threshold))

      const evalExpected = (heldRows: typeof sqHeld) =>
        heldRows
          .filter(r =>
            Result.match(
              Expr.evalResult(
                pred,
                { row: Relation.withRows({ id: r.id }, BParts, r.parts) },
                { foreign: boundedMemory },
              ),
              { onSuccess: v => v === true, onFailure: () => false },
            ),
          )
          .map(r => r.id)

      const sqExp = evalExpected(sqHeld)
      const pgExp = evalExpected(pgHeld)

      const sqDr = Result.getOrThrow(
        Drizzle.toWhere(pred, sqO, {
          dialect: 'sqlite',
          foreign: boundedForeign,
          relations: [[BParts, { table: sqP, foreignKey: sqP.ownerId }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const sqSql = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'sqlite',
          table: 'bo',
          foreign: boundedForeign,
          relations: [[BParts, { table: 'bp', foreignKey: 'owner_id' }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      expect(
        (await sqOrm.select({ id: sqO.id }).from(sqO).where(sqDr)).map(r => r.id).sort(),
      ).toEqual(sqExp)
      expect(
        db
          .prepare(`SELECT "id" FROM "bo" WHERE ${sqSql.text} ORDER BY "id"`)
          .all(...sqSql.params.filter(isBound))
          .map(r => r['id']),
      ).toEqual(sqExp)

      const pgDr = Result.getOrThrow(
        Drizzle.toWhere(pred, pgO, {
          dialect: 'postgres',
          foreign: boundedForeign,
          relations: [[BParts, { table: pgP, foreignKey: pgP.ownerId }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const pgSql = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'postgres',
          table: 'bo',
          foreign: boundedForeign,
          relations: [[BParts, { table: 'bp', foreignKey: 'owner_id' }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      expect(
        (await pgOrm.select({ id: pgO.id }).from(pgO).where(pgDr)).map(r => r.id).sort(),
      ).toEqual(pgExp)
      expect(
        (
          await pg.query<{ id: string }>(
            `SELECT "id" FROM "bo" WHERE ${pgSql.text} ORDER BY "id"`,
            [...pgSql.params],
          )
        ).rows.map(r => r.id),
      ).toEqual(pgExp)
      checked++
    }
    expect(checked).toBe(30)
  } finally {
    await pg.close()
    db.close()
  }
}, 60_000)
