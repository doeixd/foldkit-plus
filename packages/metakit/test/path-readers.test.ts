import { Arr, Eq, Expr, Path } from '@doeixd/metakit'
import { Option, Schema, pipe } from 'effect'
import { expect, it } from 'vitest'

const Row = Schema.Struct({ score: Schema.Int })
const rows = Path.forEnv({ rows: Schema.Array(Row) }).rows

it('reads the accessor’s own metadata and the node of either kind of term', () => {
  const path = Path.forSchema(Row).score
  const node = Path.nodeOf(path)
  expect(node.segments).toEqual(['score'])
  expect(Path.segmentsOf(path)).toEqual(node.segments)
  expect(Path.nodeOf(Expr.fromNode(node))).toBe(node)
  expect(Option.getOrThrow(Path.astOf(path))).toBe(Row.fields.score.ast)

  const query = pipe(
    rows,
    Arr.any(row => Eq.is(row.score, 7)),
  )
  expect(Path.nodeOf(query)._tag).toBe('Rows')
  for (const read of [Path.segmentsOf, Path.astOf]) {
    expect(() => Reflect.apply(read, undefined, [query])).toThrow(/a path this copy/)
  }
  expect(Expr.evaluate(query, { rows: [{ score: 7 }] })).toBe(true)
  expect(Expr.evaluate(query, { rows: [{ score: 8 }] })).toBe(false)
})

it('keeps the node of a bound field scoped to the body', () => {
  const escaped: Array<Path.AnyPath> = []
  Arr.any(rows, row => {
    const field = row.score
    escaped.push(field)
    expect(Path.nodeOf(field).segments).toEqual(['score'])
    return Eq.is(field, 7)
  })
  expect(escaped).toHaveLength(1)
  expect(() => Path.nodeOf(escaped[0]!)).toThrow(/element of a body that has returned/)
})

it('rejects unstamped values before reading any property', () => {
  let reads = 0
  const trap = (): never => {
    reads++
    throw Error('unexpected inspection')
  }
  const proxy = new Proxy(rows, { get: trap, has: trap, getOwnPropertyDescriptor: trap })
  const copy = Object.create(Object.getPrototypeOf(rows), Object.getOwnPropertyDescriptors(rows))
  const claims: ReadonlyArray<unknown> = [proxy, copy, Object.create(rows)]
  for (const read of [Path.nodeOf, Path.segmentsOf, Path.astOf]) {
    for (const fake of claims) {
      expect(() => Reflect.apply(read, undefined, [fake])).toThrow(
        /this copy of MetaKit did not make/,
      )
    }
  }
  expect(reads).toBe(0)
})
