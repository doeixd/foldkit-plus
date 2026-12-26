/**
 * `Transition.remove` is a helper over `removeWhere` (B5): each commute pair,
 * idempotence and observed write the primitive review lists gives the verdict
 * it gave while `remove` was a way of its own.
 */
import { Result, Schema } from 'effect'
import { Bool, Eq, Transition, Verdict } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import { describe, expect, it } from 'vitest'

const verdicts = (Key: Schema.Top) => {
  const Item = Schema.Struct({ id: Key, title: Schema.String, done: Schema.Boolean })
  const State = Schema.Struct({ items: Schema.Array(Item) })
  const Input = Schema.Struct({ id: Key, other: Key })
  const make = (
    apply: (
      paths: Transition.TransitionPaths<typeof State.Type, typeof Input.Type, {}>,
    ) => Transition.WriteEquation<typeof State.Type, typeof Input.Type, unknown>,
  ) => Transition.make({ state: State, input: Input, apply: paths => [apply(paths)] })
  const removed = make(({ state, input }) => Transition.remove(state.items, input.id))
  const others = {
    remove: make(({ state, input }) => Transition.remove(state.items, input.other)),
    removeWhere: make(({ state }) => Transition.removeWhere(state.items, each => each.done)),
    patch: make(({ state, input }) =>
      Transition.patch(state.items, input.other, each => ({ done: Bool.not(each.done) })),
    ),
    'patch of the key': make(({ state, input }) =>
      Transition.patch(state.items, input.other, () => ({ id: input.id })),
    ),
    patchWhere: make(({ state, input }) =>
      Transition.patchWhere(
        state.items,
        each => each.done,
        () => ({ title: 'x' }),
      ),
    ),
    append: make(({ state, input }) =>
      Transition.append(state.items, { id: input.other, title: 'x', done: false }),
    ),
    itself: removed,
  }
  const items = [
    { id: 'a', title: 'x', done: false },
    { id: 'b', title: 'y', done: true },
  ]
  const observed = Result.getOrThrow(
    Machine.stepObserved(removed, { items }, { id: 'a', other: 'b' }),
  )
  return {
    commutes: Object.entries(others).map(
      ([name, other]) => [name, Verdict.isTrue(Pairs.commutes(removed, other))] as const,
    ),
    idempotent: Verdict.isTrue(Pairs.idempotent(removed)),
    observed: observed.writes,
  }
}

// Read from the tree before the change (`1a8b99508`), where `wayOf` answered `remove`.
// A `Schema.String` key may hold a NUL, so no removal by it is steady.
describe.each([
  ['Text', Text.schema, [true, true, true, false, true, false, true]],
  ['Schema.String', Schema.String, [false, false, false, false, true, false, false]],
] as const)('remove keyed by %s', (_, Key, commutes) => {
  it('commutes, repeats and is observed as the way it was', () => {
    const names = ['remove', 'removeWhere', 'patch', 'patch of the key', 'patchWhere', 'append']
    expect(verdicts(Key)).toEqual({
      commutes: [...names, 'itself'].map((name, index) => [name, commutes[index]]),
      idempotent: true,
      observed: [
        { kind: 'membership', path: ['items'], value: [{ id: 'b', title: 'y', done: true }] },
      ],
    })
  })
})
