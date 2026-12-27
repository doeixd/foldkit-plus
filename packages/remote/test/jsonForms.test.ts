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
  const form = formOf(model.remoteMessageSchema)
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
      const text = JSON.stringify(Schema.encodeSync(form)(message))
      expect(Schema.decodeUnknownSync(form)(JSON.parse(text))).toStrictEqual(message)
    },
  )

  it('is read as it was written before a row said it is JSON', () => {
    const text =
      '{"_tag":"MutationSucceeded","requestId":"r1","entities":[{"entity":"Todo","id":"t1",' +
      '"values":{"title":"Milk","at":{"~remote":"date","v":0}}}],"output":{"made":"t1"},"now":1}'
    const read = Schema.decodeUnknownSync(form)(JSON.parse(text))
    expect(read).toMatchObject({ entities: [{ values: { title: 'Milk', at } }] })
    expect(JSON.stringify(Schema.encodeSync(form)(read))).toBe(text)
  })

  it('refuses an answer that is not JSON, which no codec wrote', () => {
    const encode = Schema.encodeUnknownResult(form)
    const message = { _tag: 'MutationSucceeded', requestId: 'r1', entities: [], now: 1 }
    expect(encode({ ...message, output: { at } })._tag).toBe('Failure')
    expect(encode({ ...message, output: { at: 0 } })._tag).toBe('Success')
  })
})
