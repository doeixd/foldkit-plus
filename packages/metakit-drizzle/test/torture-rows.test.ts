/**
 * Torture: a random row Schema, rows of hard values and random terms over the
 * row, asked through every door that reads one row, on Postgres (PGlite) and
 * SQLite (`node:sqlite`). What each says is evaluation's answer or a refusal
 * by name (`LowerUnsupportedError`): a throw, a database's error over rows
 * evaluation answers, and another answer are faults. The Schema is the
 * draw here (`support/tortureRows.ts`): absence forms, structs in structs,
 * tagged unions, lists and sets, and names that need quoting or meet once
 * flattened. `sql-stress-where-value.test.ts` asks more terms of one row.
 *
 * - `Sql.toWhere`, `Drizzle.toWhere` and the stored statement keep the rows
 *   evaluation answers true at, with values as literals and as parameters.
 * - `Sql.toValue` and `Drizzle.toValue` give each row's value.
 * - A stored statement is kept under one set of parameters and read back
 *   under another.
 * - `queryReadiness` says ready where `Sql.toWhere` lowers for Postgres.
 * - A `CHECK` of the term stores the rows the refined Schema admits.
 * - Two places of one name are refused by every door.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * draws; a failure prints its seed. Broken in turn:
 * `pnpm mutate packages/metakit-drizzle/test/torture-rows.mutations.ts`.
 */
import { Cause, Effect, Exit, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import { Expr, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { queryReadiness } from '@doeixd/metakit/graph/readiness'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as Drizzle from '../src/index.js'
import {
  agrees,
  dialects,
  shown,
  shrink,
  sqlValue,
  valueSelect,
  type Outcome,
} from '../../metakit/test/support/sqlStress.js'
import { drizzleQuery } from './support/drizzleQuery.js'
import {
  childOf,
  ROW,
  build,
  clash,
  createTable,
  drawRow,
  drawTable,
  drizzleTable,
  insertInto,
  open,
  operations,
  partsOf,
  readPlace,
  refinedBy,
  binder,
  formsOf,
  givenBefore,
  readsBound,
  reasonOf,
  reportCounts,
  tally,
  seedOf,
  seeded,
  smaller,
  tableOf,
  termsOver,
  times,
  type Database,
  type Dialect,
  type Env,
  type Given,
  type Row,
  type Spec,
  type Table_,
} from './support/tortureRows.js'

const SEED = seedOf(20261225)
const TABLES = times(60)
const ROWS = 24
const TERMS = 14
const BOUND = 50

type Fragment = { readonly text: string; readonly params: ReadonlyArray<unknown> }
type Said =
  | ({ readonly _tag: 'sql' } & Fragment)
  | { readonly _tag: 'refused'; readonly message: string }
  | { readonly _tag: 'threw'; readonly message: string }

const doors = [
  'Sql.toWhere',
  'Drizzle.toWhere',
  'stored toWhere',
  'Sql.toValue',
  'Drizzle.toValue',
  'stored toValue',
] as const
type Door = (typeof doors)[number]
const isWhere = (door: Door) => door.endsWith('toWhere')

const said = (lower: () => Result.Result<Fragment, { readonly message: string }>): Said => {
  try {
    const lowered = lower()
    return Result.isSuccess(lowered)
      ? { _tag: 'sql', text: lowered.success.text, params: lowered.success.params }
      : { _tag: 'refused', message: lowered.failure.message }
  } catch (error) {
    return { _tag: 'threw', message: String(error) }
  }
}

const ask = async (
  door: Door,
  dialect: Dialect,
  table: Table_,
  spec: Spec,
  given: Given,
): Promise<Said> => {
  const expr = build(table, spec)
  // cast: a `WHERE` door is asked only of a term of kind `bool`.
  const predicate = expr as Expr.Expr<Env, boolean | null>
  const options = { dialect, env: { given } }
  const drizzle = (made: ReturnType<typeof Drizzle.toValue>) =>
    Result.map(made, sql => drizzleQuery(dialect, sql))
  switch (door) {
    case 'Sql.toWhere':
      return said(() => Sql.toWhere(predicate, options))
    case 'Sql.toValue':
      return said(() => Sql.toValue(expr, options))
    case 'Drizzle.toWhere':
      return said(() =>
        drizzle(Drizzle.toWhere(predicate, drizzleTable(table, dialect, 't'), options)),
      )
    case 'Drizzle.toValue':
      return said(() => drizzle(Drizzle.toValue(expr, drizzleTable(table, dialect, 't'), options)))
    case 'stored toWhere':
    case 'stored toValue': {
      const lower = (under: Given) =>
        door === 'stored toWhere'
          ? SqlStored.toWhere(predicate, { dialect, env: { given: under } })
          : SqlStored.toValue(expr, { dialect, env: { given: under } })
      const kept = await Effect.runPromiseExit(
        Effect.result(lower(givenBefore)).pipe(
          Effect.andThen(Effect.result(lower(given))),
          Effect.provide(Artifact.EvidenceStore.layerMemory),
        ),
      )
      return Exit.match(kept, {
        onFailure: cause => ({ _tag: 'threw', message: Cause.pretty(cause) }),
        onSuccess: answer => said(() => Result.map(answer, ({ sql }) => sql)),
      })
    }
  }
}

const evaluate = (expr: Expr.Expr<Env, unknown>, row: Row, given: Given): Outcome => {
  const result = Expr.evalResult(expr, { row, given })
  return Result.isSuccess(result)
    ? { refused: false, value: result.success }
    : { refused: true, reason: result.failure.reason }
}

const valueKind = (spec: Spec) =>
  spec.kind === 'num' ? 'number' : spec.kind === 'bool' ? 'boolean' : 'text'

/** A statement over one row alone, which neither planner may ask of another. */
const oneRow = (index: number) =>
  `(SELECT * FROM "t" WHERE "${ROW}" = ${index} LIMIT 1 OFFSET 0) AS "t"`

interface Fault {
  readonly door: string
  readonly spec: Spec
  readonly row: number
  readonly sql: string
  readonly want: string
  readonly got: string
}

/** Whether `door` parts from evaluation on the row at `index`, and what each said. */
const onRow = async (
  db: Database,
  door: Door,
  table: Table_,
  spec: Spec,
  given: Given,
  row: Row,
  index: number,
): Promise<Fault | undefined> => {
  const lowered = await ask(door, db.dialect, table, spec, given)
  if (lowered._tag === 'refused') return undefined
  const fault = { door, spec, row: index }
  if (lowered._tag === 'threw') {
    return { ...fault, sql: '', want: 'an answer or a refusal by name', got: lowered.message }
  }
  const want = evaluate(build(table, spec), row, given)
  const got = await db.run(
    isWhere(door)
      ? `SELECT "${ROW}" FROM ${oneRow(index)} WHERE ${lowered.text}`
      : `SELECT ${valueSelect(db.dialect, valueKind(spec), lowered.text)} AS "v" FROM ${oneRow(index)}`,
    lowered.params,
  )
  const ok = isWhere(door)
    ? Result.isSuccess(got) && (got.success.length === 1) === (!want.refused && want.value === true)
    : agrees(
        valueKind(spec),
        want,
        Result.map(got, found => found[0]?.['v'] ?? null),
      )
  return ok
    ? undefined
    : {
        ...fault,
        sql: `${lowered.text} -- ${shown(lowered.params)}`,
        want: want.refused ? `refused (${want.reason})` : shown(want.value),
        got: Result.isFailure(got)
          ? `raised ${got.failure}`
          : isWhere(door)
            ? got.success.length === 1
              ? 'kept'
              : 'dropped'
            : shown(sqlValue(valueKind(spec), got.success[0]?.['v'])),
      }
}

const report =
  (dialect: Dialect, table: Table_, rows: ReadonlyArray<Row>, given: Given) => (fault: Fault) =>
    [
      `seed ${SEED} ${dialect} ${fault.door}`,
      `term ${(() => {
        try {
          return Expr.show(build(table, fault.spec))
        } catch (error) {
          return `${JSON.stringify(fault.spec)}, not built: ${String(error)}`
        }
      })()}`,
      `schema ${
        tableOf(
          table.fields.filter(([name]) =>
            partsOf(fault.spec).some(part => part.k === 'place' && part.path[0] === name),
          ),
        ).label
      }`,
      ...partsOf(fault.spec).flatMap(part =>
        part.k === 'place'
          ? [
              `  ${JSON.stringify(part.path)} = ${(() => {
                try {
                  return shown(readPlace(table, part.path, rows[fault.row]!)).slice(0, 200)
                } catch (error) {
                  return String(error)
                }
              })()}`,
            ]
          : part.k === 'given'
            ? [`  given.${part.slot} = ${shown(given[part.slot])}`]
            : [],
      ),
      `sql ${fault.sql.slice(0, 900)}`,
      `evaluation ${fault.want.slice(0, 200)}, database ${fault.got.slice(0, 300)}`,
    ].join('\n  ')

/** `spec` with each parameter as a literal of its value; none where one is a null, which no literal here is. */
const withValues = (spec: Spec, given: Given): Spec | undefined => {
  if (spec.k === 'given') {
    const value = given[spec.slot]
    return value === null ? undefined : { k: 'lit', kind: spec.kind, value }
  }
  if (spec.k !== 'op') return spec
  const args = spec.args.map(arg => withValues(arg, given))
  return args.every(arg => arg !== undefined) ? { ...spec, args } : undefined
}

const built = (table: Table_, spec: Spec): boolean => {
  try {
    build(table, spec)
    return true
  } catch {
    return false
  }
}

describe.each(dialects)('%s', dialect => {
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
  }, 60_000)
  afterAll(() => db.close())

  it('every door gives evaluation`s answer over a drawn row Schema, or refuses by name', async () => {
    const draw = seeded(SEED + (dialect === 'postgres' ? 1 : 2))
    const found: Array<string> = []
    const lowered = tally()
    const declined = tally()
    const drew = tally()
    const forms = tally()
    let clashes = 0
    let rowsRefused = 0
    let checks = 0
    let unbuilt = 0
    const walk = walkUntil(TABLES, () => ({
      clashes: [clashes, 1],
      'a key named as a column': [drew.of('a key named as a column'), 1],
      'rows refused': [rowsRefused, 1],
      checks: [checks, 6],
      ...Object.fromEntries(doors.map(door => [door, [lowered.of(door), 51]])),
      // Counted as they ran: a statement refused by name holds no parameter to a database.
      ...Object.fromEntries(
        ['stored toWhere of a parameter', 'stored toValue of a parameter'].map(name => [
          name,
          [lowered.of(name), BOUND],
        ]),
      ),
      ...Object.fromEntries(
        [
          'key left out',
          'null',
          'undefined',
          'Option none',
          'Option some',
          'variant A',
          'variant B',
          'variant C',
          'open record',
          'list',
          'set',
          'bigint past 2^53',
        ].map(form => [form, [forms.of(form), 1]]),
      ),
      ...Object.fromEntries(Object.keys(operations).map(each => [each, [drew.of(each), 1]])),
    }))
    for (const _ of walk) {
      const table = drawTable(draw, dialect)
      const rows = Array.from({ length: ROWS }, () => drawRow(table, draw))
      const terms = termsOver(table, draw, dialect, rows)
      for (const row of rows) for (const form of formsOf(table, row)) forms.add(form)
      const met = clash(table, dialect)
      if (met !== 'none') {
        // No such table can be made, so a statement over it would read one field for another.
        clashes++
        for (const { path, kind } of table.places) {
          if (kind === 'opaque') continue
          for (const door of ['Sql.toValue', 'stored toValue'] as const) {
            const answer = await ask(
              door,
              dialect,
              table,
              { k: 'place', kind, path },
              terms.given(),
            )
            if (answer._tag !== 'refused' && met === 'named') {
              found.push(`${dialect} ${door} reads ${JSON.stringify(path)} of ${table.label}`)
            }
          }
        }
        continue
      }
      await db.exec('DROP TABLE IF EXISTS "t"')
      await db.exec(createTable(table, dialect, 't'))
      const kept = await insertInto(db, table, 't', rows)
      const lost = kept.find(Result.isFailure)
      if (lost !== undefined) throw new Error(`storing a row of ${table.label}: ${lost.failure}`)
      if (table.keys.some(path => table.places.some(place => place.path[0] === path.join('_')))) {
        drew.add('a key named as a column')
      }
      for (const [, field] of table.fields) drew.add(field.label.split(/[({ ]/)[0]!)
      for (let t = 0; t < TERMS; t++) {
        const kind = draw.pick(['bool', 'bool', 'num', 'text'] as const)
        const drawn = terms.term(kind, draw.pick([1, 1, 2, 2, 3, 4]))
        const beside = terms.given()
        // Half of the terms take their own literals as parameters: only a stored statement binds one.
        const bound = binder(beside)
        const spec = t % 2 === 0 ? drawn : bound.bind(drawn)
        const given = t % 2 === 0 ? beside : bound.given()
        // A builder refuses some terms itself: a tuple read past its end.
        if (!built(table, spec)) {
          unbuilt++
          continue
        }
        for (const part of partsOf(spec)) drew.add(part.k === 'op' ? part.op : part.k)
        const shrunk = async (door: Door, index: number) => {
          const small = await shrink(
            spec,
            smaller,
            async each =>
              built(table, each) &&
              (await onRow(db, door, table, each, given, rows[index]!, index)) !== undefined,
          )
          const fault = await onRow(db, door, table, small, given, rows[index]!, index)
          found.push(report(dialect, table, rows, given)(fault!))
        }
        const outcomes = rows.map(row => evaluate(build(table, spec), row, given))
        rowsRefused += outcomes.filter(({ refused }) => refused).length
        for (const door of doors) {
          if (isWhere(door) && kind !== 'bool') continue
          const answer = await ask(door, dialect, table, spec, given)
          if (answer._tag === 'refused') {
            declined.add(reasonOf(answer.message))
            continue
          }
          if (answer._tag === 'threw') {
            await shrunk(door, 0)
            continue
          }
          lowered.add(door)
          if (door.startsWith('stored') && readsBound(spec)) lowered.add(`${door} of a parameter`)
          const got = await db.run(
            isWhere(door)
              ? `SELECT "${ROW}" FROM "t" WHERE ${answer.text}`
              : `SELECT "${ROW}", ${valueSelect(dialect, valueKind(spec), answer.text)} AS "v" FROM "t" ORDER BY "${ROW}"`,
            answer.params,
          )
          if (Result.isFailure(got)) {
            // One row's error ends the statement: each row is asked alone, and one must say why.
            let raised = false
            for (const [index, row] of rows.entries()) {
              if ((await onRow(db, door, table, spec, given, row, index)) === undefined) continue
              raised = true
              await shrunk(door, index)
              break
            }
            if (!raised && (isWhere(door) || !outcomes.some(({ refused }) => refused))) {
              found.push(
                `${dialect} ${door} raised over the table alone: ${got.failure}; ${answer.text}`,
              )
            }
            continue
          }
          const at = new Set(isWhere(door) ? got.success.map(each => Number(each[ROW])) : [])
          const wrong = rows.findIndex((_, index) => {
            const want = outcomes[index]!
            return isWhere(door)
              ? at.has(index) !== (!want.refused && want.value === true)
              : !agrees(valueKind(spec), want, Result.succeed(got.success[index]?.['v'] ?? null))
          })
          if (wrong >= 0) await shrunk(door, wrong)
        }
        if (kind !== 'bool') continue

        const direct = await ask('Sql.toWhere', dialect, table, spec, given)
        if (direct._tag === 'threw') continue
        if (dialect === 'postgres') {
          const { ready } = queryReadiness(build(table, spec), { given })
          if (ready !== (direct._tag === 'sql')) {
            found.push(
              `queryReadiness says ${ready} of ${Expr.show(build(table, spec))}, Sql.toWhere ${direct._tag === 'sql' ? 'lowers it' : direct.message}`,
            )
          }
        }
        // A CHECK holds no parameter: each is the value it was given.
        const fixed = withValues(spec, given)
        if (fixed === undefined || !built(table, fixed)) continue
        const schema = refinedBy(table, fixed)
        const check = said(() =>
          Result.map(Sql.toCheck(schema, { dialect }), text => ({ text, params: [] })),
        )
        if (check._tag === 'threw') found.push(`${dialect} Sql.toCheck threw ${check.message}`)
        if (check._tag !== 'sql') {
          if (check._tag === 'refused') {
            declined.add(`check: ${reasonOf(check.message)}`)
          }
          continue
        }
        await db.exec('DROP TABLE IF EXISTS "c"')
        const made = await db.run(createTable(table, dialect, 'c', check.text))
        if (Result.isFailure(made)) {
          found.push(`${dialect} Sql.toCheck: ${made.failure}; ${check.text}`)
          continue
        }
        const taken = await insertInto(db, table, 'c', rows)
        const wrong = rows.findIndex(
          (row, index) => Schema.is(schema)(row) !== Result.isSuccess(taken[index]!),
        )
        if (wrong >= 0) {
          const answer = taken[wrong]!
          found.push(
            report(
              dialect,
              table,
              rows,
              given,
            )({
              door: 'Sql.toCheck',
              spec: fixed,
              row: wrong,
              sql: check.text,
              want: Schema.is(schema)(rows[wrong]!) ? 'admitted' : 'refused',
              got: Result.isSuccess(answer) ? 'stored' : answer.failure,
            }),
          )
        }
        checks++
      }
    }
    reportCounts({
      dialect,
      seed: SEED,
      clashes,
      rowsRefused,
      checks,
      unbuilt,
      lowered: lowered.all(),
      drew: drew.all(),
      forms: forms.all(),
      declined: declined.all(),
    })
    expect(found.length === 0 ? '' : `${found.length} faults\n${found.join('\n')}`).toBe('')
    expect(walk.short()).toEqual([])
  }, 600_000)
})

it('a field one variant names toString is read as a field', () => {
  const { row } = Path.forEnv({
    row: Schema.Struct({
      u: Schema.Union([
        Schema.TaggedStruct('A', { toString: Schema.Int }),
        Schema.TaggedStruct('B', {}),
      ]),
    }),
  })
  expect(Expr.show(childOf(row.u, 'toString'))).toBe('row.u.toString')
})
