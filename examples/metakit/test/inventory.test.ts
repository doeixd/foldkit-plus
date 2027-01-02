import { DatabaseSync } from 'node:sqlite'
import { Option, Result, Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { expect, it } from 'vitest'
import { describeInventory, initial, SetQty, SetQtyInput } from '../src/inventory.js'

it('reads the inventory declaration in the step and in SQLite', () => {
  const input = Schema.decodeUnknownSync(SetQtyInput)({ key: ['acme', 'north', 2], qty: 12 })
  const next = Result.getOrThrow(Transition.step(SetQty, initial, input)).state
  expect(Option.map(Keyed.get(next.inventory, input.key), row => row.qty)).toEqual(Option.some(12))
  expect(Option.map(Keyed.get(initial.inventory, input.key), row => row.qty)).toEqual(
    Option.some(7),
  )

  const { table, update } = Result.getOrThrow(describeInventory(input))
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY);
      CREATE TABLE warehouses (id TEXT PRIMARY KEY);
      INSERT INTO tenants VALUES ('acme');
      INSERT INTO warehouses VALUES ('north');`)
    db.exec(table.create)
    const insert = db.prepare(
      'INSERT INTO inventory (tenant, warehouse, product, qty) VALUES (?, ?, ?, ?)',
    )
    for (const row of Keyed.toArray(initial.inventory))
      insert.run(row.tenant, row.warehouse, row.product, row.qty)
    db.prepare(update.text).run(...update.params)
    expect(
      db.prepare(`SELECT tenant, warehouse, product, qty FROM inventory ${table.orderBy}`).all(),
    ).toEqual(Keyed.toArray(next.inventory))
  } finally {
    db.close()
  }
})
