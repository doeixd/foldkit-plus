/**
 * An operation an application defines is carried by id and version with no
 * evaluator; each reader takes its implementations from its caller, and
 * refuses or answers Unknown for a call it holds none for.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Num, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Relation from '../../metakit/src/relation.js'
import { Abstract } from '@doeixd/metakit/abstract'
import { call } from '@doeixd/metakit/build'
import * as Drizzle from '../src/index.js'
import * as Operation from '../../metakit/src/operation.js'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

const Row = Schema.Struct({ id: Schema.String, n: Schema.NullOr(Schema.Int), s: Schema.String })
type Row = typeof Row.Type
type Env = { readonly row: Row }
const { row } = Path.forEnv({ row: Row })

const Double = Operation.define({
  id: 'app.double',
  version: 1,
  args: [Schema.Number],
  returns: Schema.Number,
  nulls: 'strict',
})
const LaterDouble = Operation.define({
  id: 'app.double',
  version: 2,
  args: [Schema.Number],
  returns: Schema.Number,
  nulls: 'strict',
})
const double = Double.descriptor
const shoutOperation = Operation.define({
  id: 'app.shout',
  version: 2,
  args: [Schema.String],
  returns: Schema.String,
  nulls: 'own',
})
const shout = shoutOperation.descriptor
const doubled = call<Env, number | null>(double, [row.n])
const isBig = Ord.gt(doubled, 10)

const memory = Operation.implementations(
  'foreign',
  Operation.implement(Double, n => Number(n) * 2),
  Operation.implement(shoutOperation, s => (s === null ? 'NONE' : `${String(s)}!`)),
)

const env = (n: number | null): Env => ({ row: { id: 'a', n, s: 'hi' } })
const reason = (result: Result.Result<unknown, Node.Refusal>) =>
  Result.match(result, { onSuccess: () => 'answered', onFailure: refusal => refusal.reason })

describe('a foreign operation', () => {
  it('is refused where its id is a core prefix, or its version is not a positive integer', () => {
    expect(() =>
      Operation.define({
        id: 'num.double' as unknown as 'app.double',
        version: 1,
        args: [Schema.Number],
        returns: Schema.Number,
        nulls: 'strict',
      }),
    ).toThrow(/core prefix "num\."/)
    expect(() =>
      Operation.define({
        id: 'app.x',
        version: 0,
        args: [Schema.Number],
        returns: Schema.Number,
        nulls: 'strict',
      }),
    ).toThrow(/positive integer/)
  })

  it('is one term with its version, and another version is another', () => {
    const later = LaterDouble.descriptor
    expect(Node.key(Path.nodeOf(doubled))).not.toBe(Node.key(Path.nodeOf(call(later, [row.n]))))
    expect(Expr.show(isBig)).toBe('(app.double(row.n) > 10)')
  })
})

describe('evaluation', () => {
  it('runs the implementation it is given, under the operation null rule', () => {
    expect(Expr.evaluate(doubled, env(4), { foreign: memory })).toBe(8)
    expect(Expr.evaluate(doubled, env(null), { foreign: memory })).toBe(null)
    const shouted = call<Env, string>(shout, [Expr.lit(null)])
    expect(Expr.evaluate(shouted, env(1), { foreign: memory })).toBe('NONE')
  })

  it('refuses a call with no implementation, or one of another version, naming it', () => {
    const missing = Expr.evalResult(doubled, env(4))
    expect(reason(missing)).toBe('unsupported')
    expect(Result.isFailure(missing) && missing.failure.message).toContain('app.double@1')
    const stale = Operation.implementations(
      'foreign',
      Operation.implement(LaterDouble, () => 0),
    )
    expect(reason(Expr.evalResult(doubled, env(4), { foreign: stale }))).toBe('unsupported')
    expect(Expr.holds(isBig, env(9))).toBe(false)
  })

  it('runs two versions of one operation in one expression, each by its own implementation', () => {
    const both = Num.add(doubled, call<Env, number | null>(LaterDouble.descriptor, [row.n]))
    const versions = Operation.implementations(
      'foreign',
      memory,
      Operation.implement(LaterDouble, n => n * 3),
    )
    expect(Expr.evaluate(both, env(2), { foreign: versions })).toBe(10)
  })

  it('refuses an implementation that throws as failed, with what it threw', () => {
    const throws = Operation.implementations(
      'foreign',
      Operation.implement(Double, () => {
        throw new Error('the service is down')
      }),
    )
    const thrown = Expr.evalResult(doubled, env(1), { foreign: throws })
    expect(reason(thrown)).toBe('failed')
    expect(Result.isFailure(thrown) && thrown.failure.message).toContain('the service is down')
  })

  it('refuses an answer not of the declared kind, not finite, or holding a NUL', () => {
    const wrong = (run: () => unknown) =>
      // A runtime caller's function, which TypeScript would refuse.
      Operation.implementations('foreign', Operation.implement(Double, run as () => number))
    expect(reason(Expr.evalResult(doubled, env(1), { foreign: wrong(() => 'x') }))).toBe(
      'ill-typed',
    )
    expect(reason(Expr.evalResult(doubled, env(1), { foreign: wrong(() => NaN) }))).toBe(
      'non-finite',
    )
    const nul = Operation.implementations(
      'foreign',
      Operation.implement(shoutOperation, () => 'a\u0000'),
    )
    expect(reason(Expr.evalResult(call<Env, string>(shout, ['x']), env(1), { foreign: nul }))).toBe(
      'unportable',
    )
  })
})

describe('partial evaluation and judge', () => {
  it('fold a call over known arguments where an implementation is given', () => {
    expect(Path.nodeOf(Expr.residualize(doubled, { row: { n: 3 } }, { foreign: memory }))).toEqual(
      Node.Lit({ value: 6 }),
    )
    expect(Expr.judge(isBig, { row: { n: 9 } }, { foreign: memory })._tag).toBe('True')
  })

  it('keep the call, and answer Unknown naming it, where none is', () => {
    expect(Path.nodeOf(Expr.residualize(doubled, { row: { n: 3 } }))._tag).toBe('Call')
    const verdict = Expr.judge(isBig, { row: { n: 9 } })
    expect(verdict).toMatchObject({
      _tag: 'Unknown',
      obligation: { value: { kind: 'unsupported', detail: 'app.double@1' } },
    })
  })
})

describe('SQL', () => {
  const rows = sqliteTable('rows', { id: text('id').primaryKey(), n: integer('n'), s: text('s') })
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "n" INTEGER, "s" TEXT)')
  for (const [id, n] of [
    ['a', 3],
    ['b', 6],
    ['c', null],
  ] as const) {
    db.prepare('INSERT INTO "rows" VALUES (?, ?, ?)').run(id, n, 'hi')
  }

  const doubleSql = lowerings(lowering(Double, { sqlite: n => piece`(2 * ${n})` }))

  it('writes the SQL its lowering gives, with the parameters in place', () => {
    const where = Result.getOrThrow(Sql.toWhere(isBig, { dialect: 'sqlite', foreign: doubleSql }))
    // The lowering is written in parentheses of its own and screened for ±Infinity on SQLite.
    // `+ 0`: the argument reads as evaluation reads it, `-0` as `0` (#856).
    expect(where.text).toBe(
      '(NULLIF(NULLIF(((2 * ("n" + 0))), 9e999), -9e999) > CAST(? AS INTEGER))',
    )
    const found = db
      .prepare(`SELECT "id" FROM "rows" WHERE ${where.text}`)
      .all(...(where.params as Array<SQLInputValue>))
    expect(found.map(each => each['id'])).toEqual(['b'])
  })

  it('writes the Drizzle SQL the same lowering gives', async () => {
    const where = Result.getOrThrow(
      Drizzle.toWhere(isBig, rows, { dialect: 'sqlite', foreign: doubleSql }),
    )
    const found = await drizzle({ client: db }).select({ id: rows.id }).from(rows).where(where)
    expect(found.map(each => each.id)).toEqual(['b'])
  })

  it('binds each parameter where the lowering writes its argument, in whatever order (#691)', () => {
    const Minus = Operation.define({
      id: 'app.minus',
      version: 1,
      args: [Schema.Number, Schema.Number],
      returns: Schema.Number,
      nulls: 'strict',
    })
    // The second argument less the first: SQLite's `?` binds in the order the text names them.
    const foreign = lowerings(lowering(Minus, { sqlite: (a, b) => piece`(${b} - ${a})` }))
    const atLeast = Ord.gte(row.n, Minus(2, 8))
    const where = Result.getOrThrow(Sql.toWhere(atLeast, { dialect: 'sqlite', foreign }))
    expect(where.params).toEqual([8, 2])
    const found = db
      .prepare(`SELECT "id" FROM "rows" WHERE ${where.text}`)
      .all(...(where.params as Array<SQLInputValue>))
    expect(found.map(each => each['id'])).toEqual(['b'])
  })

  it('binds an argument the lowering writes twice once for each time', () => {
    const twice = lowerings(lowering(Double, { sqlite: n => piece`(${n} + ${n})` }))
    const where = Result.getOrThrow(
      Sql.toWhere(Ord.gte(row.n, Double(3)), { dialect: 'sqlite', foreign: twice }),
    )
    expect(where.params).toEqual([3, 3])
    const found = db
      .prepare(`SELECT "id" FROM "rows" WHERE ${where.text}`)
      .all(...(where.params as Array<SQLInputValue>))
    expect(found.map(each => each['id'])).toEqual(['b'])
  })

  it('binds an aggregate lowering the way it writes its value, once for each time (#691)', () => {
    const Total = Operation.define({
      id: 'app.total',
      version: 1,
      args: [Schema.Number, Schema.Number],
      returns: Schema.Number,
      nulls: 'strict',
      claims: {
        commutative: true,
        associative: true,
        identity: { value: 0, side: 'both' },
      },
    })
    const Part = Schema.Struct({ id: Schema.String, ownerId: Schema.String, n: Schema.Int })
    const Owner = Schema.Struct({ id: Schema.String, parts: Schema.Array(Part) })
    const Parts = Relation.make('Part.ownerId', Part)
    const owner = Path.forSchema(Schema.Struct({ row: Owner })).row
    // The sum of each part's n plus 10, taken for parts with n over 1; the lowering writes it twice.
    // The identity 0, the 10 and the 1 each pick other rows in another's place.
    const twiceSum = Relation.reduce(
      owner,
      Parts,
      Total,
      each => Num.add(each.n, 10),
      each => Ord.gt(each.n, 1),
    )
    const foreign = lowerings(
      lowering(Total, {
        sqlite: (a, b) => piece`(${a} + ${b})`,
        aggregate: { sqlite: x => piece`(SUM(${x}) + SUM(${x}))` },
      }),
    )
    // A reusable SQL fragment can bind twice even if the lowering rendered it once.
    const fold = Path.nodeOf(twiceSum)
    if (!Node.$is('Rows')(fold) || !fold.op) throw new Error('expected a custom fold')
    const bound: number[] = []
    const rendered = foreign.renderAggregate(
      'sqlite',
      fold.op,
      10,
      value => Result.succeed('?' + bound.push(value)),
      parts => parts.join(''),
    )
    expect(Result.getOrThrow(rendered)).toContain('SUM(?1) + SUM(?2)')
    expect(bound).toEqual([10, 10])
    const where = Result.getOrThrow(
      Sql.toWhere(Ord.gt(twiceSum, 25), {
        dialect: 'sqlite',
        table: 'owners',
        relations: [[Parts, { table: 'parts', foreignKey: 'owner_id' }]],
        foreign,
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    const owners = new DatabaseSync(':memory:')
    owners.exec('CREATE TABLE "owners" ("id" TEXT PRIMARY KEY)')
    owners.exec('CREATE TABLE "parts" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "n" INTEGER)')
    for (const id of ['a', 'b']) owners.prepare('INSERT INTO "owners" VALUES (?)').run(id)
    for (const [id, ownerId, n] of [
      ['p1', 'a', 1],
      ['p2', 'a', 2],
      ['p3', 'a', -5],
      ['p4', 'b', 3],
    ] as const) {
      owners.prepare('INSERT INTO "parts" VALUES (?, ?, ?)').run(id, ownerId, n)
    }
    const found = owners
      .prepare(`SELECT "id" FROM "owners" WHERE ${where.text}`)
      .all(...(where.params as Array<SQLInputValue>))
    expect(found.map(each => each['id'])).toEqual(['b'])
  })

  it('refuses a call with no lowering of that version and dialect, naming it', () => {
    const DoubleNine = Operation.define({
      id: 'app.double',
      version: 9,
      args: [Schema.Number],
      returns: Schema.Number,
      nulls: 'strict',
    })
    const none = Sql.toWhere(isBig, { dialect: 'sqlite' })
    expect(Result.isFailure(none) && none.failure.message).toContain('app.double@1')
    const tables = [
      lowerings(),
      lowerings(lowering(DoubleNine, { sqlite: n => n })),
      lowerings(lowering(Double, { postgres: n => n })),
    ]
    for (const foreign of tables) {
      const where = Sql.toWhere(isBig, { dialect: 'sqlite', foreign })
      expect(Result.isFailure(where) && where.failure.message).toContain('app.double@1')
      const drizzleWhere = Drizzle.toWhere(isBig, rows, { dialect: 'sqlite', foreign })
      expect(Result.isFailure(drizzleWhere) && drizzleWhere.failure.message).toContain(
        'app.double@1',
      )
    }
  })
})

describe('the checker and the solver', () => {
  const Strict = Schema.Struct({ n: Schema.Int })
  const s = Path.forSchema(Strict)
  const big = Ord.gt(call<typeof Strict.Type, number>(double, [s.n]), 10)

  it('answer Unknown, never True or False', async () => {
    expect(Abstract.checkInvariant(Strict, big)._tag).toBe('Unknown')
    expect(Abstract.checkInvariant(Strict, Eq.isNot(big, true))._tag).toBe('Unknown')
    const proof = await Effect.runPromise(Prove.invariant(Strict, big))
    expect(proof).toMatchObject({ _tag: 'Unknown', obligation: { value: { kind: 'unsupported' } } })
  }, 30_000)

  it('take a foreign predicate as no value, so a rule over it stays open', () => {
    const flag = Operation.define({
      id: 'app.flag',
      version: 1,
      args: [Schema.Number],
      returns: Schema.Boolean,
      nulls: 'strict',
    }).descriptor
    const flagged = call<typeof Strict.Type, boolean>(flag, [s.n])
    expect(Verdict.isTrue(Abstract.checkInvariant(Strict, Eq.is(flagged, flagged)))).toBe(false)
  })
})
