/**
 * Stress: `Sql.toWhere`, `Sql.toValue` and `Drizzle.toWhere` held to
 * evaluation of the rows each driver reads back, on Postgres (PGlite) and
 * SQLite (`node:sqlite`), over seeded terms (`support/sqlStress.ts`) that mix
 * comparisons, the Bool combinators with null and refusals, arithmetic at the
 * safe-integer ends, text with NUL, lone surrogates, combining characters,
 * case and collation traps, `Arr` positions and membership, absence, `Rec`
 * reads, Match, `Expr.when` and among. Each disagreement is shrunk to the
 * smallest term that still disagrees on its row and must be a `known` entry;
 * each known entry replays from its own fixture, so it fails once fixed.
 *
 * The observation a `WHERE` is held to: a row is kept only where evaluation
 * gives `true`; a row whose predicate refuses is dropped, under the predicate
 * and under its negation (row 272: right as a filter, wrong for a caller that
 * reads "dropped" as "false"). A `WHERE` that raises is a disagreement. A
 * value's refusal is `NULL` or a raise.
 *
 * Seed 20261218; 72 rows per dialect; every one-operation term over a column
 * (`grid`), then 220 random predicates (each also negated), 110 numbers and
 * 110 texts per dialect.
 */
import {
  bigint,
  boolean,
  doublePrecision,
  integer as pgInteger,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { customType, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Result } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import * as Drizzle from '../src/index.js'
import * as Sql from '@doeixd/metakit/sql'
import {
  agrees,
  bool,
  createTable,
  dialects,
  drawRows,
  evaluate,
  grid,
  insertRows,
  knownOf,
  lowerBoundOf,
  num,
  open,
  readBack,
  replay,
  rowMatches,
  rowPath,
  shown,
  shrink,
  shrinkBool,
  shrinkNum,
  shrinkTxt,
  terms,
  txt,
  valueSelect,
  type BoolSpec,
  type Database,
  type Dialect,
  type Disagreement,
  type Env,
  type Known,
  type NumSpec,
  type Row,
  type TxtSpec,
} from '../../metakit/test/support/sqlStress.js'
import { drizzleQuery } from './support/drizzleQuery.js'
import { fieldsRead, shapeCounts, shapes, type Shape } from '../../metakit/test/support/shapes.js'

const SEED = 20261218
const ROWS = 72
const COUNTS = { predicate: 220, numeric: 110, textual: 110 }

/**
 * The disagreements this suite knows, by door, dialect and shrunk term
 * (`Expr.show`). Each is a finding of `docs/design/metakit/probes/sql-stress-2026-12-18.md`
 * and replays below from its own row.
 */
type KnownHere = Known & {
  readonly door: Door
  readonly replay: { readonly spec: Spec; readonly row: Row }
}
const known: ReadonlyArray<KnownHere> = []

/**
 * Findings fixed since, each replayed from its own row and held to agree:
 * SS-V1, a lone surrogate read out of a SQLite text list (#864).
 */
const fixed: ReadonlyArray<KnownHere> = (() => {
  // A row whose list holds a lone surrogate at each position (row 78's `loneSurrogate`).
  const row: Row = {
    id: 7,
    i: 9007199254740990,
    j: -1,
    value: 1,
    w: -2147483648,
    x: 5e-324,
    s: 'x﻿',
    t: 'Open',
    b: true,
    e: 'open',
    tags: ['\ud800', 'a\udc00b'],
    nums: [],
    addr: { city: 'a', zip: null },
  }
  const why =
    'SQLite: json_extract decodes a JSON "\\ud800" escape to three bytes the driver reads as three U+FFFD; evaluation reads one U+FFFD'
  return [0, 1].map((at): KnownHere => ({
    id: `SS-V1.${at}`,
    door: 'Sql.toValue',
    dialect: 'sqlite',
    term: `arr.at(row.tags, ${at})`,
    why,
    replay: { spec: { kind: 'text', spec: { k: 'at', i: { k: 'lit', v: at } } }, row },
  }))
})()

type Spec =
  | { readonly kind: 'boolean'; readonly spec: BoolSpec }
  | { readonly kind: 'number'; readonly spec: NumSpec }
  | { readonly kind: 'text'; readonly spec: TxtSpec }

const build = (spec: Spec): Expr.Expr<Env, unknown> => {
  switch (spec.kind) {
    case 'boolean':
      return bool(spec.spec, rowPath, rowMatches)
    case 'number':
      return num(spec.spec, rowPath, rowMatches)
    case 'text':
      return txt(spec.spec, rowPath, rowMatches)
  }
}

const shrinkSpec = (spec: Spec): ReadonlyArray<Spec> => {
  switch (spec.kind) {
    case 'boolean':
      return shrinkBool(spec.spec).map(each => ({ kind: 'boolean', spec: each }))
    case 'number':
      return shrinkNum(spec.spec).map(each => ({ kind: 'number', spec: each }))
    case 'text':
      return shrinkTxt(spec.spec).map(each => ({ kind: 'text', spec: each }))
  }
}

/** The table Drizzle is given, with each column's key as the lowering names it. */
const drizzleTable = (dialect: Dialect, name: string) => {
  if (dialect === 'postgres') {
    return pgTable(name, {
      id: bigint('id', { mode: 'number' }).primaryKey(),
      i: bigint('i', { mode: 'number' }),
      j: bigint('j', { mode: 'number' }).notNull(),
      value: bigint('value', { mode: 'number' }).notNull(),
      w: pgInteger('w').notNull(),
      x: doublePrecision('x'),
      s: pgText('s'),
      t: pgText('t').notNull(),
      b: boolean('b'),
      e: pgText('e').notNull(),
      tags: pgText('tags').array(),
      nums: bigint('nums', { mode: 'number' }).array().notNull(),
      addr_city: pgText('addr_city'),
      addr_zip: pgText('addr_zip'),
    })
  }
  const untyped = customType<{ data: number }>({ dataType: () => '' })
  return sqliteTable(name, {
    id: integer('id').primaryKey(),
    i: integer('i'),
    j: integer('j').notNull(),
    value: integer('value').notNull(),
    w: integer('w').notNull(),
    x: untyped('x'),
    s: text('s'),
    t: text('t').notNull(),
    b: integer('b', { mode: 'boolean' }),
    e: text('e').notNull(),
    tags: text('tags'),
    nums: text('nums').notNull(),
    addr_city: text('addr_city'),
    addr_zip: text('addr_zip'),
  })
}

type Door = 'Sql.toWhere' | 'Sql.toValue' | 'Drizzle.toWhere'

/** A door's SQL for `expr` over the table `table`, or why it refused (a throw is caught and kept apart). */
const lower = (
  door: Door,
  dialect: Dialect,
  table: string,
  expr: Expr.Expr<Env, unknown>,
  predicate: Expr.Expr<Env, boolean | null> | undefined,
):
  | { readonly _tag: 'sql'; readonly text: string; readonly params: ReadonlyArray<unknown> }
  | { readonly _tag: 'refused'; readonly message: string }
  | { readonly _tag: 'threw'; readonly message: string } => {
  try {
    if (door === 'Sql.toValue') {
      const lowered = Sql.toValue(expr, { dialect })
      return Result.isSuccess(lowered)
        ? { _tag: 'sql', text: lowered.success.text, params: lowered.success.params }
        : { _tag: 'refused', message: lowered.failure.message }
    }
    if (predicate === undefined) throw new Error('a WHERE door is given a predicate')
    if (door === 'Sql.toWhere') {
      const lowered = Sql.toWhere(predicate, { dialect })
      return Result.isSuccess(lowered)
        ? { _tag: 'sql', text: lowered.success.text, params: lowered.success.params }
        : { _tag: 'refused', message: lowered.failure.message }
    }
    const lowered = Drizzle.toWhere(predicate, drizzleTable(dialect, table), { dialect })
    return Result.isSuccess(lowered)
      ? { _tag: 'sql', ...drizzleQuery(dialect, lowered.success) }
      : { _tag: 'refused', message: lowered.failure.message }
  } catch (error) {
    return { _tag: 'threw', message: String(error) }
  }
}

const predicateOf = (spec: Spec): Expr.Expr<Env, boolean | null> | undefined =>
  spec.kind === 'boolean' ? bool(spec.spec, rowPath, rowMatches) : undefined

const controls: ReadonlyArray<string> = shapes.controlText.values

/** Row 78's shapes a row holds in the fields `expr` reads, on `dialect`. */
const rowShapes = (
  dialect: Dialect,
  row: Row,
  read: ReadonlyArray<string>,
): ReadonlyArray<Shape> => {
  const reads = (field: string) => read.includes(field)
  const texts = [
    ...(reads('s') && row.s !== null ? [row.s] : []),
    ...(reads('t') ? [row.t] : []),
    ...(reads('tags') && row.tags !== null ? row.tags : []),
    ...(reads('city') && row.addr !== null ? [row.addr.city] : []),
  ]
  const x = reads('x') ? row.x : null
  const found: Array<Shape> = []
  const when = (shape: Shape, holds: boolean) => holds && found.push(shape)
  when(
    shapes.controlText,
    texts.some(each => controls.includes(each)),
  )
  when(
    shapes.loneSurrogate,
    texts.some(each => each.includes('�') || /[\ud800-\udfff]/.test(each)),
  )
  when(
    shapes.pastSafeRange,
    x !== null && Math.abs(x) > Number.MAX_SAFE_INTEGER && Number.isFinite(x),
  )
  when(shapes.tinyFloat, x !== null && x !== 0 && Math.abs(x) < 1e-100)
  when(shapes.untypedNegativeZero, dialect === 'sqlite' && Object.is(x, -0))
  when(
    shapes.offsetArray,
    dialect === 'postgres' && (reads('tags') || reads('nums')) && lowerBoundOf(row) !== 1,
  )
  when(shapes.nullContainer, reads('tags') && row.tags === null)
  when(shapes.matchRecordNul, reads('s') && row.s !== null && row.s.includes('\u0000'))
  when(shapes.narrowColumn, reads('w') && Math.abs(row.w) >= 2 ** 31 - 1)
  when(
    shapes.negatedFactor,
    (reads('j') && Math.abs(row.j) === Number.MAX_SAFE_INTEGER) ||
      (reads('i') && row.i !== null && Math.abs(row.i) === Number.MAX_SAFE_INTEGER),
  )
  when(shapes.targetColumn, reads('value'))
  when(shapes.absentAncestor, (reads('city') || reads('zip')) && row.addr === null)
  when(shapes.caseOnlyLiterals, reads('e'))
  return found
}

/** The shapes this suite draws: row 78's that reach a WHERE or a value, and the boundary's absent ancestor. */
const applies: ReadonlyArray<Shape> = [
  shapes.controlText,
  shapes.loneSurrogate,
  shapes.pastSafeRange,
  shapes.tinyFloat,
  shapes.nullContainer,
  shapes.narrowColumn,
  shapes.negatedFactor,
  shapes.targetColumn,
  shapes.absentAncestor,
  shapes.caseOnlyLiterals,
  shapes.computedIndex,
  shapes.computedBooleanNeedle,
  shapes.nonFiniteNeedle,
  shapes.untakenBranch,
]
const only: Readonly<Record<Dialect, ReadonlyArray<Shape>>> = {
  postgres: [shapes.offsetArray],
  sqlite: [shapes.untypedNegativeZero, shapes.matchRecordNul],
}

describe.each(dialects)('%s', dialect => {
  let db: Database
  let rows: ReadonlyArray<Row>
  const drawn = drawRows(SEED, ROWS, dialect)
  beforeAll(async () => {
    db = await open(dialect)
    await db.exec(createTable(dialect, 'stress'))
    await db.exec(createTable(dialect, 'one'))
    await insertRows(db, 'stress', drawn)
    rows = await readBack(db, 'stress')
  }, 60_000)
  afterAll(() => db.close())

  /** The single-row table holds `row`, as it was drawn where it was (a replay's row is stored as read). */
  const holdOne = async (row: Row) => {
    await db.exec(`DELETE FROM "one"`)
    await insertRows(db, 'one', [drawn.find(each => each.id === row.id && each !== row) ?? row])
  }

  /** Whether `door` disagrees with evaluation on `row` alone (held in `one`), and what each said. */
  const onOne = async (door: Door, spec: Spec, row: Row) => {
    const expr = build(spec)
    const lowered = lower(door, dialect, 'one', expr, predicateOf(spec))
    if (lowered._tag === 'refused') return undefined
    const want = evaluate(expr, row)
    if (lowered._tag === 'threw') {
      return { sql: '', want: shownOutcome(want), got: `threw ${lowered.message}` }
    }
    const text =
      door === 'Sql.toValue'
        ? `SELECT ${valueSelect(dialect, spec.kind, lowered.text)} AS "v" FROM "one"`
        : `SELECT "id" FROM "one" WHERE ${lowered.text}`
    const got = await db.run(text, lowered.params)
    const ok =
      door === 'Sql.toValue'
        ? agrees(
            spec.kind,
            want,
            Result.map(got, found => found[0]?.['v'] ?? null),
          )
        : Result.isSuccess(got) &&
          (got.success.length === 1) === (!want.refused && want.value === true)
    return ok
      ? undefined
      : {
          sql: lowered.text,
          want: shownOutcome(want),
          got: Result.isSuccess(got)
            ? door === 'Sql.toValue'
              ? shown(got.success[0]?.['v'])
              : got.success.length === 1
                ? 'kept'
                : 'dropped'
            : `raised ${got.failure}`,
        }
  }

  /** `spec`'s disagreement on `row`, shrunk to the smallest term that still disagrees there. */
  const shrunk = async (door: Door, spec: Spec, row: Row): Promise<Disagreement> => {
    await holdOne(row)
    const smallest = await shrink(
      spec,
      shrinkSpec,
      async each => (await onOne(door, each, row)) !== undefined,
    )
    const seen = (await onOne(door, smallest, row)) ?? (await onOne(door, spec, row))!
    return { door, dialect, term: Expr.show(build(smallest)), spec: smallest, row, ...seen }
  }

  const declined = new Map<Door, Map<string, number>>()
  const decline = (door: Door, message: string) => {
    const byDoor = declined.get(door) ?? new Map<string, number>()
    const reason = message.replace(/\$\d+|"[^"]*"/g, '…').slice(0, 90)
    byDoor.set(reason, (byDoor.get(reason) ?? 0) + 1)
    declined.set(door, byDoor)
  }
  const lowered = new Map<Door, number>()
  const found: Array<Disagreement> = []
  const counts = shapeCounts([...applies, ...only[dialect]])
  let refusingRows = 0

  /** Runs `spec` through `door` on the whole table, shrinking each disagreement found. */
  const sweep = async (door: Door, spec: Spec, drew: ReadonlySet<Shape>) => {
    const expr = build(spec)
    const result = lower(door, dialect, 'stress', expr, predicateOf(spec))
    // A term's own shapes are drawn whether the door lowers it or refuses it by name.
    counts.drew(...drew)
    if (result._tag === 'refused') return decline(door, result.message)
    lowered.set(door, (lowered.get(door) ?? 0) + 1)
    const read = fieldsRead(Path.nodeOf(expr))
    for (const row of rows) counts.drew(...rowShapes(dialect, row, read))
    if (result._tag === 'threw') return found.push(await shrunk(door, spec, rows[0]!))
    const outcomes = rows.map(row => evaluate(expr, row))
    if (door === 'Sql.toValue') {
      const got = await db.run(
        `SELECT "id", ${valueSelect(dialect, spec.kind, result.text)} AS "v" FROM "stress" ORDER BY "id"`,
        result.params,
      )
      for (const [index, row] of rows.entries()) {
        const one = Result.isSuccess(got)
          ? Result.succeed(got.success[index]?.['v'] ?? null)
          : // A raise over the table is a refusal only of the rows that refuse: ask each alone.
            undefined
        const disagrees =
          one === undefined
            ? (await onOne(door, spec, row)) !== undefined
            : !agrees(spec.kind, outcomes[index]!, one)
        if (disagrees) {
          found.push(await shrunk(door, spec, row))
          return
        }
      }
      return
    }
    refusingRows += outcomes.filter(each => each.refused).length
    const got = await db.run(
      `SELECT "id" FROM "stress" WHERE ${result.text} ORDER BY "id"`,
      result.params,
    )
    const kept = new Set(Result.isSuccess(got) ? got.success.map(each => Number(each['id'])) : [])
    const wrong = rows.find((row, index) => {
      const want = outcomes[index]!
      return Result.isFailure(got) || kept.has(row.id) !== (!want.refused && want.value === true)
    })
    if (wrong !== undefined) found.push(await shrunk(door, spec, wrong))
  }

  it('each door answers as evaluation of the rows the driver reads, or refuses by name', async () => {
    const generate = terms(SEED + (dialect === 'postgres' ? 1 : 2), dialect)
    const each = grid(dialect)
    const none = new Set<Shape>()
    for (const spec of each.predicate) {
      await sweep('Sql.toWhere', { kind: 'boolean', spec }, none)
      await sweep('Drizzle.toWhere', { kind: 'boolean', spec }, none)
      await sweep('Sql.toValue', { kind: 'boolean', spec }, none)
    }
    for (const spec of each.numeric) await sweep('Sql.toValue', { kind: 'number', spec }, none)
    for (const spec of each.textual) await sweep('Sql.toValue', { kind: 'text', spec }, none)
    for (let n = 0; n < COUNTS.predicate; n++) {
      const { spec, shapes: drew } = generate.predicate()
      for (const each of [spec, { k: 'not', a: spec } satisfies BoolSpec]) {
        const asked: Spec = { kind: 'boolean', spec: each }
        await sweep('Sql.toWhere', asked, drew)
        await sweep('Drizzle.toWhere', asked, drew)
        await sweep('Sql.toValue', asked, drew)
      }
    }
    for (let n = 0; n < COUNTS.numeric; n++) {
      const { spec, shapes: drew } = generate.numeric()
      await sweep('Sql.toValue', { kind: 'number', spec }, drew)
    }
    for (let n = 0; n < COUNTS.textual; n++) {
      const { spec, shapes: drew } = generate.textual()
      await sweep('Sql.toValue', { kind: 'text', spec }, drew)
    }
    if (process.env['SQL_STRESS_REPORT']) {
      console.log(
        JSON.stringify(
          {
            dialect,
            lowered: Object.fromEntries(lowered),
            declined: Object.fromEntries(
              [...declined].map(([door, reasons]) => [door, Object.fromEntries(reasons)]),
            ),
            refusingRows,
            shapes: counts.report(),
          },
          null,
          1,
        ),
      )
    }
    const unknown = found.filter(each => knownOf(known, each) === undefined)
    expect(unknown.map(replay), `${unknown.length} unknown disagreements`).toEqual([])
    // No door declines every term: a door that lowers nothing is held to nothing.
    for (const door of ['Sql.toWhere', 'Sql.toValue', 'Drizzle.toWhere'] as const) {
      expect(lowered.get(door) ?? 0, door).toBeGreaterThan(50)
    }
    // A refusing row was drawn, so the dropped-under-both-polarities observation was exercised.
    expect(refusingRows).toBeGreaterThan(0)
    expect(counts.missing()).toEqual([])
  }, 240_000)

  it('replays each known disagreement, and each fixed one agrees (delete a known one once fixed)', async () => {
    for (const entry of [...known, ...fixed].filter(each => each.dialect === dialect)) {
      await holdOne(entry.replay.row)
      const seen = await onOne(entry.door, entry.replay.spec, entry.replay.row)
      if (known.includes(entry)) expect(seen, `${entry.id}: ${entry.why}`).toBeDefined()
      else expect(seen, entry.id).toBeUndefined()
    }
  })
})

function shownOutcome(outcome: ReturnType<typeof evaluate>): string {
  return outcome.refused ? `refused (${outcome.reason})` : shown(outcome.value)
}
