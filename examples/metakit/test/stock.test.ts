/**
 * The flagship slice (W5 step 3, #645): one definition of stock reserved in
 * whole packs, read by evaluation, by SQL on SQLite and on Postgres, by the
 * checker, by the prover and by the semantic index an agent reads.
 *
 * What each reader does not support, each asserted by name below:
 *
 * - Evaluation calls `stock.roundUp@1` only with an implementation bound.
 * - SQL calls it only with a lowering for the dialect, and writes its result
 *   into a column only where a rewrite policy reads a `total` claim, which
 *   `roundUp` does not declare (a foreign call may refuse, which SQL reads as NULL).
 * - The checker reads a guard that calls it as an unknown term, without saying so (#720).
 * - The prover leaves a transition that calls it undecided.
 * - The semantic index reports the prover's refusal, a missing lowering and
 *   the refused write, as `Sql.toUpdate` gives it.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import { describeStock } from '../src/stock/describe.js'
import {
  Item,
  Reserve,
  ReservePacks,
  StockMachine,
  js,
  roundUp,
  sql as stockSql,
} from '../src/stock/index.js'

type Item = typeof Item.Type

const item = (sku: string, onHand: number, reserved: number, pack: number): Item => ({
  sku,
  onHand,
  reserved,
  pack,
})

/** [name, the row, the quantity, `reserved` afterwards, or null where the guard refuses] */
const cases = [
  ['a quantity of whole packs', item('c0', 100, 10, 6), 12, 22],
  ['a part pack is reserved by its quantity', item('c1', 100, 10, 6), 7, 17],
  ['the last pack that fits', item('c2', 22, 10, 6), 7, 17],
  ['a pack that does not fit', item('c3', 21, 10, 6), 7, null],
  ['a pack of one', item('c4', 5, 0, 1), 5, 5],
] as const

const columns = `"sku" TEXT PRIMARY KEY, "onHand" INTEGER NOT NULL, "reserved" INTEGER NOT NULL, "pack" INTEGER NOT NULL`

const bindable = (value: unknown): SQLInputValue => {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value
  throw new Error(`a parameter SQLite does not bind: ${String(value)}`)
}

const update = (dialect: 'sqlite' | 'postgres', sku: string, qty: number) =>
  Sql.toUpdate(
    'items',
    Reserve,
    { qty },
    { dialect, foreign: stockSql, whereId: { field: state => state.sku, value: sku } },
  )

describe('stock: evaluation', () => {
  it.each(cases)('%s', (_name, row, qty, reserved) => {
    const result = Transition.run(Reserve, row, { qty }, undefined, { foreign: js })
    expect(Result.isSuccess(result) ? result.success.reserved : null).toBe(reserved)
  })

  it('rounds a quantity up to whole packs', () => {
    const packs = (qty: number, pack: number) =>
      Expr.evaluate(roundUp(qty, pack), {}, { foreign: js })
    expect([packs(1, 6), packs(6, 6), packs(7, 6), packs(13, 6), packs(5, 1)]).toEqual([
      6, 6, 12, 18, 5,
    ])
  })

  it('holds the invariant on every row it is asked of', () => {
    expect(Schema.is(Item)(item('x', 10, 10, 1))).toBe(true)
    expect(Schema.is(Item)(item('x', 10, 11, 1))).toBe(false)
  })

  it('does not support a call with no implementation bound, and names the operation', () => {
    const result = Transition.run(Reserve, item('a', 100, 10, 6), { qty: 7 })
    expect(Result.isFailure(result)).toBe(true)
    expect(JSON.stringify(Result.isFailure(result) ? result.failure : null)).toContain(
      'stock.roundUp@1: no implementation was given',
    )
  })
})

describe('stock: SQL agrees with evaluation', () => {
  let pg: PGlite
  const lite = new DatabaseSync(':memory:')

  beforeAll(async () => {
    pg = await PGlite.create()
    const check = (dialect: 'sqlite' | 'postgres') =>
      Result.getOrThrow(Sql.toCheck(Item, { dialect }))
    lite.exec(`CREATE TABLE items (${columns}, ${check('sqlite')})`)
    await pg.exec(`CREATE TABLE items (${columns}, ${check('postgres')})`)
    for (const [, row] of cases) {
      const values = [row.sku, row.onHand, row.reserved, row.pack]
      lite.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run(...values)
      await pg.query('INSERT INTO items VALUES ($1, $2, $3, $4)', values)
    }
  }, 60_000)

  afterAll(async () => {
    lite.close()
    await pg.close()
  })

  it.each(cases)('%s, on SQLite', (_name, row, qty, reserved) => {
    const written = Result.getOrThrow(update('sqlite', row.sku, qty))
    lite.prepare(written.text).run(...written.params.map(bindable))
    const after = lite.prepare('SELECT "reserved" FROM items WHERE "sku" = ?').get(row.sku)
    expect(after?.['reserved']).toBe(reserved ?? row.reserved)
  })

  it.each(cases)('%s, on Postgres', async (_name, row, qty, reserved) => {
    const written = Result.getOrThrow(update('postgres', row.sku, qty))
    await pg.query(written.text, [...written.params])
    const after = await pg.query<{ reserved: number }>(
      'SELECT "reserved" FROM items WHERE "sku" = $1',
      [row.sku],
    )
    expect(after.rows[0]?.reserved).toBe(reserved ?? row.reserved)
  })

  it('keeps the invariant as a CHECK in both databases', async () => {
    expect(() =>
      lite.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('bad', 5, 6, 1),
    ).toThrow()
    await expect(
      pg.query('INSERT INTO items VALUES ($1, $2, $3, $4)', ['bad', 5, 6, 1]),
    ).rejects.toThrow()
  })

  it('does not support a call with no lowering for the dialect, and names the operation and the dialect', () => {
    const sqliteOnly = lowerings(
      lowering(roundUp, { sqlite: (qty, pack) => piece`(${qty} + ${pack})` }),
    )
    const reasonOf = (result: ReturnType<typeof update>) =>
      Result.isFailure(result) ? result.failure.reason : ''
    expect(
      reasonOf(
        Sql.toUpdate(
          'items',
          Reserve,
          { qty: 7 },
          {
            dialect: 'postgres',
            foreign: sqliteOnly,
            whereId: { field: state => state.sku, value: 'a' },
          },
        ),
      ),
    ).toContain('no postgres lowering of "stock.roundUp@1"')
    expect(
      reasonOf(
        Sql.toUpdate(
          'items',
          Reserve,
          { qty: 7 },
          { dialect: 'sqlite', whereId: { field: state => state.sku, value: 'a' } },
        ),
      ),
    ).toContain('no sqlite lowering of "stock.roundUp@1"')
  })

  it('does not support the result of a custom operation as a written value, and names the write', () => {
    const written = Sql.toUpdate(
      'items',
      ReservePacks,
      { qty: 7 },
      { dialect: 'sqlite', foreign: stockSql },
    )
    expect(Result.isFailure(written) ? written.failure.reason : '').toContain(
      'the write of reserved: operand "num.add" may refuse',
    )
    // The same operation inside the guard is read.
    expect(Result.isSuccess(update('sqlite', 'a', 7))).toBe(true)
  })
})

describe('stock: the checker and the prover', () => {
  it('proves each transition that calls no custom operation keeps the invariant', async () => {
    const report = await Effect.runPromise(
      Prove.machine(StockMachine, {
        allowUnknown: [
          [StockMachine.transitions.Reserve, 'calls stock.roundUp@1'],
          [StockMachine.transitions.ReservePacks, 'calls stock.roundUp@1'],
        ],
      }),
    )
    const status = Object.fromEntries(report.entries.map(entry => [entry.tag, entry.status]))
    expect(status).toEqual({
      Reserve: 'undecided',
      ReservePacks: 'undecided',
      Release: 'proved',
      Ship: 'proved',
      Restock: 'proved',
    })
  })

  it('does not support the operation in the prover, and names it', async () => {
    const verdict = await Effect.runPromise(Prove.transition(Item, Reserve))
    expect(Verdict.isUnknown(verdict) ? verdict.reason : '').toContain(
      'the foreign operation stock.roundUp@1',
    )
  })

  it('does not support it in the checker, which names the operation only where the write holds it', () => {
    expect(Verdict.isUnknown(Abstract.checkTransition(Item, Reserve))).toBe(true)
    const packs = Abstract.checkTransition(Item, ReservePacks)
    expect(Verdict.isUnknown(packs) ? packs.reason : '').toContain(
      'stock.roundUp(input.qty, state.pack)',
    )
  })
})

describe('stock: what an agent is told', () => {
  it('describes the operation, each transition and what each reader refuses', async () => {
    const described = await Effect.runPromise(describeStock)
    expect(described.operations.map(op => `${op.id}@${op.version}`)).toEqual(['stock.roundUp@1'])
    const byName = Object.fromEntries(described.transitions.map(t => [t.name, t]))
    expect(byName['Reserve']?.calls).toEqual(['stock.roundUp@1'])
    expect(byName['Reserve']?.writes).toEqual(['state.reserved'])
    expect(byName['Reserve']?.refusedBy['z3']).toEqual([
      'foreign operation "stock.roundUp@1" is uninterpreted in Z3',
    ])
    expect(byName['Reserve']?.refusedBy['sqlite']).toEqual([])
    expect(byName['Release']?.calls).toEqual([])
    expect(byName['Release']?.refusedBy['z3']).toEqual([])
    expect(byName['Ship']?.input).toMatchObject({ required: ['qty'] })
  })

  it('lists the SQL refusal of a transition whose write SQL refuses, as Sql.toUpdate gives it (#718)', async () => {
    const described = await Effect.runPromise(describeStock)
    const packs = described.transitions.find(t => t.name === 'ReservePacks')
    const written = Sql.toUpdate(
      'items',
      ReservePacks,
      { qty: 7 },
      { dialect: 'sqlite', foreign: stockSql },
    )
    expect(packs?.refusedBy['sqlite']).toEqual([
      Result.isFailure(written) ? written.failure.reason : '',
    ])
  })
})
