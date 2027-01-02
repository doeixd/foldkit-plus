import { Equal, Exit, Option, Redacted, Result, Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { defineMessageUnion } from 'foldkit/message'
import { describe, expect, it } from 'vitest'
import { Remote } from '../src/index.js'
import { RemotePersistence } from '../src/persistence.js'
import { resumePart } from '../src/resume.js'
import { sameData } from '../src/data.js'
import { Model, initial } from '../src/remote.js'
import { decodeRowValues, encodeRowValues, rowValues } from '../src/runtimeJson.js'
import { entityKey, writeEntity } from '../src/store.js'

const overJson = (values: Readonly<Record<string, unknown>>) =>
  decodeRowValues(JSON.parse(JSON.stringify(encodeRowValues(values))))

const at = new Date('2026-01-02T03:04:05.678Z')
const shared = new Uint8Array([9, 1, 2, 3, 9])

/** What a field's Schema may encode to that JSON cannot hold. */
const held: ReadonlyArray<readonly [name: string, value: unknown]> = [
  ['a date', at],
  ['a bigint', -(2n ** 80n)],
  ['bytes', new Uint8Array([0, 255])],
  ['no bytes', new Uint8Array()],
  ['nothing', undefined],
  ['NaN', Number.NaN],
  ['an infinity', Number.NEGATIVE_INFINITY],
  ['an Option', Option.some(at)],
  ['no Option', Option.none()],
  ['a Map', new Map([['a', at]])],
  ['a Set', new Set([1n])],
  ['a list of them', [{ at, much: 3n }]],
]

describe('a row value over JSON', () => {
  it.each(held)('%s arrives as it left', (_name, value) => {
    expect(overJson({ held: value })).toStrictEqual({ held: value })
  })

  it('a view of a buffer writes its own bytes', () => {
    expect(overJson({ held: shared.subarray(1, 4) })).toStrictEqual({
      held: new Uint8Array([1, 2, 3]),
    })
  })

  // What the codec writes, held as data by a JSON column.
  // Named by what was written, never by what the codec made of it: a changed codec would
  // then collect other tests, which reads as a broken module rather than a failed one.
  const written = [...held, ['a tag of no kind', { '~remote': 'data' }] as const].map(
    ([name, value]) => [name, encodeRowValues({ value })['value']] as const,
  )
  it.each(written)('data that reads as what %s is written as stays data', (_name, data) => {
    const row = { data, list: [data], deep: { in: { it: [[data]] } }, '~remote': data }
    expect(overJson(row)).toStrictEqual(row)
    expect(overJson(encodeRowValues(row))).toStrictEqual(encodeRowValues(row))
  })

  it('data that reads as a tag stays data in a saved Model', () => {
    const codec = Schema.toCodecJson(Model)
    const model = {
      ...initial,
      entities: writeEntity(initial.entities, entityKey('Post', 'p1'), { list: written, at }),
    }
    const saved = JSON.parse(JSON.stringify(Schema.encodeUnknownSync(codec)(model)))
    expect(Schema.decodeUnknownSync(codec)(saved)).toStrictEqual(model)
  })

  it('a row of plain JSON is written byte for byte', () => {
    const plain = {
      z: 1.5,
      a: 'é\u2028',
      no: null,
      yes: true,
      list: [{ b: 1, a: [] }, []],
      '': JSON.parse('{"__proto__":{"x":1}}'),
    }
    expect(JSON.stringify(encodeRowValues(plain))).toBe(JSON.stringify(plain))
  })
})

const nested = (depth: number): unknown => {
  let value: unknown = 1
  for (let at = 0; at < depth; at++) value = [value]
  return value
}

describe('what arrives and cannot be read', () => {
  it.each([
    ['an unknown kind', { '~remote': 'function' }],
    ['a kind that is no text', { '~remote': { a: 1 } }],
    ["a kind Object's prototype has", { '~remote': 'constructor' }],
    ['a fraction as a bigint', { '~remote': 'bigint', v: '1.5' }],
    ['an empty bigint', { '~remote': 'bigint', v: '' }],
    ['a bigint in hex', { '~remote': 'bigint', v: '0xff' }],
    ['a bigint as a number', { '~remote': 'bigint', v: 1 }],
    ['a huge bigint', { '~remote': 'bigint', v: '9'.repeat(5000) }],
    ['a date out of range', { '~remote': 'date', v: 1e300 }],
    ['a date as text', { '~remote': 'date', v: '2026-01-01' }],
    ['a date of nothing', { '~remote': 'date' }],
    ['a number JSON holds', { '~remote': 'number', v: '1' }],
    ['bytes that are no base64', { '~remote': 'bytes', v: '*' }],
    ['bytes of nothing', { '~remote': 'bytes' }],
    ['a set of no list', { '~remote': 'set', v: { length: 1 } }],
    ['a map of no pairs', { '~remote': 'map', v: [['a']] }],
    ['an object of a list', { '~remote': 'object', v: [] }],
    ['a value nested past the stack', nested(100_000)],
  ])('%s is refused, at any depth', (_name, value) => {
    for (const held of [value, [{ in: value }], { '~remote': 'some', v: value }]) {
      const read = Schema.decodeUnknownExit(rowValues)({ held })
      expect(Exit.findErrorOption(read)._tag).toBe('Some')
    }
  })

  it('a __proto__ key is an own key, of a row and inside its data, and changes no prototype', () => {
    const row = JSON.parse('{"__proto__":{"admin":true}}')
    for (const read of [decodeRowValues(row), decodeRowValues({ held: row })['held']]) {
      expect(Object.getPrototypeOf(read)).toBe(Object.prototype)
      expect(read).not.toHaveProperty('admin')
      expect(Object.hasOwn(Object(read), '__proto__')).toBe(true)
    }
    expect(JSON.stringify(encodeRowValues(row))).toBe('{"__proto__":{"admin":true}}')
  })

  it('a __proto__ key inside data stays data through the store, a patch and a saved cache', () => {
    const held = JSON.parse('{"deep":[{"__proto__":{"admin":true}}],"__proto__":{"admin":true}}')
    const key = entityKey('Note', 'n1')
    const received = writeEntity({}, key, decodeRowValues({ held, name: 'a' }), 1)
    const patched = writeEntity(received, key, decodeRowValues({ name: 'b' }), 2)
    const saved = RemotePersistence.hydrate(
      RemotePersistence.dehydrate({ ...RemotePersistence.emptySnapshot, entities: patched }),
    )
    for (const store of [patched, Option.getOrThrow(saved).entities]) {
      const { values } = store[key]!
      expect(values).toStrictEqual({ held, name: 'b' })
      expect(Object.getPrototypeOf(values)).toBe(Object.prototype)
      for (const each of [values['held'], Object(values['held']).deep[0]]) {
        expect(Object.hasOwn(each, '__proto__')).toBe(true)
        expect(Object.getPrototypeOf(each)).toBe(Object.prototype)
        expect(each).not.toHaveProperty('admin')
      }
    }
    expect({}).not.toHaveProperty('admin')
  })

  it.each([
    ['an invalid Date', new Date(Number.NaN), /invalid Date at held/],
    ['a class instance', new URL('https://a.test'), /non-plain object at held/],
    ['a function', () => 1, /function at held/],
    ['a secret', Redacted.make('hunter2'), /^(?!.*hunter2).*a secret .*at held/s],
    ['a bigint no reader takes', 10n ** 5000n, /bigint too long to send at held/],
    ['a value nested past the stack', nested(100_000), /nested too deeply at held/],
  ])('%s is refused where it would be sent', (_name, value, said) => {
    expect(() => encodeRowValues({ held: value })).toThrow(said)
  })
})

describe('rows kept outside the page', () => {
  const row = { at, much: 3n, file: shared.subarray(1, 3), data: { '~remote': 'none' } }
  const entities = writeEntity(initial.entities, entityKey('Held', 'a'), row, 1)

  it('a saved cache reads back as it was', () => {
    const text = RemotePersistence.dehydrate({ ...RemotePersistence.emptySnapshot, entities })
    const read = Option.getOrThrow(RemotePersistence.hydrate(text))
    expect(read.entities[entityKey('Held', 'a')]?.values).toStrictEqual(row)
  })

  it('a cache saved before rows were written so is refused', () => {
    const text = RemotePersistence.dehydrate({ ...RemotePersistence.emptySnapshot, entities })
    const before = JSON.stringify({ ...JSON.parse(text), version: 7 })
    expect(RemotePersistence.hydrate(before)).toEqual(Option.none())
  })

  it('a cache holding a value that does not read is refused whole', () => {
    const text = RemotePersistence.dehydrate({ ...RemotePersistence.emptySnapshot, entities })
    expect(RemotePersistence.hydrate(text.replace('"v":"3"', '"v":"3.5"'))).toEqual(Option.none())
  })

  it('a page resumed from a server render holds what the server held', () => {
    const Held = Entity.define(
      'Held',
      Schema.Struct({ id: Schema.String, at: Schema.Date, much: Schema.BigInt }),
    )
    const App = Surface.application({
      Model: Schema.Struct({ remote: Remote.Model }),
      Message: defineMessageUnion({ ...Remote.messages }),
    })
    const Data = Remote.make({ model: App.model.remote, entities: [Held] })
    const shown = Data.get(Entity.select(Held, { at: true, much: true }), 'a')
    const part = resumePart(Data)
    const captured = part.capture({ remote: { ...initial, entities } }, [shown])
    const restored = part.restore({ remote: initial }, JSON.parse(JSON.stringify(captured)))
    expect(Result.map(restored, model => shown.read(model))).toMatchObject(
      Result.succeed({ _tag: 'Ready', value: { at, much: 3n } }),
    )
  })
})

describe('a field and its answers', () => {
  const App = Surface.application({
    Model: Schema.Struct({ remote: Remote.Model }),
    Message: defineMessageUnion({ ...Remote.messages }),
  })
  const domain = (field: Schema.Codec<any, any>) =>
    Remote.make({
      model: App.model.remote,
      entities: [Entity.define('Held', Schema.Struct({ id: Schema.String, field }))],
    })

  it.each([
    ['a URL', Schema.URL],
    ['a list of them', Schema.Array(Schema.URL)],
    ['an Option of one', Schema.Option(Schema.URL)],
    ['a class it does not know', Schema.instanceOf(AbortController)],
  ])('%s is refused where the domain is made, by name', (_name, field) => {
    expect(() => domain(field)).toThrow(/Entity "Held" field "field" has no JSON form/)
  })

  it.each([
    ['a date', Schema.Date],
    ['a bigint or null', Schema.NullOr(Schema.BigInt)],
    ['bytes', Schema.Uint8Array],
    ['an Option', Schema.Option(Schema.Date)],
    ['anything', Schema.Unknown],
    ['JSON', Schema.Json],
    ['a list of JSON', Schema.MutableJson],
    ['a URL kept as text', Schema.URLFromString],
    ['a secret, which is only written', Schema.Redacted(Schema.String)],
  ])('%s is taken', (_name, field) => {
    expect(() => domain(field)).not.toThrow()
  })

  it.each(held)('%s answered again is the same data', (_name, value) => {
    expect(sameData(value, overJson({ value })['value'])).toBe(true)
    expect(sameData([value], [Equal.equals(value, 1n) ? 2n : 1n])).toBe(false)
  })
})
