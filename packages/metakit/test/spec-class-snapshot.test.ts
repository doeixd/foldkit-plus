import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { specStep } from './support/specStep.js'
import { snapshot } from './spec/held.js'
import { NotSpecified } from './spec/values.js'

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

it.each(['native', 'spec'])(
  '%s takes one class snapshot across roots and retains only the detached alias',
  reader => {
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
    const start = { box, mirror: leaf, tick: 0 }
    const after =
      reader === 'native'
        ? Result.getOrThrow(Transition.step(change, start, { leaf })).state
        : Result.getOrThrow(specStep(change, start, { leaf }, {})).state
    expect({ keys, prototypes, descriptors, reads }).toEqual({
      keys: 1,
      prototypes: 1,
      descriptors: 1,
      reads: 0,
    })
    if (!Schema.is(State)(after)) throw new Error('expected a checked state')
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
  },
)

it.each([
  new Derived({ n: 7 }),
  new Other({ n: 7 }),
  Object.assign(new Leaf({ n: 7 }), { extra: 1 }),
])('refuses undeclared state despite passing the class predicate %#', leaf => {
  expect(Schema.is(Leaf)(leaf)).toBe(true)
  const mirror = Leaf.make({ n: 7 })
  const why = {
    _tag: 'Unreadable',
    stage: 'State',
    at: [
      { _tag: 'Field', name: 'box' },
      { _tag: 'Field', name: 'leaf' },
    ],
  }
  const start = { box: containing(leaf), mirror, tick: 0 }
  expect(Transition.step(change, start, { leaf: mirror })).toMatchObject({ failure: { why } })
  expect(specStep(change, start, { leaf: mirror }, {})).toMatchObject({ failure: why })
})

it('a struct parameter alone never authorizes a class copy', () => {
  const declared = Schema.declareConstructor<unknown>()(
    [Schema.Struct({ n: Schema.Number })],
    () => input => Effect.succeed(input),
  )
  expect(() => snapshot()(declared, new Leaf({ n: 7 }))).toThrow(NotSpecified)
})

it('refuses an undeclared own field even when the constructor reproduces it', () => {
  class Extra extends Schema.Class<Extra>('SnapshotExtra')({ id: Schema.Int }) {
    readonly extra = 1
  }
  const update = Transition.make({ state: Extra, input: Schema.Struct({}), apply: () => [] })
  const start = new Extra({ id: 1 })
  const why = { _tag: 'Unreadable', stage: 'State', at: [] }
  expect(Transition.step(update, start, {})).toMatchObject({ failure: { why } })
  expect(specStep(update, start, {}, {})).toMatchObject({ failure: why })
})

it.each([Schema.Unknown, Schema.Struct({ n: Schema.Number }), Other])(
  'a cached instance cannot authorize a second placement %#',
  destination => {
    const update = Transition.make({
      state: Schema.Struct({ item: destination }),
      input: Leaf,
      apply: () => [],
    })
    const leaf = new Leaf({ n: 7 })
    const state = { item: leaf }
    expect(Transition.step(update, state, leaf)).toMatchObject({
      failure: {
        why: { _tag: 'Unreadable', stage: 'State', at: [{ _tag: 'Field', name: 'item' }] },
      },
    })
    expect(() => specStep(update, state, leaf, {})).toThrow(NotSpecified)
  },
)

it('checks the placement of a shared container even when only a cached child is a class', () => {
  const update = Transition.make({
    state: Schema.Struct({ item: Schema.Unknown }),
    input: Schema.Struct({ first: Leaf, item: Schema.Struct({ nested: Leaf }) }),
    apply: () => [],
  })
  const first = new Leaf({ n: 7 })
  const item = { nested: first }
  expect(Transition.step(update, { item }, { first, item })).toMatchObject({
    failure: { why: { _tag: 'Unreadable', stage: 'State' } },
  })
  expect(() => specStep(update, { item }, { first, item }, {})).toThrow(NotSpecified)
})

it.each([Schema.NullOr(Leaf), Schema.UndefinedOr(Leaf)])(
  'an absent alternative leaves the populated class unambiguous %#',
  item => {
    const state = Schema.Struct({ item, tick: Schema.Int })
    const update = Transition.make({
      state,
      input: Leaf,
      apply: ({ state }) => [Transition.set(state.tick, 1)],
    })
    const leaf = new Leaf({ n: 7 })
    const start = { item: leaf, tick: 0 }
    for (const after of [
      Result.getOrThrow(Transition.step(update, start, leaf)).state,
      Result.getOrThrow(specStep(update, start, leaf, {})).state,
    ]) {
      if (!Schema.is(state)(after) || !(after.item instanceof Leaf))
        throw new Error('expected the populated alternative')
      expect(after.item === leaf).toBe(false)
      expect(after.item.n).toBe(7)
      expect(after.tick).toBe(1)
    }
  },
)

it.each([
  { key: 'n', later: false, enumerable: true },
  { key: 'n', later: true, enumerable: true },
  { key: 'extra', later: false, enumerable: true },
  { key: 'extra', later: false, enumerable: false },
])('checks a class descriptor before membership or later keys %#', ({ key, later, enumerable }) => {
  let reads = 0
  const bad = Object.defineProperty(
    new Leaf({ n: 7 }),
    key,
    enumerable ? { enumerable, get: () => ++reads } : { value: 1 },
  )
  if (later) Object.assign(bad, { extra: 1 })
  const mirror = new Leaf({ n: 7 })
  const start = { box: containing(bad), mirror, tick: 0 }
  const why = {
    _tag: 'State',
    at: [
      { _tag: 'Field', name: 'box' },
      { _tag: 'Field', name: 'leaf' },
      key === 'n' ? { _tag: 'Field', name: key } : { _tag: 'Key', key },
    ],
  }
  expect(Transition.step(change, start, { leaf: mirror })).toMatchObject({ failure: { why } })
  expect(specStep(change, start, { leaf: mirror }, {})).toMatchObject({ failure: why })
  expect(reads).toBe(0)
})

it('rejects an inherited optional field without calling its getter', () => {
  class Item extends Schema.Class<Item>('SnapshotItem')({
    id: Schema.Int,
    note: Schema.optionalKey(Schema.String),
  }) {}
  const update = Transition.make({ state: Item, input: Schema.Struct({}), apply: () => [] })
  const start = new Item({ id: 1 })
  let reads = 0
  Object.defineProperty(Item.prototype, 'note', {
    get: () => {
      reads++
      return 'inherited'
    },
  })
  const why = { _tag: 'State', at: [{ _tag: 'Field', name: 'note' }] }
  expect(Transition.step(update, start, {})).toMatchObject({ failure: { why } })
  expect(specStep(update, start, {}, {})).toMatchObject({ failure: why })
  expect(reads).toBe(0)
})

it('keeps a failed class field check outside the comparison instead of guessing the path', () => {
  class Count extends Schema.Class<Count>('SnapshotCount')({ n: Schema.Int }) {}
  const update = Transition.make({ state: Count, input: Schema.Struct({}), apply: () => [] })
  const invalid = Object.assign(new Count({ n: 1 }), { n: 1.5 })
  expect(Transition.step(update, invalid, {})).toMatchObject({
    failure: { why: { _tag: 'State', at: [{ _tag: 'Field', name: 'n' }] } },
  })
  expect(() => specStep(update, invalid, {}, {})).toThrow(NotSpecified)
})

it('keeps a throwing constructor outside the comparison without leaking the defect', () => {
  class Throws extends Schema.Class<Throws>('SnapshotThrows')({ tick: Schema.Int }) {
    constructor(props: { readonly tick: number }) {
      if (props.tick === 1) throw new Error('constructor defect')
      super(props)
    }
  }
  const bad = Object.assign(new Throws({ tick: 0 }), { tick: 1 })
  expect(() => snapshot()(Throws, bad)).toThrow(NotSpecified)
})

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
      expect(() => specStep(update, { leaf, tick: 0 }, leaf, {})).toThrow(NotSpecified)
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
  for (const after of [
    Result.getOrThrow(Transition.step(update, before, {})).state,
    Result.getOrThrow(specStep(update, before, {}, {})).state,
  ]) {
    if (!(after instanceof Counter)) throw new Error('expected a counter')
    expect(after.tick).toBe(1)
    expect(after.initial()).toBe(1)
  }
  expect(before.tick).toBe(0)
})

it('rebuilds a nested class after writing its decoded field', () => {
  const state = Schema.Struct({ leaf: Leaf })
  const update = Transition.make({
    state,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.leaf.n, 1)],
  })
  const before = { leaf: new Leaf({ n: 0 }) }
  for (const after of [
    Result.getOrThrow(Transition.step(update, before, {})).state,
    Result.getOrThrow(specStep(update, before, {}, {})).state,
  ]) {
    if (!Schema.is(state)(after)) throw new Error('expected a nested leaf')
    expect(Object.getPrototypeOf(after.leaf)).toBe(Leaf.prototype)
    expect(after.leaf.n).toBe(1)
  }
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
  for (const after of [
    Result.getOrThrow(Transition.step(update, before, {})).state,
    Result.getOrThrow(specStep(update, before, {}, {})).state,
  ]) {
    if (!(after instanceof CountedLeaf)) throw new Error('expected a counted leaf')
    expect(Object.getPrototypeOf(after)).toBe(CountedLeaf.prototype)
    expect(after.leaf === before.leaf).toBe(false)
    expect(Object.getPrototypeOf(after.leaf)).toBe(Leaf.prototype)
    expect(after).toStrictEqual(new CountedLeaf({ tick: 1, leaf: { n: 7 } }))
  }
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
  const before = new Slots({ old: 3 })
  for (const after of [
    Result.getOrThrow(Transition.step(update, before, {})).state,
    Result.getOrThrow(specStep(update, before, {}, {})).state,
  ]) {
    if (!(after instanceof Slots)) throw new Error('expected a Slots instance')
    expect(Object.getPrototypeOf(after)).toBe(Slots.prototype)
    expect(Object.hasOwn(after, 'old')).toBe(false)
    expect(after.next).toBe(9)
  }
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
  const before = new Rewrites({ tick: 0 })
  const why = { _tag: 'Unwritable', target: ['tick'] }
  expect(Transition.step(update, before, {})).toMatchObject({ failure: { why } })
  expect(specStep(update, before, {}, {})).toMatchObject({ failure: why })
})
