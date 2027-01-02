import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Node, Path } from '@doeixd/metakit'
import { residualizeNode, settleNode, Settled } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const rows = [{ id: 4 }]
const lines = Keyed.make(Lines, rows)

const watched = <A extends object>(source: A, key: string) => {
  const calls = { keys: 0, descriptor: 0, length: 0, gets: 0 }
  const value = new Proxy(source, {
    ownKeys(target) {
      calls.keys++
      return Reflect.ownKeys(target)
    },
    getOwnPropertyDescriptor(target, name) {
      if (name === key) calls.descriptor++
      if (name === 'length') calls.length++
      return Reflect.getOwnPropertyDescriptor(target, name)
    },
    get(target, name, receiver) {
      if (name === key || name === 'length') calls.gets++
      return Reflect.get(target, name, receiver)
    },
  })
  return { value, calls }
}

describe.each([
  { name: 'judge', read: settleNode, known: (value: unknown) => Settled.Known({ value }) },
  { name: 'residual', read: residualizeNode, known: (value: unknown) => Node.Lit({ value }) },
])('$name projects whole tables using the first read', ({ read, known }) => {
  it('reads a whole record once', () => {
    const root = Path.forSchema(
      Schema.Struct({ lines: Lines, info: Schema.Struct({ count: Schema.Int }) }),
    )
    const info = watched({ count: 1 }, 'count')
    const record = watched({ lines, info: info.value }, 'lines')
    const answer = read(Path.nodeOf(root), record.value)
    expect.soft(record.calls).toEqual({ keys: 1, descriptor: 1, length: 0, gets: 0 })
    expect.soft(info.calls).toEqual({ keys: 1, descriptor: 1, length: 0, gets: 0 })
    expect(answer).toEqual(known({ lines: rows, info: { count: 1 } }))
  })

  it('reads the positions and length of a nested array once', () => {
    const root = Path.forSchema(Schema.Struct({ groups: Schema.Array(Lines) }))
    const array = watched([lines], '0')
    const answer = read(Path.nodeOf(root), { groups: array.value })
    expect.soft(array.calls).toEqual({ keys: 1, descriptor: 1, length: 1, gets: 0 })
    expect(answer).toEqual(known({ groups: [rows] }))
  })

  it('reads the payload of a nested Option once, and gives what it holds', () => {
    const root = Path.forSchema(Schema.Struct({ group: Schema.Option(Lines) }))
    const option = watched(Option.some(lines), 'value')
    const answer = read(Path.nodeOf(root), { group: option.value })
    expect.soft(option.calls).toEqual({ keys: 0, descriptor: 1, length: 0, gets: 0 })
    expect(answer).toEqual(known({ group: rows }))
  })
})
