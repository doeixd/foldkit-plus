/**
 * `settled` is what a journal asks before it lets the state a step gave go
 * forward, or keeps it: whether nothing can change it. It is a mark the copier
 * leaves on what it built and froze, not a walk, so what it must never be left
 * on is held here for every kind a state may declare.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { admit } from '../src/journalHead.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'
import * as Sets from '../src/ops/set.js'
import { settled } from '../src/stateCopyMarks.js'

class Point extends Schema.Class<Point>('Point')({ x: Schema.Finite }) {}

type Kind = readonly [schema: Schema.Codec<any, any>, make: () => unknown]

const changeable: Readonly<Record<string, Kind>> = {
  'a date': [Schema.Date, () => new Date(5)],
  'a set': [Sets.of(Schema.String), () => new Set(['a'])],
  'a map': [Schema.ReadonlyMap(Schema.String, Schema.Finite), () => new Map([['a', 1]])],
  'a URL': [Schema.URL, () => new URL('https://a.test/')],
  bytes: [Schema.Uint8Array, () => new Uint8Array([1])],
  'a class instance': [Point, () => new Point({ x: 1 })],
}
const fixed: Readonly<Record<string, Kind>> = {
  text: [Schema.String, () => 'a'],
  'a record': [Schema.Struct({ x: Schema.Finite }), () => ({ x: 1 })],
  'an Option': [Schema.Option(Schema.Finite), () => Option.some(1)],
}

const places: Readonly<Record<string, (kind: Kind) => Kind>> = {
  'in a record': ([schema, make]) => [Schema.Struct({ v: schema }), () => ({ v: make() })],
  'in a list': ([schema, make]) => [Schema.Array(schema), () => [make()]],
  'in an Option': ([schema, make]) => [
    Schema.Struct({ v: Schema.Option(schema) }),
    () => ({ v: Option.some(make()) }),
  ],
  'in a row of a keyed list': ([schema, make]) => {
    const Row = Schema.Struct({ id: Schema.String, v: schema })
    return [
      Schema.Struct({ rows: Arr.keyed(Row, row => row.id) }),
      () => {
        const rows = keyedFromRows({ keyField: 'id', whole: true }, [{ id: 'a', v: make() }])
        if (Node.isRefusal(rows)) throw new Error('unexpected refusal')
        return { rows }
      },
    ]
  },
}

const admitted = ([schema, make]: Kind) => Result.getOrThrow(admit(schema, make()))

describe.each(Object.entries(places))('a state that holds a value %s', (_, place) => {
  it.each(Object.entries(changeable))('can change where it is %s', (_name, kind) => {
    expect(settled(admitted(place(kind)))).toBe(false)
  })

  it.each(Object.entries(fixed))('cannot change where it is %s', (_name, kind) => {
    expect(settled(admitted(place(kind)))).toBe(true)
  })

  it('is not taken at its word, frozen by its caller or not', () => {
    const [, make] = place([Schema.String, () => 'a'])
    expect(settled(make())).toBe(false)
    expect(settled(Object.freeze(make()))).toBe(false)
  })
})

it('a getter is refused before it could be marked', () => {
  const given = Object.freeze(
    Object.defineProperty({}, 'v', { get: () => 'a', enumerable: true }),
  ) as { readonly v: string }
  expect(Result.isFailure(admit(Schema.Struct({ v: Schema.String }), given))).toBe(true)
  expect(settled(given)).toBe(false)
})
