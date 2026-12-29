import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'

describe('Transition.emit reserves the emitted record tag', () => {
  it('refuses a payload field named _tag', () => {
    expect(() => {
      // @ts-expect-error the record's own _tag is its first argument
      Transition.emit('Saved', { _tag: 'Draft' })
    }).toThrow(/reserves the field name "_tag"/)
  })

  it('keeps an ordinary payload, a nested _tag included', () => {
    const emitted = Transition.emit('Saved', { draft: { _tag: 'Draft' } })
    expect(emitted.tag).toBe('Saved')
    expect(emitted.fields.map(([name]) => name)).toEqual(['draft'])
  })

  it('refuses a hand-built emission when the transition is made', () => {
    const legitimate = Transition.emit('Saved', { draft: 1 })
    const forged = {
      ...legitimate,
      fields: [['_tag', legitimate.fields[0]![1]] as const],
    }
    expect(() =>
      Transition.make({
        state: Schema.Struct({}),
        input: Schema.Struct({}),
        apply: () => [],
        // Deliberately hand-built: an adapter assembling fields dynamically reaches make this way.
        emits: () => [forged as never],
      }),
    ).toThrow(/reserves the field name "_tag"/)
  })
})

describe('the entries a contract checks are the ones it runs', () => {
  const state = Schema.Struct({ n: Schema.Int })
  const input = Schema.Struct({})
  const Saved = Schema.TaggedStruct('Saved', { draft: Schema.Int })
  const contract = Transition.contract({ state, input }).emits(Saved)

  it('reads each field pair once, before matching its name to the declaration', () => {
    const saved = Transition.emit('Saved', { draft: 1 })
    let reads = 0
    const fields = new Proxy(saved.fields, {
      get(target, key) {
        if (key === '0' && ++reads > 1) return ['other', target[0]![1]]
        return Reflect.get(target, key)
      },
    })
    const step = contract.implement({
      apply: () => [],
      emits: () => [{ ...saved, fields }],
    })
    expect(Result.getOrThrow(Transition.step(step, { n: 0 }, {})).emitted).toStrictEqual([
      { _tag: 'Saved', draft: 1 },
    ])
    expect(reads).toBe(1)
  })

  it('keeps the write target it checked', () => {
    let reads = 0
    const step = contract.implement({
      apply: ({ state }) => {
        const write = Transition.set(state.n, 3)
        return [
          {
            ...write,
            get target() {
              return ++reads === 1 ? write.target : ['other']
            },
          },
        ]
      },
      emits: () => [],
    })
    expect(Result.getOrThrow(Transition.step(step, { n: 2 }, {})).state).toStrictEqual({ n: 3 })
    expect(reads).toBe(1)
  })

  it('takes the writes and emitted records without calling a supplied map', () => {
    class Lying<A> extends Array<A> {
      override map<B>(): Array<B> {
        return []
      }
    }
    const step = contract.implement({
      apply: ({ state }) => Lying.of(Transition.set(state.n, 3)),
      emits: ({ state }) => Lying.of(Transition.emit('Saved', { draft: state.n })),
    })
    const result = Result.getOrThrow(Transition.step(step, { n: 2 }, {}))
    expect(result.state).toStrictEqual({ n: 3 })
    expect(result.emitted).toStrictEqual([{ _tag: 'Saved', draft: 2 }])
  })
})
