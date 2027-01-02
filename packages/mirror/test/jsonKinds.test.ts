/** A mirrored field is kept as text: whatever its Schema holds is read back (#1016). */
import { HashSet, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { kinds } from '../../../test-support/kinds.mjs'
import { Mirror, MirrorStore } from '../src/index.js'

const keeping = (schema: Schema.Codec<unknown, unknown>, initial: unknown) => {
  const Model = Schema.Struct({ held: schema })
  const Message = defineMessageUnion({ ...Mirror.messages })
  const App = Surface.application({
    Model,
    Message,
    initial: { held: initial },
    update: (model: typeof Model.Type) => ({ model }),
  })
  return Mirror.make(App, MirrorStore.memory(), { fields: [App.model.held] })
}

describe('a mirrored field', () => {
  it.each(kinds)('$name is read back from its text', ({ schema, one, other }) => {
    // One of the two values differs from the initial one, so it is written.
    const mirror = keeping(schema, other())
    const text = mirror.encode({ held: one() })
    expect(typeof text['held']).toBe('string')
    expect(mirror.decode(text)).toEqual({ value: { held: one() }, issues: [] })
  })

  it('is refused where the mirror is made if JSON cannot write it', () => {
    expect(() => keeping(Schema.Unknown, 1)).toThrow('A mirrored field has no JSON form')
  })

  it('tells apart two sets as the initial value', () => {
    const mirror = keeping(Schema.HashSet(Schema.String), HashSet.make('a'))
    expect(mirror.encode({ held: HashSet.make('a') })).toEqual({})
    expect(mirror.encode({ held: HashSet.make('b') })).toEqual({ held: '["b"]' })
  })
})
