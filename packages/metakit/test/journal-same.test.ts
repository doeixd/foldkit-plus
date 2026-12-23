/**
 * What `sameLive` calls one value, every reader of a journal's state must take
 * alike: an append admits the state its log gives only by finding it the same
 * as the one the step admitted. Two values that a stored form or the
 * language's equality joins are two here.
 * `pnpm mutate packages/metakit/test/journal-same.mutations.ts`.
 */
import { BigDecimal, Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { canonical, type Hashable } from '../src/hash.js'
import { encodeState } from '../src/historyEntryEncode.js'
import { admit, recordedDifference, type Parted } from '../src/journalHead.js'
import { liveDifference, sameLive } from '../src/journalSame.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Finite })
class Point extends Schema.Class<Point>('Point')({ x: Schema.Finite }) {}
class Other extends Schema.Class<Other>('Other')({ x: Schema.Finite }) {}

const keyed = (...rows: ReadonlyArray<typeof Row.Type>) => {
  const table = keyedFromRows('id', rows)
  if (Node.isRefusal(table)) throw new Error('unexpected refusal')
  return table
}
const a = { id: 'a', n: 1 }
const b = { id: 'b', n: 2 }

/** A record parsed from JSON that spells the key Effect knows its values of `kind` by. */
const spells = (kind: string, value: string) => (): unknown =>
  JSON.parse(`{"~effect/${kind}":"~effect/${kind}","_tag":"Some","value":"${value}"}`)
const effectKinds = ['Option', 'Redacted', 'BigDecimal', 'Duration', 'DateTime']

/** Each value, built afresh at every call. */
const values: Readonly<Record<string, () => unknown>> = {
  zero: () => 0,
  'minus zero': () => -0,
  NaN: () => NaN,
  'the text 0': () => '0',
  'a bigint': () => 0n,
  null: () => null,
  undefined: () => undefined,
  'a record': () => ({ x: 1 }),
  'a record whose key is hidden': () => Object.defineProperty({}, 'x', { value: 1 }),
  'a record of no prototype': () => Object.assign(Object.create(null), { x: 1 }),
  'a class of its shape': () => new Point({ x: 1 }),
  'another class of its shape': () => new Other({ x: 1 }),
  'a record holding -0': () => ({ x: -0 }),
  'an empty record': () => ({}),
  'a key holding undefined': () => ({ x: undefined }),
  'a key holding null': () => ({ x: null }),
  'an empty list': () => [],
  'a list of undefined': () => [undefined],
  'a list with a hole': () => Array(1),
  'rows, plain': () => [a, b],
  'rows, keyed': () => keyed(a, b),
  'rows, keyed in another order': () => keyed(b, a),
  'one row, keyed': () => keyed(a),
  'an Option': () => Option.some(1),
  'an Option with a field': () => Object.assign(Option.some(1), { extra: 1 }),
  'a record of its shape': () => ({ _tag: 'Some', value: 1 }),
  'no Option': () => Option.none(),
  'an Option of undefined': () => Option.some(undefined),
  'a set': () => new Set(['a', 'b']),
  'a set with a field': () => Object.assign(new Set(['a', 'b']), { extra: 1 }),
  'a set in another order': () => new Set(['b', 'a']),
  'a map': () => new Map([['a', 1]]),
  'a map with a field': () => Object.assign(new Map([['a', 1]]), { extra: 1 }),
  'a map of another value': () => new Map([['a', 2]]),
  'a map of another key': () => new Map([['b', 1]]),
  'a date': () => new Date(5),
  'a date with a field': () => Object.assign(new Date(5), { extra: 1 }),
  'a later date': () => new Date(6),
  'an invalid date': () => new Date(NaN),
  'its text': () => new Date(5).toISOString(),
  'a decimal': () => BigDecimal.fromStringUnsafe('1.5'),
  'a decimal with a field': () => Object.assign(BigDecimal.fromStringUnsafe('1.5'), { extra: 1 }),
  'another decimal': () => BigDecimal.fromStringUnsafe('1.6'),
  'a URL': () => new URL('https://a.test/'),
  'a URL with a field': () => Object.assign(new URL('https://a.test/'), { extra: 1 }),
  'another URL': () => new URL('https://b.test/'),
  'a marker, as data': () => ({ _id: 'metakit/Redacted' }),
  ...Object.fromEntries(
    effectKinds.flatMap(kind => [
      [`a record that spells the key of ${kind}`, spells(kind, 'one')],
      [`another record that spells the key of ${kind}`, spells(kind, 'other')],
    ]),
  ),
}

/** What holds one value and says nothing of whether it is another's. */
const hidden: Readonly<Record<string, () => unknown>> = {
  'a secret': () => Redacted.make('SENTINEL'),
  bytes: () => new Uint8Array([1]),
  'a pattern': () => /a/,
  'an array buffer': () => new ArrayBuffer(1),
  'a function': () => () => 1,
  'an object of a class of no Schema': () =>
    new (class Kept {
      readonly #held = 1
      get held() {
        return this.#held
      }
    })(),
  'a getter': () =>
    Object.defineProperty({}, 'x', { get: () => 1, enumerable: true, configurable: true }),
}

const schemas = {
  finite: Schema.Finite,
  number: Schema.Number,
  text: Schema.String,
  absent: Schema.NullOr(Schema.UndefinedOr(Schema.Number)),
  record: Schema.Struct({ x: Schema.Finite }),
  'optional key': Schema.Struct({ x: Schema.optionalKey(Schema.Finite) }),
  optional: Schema.Struct({ x: Schema.optional(Schema.Finite) }),
  'one key, checked': Schema.Struct({ x: Schema.Finite }).check(
    Schema.makeFilter(held => !Object.is(held.x, -0)),
  ),
  class: Point,
  option: Schema.Option(Schema.Finite),
  'option record': Schema.TaggedStruct('Some', { value: Schema.Finite }),
  list: Schema.Array(Row),
  keyed: Arr.keyed(Row, row => row.id),
  date: Schema.Date,
}

const placed: ReadonlyArray<readonly [string, (value: unknown) => unknown]> = [
  ['itself', value => value],
  ['in a record', value => ({ held: value })],
  ['in a list', value => [0, value]],
  ['in an Option', value => Option.some(value)],
  ['in a set', value => new Set([{ held: value }])],
  ['under a map’s key', value => new Map([['k', value]])],
  ['in a class', value => Object.assign(new Point({ x: 1 }), { x: value })],
]

describe('sameLive', () => {
  it.each(placed)('takes each value as itself and as no other, %s', (_, place) => {
    const entries = Object.entries(values)
    for (const [name, one] of entries) {
      for (const [otherName, other] of entries) {
        // A record is read by its own keys, so its prototype may be none.
        const alike =
          name === otherName ||
          [name, otherName].every(each => ['a record', 'a record of no prototype'].includes(each))
        expect(sameLive(place(one()), place(other())), `${name} / ${otherName}`).toBe(alike)
      }
      for (const make of Object.values(hidden)) {
        expect(sameLive(place(one()), place(make()))).toBe(false)
      }
    }
    for (const make of Object.values(hidden)) {
      const held = place(make())
      expect(sameLive(held, held)).toBe(false)
    }
  })

  it('names the first place that differs, and stops at a cycle', () => {
    expect(liveDifference({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toEqual(
      Option.some(['a', '1', 'b']),
    )
    expect(liveDifference({ a: 1 }, { a: 1, c: undefined })).toEqual(Option.some(['c']))
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(sameLive(loop, loop)).toBe(false)
  })

  it('joins only values every state check and the encoder take alike', async () => {
    for (const schema of Object.values(schemas)) {
      const typed = schema as Schema.Codec<unknown, unknown, unknown, unknown>
      const read = (value: unknown) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const admitted = admit(typed, value)
            if (Result.isFailure(admitted)) return 'refused'
            const encoded = yield* Effect.result(encodeState(typed, admitted.success))
            return Result.isFailure(encoded)
              ? 'not encoded'
              : Result.getOrThrow(canonical(encoded.success))
          }),
        )
      for (const one of Object.values(values)) {
        for (const other of Object.values(values)) {
          if (sameLive(one(), other())) expect(await read(one())).toBe(await read(other()))
        }
      }
    }
  })
})

describe('two recorded values', () => {
  const escaped = (value: Hashable) => ({ _id: 'metakit/Escape', value })

  it('are one only where their texts are, and part at the fields that differ', () => {
    const cases: ReadonlyArray<readonly [Hashable, Hashable, Parted]> = [
      [{ a: 1, b: 2 }, { b: 2, a: 1 }, []],
      [{ a: 1, b: 2 }, { a: 1, b: 3 }, [['b']]],
      [{ a: 1 }, { a: 1, c: null }, [['c']]],
      [{ z: 1, a: 1 }, { z: 2, a: 2 }, [['a'], ['z']]],
      [escaped({ _id: 1, n: 1 }), escaped({ _id: 1, n: 2 }), [['n']]],
      [{ n: 1 }, escaped({ n: 1 }), [[]]],
      [[1], [2], [[]]],
      ['a', 'b', [[]]],
    ]
    for (const [a, b, parted] of cases) {
      expect(recordedDifference(a, b)).toEqual(Option.some(parted))
      expect(recordedDifference(b, a)).toEqual(Option.some(parted))
    }
  })
})
