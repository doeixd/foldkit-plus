import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'

class Leaf extends Schema.Class<Leaf>('SnapshotLeaf')({ n: Schema.NumberFromString }) {}
class Box extends Schema.Class<Box>('SnapshotBox')({ leaf: Leaf }) {}
class Derived extends Leaf {}
class Other extends Schema.Class<Other>('SnapshotLeaf')({ n: Schema.NumberFromString }) {}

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
