import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'

class Leaf extends Schema.Class<Leaf>('SnapshotLeaf')({ n: Schema.NumberFromString }) {}
class Box extends Schema.Class<Box>('SnapshotBox')({ leaf: Leaf }) {}
class Derived extends Leaf {}
class Other extends Schema.Class<Other>('SnapshotLeaf')({ n: Schema.NumberFromString }) {}
class Labelled extends Leaf.extend<Labelled>('SnapshotLabelled')({ label: Schema.String }) {}

const State = Schema.Struct({ box: Box, mirror: Leaf, tick: Schema.Int })
const change = Transition.make({
  state: State,
  input: Schema.Struct({ leaf: Leaf }),
  apply: ({ state }) => [Transition.set(state.tick, 1)],
})

// Installing the leaf after construction keeps the caller's traps out of Effect's maker.
const containing = (leaf: Leaf) =>
  Object.defineProperty(Box.make({ leaf: { n: 7 } }), 'leaf', { value: leaf })

it('takes one class snapshot across roots and retains only the detached alias', () => {
  let reads = 0
  const trap = (): never => {
    reads++
    throw new Error('unexpected read')
  }
  let keys = 0
  let prototypes = 0
  let descriptors = 0
  const leaf = new Proxy(Leaf.make({ n: 7 }), {
    get: trap,
    has: trap,
    ownKeys(target) {
      keys++
      return Reflect.ownKeys(target)
    },
    getPrototypeOf(target) {
      prototypes++
      return Reflect.getPrototypeOf(target)
    },
    getOwnPropertyDescriptor(target, key) {
      if (key === 'n' && ++descriptors > 1) throw new Error('descriptor read twice')
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  const box = containing(leaf)
  const result = Transition.step(change, { box, mirror: leaf, tick: 0 }, { leaf })
  expect({ keys, prototypes, descriptors, reads }).toEqual({
    keys: 1,
    prototypes: 1,
    descriptors: 1,
    reads: 0,
  })
  const after = Result.getOrThrow(result).state
  const expected = Option.getOrThrow(
    Schema.make<Schema.Top>(State.fields.box.ast).makeOption({ leaf: { n: 7 } }),
  )
  expect(after.tick).toBe(1)
  expect(after.box === box).toBe(false)
  expect(after.box.leaf === leaf).toBe(false)
  expect(after.box.leaf).toBe(after.mirror)
  expect(after.box).toStrictEqual(expected)
  expect(Object.getPrototypeOf(after.box)).toBe(Box.prototype)
  expect(Object.getPrototypeOf(after.box.leaf)).toBe(Leaf.prototype)
})

it.each([new Derived({ n: 7 }), new Other({ n: 7 })])(
  'refuses an undeclared prototype despite passing the class predicate %#',
  leaf => {
    expect(Schema.is(Leaf)(leaf)).toBe(true)
    const mirror = Leaf.make({ n: 7 })
    expect(
      Transition.step(change, { box: containing(leaf), mirror, tick: 0 }, { leaf: mirror }),
    ).toMatchObject({
      failure: {
        why: {
          _tag: 'Unreadable',
          stage: 'State',
          at: [
            { _tag: 'Field', name: 'box' },
            { _tag: 'Field', name: 'leaf' },
          ],
        },
      },
    })
  },
)

it('selects the exact declared class even when another union member accepts the value', () => {
  for (const forms of [
    [Leaf, Other, Labelled],
    [Labelled, Other, Leaf],
  ] as const) {
    const input = Schema.Union(forms)
    const update = Transition.make({
      state: Schema.Struct({ leaf: input, tick: Schema.Int }),
      input,
      apply: ({ state, input }) => [Transition.set(state.tick, input.n)],
    })
    for (const leaf of [new Other({ n: 7 }), new Labelled({ n: 8, label: 'x' })]) {
      expect(Schema.is(Leaf)(leaf)).toBe(true)
      const after = Result.getOrThrow(Transition.step(update, { leaf, tick: 0 }, leaf)).state
      expect(after.tick).toBe(leaf.n)
      expect(after.leaf === leaf).toBe(false)
      expect(Object.getPrototypeOf(after.leaf)).toBe(Object.getPrototypeOf(leaf))
      expect(after.leaf).toStrictEqual(leaf)
    }
  }
})

it('rebuilds a root class through its maker after a field write', () => {
  class Counter extends Schema.Class<Counter>('SnapshotCounter')({ tick: Schema.Int }) {
    readonly #initial = this.tick
    initial() {
      return this.#initial
    }
  }
  const update = Transition.make({
    state: Counter,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.tick, 1)],
  })
  const before = new Counter({ tick: 0 })
  const after = Result.getOrThrow(Transition.step(update, before, {})).state
  expect(after.tick).toBe(1)
  expect(after.initial()).toBe(1)
  expect(before.tick).toBe(0)
})

it('rebuilds a nested class after writing its decoded field', () => {
  const update = Transition.make({
    state: Schema.Struct({ leaf: Leaf }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.leaf.n, 1)],
  })
  const before = { leaf: new Leaf({ n: 0 }) }
  const after = Result.getOrThrow(Transition.step(update, before, {})).state
  expect(Object.getPrototypeOf(after.leaf)).toBe(Leaf.prototype)
  expect(after.leaf.n).toBe(1)
  expect(before.leaf.n).toBe(0)
})

it('preserves a detached class-valued sibling when rebuilding the root', () => {
  class CountedLeaf extends Schema.Class<CountedLeaf>('SnapshotCountedLeaf')({
    tick: Schema.Int,
    leaf: Leaf,
  }) {}
  const update = Transition.make({
    state: CountedLeaf,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.tick, 1)],
  })
  const before = new CountedLeaf({ tick: 0, leaf: new Leaf({ n: 7 }) })
  const after = Result.getOrThrow(Transition.step(update, before, {})).state
  expect(Object.getPrototypeOf(after)).toBe(CountedLeaf.prototype)
  expect(after.leaf === before.leaf).toBe(false)
  expect(Object.getPrototypeOf(after.leaf)).toBe(Leaf.prototype)
  expect(after).toStrictEqual(new CountedLeaf({ tick: 1, leaf: { n: 7 } }))
})

it('keeps the class across a deletion and insertion in the same step', () => {
  class Slots extends Schema.Class<Slots>('SnapshotSlots')({
    old: Schema.optionalKey(Schema.Int),
    next: Schema.optionalKey(Schema.Int),
  }) {}
  const update = Transition.make({
    state: Slots,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.old, null), Transition.set(state.next, 9)],
  })
  const after = Result.getOrThrow(Transition.step(update, new Slots({ old: 3 }), {})).state
  expect(Object.getPrototypeOf(after)).toBe(Slots.prototype)
  expect(Object.hasOwn(after, 'old')).toBe(false)
  expect(after.next).toBe(9)
})

it.each(['in place', 'by replacement'])('refuses a constructor that changes a field %s', mode => {
  class Rewrites extends Schema.Class<Rewrites>('SnapshotRewrites')({ tick: Schema.Int }) {
    constructor(props: { readonly tick: number }) {
      if (mode === 'in place' && props.tick === 1) Object.assign(props, { tick: 2 })
      super({ tick: props.tick === 1 ? 2 : props.tick })
    }
  }
  const update = Transition.make({
    state: Rewrites,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.tick, 1)],
  })
  expect(Transition.step(update, new Rewrites({ tick: 0 }), {})).toMatchObject({
    failure: { why: { _tag: 'Unwritable', target: ['tick'] } },
  })
})
