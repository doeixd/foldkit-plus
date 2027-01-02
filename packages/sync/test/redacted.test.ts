import { Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { defineSync, documentId } from '../src/index.js'

const Shared = Schema.Struct({ names: Schema.Array(Schema.String) })
const Rename = Schema.Struct({ _tag: Schema.Literal('Rename'), name: Schema.String })

describe('defineSync and a Redacted field', () => {
  it('refuses a Message that holds one, by name', () => {
    const Login = Schema.Struct({
      _tag: Schema.Literal('Login'),
      credentials: Schema.Struct({ password: Schema.Redacted(Schema.String) }),
    })
    expect(() =>
      defineSync({
        documentId: documentId('a'),
        message: Login,
        shared: Shared,
        empty: { names: [] },
        durable: () => true,
        replay: shared => shared,
      }),
    ).toThrow(/Message of sync "a".*"credentials\.password"/s)
  })

  it('refuses shared state that holds one, by name', () => {
    expect(() =>
      defineSync({
        documentId: documentId('b'),
        message: Rename,
        shared: Schema.Struct({ token: Schema.Redacted(Schema.String) }),
        empty: { token: Redacted.make('') },
        durable: () => true,
        replay: shared => shared,
      }),
    ).toThrow(/shared state of sync "b".*"token"/s)
  })

  it('still defines, and round-trips a Message byte for byte, without one', () => {
    const sync = defineSync({
      documentId: documentId('c'),
      message: Rename,
      shared: Shared,
      empty: { names: [] },
      durable: () => true,
      replay: (shared, message) => ({ names: [...shared.names, message.name] }),
    })
    const text = JSON.stringify(
      Schema.encodeSync(sync.codec.message)({ _tag: 'Rename', name: 'ada' }),
    )
    expect(text).toBe('{"_tag":"Rename","name":"ada"}')
    expect(sync.codec.message.pipe(Schema.decodeUnknownSync)(JSON.parse(text))).toEqual({
      _tag: 'Rename',
      name: 'ada',
    })
  })
})
