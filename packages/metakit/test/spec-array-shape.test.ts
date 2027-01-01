import { Transition } from '@doeixd/metakit'
import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './support/specStep.js'

const index = (index: number) => ({ _tag: 'Index', index })
const key = (key: string | symbol) => ({ _tag: 'Key', key })
const extra = Symbol('extra')
const gap = Object.assign(new Array<number>(3), { 0: 1, 2: 3 })
const later = Object.defineProperty(new Array<number>(2), 1, {
  enumerable: true,
  get() {
    throw new Error('read past a hole')
  },
})
const good = { part: [1, 2], n: 0 }

for (const [kind, part] of [
  ['declared', Schema.Array(Schema.Int)],
  ['open', Schema.Unknown],
] as const) {
  const shape = Schema.Struct({ part, n: Schema.Int })
  const change = Transition.make({
    state: shape,
    input: shape,
    supplied: shape.fields,
    apply: ({ state }) => [Transition.set(state.n, 1)],
  })

  const unreadable = (
    traps: ProxyHandler<number[]>,
    issue: { kind: string } | { thrown: symbol },
    tail: ReadonlyArray<ReturnType<typeof index>> = [],
  ) => {
    const bad = { part: new Proxy([1, 2], traps), n: 0 }
    for (const [stage, state, input, supplied] of [
      ['Input', good, bad, good],
      ['Supplied', good, good, bad],
      ['State', bad, good, good],
    ] as const) {
      const why = { _tag: 'Unreadable', stage, at: [{ _tag: 'Field', name: 'part' }, ...tail] }
      const kind = 'kind' in issue ? issue.kind : 'a value whose reading throws'
      expect(Transition.step(change, state, input, supplied)).toMatchObject({
        failure: { why: { ...why, kind } },
      })
      expect(specStep(change, state, input, supplied)).toMatchObject({
        failure: { ...why, ...issue },
      })
    }
  }

  it.each([-1, -0, NaN, 1.5, 0x1_0000_0000])(
    `${kind} array refuses length %s before asking for keys`,
    length => {
      unreadable(
        {
          getOwnPropertyDescriptor(owner, key) {
            const slot = Reflect.getOwnPropertyDescriptor(owner, key)
            return key === 'length' ? { ...slot, value: length } : slot
          },
          ownKeys() {
            throw new Error('asked for keys after an impossible length')
          },
        },
        { kind: 'an array whose length cannot be read' },
      )
    },
  )

  it.each(['key', 'descriptor'])(`${kind} array omits an index %s`, missing => {
    unreadable(
      {
        ownKeys: owner => (missing === 'key' ? ['length', '0'] : Reflect.ownKeys(owner)),
        getOwnPropertyDescriptor: (owner, key) =>
          missing === 'descriptor' && key === '1'
            ? undefined
            : Reflect.getOwnPropertyDescriptor(owner, key),
      },
      { kind: 'an array whose own keys disagree with its index descriptors' },
      [index(1)],
    )
  })

  it.each(['length', 'ownKeys', 'listed index', 'unlisted index'])(
    `${kind} array names its container when reading %s throws`,
    trap => {
      const cause = Symbol('unreadable array')
      unreadable(
        {
          ownKeys(owner) {
            if (trap === 'ownKeys') throw cause
            return trap === 'unlisted index' ? ['length', '0'] : Reflect.ownKeys(owner)
          },
          getOwnPropertyDescriptor(owner, key) {
            if (key === (trap === 'length' ? 'length' : '1')) throw cause
            return Reflect.getOwnPropertyDescriptor(owner, key)
          },
        },
        { thrown: cause },
      )
    },
  )

  it(`copies a dense ${kind} array even if its keys are out of order`, () => {
    const start = { n: 0, part: new Proxy([1, 2], { ownKeys: () => ['1', 'length', '0'] }) }
    for (const step of [Transition.step, specStep] as const) {
      const result = step(change, start, good, good)
      if (!('success' in result)) throw new Error('dense array refused')
      expect(result.success.state).toStrictEqual({ n: 1, part: [1, 2] })
      if (!Schema.is(shape)(result.success.state)) throw new Error('wrong stored form')
      expect(result.success.state.part).not.toBe(start.part)
    }
  })

  it.each([
    ['interior hole', gap, index(1)],
    ['trailing hole', Object.assign(new Array<number>(3), { 0: 1, 1: 2 }), index(2)],
    ['hole before an accessor', later, index(0)],
    ['named key', Object.assign([1], { extra: 2 }), key('extra')],
    ['hidden key', Object.defineProperty([1], 'extra', { value: 2 }), key('extra')],
    ['symbol key', Object.assign([1], { [extra]: 2 }), key(extra)],
    ['noncanonical index', Object.assign([1, 2], { '01': 3 }), key('01')],
    ['key beside a hole', Object.assign(new Array<number>(1), { extra: 2 }), key('extra')],
  ] as const)(`${kind} array rejects %s`, (_, value, at) => {
    const bad = { part: value, n: 0 }
    for (const [state, input, supplied, why] of [
      [good, bad, good, { _tag: 'Input' }],
      [good, good, bad, { _tag: 'Supplied' }],
      [bad, good, good, { _tag: 'State', at: [{ _tag: 'Field', name: 'part' }, at] }],
    ] as const) {
      expect(Transition.step(change, state, input, supplied)).toMatchObject({ failure: { why } })
      expect(specStep(change, state, input, supplied)).toMatchObject({ failure: why })
    }
  })
}
