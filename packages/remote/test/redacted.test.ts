/**
 * A `Schema.Redacted` field is refused where a value would be stored (a durable
 * write's input, a cache snapshot) instead of being written as `"<redacted>"`.
 */
import { Redacted, Schema, SchemaGetter } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity, Write } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { Mutation, Remote, emptyStore, entityKey, writeEntity } from '../src/index.js'
import { RemotePersistence } from '../src/persistence.js'
import { assertStorable, redactedFields, RedactedNotStorableError } from '../src/redacted.js'

describe('redactedFields', () => {
  const Nested = Schema.Struct({
    id: Schema.String,
    token: Schema.Redacted(Schema.String),
    deep: Schema.Array(Schema.Struct({ maybe: Schema.Option(Schema.Redacted(Schema.String)) })),
    fromValue: Schema.RedactedFromValue(Schema.String),
    byKey: Schema.Record(Schema.String, Schema.Redacted(Schema.String)),
  })

  it('names every Redacted field at any depth, on either side of a codec', () => {
    expect(redactedFields(Nested)).toEqual(['token', 'deep[].maybe', 'fromValue', 'byKey[]'])
  })

  it('finds none in an ordinary Schema', () => {
    expect(
      redactedFields(Schema.Struct({ id: Schema.String, n: Schema.Option(Schema.Number) })),
    ).toEqual([])
  })

  it('finds a Redacted behind a suspended recursion', () => {
    const Leaf = Schema.Struct({ secret: Schema.Redacted(Schema.String) })
    const Branch = Schema.Struct({ next: Schema.Array(Schema.suspend(() => Leaf)) })
    expect(redactedFields(Branch)).toEqual(['next[].secret'])
  })

  it('finds a Redacted only on the encoded side of a codec', () => {
    const Unwrapped = Schema.Redacted(Schema.String).pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform(Redacted.value),
        encode: SchemaGetter.transform(secret => Redacted.make(secret)),
      }),
    )
    expect(redactedFields(Schema.Struct({ password: Unwrapped }))).toEqual(['password'])
  })

  it('refuses by name, saying how to keep it out', () => {
    expect(() => assertStorable('a thing', Nested)).toThrow(RedactedNotStorableError)
    expect(() => assertStorable('a thing', Nested)).toThrow(/"token".*store a reference/is)
    expect(() => assertStorable('a thing', Schema.Struct({ id: Schema.String }))).not.toThrow()
  })
})

describe('a durable write', () => {
  const Account = Entity.define(
    'Account',
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      password: Schema.Redacted(Schema.String),
    }),
  )
  const SetPassword = Mutation.write(
    'SetPassword',
    Write.update(
      Entity.input(
        Account,
        Schema.Struct({ id: Schema.String, password: Schema.Redacted(Schema.String) }),
      ),
      { id: 'id' },
    ),
  )
  const Model = Schema.Struct({ remote: Remote.Model })
  const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
  const Data = Remote.make({
    model: App.model.remote,
    entities: [Account],
    queries: [],
    mutations: [SetPassword],
  })
  const model = { remote: Remote.initial }

  it('is refused at the call when its input holds a Redacted field', () => {
    expect(() =>
      Data.mutate(
        model,
        SetPassword,
        { id: 'a1', password: Redacted.make('hunter2') },
        { durable: true },
      ),
    ).toThrow(/durable write of mutation "SetPassword".*"password"/s)
  })

  it('is still allowed in memory', () => {
    expect(() =>
      Data.mutate(model, SetPassword, { id: 'a1', password: Redacted.make('hunter2') }),
    ).not.toThrow()
  })
})

describe('a cache snapshot', () => {
  const key = entityKey('User', 'u1')

  it('refuses a row that holds a Redacted value, naming the field', () => {
    const store = writeEntity(emptyStore, key, { id: 'u1', token: Redacted.make('s3cret') }, 1)
    expect(() =>
      RemotePersistence.dehydrate({ ...RemotePersistence.emptySnapshot, entities: store }),
    ).toThrow(/cache snapshot.*"entities\.User:u1\.values\.token"|"[^"]*token"/s)
  })

  it('still round-trips an ordinary row byte for byte', () => {
    const store = writeEntity(emptyStore, key, { id: 'u1', name: 'ada' }, 1)
    const text = RemotePersistence.dehydrate({
      ...RemotePersistence.emptySnapshot,
      entities: store,
    })
    expect(JSON.stringify(JSON.parse(text))).toBe(text)
    expect(text).toContain('"name":"ada"')
  })
})
