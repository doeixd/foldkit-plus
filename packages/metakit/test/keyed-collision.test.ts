import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'

const Identity = Schema.Tuple([Schema.Literal('tenant'), Schema.Int, Schema.Int])
const encode = Key.encode(Identity)
const Line = Schema.Struct({ id: Schema.String, quantity: Schema.Int })
const Lines = Arr.keyed(Line, each => each.id)

it('the same table keeps colliding structured key texts apart through persistent writes', () => {
  // These three-part keys share the table’s FNV-1a hash, 2728792747.
  const first = { id: encode(['tenant', 37, 2_092_125_579]), quantity: 1 }
  const second = { id: encode(['tenant', 37, 2_928_352_692]), quantity: 2 }
  const fresh = { id: encode(['tenant', 37, 3]), quantity: 3 }
  const original = Keyed.make(Lines, [first, second])

  const check = (table: typeof original, rows: ReadonlyArray<typeof Line.Type>) => {
    expect(Keyed.toArray(table)).toEqual(rows)
    for (const [index, row] of rows.entries()) {
      expect(table.at(index)).toEqual(Option.some(row))
      expect(Keyed.get(table, row.id)).toEqual(Option.some(row))
      expect(Keyed.indexOf(table, row.id)).toEqual(Option.some(index))
    }
    for (const row of [first, second, fresh]) {
      expect(Keyed.has(table, row.id)).toBe(rows.some(each => each.id === row.id))
    }
  }

  check(original, [first, second])
  const updated = { ...second, quantity: 7 }
  expect(original.replace(first.id, second)).toMatchObject({ reason: 'duplicate-key' })
  expect(original.append(second)).toMatchObject({ reason: 'duplicate-key' })
  expect(original.setAt(0, second)).toMatchObject({ reason: 'duplicate-key' })
  const replaced = original.replace(second.id, updated)
  if (!Keyed.isKeyed(replaced)) throw replaced
  const moved = replaced.move(second.id, 0)
  const removed = moved.remove(first.id)
  const reinserted = removed.append(first)
  if (!Keyed.isKeyed(reinserted)) throw reinserted
  const renamed = reinserted.setAt(0, fresh)
  if (!Keyed.isKeyed(renamed)) throw renamed

  check(renamed, [fresh, first])
  check(reinserted, [updated, first])
  check(removed, [updated])
  check(moved, [updated, first])
  check(replaced, [first, updated])
  check(original, [first, second])
})
