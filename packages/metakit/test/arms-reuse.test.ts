import { Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import { describe, expect, it } from 'vitest'

const Counter = Schema.Struct({ total: Schema.Int })
const Inc = Transition.make({
  state: Counter,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.add(state.total, 1)],
})
const Dec = Transition.make({
  state: Counter,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.add(state.total, -1)],
})

describe('an arm that already carries its tag is kept', () => {
  const base = Machine.make({ state: Counter, transitions: { Inc, Dec } })
  const child = Machine.make({ state: Counter, transitions: { Inc } })

  it('attach keeps the host arms, so a taker accepts the ones taken from the host', () => {
    const attached = Machine.attach(base, 'cart/', child)
    expect(attached.transitions.Inc).toBe(base.transitions.Inc)
    expect(attached.transitions['cart/Inc']).not.toBe(child.transitions.Inc)
    expect(attached.transitions['cart/Inc'].name).toBe('cart/Inc')
    expect(() =>
      Pairs.walkPair(attached, [base.transitions.Inc, base.transitions.Dec], { runs: 1 }),
    ).not.toThrow()
  })

  it('compose keeps an arm given under its own tag', () => {
    const composed = Machine.compose({ state: Counter, transitions: base.transitions })
    expect(composed.transitions.Inc).toBe(base.transitions.Inc)
  })

  it('still copies an arm registered under another tag, and leaves the original named', () => {
    const renamed = Machine.make({ state: Counter, transitions: { More: base.transitions.Inc } })
    expect(renamed.transitions.More).not.toBe(base.transitions.Inc)
    expect(renamed.transitions.More.name).toBe('More')
    expect(base.transitions.Inc.name).toBe('Inc')
  })

  it('freezes arms, so a name cannot be reassigned', () => {
    expect(Object.isFrozen(base.transitions.Inc)).toBe(true)
    expect(() => {
      // @ts-expect-error name is readonly
      base.transitions.Inc.name = 'Dec'
    }).toThrow(TypeError)
  })
})
