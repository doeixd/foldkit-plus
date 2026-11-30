import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Expr, Null, Num, Ord, Path } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Prove from '@doeixd/metakit/prove'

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
    expect(Conformance.checkOpSoundness(swapped).ok).toBe(false)
  })

  it('covers every primitive', () => {
    expect(reports.map(report => report.op)).toEqual(Object.keys(coreOps))
    expect(reports).toHaveLength(47)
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
        Expr.any(Null.isNull(row.note), Null.isNotNull(row.note)),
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
 * Disagreements the sweep found and that stand, each with what tells its
 * failures apart. Each has an `it.fails` below, which passes once it is fixed.
 */
const disagreements: ReadonlyArray<
  readonly [name: string, test: (failure: Conformance.OpFailure) => boolean]
> = [
  [
    // `eq.is(1, true)`: evaluation says false; SQLite holds true as 1 and says true, and
    // Postgres raises "operator does not exist: bigint = boolean". The lowering does not
    // refuse operands of different kinds.
    'operands of different kinds compared in SQL',
    failure =>
      (failure.reader === 'postgres' || failure.reader === 'sqlite') &&
      new Set(failure.operands.flatMap(kindOf)).size > 1,
  ],
  [
    // `null.isNull(1)` with every operand a literal: Postgres cannot type a lone `$1`.
    'a call over literals alone in Postgres',
    failure =>
      failure.reader === 'postgres' && failure.claim.includes('could not determine data type'),
  ],
  [
    // `time.addMonths(-(2^53-1), null)`: evaluation gives null; Postgres casts the day to
    // `integer` first and raises "integer out of range".
    'a day past int4 beside a null month count in Postgres',
    failure =>
      failure.op === 'time.addMonths' &&
      failure.reader === 'postgres' &&
      failure.claim.includes('integer out of range'),
  ],
]

const known = (failure: Conformance.OpFailure): boolean =>
  disagreements.some(([, test]) => test(failure))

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
    // Fewer for the solver: each choice opens a Z3 context that is freed only when the
    // JavaScript heap is collected, and about 200 of them fill Z3's 2 GB of memory.
    const solved = await Conformance.checkAllLowerings({ solver, samples: 4 })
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
    expect(report.failures.filter(failure => !known(failure)).slice(0, 5)).toEqual([])
    expect(report.seed).toBe(1)
  })

  it.fails.each(disagreements)('no longer finds %s', (_, test) => {
    expect(failures.filter(test)).toEqual([])
  })

  it('reads every operator in each reader that can lower it', () => {
    const unread = (reader: Conformance.Reader) =>
      [...byOp.values()]
        .filter(report => (report.checkedBy[reader] ?? 0) === 0)
        .map(report => report.op)
    // SQL refuses the list writes whole.
    const listWrites = [
      'arr.append',
      'arr.include',
      'arr.exclude',
      'arr.move',
      'set.union',
      'set.intersect',
      'set.difference',
    ]
    expect(unread('postgres')).toEqual(listWrites)
    expect(unread('sqlite')).toEqual(listWrites)
    // The solver models text and lists by length and count alone, and leaves the rest of
    // these undecided in the four choices drawn by seed 1.
    expect(unread('solver')).toEqual([
      'eq.in',
      'eq.among',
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
      'arr.has',
      'arr.append',
      'arr.move',
      'set.union',
      'set.intersect',
      'set.difference',
    ])
  })
})
