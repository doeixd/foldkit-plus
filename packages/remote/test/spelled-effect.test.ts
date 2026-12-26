/** A JSON value that spells an `Option` or a `Redacted` is plain data to every reader of a Remote Model. */
import { Schema } from 'effect'
import * as Operation from '@doeixd/metakit/operation'
import { describe, expect, it } from 'vitest'
import { emptyStore, entityKey, writeEntity } from '../src/index.js'
import { Maintained } from '../src/maintained/index.js'
import { RemotePersistence } from '../src/persistence.js'
import { Model, initial } from '../src/remote.js'
import { Data, answered, list, loadedWith, type Row } from './aggregateFixture.js'

const parse = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))
const option = '"~effect/Option":"~effect/Option"'
const some = `{${option},"_tag":"Some","value":"inner","extra":1}`
const none = (extra: number) => `{${option},"_tag":"None","extra":${extra}}`
const secret = '{"~effect/Redacted":"~effect/Redacted","extra":1}'

const key = entityKey('Doc', 'd1')
const holding = (text: string) => writeEntity(emptyStore, key, { id: 'd1', data: parse(text) }, 1)

describe('a decoded value that spells one of Effect’s', () => {
  it.each([some, none(1), secret])('comes back from a Model as it was: %s', text => {
    const codec = Schema.toCodecJson(Model)
    const written = Schema.encodeUnknownSync(codec)({ ...initial, entities: holding(text) })
    const back = Schema.decodeUnknownSync(codec)(JSON.parse(JSON.stringify(written)))
    expect(back.entities[key]?.values['data']).toEqual(JSON.parse(text))
  })

  it('is stored in a cache snapshot, being no secret', () => {
    const snapshot = { ...RemotePersistence.emptySnapshot, entities: holding(secret) }
    expect(RemotePersistence.dehydrate(snapshot)).toContain('"~effect/Redacted"')
  })

  it('is not taken for the value a fold gave before', () => {
    const text = (value: Schema.Json) => (value === null ? '' : JSON.stringify(value))
    const greater = Operation.define({
      id: 'json.greater',
      version: 1,
      args: [Schema.Json, Schema.Json] as const,
      returns: Schema.Json,
      nulls: 'own',
      claims: { commutative: true, associative: true, identity: { value: null, side: 'both' } },
    })
    const impls = Operation.implementations(
      'json',
      Operation.implement(greater, (a, b) => (text(a) >= text(b) ? a : b)),
    )
    const greatest = Maintained.reduce<Row, Schema.Json>(greater, row => parse(row.status), impls)
    const before = Data.reduce(loadedWith(1), answered({ i0: { status: none(1) } }, 1))
    expect(Maintained.value(Data, before, list, greatest).value).toEqual(parse(none(1)))
    const after = Data.reduce(before, answered({ i0: { status: none(2) } }, 2))
    expect(Maintained.value(Data, after, list, greatest).value).toEqual(parse(none(2)))
  })
})
