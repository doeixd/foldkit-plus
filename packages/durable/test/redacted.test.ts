import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Codec, actorId, makeJournal, opId } from '../src/index.js'

const Plain = Schema.Struct({ opId: Schema.String, text: Schema.String })
const Secret = Schema.Struct({
  opId: Schema.String,
  login: Schema.Struct({ password: Schema.Redacted(Schema.String) }),
})

describe('a journal Schema with a Redacted field', () => {
  it('is refused by Codec.fromSchema, naming the field', () => {
    expect(() => Codec.fromSchema(Secret)).toThrow(/"login\.password".*Schema\.Redacted/s)
  })

  it('is refused when a journal is built from it', async () => {
    const build = Effect.runPromise(
      Effect.scoped(
        makeJournal({
          file: ':memory:',
          operation: Secret,
          snapshot: Plain,
          empty: () => ({ opId: '', text: '' }),
          reduce: state => state,
          opId: value => opId(value.opId),
          actorId: (value: { readonly id: string }) => actorId(value.id),
        }),
      ),
    )
    await expect(build).rejects.toThrow(/"login\.password"/)
  })

  it('still round-trips an ordinary Schema byte for byte', () => {
    const codec = Codec.fromSchema(Plain)
    const value = { opId: 'a:1', text: 'héllo' }
    const text = JSON.stringify(codec.encode(value))
    expect(text).toBe('{"opId":"a:1","text":"héllo"}')
    expect(codec.decode(JSON.parse(text))).toEqual(value)
  })
})
