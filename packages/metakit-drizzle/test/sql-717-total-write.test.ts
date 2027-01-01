/**
 * A custom operation's result written to a column (#717). SQL cannot tell
 * where a custom operation refuses, so a written value that calls one is
 * refused, naming the operation and what would allow it. Its `total` claim
 * says it refuses only where an argument does, and the lowering reads it
 * only under a rewrite policy (`trusted`, or `verified` with the evidence
 * `Conformance.checkOperation` returned for the implementations given); the
 * write then runs on SQLite and Postgres and agrees with `Transition.run`.
 * `pnpm mutate packages/metakit-drizzle/test/sql-717-total-write.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Drizzle from '../src/index.js'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'
import { expectRefusedNode } from '../../metakit/test/support/refusal.js'

const Units = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
const Quantity = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))
const PackSize = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))

const roundUpOf = <const C extends { readonly total?: true }>(claims: C) =>
  Operation.define({
    id: 'packs717.roundUp',
    version: 1,
    args: [Quantity, PackSize],
    returns: Units,
    claims,
  })
const roundUp = roundUpOf({ total: true })
const unclaimed = roundUpOf({})

const implement = (op: typeof roundUp | typeof unclaimed) =>
  Operation.implementations(
    'js',
    Operation.implement(op, (qty, pack) => Math.ceil(qty / pack) * pack),
  )
const js = implement(roundUp)

const Item = Schema.Struct({ sku: Schema.String, reserved: Units, pack: PackSize })
type Item = typeof Item.Type

const reservePacks = (op: typeof roundUp | typeof unclaimed) =>
  Transition.make({
    state: Item,
    input: Schema.Struct({ qty: Quantity }),
    when: ({ state }) => Ord.lte(state.reserved, 900_000),
    apply: ({ state, input }) => [
      Transition.set(state.reserved, Num.add(state.reserved, op(input.qty, state.pack))),
    ],
  })
const ReservePacks = reservePacks(roundUp)

const sql = (op: typeof roundUp | typeof unclaimed) =>
  lowerings(
    lowering(op, {
      sqlite: (qty, pack) => piece`((${qty} + ${pack} - 1) / ${pack} * ${pack})`,
      postgres: (qty, pack) => piece`((${qty} + ${pack} - 1) / ${pack} * ${pack})`,
    }),
  )

describe('without a policy, a written custom call is refused and the refusal says how to allow it', () => {
  it('names the operation and the policy where it claims total', () => {
    const reason = expectRefusedNode(
      Sql.toUpdate('items', ReservePacks, { qty: 7 }, { dialect: 'sqlite', foreign: sql(roundUp) }),
      Path.nodeOf(ReservePacks.writes[0]!.value),
    )
    expect(reason).toContain('may refuse where "packs717.roundUp@1" does')
    expect(reason).toContain('to let SQL read its total claim, pass rewritePolicy')
  })

  it('names the claim to declare where it claims nothing, even under a policy', () => {
    const unclaimedWrite = reservePacks(unclaimed)
    const reason = expectRefusedNode(
      Sql.toUpdate(
        'items',
        unclaimedWrite,
        { qty: 7 },
        { dialect: 'sqlite', foreign: sql(unclaimed), rewritePolicy: Expr.RewritePolicy.trusted },
      ),
      Path.nodeOf(unclaimedWrite.writes[0]!.value),
    )
    expect(reason).toContain('declare claims: { total: true } on it')
  })

  it('refuses a verified policy whose evidence is of another implementation', () => {
    const other = implement(roundUp)
    const { evidence } = Conformance.checkOperation(roundUp, other)
    expect(evidence.length).toBeGreaterThan(0)
    const reason = expectRefusedNode(
      Sql.toUpdate(
        'items',
        ReservePacks,
        { qty: 7 },
        {
          dialect: 'sqlite',
          foreign: sql(roundUp),
          rewritePolicy: Expr.RewritePolicy.verified(evidence),
          implementations: js,
        },
      ),
      Path.nodeOf(ReservePacks.writes[0]!.value),
    )
    expect(reason).toContain('to let SQL read its total claim')
  })

  it('refuses under a policy where an argument is not known to be within its Schema', () => {
    const Loose = Schema.Struct({ sku: Schema.String, reserved: Units, pack: Schema.Int })
    const loose = Transition.make({
      state: Loose,
      input: Schema.Struct({ qty: Quantity }),
      apply: ({ state, input }) => [
        Transition.set(state.reserved, Num.add(state.reserved, roundUp(input.qty, state.pack))),
      ],
    })
    const reason = expectRefusedNode(
      Sql.toUpdate(
        'items',
        loose,
        { qty: 7 },
        { dialect: 'sqlite', foreign: sql(roundUp), rewritePolicy: Expr.RewritePolicy.trusted },
      ),
      Path.nodeOf(loose.writes[0]!.value),
    )
    expect(reason).toContain('an argument of it is not known to be within its argument Schema')
  })
})

/** [name, `reserved` before, the pack, the quantity] */
const cases = [
  ['a part pack rounds up', 10, 6, 7],
  ['a whole pack', 10, 6, 12],
  ['a pack of one', 0, 1, 5],
  ['the guard does not hold', 950_000, 6, 7],
] as const

const columns = `"sku" TEXT PRIMARY KEY, "reserved" INTEGER NOT NULL, "pack" INTEGER NOT NULL`

const policies = {
  trusted: { rewritePolicy: Expr.RewritePolicy.trusted },
  verified: {
    rewritePolicy: Expr.RewritePolicy.verified(Conformance.checkOperation(roundUp, js).evidence),
    implementations: js,
  },
} as const

it('Drizzle.toUpdate reads the claim under a policy too', () => {
  const table = sqliteTable('items', {
    sku: text('sku').primaryKey(),
    reserved: integer('reserved'),
    pack: integer('pack'),
  })
  const options = { dialect: 'sqlite', foreign: sql(roundUp) } as const
  expectRefusedNode(
    Drizzle.toUpdate(ReservePacks, { qty: 7 }, table, options),
    Path.nodeOf(ReservePacks.writes[0]!.value),
  )
  expect(
    Result.isSuccess(
      Drizzle.toUpdate(ReservePacks, { qty: 7 }, table, { ...options, ...policies.trusted }),
    ),
  ).toBe(true)
})

describe('under a policy, the write runs and agrees with Transition.run', () => {
  let pg: PGlite
  const lite = new DatabaseSync(':memory:')

  beforeAll(async () => {
    pg = await PGlite.create()
    lite.exec(`CREATE TABLE items (${columns})`)
    await pg.exec(`CREATE TABLE items (${columns})`)
  }, 60_000)

  afterAll(async () => {
    lite.close()
    await pg.close()
  })

  const expected = (row: Item, qty: number) => {
    const result = Transition.run(ReservePacks, row, { qty }, undefined, { foreign: js })
    return Result.isSuccess(result) ? result.success.reserved : row.reserved
  }

  for (const [policyName, policy] of Object.entries(policies)) {
    it.each(cases)(`%s, under ${policyName}, on SQLite`, (name, reserved, pack, qty) => {
      const row: Item = { sku: `${policyName}/${name}`, reserved, pack }
      lite.prepare('INSERT INTO items VALUES (?, ?, ?)').run(row.sku, row.reserved, row.pack)
      const written = Result.getOrThrow(
        Sql.toUpdate(
          'items',
          ReservePacks,
          { qty },
          {
            dialect: 'sqlite',
            foreign: sql(roundUp),
            whereId: { field: state => state.sku, value: row.sku },
            ...policy,
          },
        ),
      )
      lite.prepare(written.text).run(...written.params)
      const after = lite.prepare('SELECT "reserved" FROM items WHERE "sku" = ?').get(row.sku)
      expect(after?.['reserved']).toBe(expected(row, qty))
    })

    it.each(cases)(`%s, under ${policyName}, on Postgres`, async (name, reserved, pack, qty) => {
      const row: Item = { sku: `${policyName}/${name}`, reserved, pack }
      await pg.query('INSERT INTO items VALUES ($1, $2, $3)', [row.sku, row.reserved, row.pack])
      const written = Result.getOrThrow(
        Sql.toUpdate(
          'items',
          ReservePacks,
          { qty },
          {
            dialect: 'postgres',
            foreign: sql(roundUp),
            whereId: { field: state => state.sku, value: row.sku },
            ...policy,
          },
        ),
      )
      await pg.query(written.text, [...written.params])
      const after = await pg.query<{ reserved: number }>(
        'SELECT "reserved" FROM items WHERE "sku" = $1',
        [row.sku],
      )
      expect(after.rows[0]?.reserved).toBe(expected(row, qty))
    })
  }
})
