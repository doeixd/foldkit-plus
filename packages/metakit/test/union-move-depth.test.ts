import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { childOf } from '../src/logicalGuide.js'
import { readGuideOf } from '../src/placeGuide.js'
import { enter, isReading } from '../src/placeReading.js'
import { seenBy } from '../src/placeSeen.js'
import { directShape } from '../src/plainOption.js'

it('a shallow list cannot reuse rows when its shared union reached the guide depth limit', () => {
  const row = Schema.Union([
    Schema.Struct({ a: Schema.Number }),
    Schema.Struct({ b: Schema.Number }),
  ])
  // The tuple and 198 arrays put the union at depth 200. Both member references refuse.
  let deep: Schema.Top = row
  for (let i = 0; i < 198; i++) deep = Schema.Array(deep)
  const rows = Schema.Array(row)
  const root = readGuideOf(Schema.Tuple([deep, rows]).ast)
  const shallow = childOf(root, '1', () => 2)
  const held = seenBy(directShape).copyOf(rows.ast, [{ a: 1 }])
  const reading = enter(held, shallow, directShape)
  if (!isReading(reading)) throw new Error('expected a list reading')
  expect(reading.whole()).toMatchObject({
    reason: 'unsupported',
    detail: 'a Schema that never ends, deeper than a term reads one',
  })
  expect(reading.canReuse(held)).toBe(false)
})
