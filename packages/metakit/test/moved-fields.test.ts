/**
 * A compiled step moves a checked record of scalars by the fields its guide names
 * (`loweredFields.ts`), so its page keeps no conversion walk. These hold it to
 * the walk: over places and values that are drawn, over the values where the two
 * could part, and as a whole step beside evaluation.
 */
import { isDeepStrictEqual } from 'node:util'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Migration from '@doeixd/metakit/migration'
import { movedFields } from '../src/loweredFields.js'
import { moved } from '../src/loweredPlaced.js'
import { isRefusal } from '../src/loweredRefusal.js'
import { placeGuideOf, portableGuide } from '../src/placeGuideData.js'

/**
 * `value` in full, its keys in order: a matcher takes a field named `constructor` or `__proto__`
 * for the object's own.
 */
const described = (value: unknown): unknown =>
  typeof value === 'object' && value !== null
    ? [
        Object.getPrototypeOf(value) === null ? 'no prototype' : 'a record',
        ...Reflect.ownKeys(value).map(key => [key, described(Reflect.get(value, key))]),
      ]
    : [typeof value, Object.is(value, -0) ? '-0' : value]

const outcome = (give: () => unknown): unknown => {
  try {
    return { gave: described(give()) }
  } catch (error) {
    if (!isRefusal(error)) throw error
    return { reason: error.reason, at: error.at, detail: error.detail }
  }
}

/** Both answers for `value` at a place of `schema`, and whether each is the very object given. */
const both = (schema: Schema.Top, value: unknown) => {
  const guide = Result.getOrThrow(portableGuide(placeGuideOf(schema.ast)))
  const told = (give: () => unknown) => {
    const answer = outcome(give)
    return { answer, same: outcome(() => Object.is(give(), value)) }
  }
  return {
    fields: told(() => movedFields(value, guide)),
    walk: told(() => moved(value, guide, undefined, undefined, 'alike')),
  }
}

const record = (
  entries: ReadonlyArray<readonly [PropertyKey, unknown]>,
  proto = Object.prototype,
) =>
  entries.reduce<object>(
    (out, [key, value]) =>
      Object.defineProperty(out, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      }),
    Object.create(proto),
  )

const Row = Schema.Struct({
  a: Schema.optional(Schema.Number),
  t: Schema.optionalKey(Schema.String),
  in: Schema.optionalKey(Schema.Struct({ b: Schema.NullOr(Schema.Number) })),
})
const symbol = Symbol('k')

describe('a record of scalars moved by its fields is what the walk gives', () => {
  it.each<readonly [string, unknown]>([
    ['no value', undefined],
    ['null', null],
    ['nothing in it', {}],
    ['a negative zero', { a: -0 }],
    ['a lone surrogate', { t: 'x\ud800' }],
    ['a field held as undefined', { a: undefined, t: 'x' }],
    ['a field left out', { t: 'x' }],
    ['a nested record', { a: 1, in: { b: -0 } }],
    ['a nested record left as it is', { a: 1, in: { b: null } }],
    ['a key no field declares', { a: 1, z: { deep: [-0] } }],
    ['a nested key no field declares', { in: { b: 1, z: 1 } }],
    ['a symbol no field declares', { a: 1, [symbol]: 1 }],
    [
      'a `__proto__` key',
      record([
        ['a', 1],
        ['__proto__', { b: 1 }],
      ]),
    ],
    ['a record with no prototype', Object.assign(Object.create(null), { a: -0, z: 1 })],
    ['two undeclared keys of one text', { a: 1, 'z\ud800': 1, 'z\ufffd': 2 }],
    ['two nested keys of one text', { in: { b: 1, 'z\ud800': 1, 'z\ud801': 2 } }],
    ['one undeclared key that is no text', { a: 1, 'z\ud800': 1 }],
    ['two keys of one text under a key no field declares', { z: { '\ud800': 1, '\ud801': 2 } }],
  ])('%s', (_name, value) => {
    const { fields, walk } = both(Row, value)
    expect(fields).toStrictEqual(walk)
  })

  it('an undeclared key of a declared one’s text', () => {
    const place = Schema.Struct({ 'z\ufffd': Schema.Int })
    const { fields, walk } = both(place, { 'z\ufffd': 1, 'z\ud800': 2 })
    expect(walk.answer).toHaveProperty('detail')
    expect(fields).toStrictEqual(walk)
  })

  it('over drawn places and values', () => {
    let seed = 20261226
    const draw = (below: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
      return (seed >>> 8) % below
    }
    const names = ['a', 'b', 'constructor', '__proto__', '\ufffd', 'z', '0', 'length']
    const strays = ['q', '\ud800', '\ud801', 'toString', '__proto__', '1']
    const scalars: ReadonlyArray<readonly [Schema.Top, ReadonlyArray<unknown>]> = [
      [Schema.Number, [0, -0, 1.5, NaN, Infinity]],
      [Schema.String, ['', 'x', '\ud800', 'x\udc00']],
      [Schema.Boolean, [true, false]],
      [Schema.NullOr(Schema.Int), [null, 3, -0]],
      [Schema.UndefinedOr(Schema.String), [undefined, 'y\ud801']],
      [Schema.BigInt, [0n, 7n]],
      [Schema.Literals(['on', 2]), ['on', 2]],
    ]
    const drawn = (depth: number): readonly [Schema.Top, () => unknown] => {
      const kept = names.filter(() => draw(3) === 0)
      const parts = kept.map(name => {
        const [schema, value]: readonly [Schema.Top, () => unknown] =
          depth > 0 && draw(3) === 0
            ? drawn(depth - 1)
            : (() => {
                const [scalar, values] = scalars[draw(scalars.length)]!
                return [scalar, () => values[draw(values.length)]] as const
              })()
        const optional = draw(2) === 0
        return { name, optional, value, schema: optional ? Schema.optionalKey(schema) : schema }
      })
      const place = Schema.Struct(
        Object.fromEntries(parts.map(part => [part.name, part.schema] as const)),
      )
      return [
        place,
        () =>
          record([
            ...parts.flatMap(part =>
              part.optional && draw(3) === 0 ? [] : [[part.name, part.value()] as const],
            ),
            ...strays.flatMap(key =>
              draw(8) === 0 && !kept.includes(key) ? [[key, { of: -0 }] as const] : [],
            ),
          ]),
      ]
    }
    let refused = 0
    let kept = 0
    for (let place = 0; place < 400; place++) {
      const [schema, value] = drawn(2)
      for (let at = 0; at < 8; at++) {
        const held = value()
        const { fields, walk } = both(schema, held)
        expect(fields).toStrictEqual(walk)
        if ('detail' in Object(walk.answer)) refused++
        else if (isDeepStrictEqual(walk.same, { gave: ['boolean', true] })) kept++
      }
    }
    expect(refused).toBeGreaterThan(50)
    expect(kept).toBeGreaterThan(50)
  })
})

class Held {
  a = 1
}
const accessor = Object.defineProperty({}, 'a', { get: () => 1, enumerable: true })

describe('a compiled step that moves a record of scalars', () => {
  const Place = Schema.Struct({ was: Schema.NullOr(Row) })
  const Put = Transition.make({
    state: Place,
    input: Schema.Struct({ row: Schema.NullOr(Row) }),
    apply: ({ state, input }) => [Transition.set(state.was, input.row)],
  })
  const put = Compile.transition(Put)
  /** What a step leaves, or what it refuses by: a caller may hand it anything. */
  const stepped = (row: unknown) => {
    // cast: what no Schema would give, which the step has to refuse
    const input = { row } as { readonly row: null }
    const state = { was: null }
    const compiled = put(state, input)
    return {
      evaluated: Result.match(Transition.step(Put, state, input), {
        onSuccess: step => ({ state: step.state }),
        onFailure: ({ why }) => ({ why: why._tag }),
      }),
      compiled: compiled.ok ? { state: compiled.state } : { why: compiled.why._tag },
    }
  }

  it.each<readonly [string, unknown]>([
    ['a record', { a: -0, t: '\ud800', in: { b: 1 }, z: 1 }],
    ['an accessor', accessor],
    ['an instance of a class', new Held()],
    ['a record of another prototype', Object.create({ a: 1 })],
    ['a list', []],
    ['a set', new Set([1])],
    ['a map', new Map()],
    ['a date', new Date(0)],
    ['an Option', Option.some(1)],
    ['a function', Object.assign(() => 1, { a: 1 })],
    ['a `__proto__` key', JSON.parse('{"a":1,"__proto__":{"a":2}}')],
    ['two keys of one text', { a: 1, 'z\ud800': 1, 'z\ufffd': 2 }],
    [
      'a revoked proxy',
      (() => {
        const { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        return proxy
      })(),
    ],
  ])('answers %s as evaluation does', (_name, row) => {
    const { evaluated, compiled } = stepped(row)
    expect(compiled).toStrictEqual(evaluated)
  })

  /** The names a printed module imports, of those that move a value. */
  const movedBy = (source: string): ReadonlyArray<string> =>
    (/^import \{([^}]*)\}/.exec(source)?.[1]?.split(',') ?? []).filter(name =>
      name.startsWith('moved'),
    )

  /** Those a compiled write of `row` imports. */
  const importsOf = (row: Schema.Codec<unknown>) => {
    const step = Compile.transition(
      Transition.make({
        state: Schema.Struct({ was: row, now: row }),
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.was, state.now)],
      }),
    )
    return movedBy(Compile.source(step))
  }

  it.each<readonly [string, Schema.Codec<unknown>, ReadonlyArray<string>]>([
    ['a record of scalars', Schema.Struct({ a: Schema.Int }), ['movedFields']],
    [
      'one inside another',
      Schema.Struct({ in: Schema.Struct({ a: Schema.Int }) }),
      ['movedFields'],
    ],
    ['one with an Option', Schema.Struct({ a: Schema.Option(Schema.Int) }), ['moved']],
    ['one with a list', Schema.Struct({ a: Schema.Array(Schema.Int) }), ['moved']],
    ['one with a part no Schema says', Schema.Struct({ a: Schema.Unknown }), ['moved']],
  ])('of %s imports what its place needs', (_name, row, wanted) => {
    expect(importsOf(row)).toEqual(expect.arrayContaining([...wanted]))
    expect(importsOf(row).includes('movedFields')).toBe(wanted.includes('movedFields'))
  })

  it('is the only one that does: a migration checks nothing before it reads, so its page walks', () => {
    const From = Schema.Struct({ was: Row })
    const carried = Compile.migration(
      Migration.make({
        from: From,
        to: Schema.Struct({ now: Row }),
        transform: ({ from }) => Rec.make(Schema.Struct({ now: Row }), { now: from.was }),
      }),
    )
    expect(movedBy(Compile.source(carried))).toEqual(['moved'])
  })
})
