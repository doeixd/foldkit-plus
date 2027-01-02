/**
 * Stress: the write and total doors held to evaluation, on Postgres (PGlite)
 * and SQLite (`node:sqlite`).
 *
 * - `Sql.toUpdate` and `Drizzle.toUpdate`: a seeded transition (a guard and
 *   writes of generated terms into the row's nullable fields) run as one
 *   `UPDATE` of every stored row must leave each row as `Transition.step`
 *   leaves it: the next state where the step answers, the row as it was where
 *   it refuses.
 * - `Sql.toKeyedUpdate`: a patch of a list keyed by a composite key whose
 *   parts differ only in case, trailing space or composition.
 * - `RowsSql.toSql`: each aggregate over generated bodies gives the value
 *   `Rows.evaluate` gives, and says refused exactly where `Rows.evaluate`
 *   refuses: a row whose contribution refuses is never skipped in a total
 *   (row 272).
 *
 * Seed 20261218; 48 rows; 60 transitions and 80 aggregates per dialect.
 */
import {
  pgTable,
  bigint,
  boolean,
  doublePrecision,
  integer as pgInteger,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { customType, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { sql, type SQL } from 'drizzle-orm'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import { Id, Text } from '@doeixd/metakit/domain'
import * as Drizzle from '../src/index.js'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Sql from '@doeixd/metakit/sql'
import { compositionShapes } from '../../metakit/test/support/compositionShapes.js'
import {
  MAX,
  bool,
  createTable,
  dialects,
  drawRows,
  insertRows,
  num,
  open,
  readBack,
  rootMatches,
  rootPath,
  seeded,
  shown,
  terms,
  txt,
  wellFormed,
  type BoolSpec,
  type Database,
  type Dialect,
  type Matches,
  type NumSpec,
  Row,
  type TxtSpec,
} from '../../metakit/test/support/sqlStress.js'
import { drizzleQuery } from './support/drizzleQuery.js'
import { shapeCounts } from '../../metakit/test/support/shapes.js'

const SEED = 20261218
const ROWS = 48
const TRANSITIONS = 60
const AGGREGATES = 80

const Input = Schema.Struct({ k: Schema.Int })
const input = { k: 3 }

/** One generated transition: a guard and a write into each of the row's nullable scalar fields it picks. */
interface Step {
  readonly guard: Option.Option<BoolSpec>
  readonly i: Option.Option<NumSpec>
  readonly x: Option.Option<NumSpec>
  readonly s: Option.Option<TxtSpec>
  readonly b: Option.Option<BoolSpec>
}

const transitionOf = (step: Step) =>
  Transition.make({
    state: Row,
    input: Input,
    ...Option.match(step.guard, {
      onNone: () => ({}),
      onSome: guard => ({
        when: ({ state }: { readonly state: StateAt }) => bool(guard, state, matchesOf(state)),
      }),
    }),
    apply: ({ state }) => {
      const m = matchesOf(state)
      return [
        ...Option.toArray(Option.map(step.i, spec => Transition.set(state.i, num(spec, state, m)))),
        ...Option.toArray(Option.map(step.x, spec => Transition.set(state.x, num(spec, state, m)))),
        ...Option.toArray(Option.map(step.s, spec => Transition.set(state.s, txt(spec, state, m)))),
        ...Option.toArray(
          Option.map(step.b, spec => Transition.set(state.b, bool(spec, state, m))),
        ),
      ]
    },
  })

type StateAt = Parameters<
  Parameters<typeof Transition.make<typeof Row, typeof Input>>[0]['apply']
>[0]['state']
type StateEnv = StateAt extends import('@doeixd/metakit').PathAccessor<infer E, Row, boolean>
  ? E
  : never

/** The Match terms over a transition's state: its environment is concrete here, so `Expr.match` types. */
const matchesOf = (state: StateAt): Matches<StateEnv> => ({
  num: (open, Open, closed) => Expr.match(state.e, { open, Open, closed }),
  txt: (label, then, otherwise) => Expr.matchOrElse(state.s, { [label]: then }, otherwise),
  bool: (open, Open, closed) => Expr.match(state.e, { open, Open, closed }),
})

/** The written fields' columns, as a row is compared after the write. */
const written = (row: Row) => ({
  id: row.id,
  i: row.i,
  x: row.x,
  s: row.s === null ? null : wellFormed(row.s),
  b: row.b,
})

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

/** Drizzle's `{ set, where }` as one `UPDATE` of `name`. */
const drizzleUpdate = (
  dialect: Dialect,
  name: string,
  update: { readonly set: Readonly<Record<string, SQL>>; readonly where: SQL },
) =>
  drizzleQuery(
    dialect,
    sql`UPDATE ${sql.identifier(name)} SET ${sql.join(
      Object.entries(update.set).map(
        ([column, value]) => sql`${sql.identifier(column)} = ${value}`,
      ),
      sql`, `,
    )} WHERE ${update.where}`,
  )

/** The disagreements known: findings of the probes report, by door, dialect and what the line starts with. */
const knownUpdate: ReadonlyArray<{
  readonly id: string
  readonly dialects: ReadonlyArray<Dialect>
  readonly line: RegExp
}> = []
const knownAggregate: ReadonlyArray<{
  readonly id: string
  readonly dialects: ReadonlyArray<Dialect>
  readonly line: RegExp
}> = []

describe.each(dialects)('%s', dialect => {
  let db: Database
  let rows: ReadonlyArray<Row>
  const drawn = drawRows(SEED + 7, ROWS, dialect)
  beforeAll(async () => {
    db = await open(dialect)
    await db.exec(createTable(dialect, 'stress'))
    await insertRows(db, 'stress', drawn)
    rows = await readBack(db, 'stress')
  }, 60_000)
  afterAll(() => db.close())

  it('an UPDATE leaves each row as Transition.step does', async () => {
    const generate = terms(SEED + 11, dialect, [1, 1, 2, 2, 3])
    const { pick } = seeded(SEED + 13)
    const found: Array<string> = []
    const declined = new Map<string, number>()
    let lowered = 0
    let refusedSteps = 0
    let n = 0
    for (let index = 0; index < TRANSITIONS; index++) {
      // A guard or none, and one written field (two in every fourth step).
      const none: Step = {
        guard: Option.none(),
        i: Option.none(),
        x: Option.none(),
        s: Option.none(),
        b: Option.none(),
      }
      const write = (): Partial<Step> =>
        pick<() => Partial<Step>>([
          () => ({ i: Option.some(generate.numeric().spec) }),
          () => ({ x: Option.some(generate.numeric().spec) }),
          () => ({ s: Option.some(generate.textual().spec) }),
          () => ({ b: Option.some(generate.predicate().spec) }),
        ])()
      const step: Step = {
        ...none,
        ...(index % 2 === 0 ? { guard: Option.some(generate.predicate().spec) } : {}),
        ...write(),
        ...(index % 4 === 0 ? write() : {}),
      }
      const transition = transitionOf(step)
      for (const door of ['Sql.toUpdate', 'Drizzle.toUpdate'] as const) {
        const table = `u${n++}`
        let update: Result.Result<
          { readonly text: string; readonly params: ReadonlyArray<unknown> },
          { readonly message: string }
        >
        try {
          update =
            door === 'Sql.toUpdate'
              ? Result.map(Sql.toUpdate(table, transition, input, { dialect }), each => ({
                  text: each.text,
                  params: each.params,
                }))
              : Result.map(
                  Drizzle.toUpdate(transition, input, drizzleTable(dialect, table), { dialect }),
                  each => drizzleUpdate(dialect, table, each),
                )
        } catch (error) {
          found.push(`${door} threw ${String(error)}`)
          continue
        }
        if (Result.isFailure(update)) {
          const reason = `${door}: ${update.failure.message.replace(/"[^"]*"/g, '…').slice(0, 100)}`
          declined.set(reason, (declined.get(reason) ?? 0) + 1)
          continue
        }
        lowered++
        await db.exec(createTable(dialect, table))
        await insertRows(db, table, drawn)
        const ran = await db.run(update.success.text, update.success.params)
        const after = await readBack(db, table)
        for (const [at, row] of rows.entries()) {
          const stepped = Transition.step(transition, row, input)
          if (Result.isFailure(stepped)) refusedSteps++
          const want = written(Result.isSuccess(stepped) ? stepped.success.state : row)
          const got = Result.isSuccess(ran) ? written(after[at]!) : undefined
          if (got === undefined || shown(got) !== shown(want)) {
            found.push(
              `${door} ${dialect} row ${row.id}: step ${Result.isSuccess(stepped) ? 'answers' : `refuses (${stepped.failure.why._tag})`}, want ${shown(want)}, SQL ${Result.isSuccess(ran) ? shown(got) : `raised ${ran.failure}`}; transition ${JSON.stringify(step)}; sql ${update.success.text.slice(0, 400)}`,
            )
            break
          }
        }
      }
    }
    if (process.env['SQL_STRESS_REPORT'])
      console.log(
        JSON.stringify(
          { dialect, lowered, refusedSteps, declined: Object.fromEntries(declined) },
          null,
          1,
        ),
      )
    const mine = knownUpdate.filter(each => each.dialects.includes(dialect))
    expect(found.filter(line => !mine.some(each => each.line.test(line)))).toEqual([])
    expect(
      mine.filter(each => !found.some(line => each.line.test(line))).map(each => each.id),
    ).toEqual([])
    expect(lowered).toBeGreaterThan(20)
    expect(refusedSteps).toBeGreaterThan(0)
  }, 240_000)

  it('an aggregate gives the value Rows.evaluate gives, and refuses where it refuses', async () => {
    const generate = terms(SEED + 17, dialect)
    const { pick } = seeded(SEED + 19)
    const found: Array<string> = []
    const declined = new Map<string, number>()
    let lowered = 0
    let refusedTotals = 0
    for (let index = 0; index < AGGREGATES; index++) {
      const numeric = generate.numeric().spec
      const predicate = generate.predicate().spec
      const n = () => num(numeric, rootPath, rootMatches)
      const p = () => bool(predicate, rootPath, rootMatches)
      const make = pick<() => readonly [Rows.Aggregate<Row>, string]>([
        () => [Rows.sum(Row, () => n()), Expr.show(n())],
        () => [Rows.count(Row, () => p()), Expr.show(p())],
        () => [Rows.min(Row, () => n()), Expr.show(n())],
        () => [Rows.max(Row, () => n()), Expr.show(n())],
        () => [Rows.any(Row, () => p()), Expr.show(p())],
        () => [Rows.every(Row, () => p()), Expr.show(p())],
      ])
      // `Rows.sum` refuses, when it is built, a contribution it cannot show is an integer.
      let built: readonly [Rows.Aggregate<Row>, string]
      try {
        built = make()
      } catch (error) {
        const reason = `built: ${String(error)
          .replace(/-?\d{6,}/g, '…')
          .slice(0, 100)}`
        declined.set(reason, (declined.get(reason) ?? 0) + 1)
        continue
      }
      const [aggregate, body] = built
      const compiled = RowsSql.toSql(aggregate, {
        dialect,
        sqliteSum: { maxRows: ROWS, maxAbsContribution: MAX },
      })
      if (Result.isFailure(compiled)) {
        const reason = `${aggregate._tag}: ${compiled.failure.message.replace(/"[^"]*"/g, '…').slice(0, 100)}`
        declined.set(reason, (declined.get(reason) ?? 0) + 1)
        continue
      }
      lowered++
      const refused = Option.getOrElse(compiled.success.refused, () => ({
        text: 'NULL',
        params: [],
      }))
      const got = await db.run(
        `SELECT ${compiled.success.value.text} AS "v", ${refused.text} AS "r" FROM "stress"`,
        [...compiled.success.value.params, ...refused.params],
      )
      let want: { readonly refused: boolean; readonly value: unknown }
      try {
        // `min` and `max` answer an Option: none over no row, as SQL's NULL.
        const value: unknown = Rows.evaluate(aggregate, rows)
        want = { refused: false, value: Option.isOption(value) ? Option.getOrNull(value) : value }
      } catch (error) {
        if (!Node.isRefusal(error)) throw error
        want = { refused: true, value: null }
        refusedTotals++
      }
      const v = Result.isSuccess(got) ? got.success[0]?.['v'] : undefined
      const r = Result.isSuccess(got) ? got.success[0]?.['r'] : undefined
      const sqlRefused = r === true || r === 1
      const value =
        typeof v === 'bigint'
          ? Number(v)
          : v === 1 && typeof want.value === 'boolean'
            ? true
            : v === 0 && typeof want.value === 'boolean'
              ? false
              : v
      const agrees = Result.isSuccess(got)
        ? want.refused
          ? sqlRefused
          : !sqlRefused && Object.is(value ?? null, want.value)
        : want.refused
      if (!agrees) {
        found.push(
          `RowsSql.toSql ${dialect} ${aggregate._tag}: evaluate ${want.refused ? 'refuses' : shown(want.value)}, SQL ${Result.isSuccess(got) ? `${shown(v)} refused ${shown(r)}` : `raised ${got.failure}`}; body ${body}`,
        )
      }
    }
    if (process.env['SQL_STRESS_REPORT'])
      console.log(
        JSON.stringify(
          { dialect, lowered, refusedTotals, declined: Object.fromEntries(declined) },
          null,
          1,
        ),
      )
    const mine = knownAggregate.filter(each => each.dialects.includes(dialect))
    expect(found.filter(line => !mine.some(each => each.line.test(line)))).toEqual([])
    expect(
      mine.filter(each => !found.some(line => each.line.test(line))).map(each => each.id),
    ).toEqual([])
    expect(lowered).toBeGreaterThan(10)
    expect(refusedTotals).toBeGreaterThan(0)
  }, 240_000)

  it('a keyed UPDATE patches the row whose composite key the step patches', async () => {
    // Composite keys whose text parts differ only in case, a trailing space or composition.
    const Tenant = Id.make('Tenant')
    const Stock = Schema.Struct({
      tenant: Tenant,
      warehouse: Text.wellFormed,
      product: Schema.Int,
      qty: Schema.Int,
    })
    const Stocks = Arr.keyed(
      Stock,
      Key.by(each => [each.tenant, each.warehouse, each.product]),
    )
    const KeyOf = Schema.Tuple([Tenant, Text.wellFormed, Schema.Int])
    const SetQty = Transition.make({
      state: Schema.Struct({ inventory: Stocks }),
      input: Schema.Struct({ key: KeyOf, qty: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.inventory, input.key, () => ({ qty: input.qty })),
      ],
    })
    const tenant = Id.value(Tenant, compositionShapes.compositeKeyObservedKept.tenants[0])
    const warehouses = ['a', 'A', 'a ', 'é', 'é', '\u{1F600}']
    const stock = warehouses.flatMap(warehouse =>
      compositionShapes.compositeKeyEach.counts.map(product => ({
        tenant,
        warehouse,
        product,
        qty: 1,
      })),
    )
    const counts = shapeCounts([
      compositionShapes.compositeKeyEach,
      compositionShapes.compositeKeyObservedKept,
    ])
    const table = Result.getOrThrow(
      Sql.toKeyedTable(`inv_${dialect}`, Stocks, {
        dialect,
        references: [[Tenant, { table: 'tenants' }]],
      }),
    )
    await db.exec(`CREATE TABLE "tenants" ("id" TEXT PRIMARY KEY)`)
    await db.exec(`INSERT INTO "tenants" VALUES ('${tenant}')`)
    await db.exec(table.create)
    for (const row of stock) {
      const marks = dialect === 'postgres' ? '$1, $2, $3, $4' : '?, ?, ?, ?'
      const done = await db.run(
        `INSERT INTO "inv_${dialect}" ("tenant", "warehouse", "product", "qty") VALUES (${marks})`,
        [row.tenant, row.warehouse, row.product, row.qty],
      )
      expect(Result.isSuccess(done)).toBe(true)
    }
    let state = { inventory: Keyed.make(Stocks, stock) }
    const { pick } = seeded(SEED + 23)
    const found: Array<string> = []
    for (let index = 0; index < 40; index++) {
      const key: typeof KeyOf.Type = [
        tenant,
        pick([...warehouses, 'b']),
        pick(compositionShapes.compositeKeyEach.counts),
      ]
      const qty = pick([0, 7, -3, MAX])
      counts.drew(compositionShapes.compositeKeyEach, compositionShapes.compositeKeyObservedKept)
      const stepped = Transition.step(SetQty, state, { key, qty })
      const update = Sql.toKeyedUpdate(table, SetQty, { key, qty })
      if (Result.isFailure(update)) {
        found.push(`toKeyedUpdate ${shown(key)}: refused ${update.failure.message}`)
        continue
      }
      const ran = await db.run(update.success.text, update.success.params)
      if (Result.isSuccess(stepped)) state = stepped.success.state
      const stored = await db.run(
        `SELECT "warehouse", "product", "qty" FROM "inv_${dialect}" ${table.orderBy}`,
      )
      const want = Keyed.toArray(state.inventory)
        .map(row => `${row.warehouse}|${row.product}|${row.qty}`)
        .sort()
      const got = Result.isSuccess(stored)
        ? stored.success
            .map(
              row => `${String(row['warehouse'])}|${Number(row['product'])}|${Number(row['qty'])}`,
            )
            .sort()
        : []
      if (Result.isFailure(ran) || shown(got) !== shown(want)) {
        found.push(
          `toKeyedUpdate ${shown(key)} qty ${qty}: step ${Result.isSuccess(stepped) ? 'answers' : 'refuses'}, SQL ${Result.isSuccess(ran) ? 'differs' : `raised ${ran.failure}`}`,
        )
        break
      }
    }
    expect(found).toEqual([])
    expect(counts.missing()).toEqual([])
  }, 120_000)
})
