/**
 * Torture: laws a drawn predicate keeps over a drawn table, on Postgres
 * (PGlite) and SQLite (`node:sqlite`), which hold whatever evaluation says:
 *
 * - `p`, `not p` and "`p` is null" part the rows evaluation answers, each in one;
 * - `p and true`, `p or false` and `not not p` keep the rows `p` keeps;
 * - each aggregate over a part is what `evaluate` gives of its rows, and the
 *   counts and sums of the parts add up to the whole's;
 * - a fold over the rows of a row a link reaches is what evaluation gives of
 *   them, and null where the link reaches no row, under every question of it;
 * - no text a term holds or is given is written into its statement;
 * - a chain of one operation, however deep, is answered or refused by name.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * draws. Broken in turn:
 * `pnpm mutate packages/metakit-drizzle/test/torture-laws.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import { Expr, Num, Path } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Operation from '@doeixd/metakit/operation'
import * as Sql from '@doeixd/metakit/sql'
import { dialects, shown, shrink } from '../../metakit/test/support/sqlStress.js'
import * as Drizzle from '../src/index.js'
import { drizzleQuery } from './support/drizzleQuery.js'
import { envs, reachedSql, reachedTables, reachedTerms, userIds } from './support/reachedRows.js'
import {
  ROW,
  build,
  buildOver,
  clash,
  createTable,
  declinedOperations,
  drawRow,
  drawStatedTable,
  drizzleTable,
  givenBefore,
  insertInto,
  open,
  operations,
  reasonOf,
  reportCounts,
  seeded,
  seedOf,
  smaller,
  tally,
  termsOver,
  times,
  under,
  type Database,
  type Env,
  type Given,
  type Row,
  type Spec,
  type Table_,
} from './support/tortureRows.js'

const SEED = seedOf(20261225)
const TABLES = times(40)
const ROWS = 20
const TERMS = 12

const op = (name: string, ...args: ReadonlyArray<Spec>): Spec => ({
  k: 'op',
  kind: 'bool',
  op: name,
  args,
})
const always = (value: boolean): Spec => ({ k: 'lit', kind: 'bool', value })
type Predicate = Expr.Expr<Env, boolean | null>
// cast: the spec's kind is `bool`.
const predicate = (table: Table_, spec: Spec) => build(table, spec) as Predicate

const numberOf = (value: unknown): unknown =>
  typeof value === 'bigint' || (typeof value === 'string' && value !== '') ? Number(value) : value

/** Integers added exactly: two parts may pass 2^53 on the way to a whole within it, where a double rounds. */
const addsUp = (parts: ReadonlyArray<number>, whole: number): boolean =>
  parts.reduce((sum, part) => sum + BigInt(part), 0n) === BigInt(whole)

it('parts add up exactly, though two of them pass 2^53 on the way', () => {
  // What Postgres answered at seed e60d64a, and a sum of doubles called wrong by one.
  expect(addsUp([9007199254740990, 4294967309, -9007199254737983], 4294970316)).toBe(true)
  expect(addsUp([9007199254740990, 4294967309, -9007199254737983], 4294970317)).toBe(false)
})

const folds = ['count', 'any', 'every', 'sum', 'min', 'max'] as const
type Fold = (typeof folds)[number]
const aggregate = (fold: Fold, table: Table_, spec: Spec, given: Given): Rows.Aggregate<Row> => {
  const body = (row: object) =>
    buildOver(
      path => under(row, path),
      slot => Expr.lit(given[slot]),
      spec,
    ) as never // cast: a fold is drawn with a body of the kind it takes
  const make = Rows[fold] as (
    schema: Table_['schema'],
    body: (row: object) => never,
  ) => Rows.Aggregate<Row> // cast: one shape for the six
  return make(table.schema, body)
}

describe.each(dialects)('%s', dialect => {
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
  }, 60_000)
  afterAll(() => db.close())

  /** The rows a statement keeps, or why there are none to speak of. */
  const kept = async (table: Table_, spec: Spec, given: Given) => {
    const lowered = Sql.toWhere(predicate(table, spec), { dialect, env: { given } })
    if (Result.isFailure(lowered)) return reasonOf(lowered.failure.message)
    const ran = await db.run(
      `SELECT "${ROW}" FROM "t" WHERE ${lowered.success.text} ORDER BY "${ROW}"`,
      lowered.success.params,
    )
    return Result.isFailure(ran)
      ? [`raised ${ran.failure}`]
      : ran.success.map(each => Number(each[ROW]))
  }

  /** The laws `spec` breaks over the table as it stands, or the reason it is declined. */
  const broken = async (table: Table_, spec: Spec, rows: ReadonlyArray<Row>, given: Given) => {
    if (Result.isFailure(Result.try(() => build(table, spec)))) return 'a builder refuses it'

    const parts: Array<ReadonlyArray<unknown>> = []
    for (const each of [spec, op('not', spec), op('isNone', spec)]) {
      const said = await kept(table, each, given)
      if (typeof said === 'string') return said
      parts.push(said)
    }
    const answered = [...rows.keys()].filter(row =>
      Result.isSuccess(Expr.evalResult(build(table, spec), { row: rows[row]!, given })),
    )
    const laws: Array<string> = []
    const all = parts.flat().sort((a, b) => Number(a) - Number(b))
    if (shown(all) !== shown(answered)) {
      laws.push(`parts ${shown(parts)} are not the rows answered ${shown(answered)}`)
    }
    for (const [name, each] of [
      ['p and true', op('and', spec, always(true))],
      ['p or false', op('or', spec, always(false))],
      ['not not p', op('not', op('not', spec))],
    ] as const) {
      const same = await kept(table, each, given)
      if (shown(same) !== shown(parts[0]))
        laws.push(`${name} keeps ${shown(same)}, p ${shown(parts[0])}`)
    }
    return { laws, parts }
  }

  it('a predicate, its negation and its absence part the rows, and folds of the parts add up', async () => {
    const draw = seeded(SEED + (dialect === 'postgres' ? 61 : 62))
    const found: Array<string> = []
    const counts = tally()
    const declined = tally()
    const walk = walkUntil(TABLES, () => ({
      predicate: [counts.of('predicate'), TABLES * 5],
      parted: [counts.of('parted'), TABLES],
      ...Object.fromEntries(folds.map(fold => [fold, [counts.of(fold), TABLES]])),
      'added up': [counts.of('added up'), TABLES / 4],
    }))
    for (const _ of walk) {
      const table = drawStatedTable(draw, dialect)
      if (clash(table, dialect) !== 'none') continue
      const rows = Array.from({ length: ROWS }, () => drawRow(table, draw))
      await db.exec('DROP TABLE IF EXISTS "t"')
      await db.exec(createTable(table, dialect, 't'))
      await insertInto(db, table, 't', rows)
      const terms = termsOver(table, draw, dialect, rows, declinedOperations)
      for (let at = 0; at < TERMS; at++) {
        const spec = terms.term('bool', draw.pick([1, 2, 3]))
        const given = terms.given()
        const said = await broken(table, spec, rows, given)
        if (typeof said === 'string') {
          declined.add(said)
          continue
        }
        counts.add('predicate')
        if (said.parts.filter(part => part.length > 0).length > 1) counts.add('parted')
        if (said.laws.length > 0) {
          const small = await shrink(spec, smaller, async each => {
            const again = await broken(table, each, rows, given)
            return typeof again !== 'string' && again.laws.length > 0
          })
          const fault = await broken(table, small, rows, given)
          found.push(
            `seed ${SEED} ${dialect} ${JSON.stringify(small)}\n  ${table.label}\n  given ${shown(given)}\n  ${typeof fault === 'string' ? fault : fault.laws.join('\n  ')}`,
          )
          continue
        }
        const fold = draw.pick(folds)
        const body = terms.term(
          fold === 'count' || fold === 'any' || fold === 'every' ? 'bool' : 'num',
          draw.pick([0, 0, 1, 2]),
        )
        const drawn = Result.try(() => aggregate(fold, table, body, given))
        if (Result.isFailure(drawn)) {
          // A sum takes integers alone, and a match the labels its Schema lists.
          counts.add(`${fold} unbuilt`)
          continue
        }
        const made = drawn.success
        const lowered = RowsSql.toSql(made, {
          dialect,
          sqliteSum: { maxRows: ROWS, maxAbsContribution: Number.MAX_SAFE_INTEGER },
        })
        if (Result.isFailure(lowered)) {
          declined.add(reasonOf(lowered.failure.message))
          continue
        }
        const { value, refused } = lowered.success
        const over = async (part: ReadonlyArray<unknown>) => {
          const test = Option.match(refused, {
            onNone: () => '',
            onSome: ({ text }) => `, ${text} AS "r"`,
          })
          const ran = await db.run(
            `SELECT ${value.text} AS "v"${test} FROM "t" WHERE "${ROW}" IN (${[-1, ...part].join(', ')})`,
            [
              ...value.params,
              ...Option.match(refused, { onNone: () => [], onSome: each => each.params }),
            ],
          )
          if (Result.isFailure(ran)) return { raised: ran.failure }
          const [answer] = ran.success
          return Boolean(answer?.['r'])
            ? { refused: true }
            : {
                value: numberOf(
                  typeof answer?.['v'] === 'boolean' ? Number(answer['v']) : answer?.['v'],
                ),
              }
        }
        const wanted = (part: ReadonlyArray<unknown>) => {
          const answer = Result.try((): unknown => {
            const value: unknown = Rows.evaluate(
              made,
              part.map(row => rows[Number(row)]!),
            )
            return Option.isOption(value) ? Option.getOrNull(value) : value
          })
          return Result.isFailure(answer)
            ? { refused: true }
            : {
                value:
                  typeof answer.success === 'boolean' ? Number(answer.success) : answer.success,
              }
        }
        const whole = said.parts.flat()
        const answers: Array<unknown> = []
        for (const part of [...said.parts, whole]) {
          const got = await over(part)
          const want = wanted(part)
          answers.push('value' in got ? got.value : undefined)
          counts.add(`${fold}${'refused' in want ? ' refused' : ''}`)
          const same = (one: unknown) => shown(one === 0 ? 0 : one)
          if (
            'value' in got && 'value' in want
              ? same(got.value) === same(want.value)
              : shown(got) === shown(want)
          )
            continue
          found.push(
            `seed ${SEED} ${dialect} ${fold} of ${JSON.stringify(body)} over rows ${shown(part)}\n  ${table.label}\n  given ${shown(given)}\n  evaluation ${shown(want)}, database ${shown(got)}\n  ${value.text.slice(0, 500)}`,
          )
          break
        }
        if (
          (fold === 'count' || fold === 'sum') &&
          answers.length === 4 &&
          !answers.includes(undefined)
        ) {
          const [a, b, c, total] = answers.map(Number) as [number, number, number, number]
          counts.add('added up')
          if (!addsUp([a, b, c], total))
            found.push(`${dialect} ${fold}: ${a} + ${b} + ${c} is not ${total}`)
        }
      }
    }
    reportCounts({
      file: 'laws',
      dialect,
      seed: SEED,
      counts: counts.all(),
      declined: declined.all(),
    })
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 8).join('\n')}`,
    ).toBe('')
    expect(walk.short()).toEqual([])
  }, 600_000)

  it('a fold over the rows of a row a link reaches answers as evaluation does, and null where it reaches none', async () => {
    await db.exec(reachedTables(dialect))
    const seen = tally()
    const declined = tally()
    const found: Array<string> = []
    // A boolean is 1 or 0 on SQLite, and a sum a text of digits on Postgres.
    const flat = (value: unknown) => {
      const number = value === null ? Number.NaN : Number(value)
      return Number.isNaN(number) ? value : number
    }
    const held = (name: string, want: unknown, got: Result.Result<unknown, string>) => {
      const said = shown(Result.getOrElse(got, why => why))
      if (said !== shown(want)) found.push(`${name}: evaluation ${shown(want)}, database ${said}`)
    }
    for (const [name, term] of reachedTerms) {
      const value = reachedSql(term, dialect, 'value')
      const truth = reachedSql(term, dialect, 'truth')
      if (Result.isFailure(value) || Result.isFailure(truth)) {
        declined.add(reasonOf(Result.isFailure(value) ? value.failure : name))
        continue
      }
      seen.add('lowered')
      const said = envs.map(env => Expr.evalResult(term, env))
      for (const each of said) seen.add(Result.isFailure(each) ? 'refused' : 'answered')
      const wanted = said.map(each => Result.getOrElse(each, () => null))
      const values = await db.run(`SELECT "id", ${value.success} AS "v" FROM "users"`)
      held(
        name,
        wanted.map(flat),
        Result.map(values, rows =>
          userIds.map(id => flat(rows.find(each => each['id'] === id)?.['v'])),
        ),
      )
      if (!wanted.some(each => typeof each === 'boolean')) continue
      const kept = await db.run(`SELECT "id" FROM "users" WHERE ${truth.success}`)
      held(
        `where ${name}`,
        userIds.filter((_, at) => wanted[at] === true),
        Result.map(kept, rows => userIds.filter(id => rows.some(each => each['id'] === id))),
      )
    }
    reportCounts({
      file: 'laws, reached',
      dialect,
      counts: seen.all(),
      declined: declined.all(),
    })
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 12).join('\n')}`,
    ).toBe('')
    expect(seen.of('lowered')).toBeGreaterThan(200)
    expect(seen.of('refused')).toBeGreaterThan(100)
  }, 120_000)

  it('no text a term holds or is given is written into its statement', () => {
    const draw = seeded(SEED + 63)
    let marks = 0
    const mark = () => `mark${marks++}'"$1?`
    const marked = (spec: Spec): Spec =>
      spec.k === 'lit' && spec.kind === 'text'
        ? { ...spec, value: mark() }
        : spec.k === 'op'
          ? {
              ...spec,
              args: spec.args.map(marked),
              ...(spec.held === undefined
                ? {}
                : { held: spec.held.map(each => (typeof each === 'string' ? mark() : each)) }),
            }
          : spec
    let bound = 0
    const walk = walkUntil(TABLES, () => ({ bound: [bound, TABLES] }))
    for (const _ of walk) {
      const table = drawStatedTable(draw, dialect)
      if (clash(table, dialect) !== 'none') continue
      const terms = termsOver(table, draw, dialect, [], declinedOperations)
      for (let at = 0; at < TERMS * 2; at++) {
        const drawn = Result.try(() =>
          predicate(table, marked(terms.term('bool', draw.pick([1, 2, 3])))),
        )
        // A label is one the Schema lists, so a builder refuses a mark in its place.
        if (Result.isFailure(drawn)) continue
        const term = drawn.success
        const options = { dialect, env: { given: { ...terms.given(), t: mark() } } }
        type Said = Result.Result<
          { readonly text: string; readonly params: ReadonlyArray<unknown> },
          unknown
        >
        const statements: ReadonlyArray<Said> = [
          Sql.toWhere(term, options),
          Sql.toValue(term, options),
          Result.map(Drizzle.toWhere(term, drizzleTable(table, dialect, 't'), options), sql =>
            drizzleQuery(dialect, sql),
          ),
        ]
        for (const said of statements) {
          if (Result.isFailure(said)) continue
          expect(said.success.text).not.toContain('mark')
          if (said.success.params.some(each => String(each).includes('mark'))) bound++
        }
      }
    }
    expect(walk.short()).toEqual([])
  }, 600_000)

  // `max`, `min` and `abs` are left out: open fault ST-5, below.
  const chained: ReadonlyArray<readonly [string, Spec]> = [
    ['add', { k: 'lit', kind: 'num', value: 1 }],
    ['neg', { k: 'lit', kind: 'num', value: 1 }],
    ['concat', { k: 'lit', kind: 'text', value: 'a' }],
    ['lower', { k: 'lit', kind: 'text', value: 'a' }],
    ['trim', { k: 'lit', kind: 'text', value: 'a' }],
    ['not', always(true)],
    ['and', always(true)],
    ['or', always(false)],
  ]
  it.each(chained)(
    'a chain of %s is answered or refused by name at any depth',
    async (name, leaf) => {
      const table = drawStatedTable(seeded(SEED + 64), dialect)
      const given: Given = { ...givenBefore, n: 0, t: '', b: false }
      const slot: Spec = {
        k: 'given',
        kind: leaf.kind,
        slot: leaf.kind === 'num' ? 'n' : leaf.kind === 'text' ? 't' : 'b',
      }
      const args = operations[name]!.args.length
      let answered = 0
      let refused = 0
      for (const depth of [2, 20, 100, 200, 300, 390, 398, 399, 400, 401, 500, 1000]) {
        let spec: Spec = slot
        for (let at = 0; at < depth; at++) {
          spec = { k: 'op', kind: leaf.kind, op: name, args: args === 1 ? [spec] : [spec, leaf] }
        }
        const term = build(table, spec)
        const lowered = Sql.toValue(term, { dialect, env: { given } })
        if (Result.isFailure(lowered)) {
          refused++
          continue
        }
        answered++
        const ran = await db.run(`SELECT ${lowered.success.text} AS "v"`, lowered.success.params)
        const [answer] = Result.getOrThrowWith(
          ran,
          why => new Error(`${name} ${depth} deep: ${why}`),
        )
        const want = Result.getOrThrow(Expr.evalResult(term, { row: {}, given }))
        const plain = (value: unknown) =>
          numberOf(typeof value === 'boolean' ? Number(value) : value)
        expect(plain(answer?.['v']), `${depth} deep`).toBe(plain(want))
      }
      expect(answered).toBeGreaterThan(2)
      expect(refused).toBeGreaterThan(1)
    },
  )
})

// Open fault ST-5 (#964), reported to the owner of packages/metakit/src/ops: each holds its operand
// twice, and evaluation works it out once for each, so a level more is twice the calls.
describe('an operand is worked out a few times a level, 12 deep', () => {
  const Same = Operation.define({
    id: 'torture.same',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
    nulls: 'strict',
  })
  const { row } = Path.forEnv({ row: Schema.Struct({ n: Schema.Int }) })
  const calls = (level: (of: Expr.Expr<{ row: { n: number } }, number>) => typeof of): number => {
    let counted = 0
    const foreign = Operation.implementations(
      'torture',
      Operation.implement(Same, n => {
        counted++
        return n
      }),
    )
    let term: Expr.Expr<{ row: { n: number } }, number> = Same(row.n)
    for (let at = 0; at < 12; at++) term = level(term)
    const answer = Expr.evalResult(term, { row: { n: 1 } }, { foreign })
    if (!Result.isSuccess(answer) || answer.success !== 1) throw new Error('not evaluated')
    return counted
  }
  it('addition calls it once', () => expect(calls(of => Num.add(of, 0))).toBe(1))
  // Counted here, so that a term that is not evaluated is an error and not a failure expected.
  const counted = [
    ['max', calls(of => Num.max(of, 1))],
    ['min', calls(of => Num.min(of, 1))],
    ['abs', calls(of => Num.abs(of))],
  ] as const
  it.fails.each(counted)('ST-5: %s, which called it %i times', (_, times) => {
    expect(times).toBeLessThanOrEqual(4 * 12)
  })
})
