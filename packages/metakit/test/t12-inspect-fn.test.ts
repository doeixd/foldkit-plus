import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Ord } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Inspect from '../src/inspect.js'

describe('T12: Inspect.fn return schemas, struct fields, obligation ensures, and whereCount', () => {
  it('emits a scalar return JSON Schema directly without wrapping in an object with "$"', () => {
    const f = Fn.params({ x: Schema.Int })
      .returns(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ title: 'Count' }))
      .body(({ x }) => x)

    const info = Inspect.fn(f)
    expect(info.returnsJsonSchema).toEqual(
      Option.some({
        type: 'integer',
        minimum: 0,
        maximum: Number.MAX_SAFE_INTEGER,
        title: 'Count',
      }),
    )

    const nullable = Fn.params({ s: Schema.NullOr(Schema.String) })
      .returns(Schema.NullOr(Schema.String))
      .body(({ s }) => s)
    expect(Inspect.fn(nullable).returnsJsonSchema).toEqual(
      Option.some({ anyOf: [{ type: 'string' }, { type: 'null' }] }),
    )

    const arr = Fn.params({ xs: Schema.Array(Schema.Int) })
      .returns(Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))))
      .body(({ xs }) => xs)
    expect(Inspect.fn(arr).returnsJsonSchema).toEqual(
      Option.some({
        type: 'array',
        items: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      }),
    )
  })

  it('lists every field of a struct return in returns and emits its object JSON Schema', () => {
    const Pair = Schema.Struct({
      total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      label: Schema.String,
      note: Schema.optionalKey(Schema.String),
    })
    const spec = Fn.params({ x: Schema.Int }).returns(Pair)
    const info = Inspect.fn(spec)

    expect(Option.isSome(info.returns)).toBe(true)
    if (Option.isSome(info.returns)) {
      expect(info.returns.value.map(field => field.name)).toEqual(['total', 'label', 'note'])
      expect(info.returns.value.map(field => field.kind)).toEqual(['integer', 'string', 'string'])
      expect(info.returns.value[2]!.optional).toBe(true)
    }
    expect(info.returnsJsonSchema).toEqual(
      Option.some({
        type: 'object',
        properties: {
          total: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
          label: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['total', 'label'],
        additionalProperties: false,
      }),
    )

    const noReturn = Fn.make({ x: Schema.Int }, ({ x }) => x)
    expect(Inspect.fn(noReturn).returns).toEqual(Option.none())
    expect(Inspect.fn(noReturn).returnsJsonSchema).toEqual(Option.none())
  })

  it('reports ensures carried in obligations of composed functions as well as direct ensures', () => {
    const first = Fn.make({ x: Schema.Int }, ({ x }) => Num.add(x, 1)).ensures(
      ({ params, result }) => Ord.gt(result, params.x),
    )
    const secondPlain = Fn.make({ y: Schema.Int }, ({ y }) => Num.mul(y, 2))
    const secondWithEnsures = Fn.make({ y: Schema.Int }, ({ y }) => Num.mul(y, 2)).ensures(
      ({ result }) => Ord.gte(result, 0),
    )

    const composedPlain = first.andThen(secondPlain)
    expect(composedPlain.ensuresClauses).toHaveLength(0)
    const plainInfo = Inspect.fn(composedPlain)
    expect(plainInfo.hasEnsures).toBe(true)
    expect(plainInfo.ensuresCount).toBe(1)

    const composedBoth = first.andThen(secondWithEnsures)
    const bothInfo = Inspect.fn(composedBoth)
    expect(bothInfo.hasEnsures).toBe(true)
    expect(bothInfo.ensuresCount).toBe(2)

    const mapped = first.map(res => Num.add(res, 10))
    expect(Inspect.fn(mapped).hasEnsures).toBe(true)
    expect(Inspect.fn(mapped).ensuresCount).toBe(1)

    const bare = Fn.make({ x: Schema.Int }, ({ x }) => x)
    expect(Inspect.fn(bare).hasEnsures).toBe(false)
    expect(Inspect.fn(bare).ensuresCount).toBe(0)

    const specWithEnsures = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .ensures(({ result }) => Ord.gte(result, 0))
    expect(Inspect.fn(specWithEnsures).hasEnsures).toBe(true)
    expect(Inspect.fn(specWithEnsures).ensuresCount).toBe(1)
  })

  it('reports whereCount without redundant hasWhere', () => {
    const plain = Fn.make({ x: Schema.Int }, ({ x }) => x)
    const plainInfo = Inspect.fn(plain)
    expect(plainInfo.whereCount).toBe(0)
    expect('hasWhere' in plainInfo).toBe(false)

    const guarded = plain.where(({ x }) => Ord.gt(x, 0)).where(({ x }) => Ord.lt(x, 100))
    const guardedInfo = Inspect.fn(guarded)
    expect(guardedInfo.whereCount).toBe(2)
    expect('hasWhere' in guardedInfo).toBe(false)
  })
})
