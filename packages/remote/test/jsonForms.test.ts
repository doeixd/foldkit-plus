// @vitest-environment node
/**
 * Every Schema Remote gives an application has a JSON form: an application may put any of them in
 * a Message or a Model it keeps as text (`foldkit-sync`), which refuses one that has none.
 */
import { Option, Schema } from 'effect'
import { jsonForm } from 'foldkit-surface/json-form'
import { describe, expect, it } from 'vitest'
import * as json from '../src/json.js'
import * as model from '../src/model.js'
import * as outboxStore from '../src/outboxStore.js'
import * as remote from '../src/remote.js'
import * as remoteData from '../src/remoteData.js'
import * as resume from '../src/resume.js'
import * as wire from '../src/wire.js'

const modules = { json, model, outboxStore, remote, remoteData, resume, wire }

const exported = Object.entries(modules).flatMap(([file, members]) =>
  Object.entries(members).flatMap(([name, value]: [string, unknown]) =>
    Schema.isSchema(value) ? [[`${file}.${name}`, value] as const] : [],
  ),
)
const modelSchema = ['the Model', model.remoteModelSchema()] as const
const messages = Object.entries(model.remoteMessageCases).map(
  ([tag, fields]) => [tag, Schema.Struct(fields)] as const,
)

const formOf = (schema: Schema.Constraint) =>
  jsonForm('It', Schema.make<Schema.Codec<unknown, unknown>>(schema.ast))

describe('the JSON form of what Remote exports', () => {
  it('has the Schemas to look at', () => {
    const names = exported.map(([name]) => name)
    expect(names).toEqual(
      expect.arrayContaining([
        'json.RemoteJsonAnswer',
        'model.remoteMessageSchema',
        'outboxStore.StoredWrite',
        'remote.Message',
        'remoteData.remoteErrorSchema',
        'wire.LiveChange',
        'wire.MutationRequest',
        'wire.MutationResult',
        'wire.QueryResult',
        'wire.RemoteMutationError',
      ]),
    )
  })

  it.each([...exported, modelSchema])('%s has one', (_name, schema) => {
    expect(() => formOf(schema)).not.toThrow()
  })

  it.each(messages)('the Message %s has one', (_tag, schema) => {
    expect(() => formOf(schema)).not.toThrow()
  })
})

describe('a Message kept as text', () => {
  // Made in each test: a Message with no form then fails them, and not the loading of this file.
  const form = () => formOf(model.remoteMessageSchema)
  const at = new Date(0)
  const values = { title: 'Milk', at, much: 3n, tags: new Set(['a']), next: Option.some(at) }
  const kept = [
    {
      _tag: 'MutationSucceeded',
      requestId: 'r1',
      entities: [{ entity: 'Todo', id: 't1', values }],
      output: { made: 't1' },
      now: 1,
    },
    { _tag: 'LiveReceived', stream: 's', event: { _tag: 'EntityPatched', values }, now: 1 },
    { _tag: 'OverlayShown', id: 'o', optimistic: [{ entity: 'Todo', id: 't1', values }] },
    { _tag: 'MutationStarted', requestId: 'r1', write: { mutation: 'Add', input: { at } } },
  ]
  it.each(kept.map(message => [message._tag, message] as const))(
    '%s is read back with the values of its rows',
    (_tag, message) => {
      const text = JSON.stringify(Schema.encodeSync(form())(message))
      expect(Schema.decodeUnknownSync(form())(JSON.parse(text))).toStrictEqual(message)
    },
  )

  it('is read as it was written before a row said it is JSON', () => {
    const text =
      '{"_tag":"MutationSucceeded","requestId":"r1","entities":[{"entity":"Todo","id":"t1",' +
      '"values":{"title":"Milk","at":{"~remote":"date","v":0}}}],"output":{"made":"t1"},"now":1}'
    const read = Schema.decodeUnknownSync(form())(JSON.parse(text))
    expect(read).toMatchObject({ entities: [{ values: { title: 'Milk', at } }] })
    expect(JSON.stringify(Schema.encodeSync(form())(read))).toBe(text)
  })

  const holding = (output: unknown) => ({
    _tag: 'MutationSucceeded',
    requestId: 'r1',
    entities: [],
    output,
    now: 1,
  })
  it('refuses an answer that is not JSON, which no codec wrote', () => {
    const encode = Schema.encodeUnknownResult(form())
    const cycle: Record<string, unknown> = {}
    cycle['of'] = [cycle, cycle]
    expect(encode(holding({ at: 0 }))._tag).toBe('Success')
    for (const output of [{ at }, { a: undefined, at }, { a: undefined, n: NaN }, cycle])
      expect(encode(holding(output))._tag).toBe('Failure')
  })
})

describe('a value a client of its own carries, with a key left as undefined', () => {
  // A codec of a mutation's leaves such a key out; what was made with none, JSON.stringify did.
  const value = { a: undefined, list: [undefined, { b: undefined, c: 1 }], d: null }
  const kept = { list: [null, { c: 1 }], d: null }

  it.each([
    ["a mutation's input", wire.MutationRequest, { requestId: 'r', mutation: 'M' }, 'input'],
    ["a query's input", wire.QueryRequest, { query: 'Q', window: {} }, 'input'],
    ['a refusal', remoteData.remoteErrorSchema, { _tag: 'E', message: 'no' }, 'refusal'],
    ['a payload', json.RemoteJsonRequest, { operation: 'mutate' }, 'payload'],
    ['an answer', json.RemoteJsonAnswer, {}, 'result'],
  ] as const)('%s is sent without it, and taken with it', (_name, schema, rest, key) => {
    const codec = Schema.make<Schema.Codec<unknown, unknown>>(schema.ast)
    expect(Schema.encodeUnknownSync(codec)({ ...rest, [key]: value })).toStrictEqual({
      ...rest,
      [key]: kept,
    })
    // A server in the same page answers with the value itself, never as text.
    expect(Schema.decodeUnknownSync(codec)({ ...rest, [key]: value })).toMatchObject({
      [key]: value,
    })
  })

  it("a row's undefined is kept, as what it is", () => {
    const codec = wire.NormalizedEntity
    const row = { entity: 'Todo', id: 't1', values: { title: undefined } }
    const text = JSON.stringify(Schema.encodeSync(codec)(row))
    expect(Schema.decodeUnknownSync(codec)(JSON.parse(text))).toStrictEqual(row)
  })

  it('refuses text nested past the stack rather than throwing', () => {
    const deep = JSON.parse('['.repeat(50_000) + ']'.repeat(50_000))
    const read = Schema.decodeUnknownResult(json.RemoteJsonRequest)
    expect(() => read({ operation: 'read', payload: deep })).not.toThrow()
    expect(() => read({ operation: 'read', payload: { deep, a: undefined } })).not.toThrow()
  })
})
