/**
 * The guide written as data reads a value as the guide made of the Schema
 * does. A page and a composed function follow the data; a step follows the
 * Schema. The places are drawn, with each value a state may hold there.
 */
import { HashSet, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Sets } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import { shapeOnce } from '../src/copyWalk.js'
import { toLogicalValue } from '../src/logicalDomain.js'
import { isRefusal } from '../src/nodeOps.js'
import { placeGuideDataOf, placeGuideOf, portableGuide } from '../src/placeGuideData.js'
import { guidedBy } from '../src/loweredPlaced.js'
import { readWhole } from '../src/readBySchema.js'
import { drawPlaces } from './support/drawnPlaces.js'

const Int = Schema.Int
const shown = (value: unknown): string =>
  JSON.stringify(value, (_, each) =>
    typeof each === 'bigint' || typeof each === 'symbol' || each === undefined
      ? String(each)
      : each,
  )

/** How a guide written as data, sent as text where it has no test of this process, reads `value`. */
const byData = (schema: Schema.Top, value: unknown): unknown => {
  const sent = Result.map(placeGuideDataOf(schema.ast), placed => placed)
  const guide = guidedBy(Result.getOrElse(sent, () => placeGuideOf(schema.ast)))
  return toLogicalValue(value, 'path', { guide, allowNonFinite: true })
}
const agrees = (schema: Schema.Top, value: unknown): boolean => {
  const [one, other] = [readWhole(schema.ast, value), byData(schema, value)]
  try {
    expect(other).toStrictEqual(one)
    return true
  } catch {
    return false
  }
}

it('refuses a cyclic prototype while choosing a set or list from the guide', () => {
  const schema = Schema.Union([Sets.of(Int), Schema.Array(Int)])
  const guide = guidedBy(placeGuideOf(schema.ast))
  let reads = 0
  const value: object = new Proxy(
    {},
    {
      getPrototypeOf() {
        if (++reads > 8) throw new Error('the raw walk did not stop')
        return value
      },
    },
  )
  // A lost cycle check would loop on the cached answer without asking the proxy.
  const shape = shapeOnce()
  let steps = 0
  const result = toLogicalValue(value, 'path', {
    guide,
    shape: {
      ...shape,
      prototypeOf(owner) {
        if (++steps > 8) throw new Error('the cached walk did not stop')
        return shape.prototypeOf(owner)
      },
    },
  })
  expect(isRefusal(result)).toBe(true)
  expect(reads).toBe(1)
  expect(steps).toBeLessThanOrEqual(8)
})

it('reads each value a drawn place holds as the Schema reads it', { timeout: 120_000 }, () => {
  const apart: Array<string> = []
  let asked = 0
  let portable = 0
  for (const { name, schema, values } of drawPlaces(20261226, 1500)) {
    if (Result.isSuccess(placeGuideDataOf(schema.ast))) portable++
    for (const value of values) {
      asked++
      if (!agrees(schema, value))
        apart.push(
          `${name}: ${shown(value)} gives ${shown(byData(schema, value))}, not ${shown(readWhole(schema.ast, value))}`,
        )
    }
  }
  // Thrown, since a comparison would cut the places short.
  if (apart.length > 0)
    throw new Error(
      [apart.length, ...apart.sort((a, b) => a.length - b.length).slice(0, 8)].join('\n'),
    )
  expect(asked).toBeGreaterThan(3000)
  expect(portable).toBeGreaterThan(700)
})

interface Tree {
  readonly n: Option.Option<number>
  readonly kids: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  n: Schema.Option(Int),
  kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
})
class Box extends Schema.Class<Box>('Box')({ v: Schema.Option(Int) }) {}

it.each<readonly [string, Schema.Top, unknown, boolean]>([
  [
    'a Schema that holds itself',
    Tree,
    { n: Option.some(1), kids: [{ n: Option.none(), kids: [] }] },
    true,
  ],
  ['a key no field declares', Schema.Struct({ a: Int }), { a: 1, more: 2 }, true],
  ['a class', Box, new Box({ v: Option.some(1) }), true],
  [
    'keys only a function takes',
    Schema.Record(Schema.String.check(Schema.makeFilter(key => key !== 'no')), Sets.of(Int)),
    { a: new Set([2, 1]) },
    false,
  ],
  [
    'keys told apart by their text',
    Schema.StructWithRest(Schema.Struct({}), [
      Schema.Record(Schema.TemplateLiteral(['p.', Schema.String]), Sets.of(Int)),
      Schema.Record(Schema.TemplateLiteral(['o_', Schema.String]), Schema.Option(Int)),
    ]),
    { 'p.a': new Set([2, 1]), o_a: Option.some(5), pxa: 1 },
    true,
  ],
  [
    'keys a check admits, in a union',
    Schema.NullOr(Schema.Record(Text.wellFormed, Sets.of(Int))),
    { r1: new Set([1]) },
    true,
  ],
  [
    'a tuple with a last element',
    Schema.TupleWithRest(Schema.Tuple([Int]), [Schema.Option(Int), Sets.of(Int)]),
    [1, Option.some(2), Option.none(), new Set([3])],
    true,
  ],
])('reads %s', (_, schema, value, portable) => {
  expect(Schema.is(schema)(value) || !portable).toBe(true)
  expect(Result.isSuccess(placeGuideDataOf(schema.ast))).toBe(portable)
  expect(byData(schema, value)).toStrictEqual(readWhole(schema.ast, value))
})

const url = new URL('http://a.b/')
const Tail = Schema.TemplateLiteral(['pa', Schema.String])
const some = Option.some(1)

/** A choice is one rule, handed what takes a value by each guide's own checks: the answer is written out, since both ask it. */
it.each<readonly [string, Schema.Top, unknown, unknown]>([
  [
    'a set beside a record of no fields',
    Schema.Union([Schema.Struct({}), Sets.of(Int)]),
    new Set([2, 1]),
    [1, 2],
  ],
  [
    'a HashSet, by what its items are',
    Schema.Union([
      Schema.Struct({ a: Schema.HashSet(Schema.Option(Int)) }),
      Schema.Struct({ a: Schema.HashSet(Int) }),
    ]),
    { a: HashSet.make(Option.some(2)) },
    { a: [2] },
  ],
  [
    'a key two declarations read apart, which another member reads',
    Schema.Union([
      Schema.StructWithRest(
        Schema.Struct({ pa: Schema.Struct({ a: Int, b: Schema.optionalKey(Int) }) }),
        [Schema.Record(Tail, Schema.Struct({ a: Int, c: Schema.optionalKey(Int) }))],
      ),
      Schema.Struct({ pa: Schema.Struct({ a: Int }) }),
    ]),
    { pa: { a: 1 } },
    { pa: { a: 1 } },
  ],
  [
    'a union inside a union',
    Schema.Union([
      Schema.Struct({ in: Schema.Union([Schema.Struct({ a: Int }), Sets.of(Int)]) }),
      Schema.Struct({ in: Schema.Struct({ a: Int, b: Schema.Option(Int) }) }),
    ]),
    { in: { a: 1, b: some } },
    { in: { a: 1, b: 1 } },
  ],
])('chooses alike: %s', (_, schema, value, wanted) => {
  expect(readWhole(schema.ast, value)).toStrictEqual(wanted)
  expect(byData(schema, value)).toStrictEqual(wanted)
})

it('gives a value two members hold whole as it is', () => {
  const place = Schema.Union([Schema.URL, Schema.Unknown])
  expect(readWhole(place.ast, url)).toBe(url)
  expect(byData(place, url)).toBe(url)
})

it('takes no instance of a class whose fields are not what the class declares', () => {
  const place = Schema.Union([Box, Schema.Struct({ z: Int })])
  const wrong = new Box({ v: Option.some(1.5) }, { disableChecks: true })
  expect(readWhole(place.ast, new Box({ v: some }))).toStrictEqual({ v: 1 })
  expect(readWhole(place.ast, wrong)).toMatchObject({
    reason: 'unsupported',
    detail: 'no alternative of the union takes it',
  })
})

it('shows no check that looks inside a value one no copy rebuilds, so none of its own code runs', () => {
  let ran = 0
  class Sly {
    constructor() {
      Object.defineProperty(this, 'z', { enumerable: true, get: () => ++ran })
    }
  }
  const sly = new Sly()
  const place = Schema.Union([
    Schema.Struct({ a: Schema.Struct({ z: Int }) }),
    Schema.Struct({ a: Schema.Unknown }),
  ])
  const read = readWhole(place.ast, { a: sly })
  expect(ran).toBe(0)
  expect(read).toHaveProperty('a', sly)
})

it('reads the last elements of a tuple by their own places', () => {
  const tail = Schema.TupleWithRest(Schema.Tuple([Schema.Int]), [
    Schema.Option(Schema.Int),
    Schema.Struct({ a: Schema.optionalKey(Schema.Int) }),
  ])
  const value = [1, Option.some(2), Option.none(), {}]
  expect(byData(tail, value)).toStrictEqual([1, 2, null, { a: null }])
  expect(readWhole(tail.ast, value)).toStrictEqual([1, 2, null, { a: null }])
})

it('goes into no composed function where it holds a class, whose instance only a function tells', () => {
  class Held extends Schema.Class<Held>('Held')({ a: Schema.Int }) {}
  const guideOf = (inside: Schema.Top) =>
    portableGuide(placeGuideOf(Schema.Struct({ in: inside }).ast))
  expect(Result.isFailure(guideOf(Held))).toBe(true)
  expect(Result.isSuccess(guideOf(Schema.Struct({ a: Schema.Int })))).toBe(true)
})

it('is plain data', () => {
  const guide = Result.getOrThrow(placeGuideDataOf(Tree.ast))
  expect(JSON.parse(JSON.stringify(guide))).toStrictEqual(guide)
})
