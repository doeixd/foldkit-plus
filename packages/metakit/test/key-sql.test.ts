import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { expectRefusedNode } from './support/refusal.js'
import { Path, Arr, Node, Transition } from '@doeixd/metakit'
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
  expect(Result.isFailure(rejectedSqlite) && rejectedSqlite.failure.message).toMatch(
    /warehouse.*collation.*NOCASE/,
  )
  const rejectedPostgres = Sql.toKeyedTable('inventory', Rows, {
    dialect: 'postgres',
    collation: { warehouse: 'en_US' },
  })
  expect(Result.isFailure(rejectedPostgres) && rejectedPostgres.failure.message).toMatch(
    /warehouse.*collation.*en_US/,
  )
})

it.each(['sqlite', 'postgres'] as const)(
  '%s refuses to lower a write of a key part, which the step reads as a removal and an insertion',
  dialect => {
    // Row 202 C: in the step the shelf leaves its key and the items whose key refers to it keep
    // the old one; in SQL the UPDATE of the key column is refused by the items' foreign key (no
    // ON UPDATE action), or on a collision by the primary key. So the lowering refuses it.
    const LocationId = Id.make(
      'Location',
      Schema.Struct({ warehouse: Text.wellFormed, shelf: Schema.Int }),
    )
    const Location = Schema.Struct({ warehouse: Text.wellFormed, shelf: Schema.Int })
    const Locations = Arr.keyed(
      Location,
      Key.by(each => [each.warehouse, each.shelf]),
    )
    const Item = Schema.Struct({ location: LocationId, product: Schema.Int })
    const Items = Arr.keyed(
      Item,
      Key.by(each => [each.location, each.product]),
    )
    const MoveShelf = Transition.make({
      state: Schema.Struct({ locations: Locations, items: Items }),
      input: Schema.Struct({ key: Schema.Tuple([Text.wellFormed, Schema.Int]), shelf: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.locations, input.key, () => ({ shelf: input.shelf })),
      ],
    })
    const east = Id.value(LocationId, { warehouse: 'east', shelf: 1 })
    const before = {
      locations: Keyed.make(Locations, [{ warehouse: 'east', shelf: 1 }]),
      items: Keyed.make(Items, [{ location: east, product: 4 }]),
    }
    const input = { key: ['east', 1] as const, shelf: 3 }
    const stepped = Result.getOrThrow(Transition.step(MoveShelf, before, input)).state
    expect(Keyed.toArray(stepped.locations)).toEqual([{ warehouse: 'east', shelf: 3 }])
    expect(Keyed.toArray(stepped.items)).toEqual([{ location: east, product: 4 }])

    const locations = Result.getOrThrow(Sql.toKeyedTable('locations', Locations, { dialect }))
    const items = Result.getOrThrow(
      Sql.toKeyedTable('items', Items, {
        dialect,
        references: [[LocationId, { table: 'locations' }]],
      }),
    )
    expect(items.create).toContain('REFERENCES "locations" ("warehouse", "shelf")')
    const lowered = Sql.toKeyedUpdate(locations, MoveShelf, input)
    const patch = Path.nodeOf(MoveShelf.writes[0]!.value)
    if (!Node.$is('Rows')(patch)) throw new Error('expected a patch')
    expectRefusedNode(lowered, patch.set[0]![1])
    expect(Result.isFailure(lowered) && lowered.failure).toMatchObject({
      parts: [{ detail: expect.stringMatching(/keyed write of "shelf" writes a part of the key/) }],
    })
  },
)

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

it("binds the key it admitted, however often the caller's key changes", () => {
  const table = Result.getOrThrow(
    Sql.toKeyedTable('inventory', Rows, {
      dialect: 'postgres',
      references: [[TenantId, { table: 'tenants' }]],
    }),
  )
  const key = [tenant, 'a,b', 1] as const
  const steady = Result.getOrThrow(Sql.toKeyWhere(table, key))
  // Its product is no value of the key from its `turn`th reading on.
  const bound = Array.from({ length: 6 }, (_, turn) => {
    let reads = 0
    const shifting = new Proxy(key, {
      get: (held, at) => (at === '2' && reads++ >= turn ? 1.5 : Reflect.get(held, at)),
    })
    return Result.map(Sql.toKeyWhere(table, shifting), ({ params }) => params)
  })
  expect(bound[0]).toMatchObject({ _tag: 'Failure' })
  expect(bound.at(-1)).toEqual(Result.succeed(steady.params))
  for (const each of bound) if (Result.isSuccess(each)) expect(each.success).toEqual(steady.params)
})
