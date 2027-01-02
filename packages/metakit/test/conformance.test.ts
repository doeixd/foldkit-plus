import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Expr, Opt, Num, Ord, Path } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Prove from '@doeixd/metakit/prove'
import { choices } from '../src/conformanceSamples.js'
import { boundary, evaluationBoundary, shapeCounts, shapes } from './support/shapes.js'
import { coreOp } from '../src/ops/coreOp.js'

describe('metakit/conformance (Galois & partial-eval soundness)', () => {
  const reports = Conformance.checkAllOps()

  it.each(reports)('holds $op to one answer over the awkward values', report => {
    expect(report.failures.slice(0, 5)).toEqual([])
    expect(report.checked).toBeGreaterThan(20)
  })

  it('checks the operator it is given and reports that operator', () => {
    const report = Conformance.checkOpSoundness(coreOps['str.concat'])
    expect(report.op).toBe('str.concat')
    expect(report.ok).toBe(true)
  })

  it('holds the operator it is given, not the one its id names', () => {
    const swapped = { ...coreOps['num.add'], evaluate: coreOps['num.sub'].evaluate }
    expect(Conformance.checkOpSoundness(coreOp(swapped)).ok).toBe(false)
  })

  it('refuses an operator MetaKit did not make, whose readers would all agree by refusing it', () => {
    expect(() => Conformance.checkOpSoundness({ ...coreOps['num.add'] })).toThrow(
      'the operator "num.add" this copy of MetaKit did not make',
    )
  })

  it("draws each of row 78's shapes that an operator alone can hold", () => {
    const drawn = shapeCounts([
      ...boundary(evaluationBoundary),
      shapes.controlText,
      shapes.pastSafeRange,
      shapes.listOfLists,
      shapes.calendarEnds,
      shapes.nullContainer,
      shapes.computedIndex,
    ])
    const listWrites: ReadonlyArray<string> = ['arr.append', 'arr.include', 'arr.exclude']
    const pastSchemas: ReadonlyArray<Schema.Top> = shapes.pastSafeRange.schemas.map(
      each => each.schema,
    )
    for (const op of Object.values(coreOps)) {
      for (const chosen of choices(op)) {
        const values = chosen.map(each => each.value)
        const among = (pool: ReadonlyArray<unknown>) => values.some(value => pool.includes(value))
        if (among(shapes.controlText.values)) drawn.drew(shapes.controlText)
        if (chosen.some(each => Option.exists(each.schema, s => pastSchemas.includes(s)))) {
          drawn.drew(shapes.pastSafeRange)
        }
        if (among(shapes.listOfLists.values)) drawn.drew(shapes.listOfLists)
        if (
          (op.id === 'arr.at' || op.id === 'arr.with') &&
          chosen[1] !== undefined &&
          shapes.computedIndex.values.some(index => Object.is(index, chosen[1]!.value))
        ) {
          drawn.drew(shapes.computedIndex)
        }
        if (
          op.id.startsWith('time.') &&
          among([...shapes.calendarEnds.days, ...shapes.calendarEnds.months])
        ) {
          drawn.drew(shapes.calendarEnds)
        }
        if (
          listWrites.includes(op.id) &&
          values[0] === shapes.nullContainer.container &&
          among(shapes.nullContainer.elements)
        ) {
          drawn.drew(shapes.nullContainer)
        }
      }
    }
    expect(drawn.missing(), JSON.stringify(drawn.report())).toEqual([])
  })

  it('covers every primitive', () => {
    expect(reports.map(report => report.op)).toEqual(Object.keys(coreOps))
    expect(reports).toHaveLength(52)
  })

  it.each(reports)(
    'holds $op in partial evaluation, the Tier 3 checker and, for a boolean, the judge',
    report => {
      const { residual, tier3, judge } = report.checkedBy
      expect(residual).toBeGreaterThan(0)
      expect(tier3).toBeGreaterThan(0)
      expect(judge !== undefined).toBe(coreOps[report.op].returns === 'boolean')
    },
  )

  it('verifies Tier 2 residualize & judge soundness against Tier 1 eval over Arbitrary environments', () => {
    const Account = Schema.Struct({
      id: Schema.String,
      balance: Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 })),
      reserved: Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 })),
      status: Schema.Literals(['open', 'frozen']),
      note: Schema.NullOr(Schema.String),
    })
    const Principal = Schema.Struct({
      userId: Schema.String,
      role: Schema.Literals(['owner', 'admin', 'guest']),
    })
    const Env = Schema.Struct({ row: Account, principal: Principal })

    const CanWithdraw = Expr.in({ row: Account, principal: Principal }, ({ row, principal }) =>
      Expr.all(
        Eq.is(row.status, 'open'),
        Expr.any(Eq.is(principal.role, 'admin'), Eq.is(row.id, principal.userId)),
        Ord.between(Num.clamp(row.balance, 0, 50), 0, 50),
        Expr.any(Opt.isNone(row.note), Opt.isSome(row.note)),
      ),
    )

    // Mask 1: only row known (client-side guard splitting)
    const r1 = Conformance.checkResidualizeSoundness(CanWithdraw, Env, env => ({ row: env.row }), {
      samples: 50,
    })
    expect(r1.ok).toBe(true)
    expect(r1.checked).toBe(50)

    // Mask 2: only principal known
    const r2 = Conformance.checkResidualizeSoundness(
      CanWithdraw,
      Env,
      env => ({ principal: env.principal }),
      { samples: 50 },
    )
    expect(r2.ok).toBe(true)

    // Mask 3: partial nested fields (only status and note known)
    const r3 = Conformance.checkResidualizeSoundness(
      CanWithdraw,
      Env,
      env => ({ row: { status: env.row.status, note: env.row.note } }),
      { samples: 50 },
    )
    expect(r3.ok).toBe(true)
  })

  it('reports the first environment where the residual gives a different answer', () => {
    const Env = Schema.Struct({ count: Schema.Literals([2, 3]) })
    const { count } = Path.forSchema(Env)
    const otherCount = ({ count }: typeof Env.Type): typeof Env.Type => ({
      count: count === 2 ? 3 : 2,
    })

    const report = Conformance.checkResidualizeSoundness(count, Env, otherCount, { samples: 5 })
    expect(report).toMatchObject({ ok: false, checked: 1, seed: 1 })
    const mismatch = report.mismatch
    if (mismatch === undefined) throw new Error('Expected the counterexample')
    expect(mismatch.full).toEqual(Result.succeed(mismatch.env.count))
    expect(mismatch.residual).toEqual(Result.succeed(otherCount(mismatch.env).count))
  })

  it('draws the same environments from the same seed', () => {
    const Env = Schema.Struct({ count: Schema.Int })
    const { count } = Path.forSchema(Env)
    const seen: Array<number> = []
    const record = (env: typeof Env.Type) => {
      seen.push(env.count)
      return env
    }
    Conformance.checkResidualizeSoundness(count, Env, record, { samples: 8, seed: 7 })
    const first = seen.splice(0)
    Conformance.checkResidualizeSoundness(count, Env, record, { samples: 8, seed: 7 })
    expect(seen).toEqual(first)
    Conformance.checkResidualizeSoundness(count, Env, record, { samples: 8, seed: 8 })
    expect(seen.slice(8)).not.toEqual(first)
  })
})

const postgres = (pg: PGlite): Conformance.SqlRunner => ({
  dialect: 'postgres',
  evaluate: async statements => {
    const answers: Array<Result.Result<unknown, unknown>> = []
    for (const { text, params } of statements) {
      try {
        const found = await pg.query<{ v: unknown }>(text, [...params])
        answers.push(Result.succeed(found.rows[0]?.v ?? null))
      } catch (error) {
        answers.push(Result.fail(error))
      }
    }
    return answers
  },
})

const sqliteParam = (value: unknown): SQLInputValue => {
  if (value === null || typeof value === 'number' || typeof value === 'string') return value
  throw new Error(`a parameter SQLite does not bind: ${String(value)}`)
}

const sqlite = (db: DatabaseSync): Conformance.SqlRunner => ({
  dialect: 'sqlite',
  evaluate: async statements =>
    statements.map(({ text, params }) => {
      try {
        const row = db.prepare(text).get(...params.map(sqliteParam))
        return Result.succeed(row?.['v'] ?? null)
      } catch (error) {
        return Result.fail(error)
      }
    }),
})

it.each(['UTF-8', 'UTF-16le', 'UTF-16be'])(
  'SQLite conformance checks database encoding before counting samples on %s',
  async encoding => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec("PRAGMA encoding = '" + encoding + "'; CREATE TABLE items (value TEXT)")
      // A boolean alone would pass even on a database that loses text.
      const report = await Conformance.checkOpLowerings(coreOps['bool.and'], {
        sql: [sqlite(db)],
        samples: 2,
      })
      expect(report.failures).toEqual([])
      if (encoding === 'UTF-8') {
        expect(report.ok).toBe(true)
        expect(report.checkedBy).toEqual({ sqlite: 4 })
      } else {
        expect(report.ok).toBe(false)
        expect(report.checked).toBe(0)
        expect(report.uncompared.map(read => read.reads)).toEqual([
          'the value',
          'whether a WHERE holds',
        ])
        for (const read of report.uncompared) expect(read.reason).toContain('UTF-8')
      }
    } finally {
      db.close()
    }
  },
)

/** The kind of value an operand's sample holds, null ones by their column; none for a bare null literal. */
const kindOf = (label: string): ReadonlyArray<string> => {
  if (label.startsWith('the literal ')) {
    const value: unknown = JSON.parse(label.slice('the literal '.length))
    const values = Array.isArray(value) ? value : [value]
    return values.flatMap(each => (each === null ? [] : [typeof each]))
  }
  if (/boolean|^true|^false/.test(label)) return ['boolean']
  if (/text|^"/.test(label)) return ['string']
  if (/item/.test(label)) return ['string']
  return ['number']
}

/**
 * Disagreements the sweep found and the lowerings now settle (#694), each with
 * what tells its failures apart, so a return names its cause.
 */
const settled: ReadonlyArray<
  readonly [name: string, test: (failure: Conformance.OpFailure) => boolean]
> = [
  [
    // `eq.is(1, true)`: evaluation says false; SQLite holds true as 1 and says true, and
    // Postgres raises "operator does not exist: bigint = boolean". The lowering refuses
    // operands of different kinds.
    'operands of different kinds compared in SQL',
    failure =>
      (failure.reader === 'postgres' || failure.reader === 'sqlite') &&
      new Set(failure.operands.flatMap(kindOf)).size > 1,
  ],
  [
    // `null.isNull(1)` with every operand a literal: Postgres cannot type a lone `$1`, so
    // the lowering casts each literal by its kind.
    'a call over literals alone in Postgres',
    failure =>
      failure.reader === 'postgres' && failure.claim.includes('could not determine data type'),
  ],
  [
    // `time.addMonths(-(2^53-1), null)`: evaluation gives null; Postgres casts the day to
    // `integer` and raises "integer out of range" unless null decides first.
    'a day past int4 beside a null month count in Postgres',
    failure =>
      failure.op === 'time.addMonths' &&
      failure.reader === 'postgres' &&
      failure.claim.includes('integer out of range'),
  ],
]

describe('metakit/conformance: the SQL lowerings and the solver answer as evaluation does', () => {
  let pg: PGlite
  let db: DatabaseSync
  const byOp = new Map<string, Conformance.LoweringReport>()
  const failures: Array<Conformance.OpFailure> = []

  beforeAll(async () => {
    pg = new PGlite()
    db = new DatabaseSync(':memory:')
    const solver = Effect.runSync(
      Effect.gen(function* () {
        return yield* Prove.Solver
      }),
    )
    const sql = await Conformance.checkAllLowerings({ sql: [postgres(pg), sqlite(db)] })
    const solved = await Conformance.checkAllLowerings({ solver })
    for (const [index, report] of sql.entries()) {
      const other = solved[index]!
      byOp.set(report.op, {
        ...report,
        checkedBy: { ...report.checkedBy, ...other.checkedBy },
        failures: [...report.failures, ...other.failures],
      })
      failures.push(...report.failures, ...other.failures)
    }
  }, 300_000)
  afterAll(async () => {
    db.close()
    await pg.close()
  })

  it.each(Object.keys(coreOps))('%s', id => {
    const report = byOp.get(id)
    if (report === undefined) throw new Error(`no report for ${id}`)
    expect(report.failures.slice(0, 5)).toEqual([])
    expect(report.seed).toBe(1)
  })

  it.each(settled)('finds no %s', (_, test) => {
    expect(failures.filter(test)).toEqual([])
  })

  it('reads every operator in each reader that can lower it', () => {
    const unread = (reader: Conformance.Reader) =>
      [...byOp.values()]
        .filter(report => (report.checkedBy[reader] ?? 0) === 0)
        .map(report => report.op)
    // SQL refuses whole collection values, computed indexes, and fields of record expressions.
    const unsupportedSql = [
      'arr.append',
      'arr.include',
      'arr.exclude',
      'arr.move',
      'arr.at',
      'arr.with',
      'set.union',
      'set.intersect',
      'set.difference',
      'rec.make',
      'rec.get',
      'value.as',
    ]
    expect(unread('postgres')).toEqual(unsupportedSql)
    expect(unread('sqlite')).toEqual(unsupportedSql)
    // The solver models text and lists by length and count alone, and leaves the rest of
    // these undecided in the twenty-four choices drawn by seed 1.
    expect(unread('solver')).toEqual([
      'str.lowerAscii',
      'str.upperAscii',
      'str.trim',
      'str.concat',
      'str.lt',
      'str.lte',
      'str.gt',
      'str.gte',
      'time.addMonths',
      'time.startOfMonth',
      'str.startsWith',
      'str.endsWith',
      'str.contains',
      'arr.move',
      'arr.at',
      'arr.with',
      'rec.make',
      'rec.get',
      'value.as',
    ])
  })
})
