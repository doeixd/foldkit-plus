/**
 * Torture: random migrations from one random row Schema to another, run over a
 * table of old rows on Postgres (PGlite) and SQLite (`node:sqlite`). A field is
 * carried, recomputed or new; some migrations have a guard, and many write a
 * value the new Schema refuses. The reference is `Migration.run`, row by row:
 *
 * - `Sql.migrationSelect` gives the rows it answers and no other;
 * - `Sql.migrationUpdate` leaves those rows as it answers them, with the old
 *   fields nothing named as they were, and every other row untouched;
 * - `Sql.migrationPreflight` finds exactly the rows it refuses, among them rows
 *   the old Schema already refuses.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * draws. Broken in turn:
 * `pnpm mutate packages/metakit-drizzle/test/torture-migrations.mutations.ts`.
 */
import { Option, Result } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import * as Migration from '@doeixd/metakit/migration'
import * as Sql from '@doeixd/metakit/sql'
import { dialects, shown, shrink } from '../../metakit/test/support/sqlStress.js'
import {
  Given,
  clash,
  columnName,
  createTable,
  declinedOperations,
  drawRow,
  drawStatedTable,
  insertInto,
  open,
  reasonOf,
  reportCounts,
  ROW,
  seeded,
  seedOf,
  tableOf,
  tally,
  termsOver,
  times,
  type Database,
  type Dialect,
  type Draw,
  type Drawn,
  type Row,
  type Table_,
} from './support/tortureRows.js'
import {
  drawWritten,
  heldBy,
  readColumns,
  shownStep,
  smallerStep,
  termOver,
  valueOver,
  type Step,
  type Written,
} from './support/tortureSteps.js'

const SEED = seedOf(20261225)
const TABLES = times(24)
const ROWS = 14
const MIGRATIONS = 12

const doors = ['select', 'update', 'preflight'] as const
type Door = (typeof doors)[number]

/** The old row, the new one, and the table that holds both while an UPDATE runs. */
interface Pair {
  readonly from: Table_
  readonly to: Table_
  readonly both: Table_
  /** The fields of `to` that `from` has too. */
  readonly kept: ReadonlyArray<string>
}

/** One struct, whose columns a migration writes one by one; a union is declined by name. */
const spread = ({ members }: Drawn): boolean =>
  members === undefined ||
  (members.length === 1 &&
    Option.isNone(members[0]!.tag) &&
    members[0]!.fields.every(([, field]) => spread(field)))

/** `field` as it was: a struct field by field, since a struct read whole is declined by name. */
const asItWas = (field: Drawn, path: ReadonlyArray<string>): Written => {
  const [member] = field.members ?? []
  if (member === undefined) return { k: 'term', spec: { k: 'place', kind: 'opaque', path } }
  return {
    k: 'struct',
    member,
    fields: member.fields.map(([name, each]) => [name, asItWas(each, [...path, name])] as const),
  }
}

const drawPair = (draw: Draw, dialect: Dialect): Pair => {
  const { next } = draw
  const from = drawStatedTable(draw, dialect)
  const migrated = (fields: Table_['fields']) =>
    fields.filter(([, field]) => spread(field) || next() < 0.04)
  const kept = migrated(from.fields).filter(() => next() < 0.65)
  const added = migrated(drawStatedTable(draw, dialect).fields)
    .slice(0, 1 + Math.floor(next() * 3))
    .map(([name, field]) => [`new ${name}`, field] as const)
  return {
    from,
    to: tableOf([...kept, ...added]),
    both: tableOf([...from.fields, ...added]),
    kept: kept.map(([name]) => name),
  }
}

/** A migration is a step's data: its guard, and a value for each field it does not carry. */
const drawMigration = (pair: Pair, draw: Draw, terms: ReturnType<typeof termsOver>): Step => {
  const { pick, next } = draw
  const { valueOf } = drawWritten(draw, terms)
  return {
    when: next() < 0.4 ? Option.some(terms.term('bool', pick([1, 2, 3]))) : Option.none(),
    writes: pair.to.fields.flatMap(([name, field]) => {
      const carried = pair.kept.includes(name) && next() < 0.7
      if (carried && (field.members === undefined || next() < 0.05)) return []
      const value = carried ? asItWas(field, [name]) : valueOf(field, [name])
      return [{ at: [name], by: 'set' as const, value }]
    }),
  }
}

const migrationOf = ({ from, to }: Pair, { when, writes }: Step) =>
  Migration.make({
    from: from.schema,
    to: to.schema,
    supplied: Given.fields,
    ...Option.match(when, {
      onNone: () => ({}),
      onSome: guard => ({
        when: (env: { readonly from: object; readonly supplied: object }) =>
          termOver(env.from, env.supplied)(guard) as never, // cast: a guard's kind is `bool`
      }),
    }),
    transform: env => {
      const value = valueOver(termOver(env.from, env.supplied))
      const written = Object.fromEntries(writes.map(each => [each.at[0]!, value(each.value)]))
      return Migration.carry(env.from, to.schema, written as never) // cast: the fields are drawn
    },
  })
type Made = ReturnType<typeof migrationOf>

const made = (pair: Pair, step: Step): Made | undefined => {
  try {
    return migrationOf(pair, step)
  } catch {
    return undefined
  }
}

const ask = (door: Door, dialect: Dialect, migration: Made, supplied: Given) => {
  const options = { dialect, supplied }
  switch (door) {
    case 'select':
      return Sql.migrationSelect('old', migration, options)
    case 'update':
      return Sql.migrationUpdate('old', migration, options)
    case 'preflight':
      return Sql.migrationPreflight('old', migration, options)
  }
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
const sorted = (rows: ReadonlyArray<unknown>) => rows.map(shown).sort()

/** `row` with a null where its Schema holds no absence, or as it was where every field may be absent. */
const spoilt = (table: Table_, row: Row, { pick }: Draw): Row => {
  const required = table.fields.filter(([name, field]) =>
    field.places([name], false).every(({ path, nullable }) => path.length === 1 && !nullable),
  )
  return required.length === 0 ? row : { ...row, [pick(required)[0]]: null }
}

describe.each(dialects)('%s', dialect => {
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
  }, 60_000)
  afterAll(() => db.close())

  const store = async ({ from, to, both }: Pair, rows: ReadonlyArray<Row>) => {
    await db.exec('DROP TABLE IF EXISTS "old"')
    await db.exec('DROP TABLE IF EXISTS "new"')
    await db.exec(createTable(from, dialect, 'old'))
    await db.exec(createTable(to, dialect, 'new'))
    const said = await insertInto(db, from, 'old', rows)
    const lost = said.find(Result.isFailure)
    if (lost !== undefined) throw new Error(`storing a row of ${from.label}: ${lost.failure}`)
    for (const { path, column } of both.places.slice(from.places.length)) {
      await db.exec(`ALTER TABLE "old" ADD COLUMN ${quoted(columnName(path))} ${column[dialect]}`)
    }
  }

  /** What `door` makes of `rows`, beside what `Migration.run` does; undefined where it declines. */
  const outcome = async (
    door: Door,
    pair: Pair,
    step: Step,
    rows: ReadonlyArray<Row>,
    supplied: Given,
  ) => {
    const migration = made(pair, step)
    if (migration === undefined) return undefined
    const asked = Result.try(() => ask(door, dialect, migration, supplied))
    if (Result.isFailure(asked))
      return { want: [], got: [`threw ${String(asked.failure)}`], sql: '' }
    if (Result.isFailure(asked.success)) return asked.success.failure.message
    const { text, params } = asked.success.success
    const sql = `${text} -- ${shown(params)}`
    const answers = rows.map(row => Migration.run(migration, row, supplied))
    await store(pair, rows)
    const raised = (failure: string) => ({ want: [], got: [`raised ${failure}`], sql })
    if (door === 'preflight') {
      const ran = await db.run(text, params)
      if (Result.isFailure(ran)) return raised(ran.failure)
      return {
        want: answers.flatMap((answer, row) => (Result.isFailure(answer) ? [shown(row)] : [])),
        got: ran.success.map(row => shown(Number(row[ROW]))).sort((a, b) => Number(a) - Number(b)),
        sql,
      }
    }
    if (door === 'select') {
      // The statement names its columns; a Schema lists a field named by a number before the others.
      const known = new Set(pair.to.places.map(({ path }) => quoted(columnName(path))))
      const names = [...text.matchAll(/ AS ("(?:[^"]|"")*")/g)]
        .flatMap(([, alias = '']) => (known.has(alias) ? [alias] : []))
        .join(', ')
      const ran = await db.run(`INSERT INTO "new" (${names}) ${text}`, params)
      if (Result.isFailure(ran)) return raised(ran.failure)
      return {
        want: sorted(
          answers.flatMap(each => (Result.isSuccess(each) ? [heldBy(pair.to, each.success)] : [])),
        ),
        got: sorted(await readColumns(db, pair.to, 'new')),
        sql,
      }
    }
    const ran = await db.run(text, params)
    if (Result.isFailure(ran)) return raised(ran.failure)
    const columns = pair.both.places.map(({ path }) => columnName(path))
    return {
      want: answers.map((answer, row) => {
        const held = new Map<string, unknown>()
        const put = (table: Table_, state: Row) =>
          heldBy(table, state).forEach((value, at) =>
            held.set(columnName(table.places[at]!.path), value),
          )
        put(pair.from, rows[row]!)
        if (Result.isSuccess(answer)) put(pair.to, answer.success)
        return shown(columns.map(name => held.get(name) ?? null))
      }),
      got: (await readColumns(db, pair.both, 'old')).map(shown),
      sql,
    }
  }
  type Outcome = Awaited<ReturnType<typeof outcome>>
  const wrong = (said: Outcome): said is Exclude<Outcome, string | undefined> =>
    typeof said === 'object' && shown(said.want) !== shown(said.got)

  it('a migrated table is the migration run over the old rows, and preflight finds the rest', async () => {
    const draw = seeded(SEED + (dialect === 'postgres' ? 41 : 42))
    const found: Array<string> = []
    const lowered = tally()
    const declined = tally()
    const rowsSeen = tally()
    let asks = 0
    let unbuilt = 0
    const walk = walkUntil(TABLES, () => ({
      ...Object.fromEntries(doors.map(door => [door, [lowered.of(door), TABLES * 3]])),
      moved: [rowsSeen.of('moved'), 301],
      kept: [rowsSeen.of('kept'), 301],
    }))
    for (const _ of walk) {
      const pair = drawPair(draw, dialect)
      if (clash(pair.both, dialect) !== 'none') continue
      const rows = Array.from({ length: ROWS }, () => drawRow(pair.from, draw))
      const mixed = rows.map(row => (draw.next() < 0.2 ? spoilt(pair.from, row, draw) : row))
      for (let at = 0; at < MIGRATIONS; at++) {
        const terms = termsOver(pair.from, draw, dialect, rows, declinedOperations)
        const step = drawMigration(pair, draw, terms)
        const supplied = terms.given()
        const migration = made(pair, step)
        if (migration === undefined) {
          unbuilt++
          continue
        }
        for (const row of rows) {
          rowsSeen.add(Result.isSuccess(Migration.run(migration, row, supplied)) ? 'moved' : 'kept')
        }
        for (const door of doors) {
          const over = door === 'preflight' ? mixed : rows
          asks++
          const said = await outcome(door, pair, step, over, supplied)
          if (typeof said === 'string') {
            declined.add(reasonOf(said))
            continue
          }
          lowered.add(door)
          if (!wrong(said)) continue
          // One row at a time says which row it is, and then how small the migration can be.
          let only: ReadonlyArray<Row> = over
          for (const row of over) {
            if (!wrong(await outcome(door, pair, step, [row], supplied))) continue
            only = [row]
            break
          }
          const small = await shrink(step, smallerStep, async each =>
            wrong(await outcome(door, pair, each, only, supplied)),
          )
          const fault = await outcome(door, pair, small, only, supplied)
          if (!wrong(fault)) throw new Error('a shrunk fault went away')
          const ran = Migration.run(migrationOf(pair, small), only[0]!, supplied)
          found.push(
            [
              `seed ${SEED} ${dialect} ${door}`,
              `from ${pair.from.label}`,
              `to ${pair.to.label}`,
              `row ${only.length === 1 ? shown(only[0]).slice(0, 600) : 'only the table whole'}`,
              `migration ${shownStep(small).slice(0, 700)}`,
              `supplied ${shown(supplied)}`,
              `evaluation ${Result.isSuccess(ran) ? 'answers' : `refuses (${ran.failure.message.slice(0, 200)})`}`,
              `want ${shown(fault.want).slice(0, 600)}`,
              `got  ${shown(fault.got).slice(0, 600)}`,
              `sql ${fault.sql.slice(0, 1200)}`,
            ].join('\n  '),
          )
        }
      }
    }
    const compared = doors.reduce((sum, door) => sum + lowered.of(door), 0)
    reportCounts({
      file: 'migrations',
      dialect,
      seed: SEED,
      share: compared / asks,
      unbuilt,
      rows: rowsSeen.all(),
      lowered: lowered.all(),
      declined: declined.all(),
    })
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 8).join('\n')}`,
    ).toBe('')
    expect(walk.short()).toEqual([])
  }, 600_000)
})
