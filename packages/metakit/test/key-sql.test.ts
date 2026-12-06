import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import { Id, Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Sql from '@doeixd/metakit/sql'

const TenantId = Id.make('Tenant')
const KeySchema = Schema.Tuple([TenantId, Text.wellFormed, Schema.Int])
const Stock = Schema.Struct({
  product: Schema.Int,
  qty: Schema.Int,
  warehouse: Text.wellFormed,
  tenant: TenantId,
})
const Rows = Arr.keyed(
  Stock,
  Key.by(each => [each.tenant, each.warehouse, each.product]),
)
const State = Schema.Struct({ inventory: Rows })
const SetQty = Transition.make({
  state: State,
  input: Schema.Struct({ key: KeySchema, qty: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.patch(state.inventory, input.key, () => ({ qty: input.qty })),
  ],
})
const Append = Transition.make({
  state: State,
  input: Stock,
  apply: ({ state, input }) => [Transition.append(state.inventory, input)],
})

const tenant = Id.value(TenantId, 'first')
const rows = ['😀', 'a/b"', '\uE000', 'a,b'].flatMap(warehouse =>
  [2, 1].map(product => ({
    tenant,
    warehouse,
    product,
    qty: 2,
  })),
)
const keyOf = ({ tenant, warehouse, product }: typeof Stock.Type): typeof KeySchema.Type => [
  tenant,
  warehouse,
  product,
]

it.each(['sqlite', 'postgres'] as const)(
  '%s uses the declared column order, pins all parts and refuses the same duplicate',
  async dialect => {
    const table = Result.getOrThrow(
      Sql.toKeyedTable('inventory', Rows, {
        dialect,
        references: [[TenantId, { table: 'tenants' }]],
      }),
    )
    expect(table.create).toContain('PRIMARY KEY ("tenant", "warehouse", "product")')
    const sqlite = dialect === 'sqlite' ? new DatabaseSync(':memory:') : undefined
    const pg = dialect === 'postgres' ? await PGlite.create() : undefined
    const run = async (text: string, params: ReadonlyArray<Sql.SqlParam> = []) => {
      if (sqlite !== undefined) {
        return sqlite.prepare(text).all(...(params as ReadonlyArray<Sql.SqlParam<'sqlite'>>))
      }
      return (await pg!.query<Record<string, unknown>>(text, [...params])).rows
    }
    const bind = dialect === 'postgres' ? '$1, $2, $3, $4' : '?, ?, ?, ?'
    const insert = (row: typeof Stock.Type) =>
      run(`INSERT INTO inventory (tenant, warehouse, product, qty) VALUES (${bind})`, [
        row.tenant,
        row.warehouse,
        row.product,
        row.qty,
      ])
    try {
      await run('CREATE TABLE tenants (id TEXT PRIMARY KEY)')
      await run("INSERT INTO tenants VALUES ('first')")
      await run(table.create)
      for (const row of rows) await insert(row)
      await expect(insert({ ...rows[0]!, tenant: Id.value(TenantId, 'missing') })).rejects.toThrow(
        /foreign key/i,
      )

      const input = { key: keyOf(rows[0]!), qty: 9 }
      const before = { inventory: Keyed.make(Rows, rows) }
      const expected = Result.getOrThrow(Transition.step(SetQty, before, input)).state.inventory
      const update = Result.getOrThrow(Sql.toKeyedUpdate(table, SetQty, input))
      await run(update.text, update.params)
      const stored = await run(
        `SELECT tenant, warehouse, CAST(product AS INT) AS product, CAST(qty AS INT) AS qty FROM inventory ${table.orderBy}`,
      )
      const order = Key.order(KeySchema)
      expect(stored).toEqual(
        Keyed.toArray(expected)
          .slice()
          .sort((a, b) => order(keyOf(a), keyOf(b))),
      )

      const where = Result.getOrThrow(Sql.toKeyWhere(table, input.key))
      const matches = await run(
        `SELECT CAST(qty AS INT) AS qty FROM inventory WHERE ${where.text}`,
        where.params,
      )
      expect(matches).toEqual([{ qty: 9 }])
      await expect(insert(rows[0]!)).rejects.toThrow(/duplicate key|UNIQUE constraint/i)
      const duplicate = Transition.step(Append, before, rows[0]!)
      expect(Result.isFailure(duplicate) && duplicate.failure.why).toMatchObject({
        _tag: 'Evaluation',
        refusal: { reason: 'duplicate-key' },
      })
    } finally {
      sqlite?.close()
      await pg?.close()
    }
  },
  30_000,
)

it('refuses a key column with a collation that equates distinct keys', () => {
  const rejectedSqlite = Sql.toKeyedTable('inventory', Rows, {
    dialect: 'sqlite',
    collation: { warehouse: 'NOCASE' },
  })
  expect(Result.isFailure(rejectedSqlite) && rejectedSqlite.failure.reason).toMatch(
    /warehouse.*collation.*NOCASE/,
  )
  const rejectedPostgres = Sql.toKeyedTable('inventory', Rows, {
    dialect: 'postgres',
    collation: { warehouse: 'en_US' },
  })
  expect(Result.isFailure(rejectedPostgres) && rejectedPostgres.failure.reason).toMatch(
    /warehouse.*collation.*en_US/,
  )
})

it('keeps a structured Id together as a foreign key', () => {
  const LocationId = Id.make(
    'Location',
    Schema.Struct({ warehouse: Text.wellFormed, shelf: Schema.Int }),
  )
  const Item = Schema.Struct({ location: LocationId, product: Schema.Int })
  const Items = Arr.keyed(
    Item,
    Key.by(each => [each.location, each.product]),
  )
  const options = { dialect: 'sqlite', references: [[LocationId, { table: 'locations' }]] } as const
  const table = Result.getOrThrow(Sql.toKeyedTable('items', Items, options))
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(
      'CREATE TABLE locations (warehouse TEXT, shelf INTEGER, PRIMARY KEY (warehouse, shelf))',
    )
    db.exec("INSERT INTO locations VALUES ('east', 1), ('west', 2)")
    db.exec(table.create)
    const insert = db.prepare('INSERT INTO items VALUES (?, ?, ?)')
    insert.run('east', 1, 4)
    expect(() => insert.run('east', 2, 4)).toThrow(/foreign key/i)
  } finally {
    db.close()
  }
})
