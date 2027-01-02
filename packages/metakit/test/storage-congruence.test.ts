import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Num, Path, Transition } from '../src/index.js'
import { covers } from '../src/abstract.js'

// Both checks require zero after the write. Only the second observes its stored sign.
const cases = [
  { name: 'numeric equality', accepts: (n: number) => n === 0, acceptsNegative: true },
  { name: 'storage identity', accepts: (n: number) => Object.is(n, 0), acceptsNegative: false },
]

for (const { name, accepts, acceptsNegative } of cases) {
  it('swaps logically equal signed zeros under ' + name, () => {
    const State = Schema.Struct({ n: Schema.Number, b: Schema.Boolean }).check(
      Schema.makeFilter(state => !state.b || accepts(state.n)),
    )
    const enable = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.b, true)],
      emits: ({ state }) => [Transition.emit('Seen', { n: state.n })],
    })
    const root = Path.forSchema(State)
    const positive = { n: 0, b: false }
    const negative = { n: -0, b: false }
    const sameStart = Eq.is(root, positive)
    const term = Eq.is(Num.add(root.n, 1), 1)
    const admitted = Schema.is(State)
    const covered = covers(State)

    expect(admitted({ n: 1, b: true })).toBe(false)
    for (const start of [positive, negative]) {
      expect(admitted(start)).toBe(true)
      expect(covered(start)).toBe(true)
      expect(Expr.evaluate(sameStart, start)).toBe(true)
      expect(Expr.evaluate(root.n, start)).toBe(0)
      expect(Expr.evaluate(term, start)).toBe(true)
    }

    const after = Result.getOrThrow(Transition.step(enable, positive, {}))
    expect(after.state).toStrictEqual({ n: 0, b: true })
    expect(after.emitted).toStrictEqual([{ _tag: 'Seen', n: 0 }])
    const swapped = Transition.step(enable, negative, {})
    if (acceptsNegative) {
      const next = Result.getOrThrow(swapped)
      expect(next.state).toStrictEqual({ n: -0, b: true })
      expect(Expr.evaluate(Eq.is(root, after.state), next.state)).toBe(true)
      expect(next.emitted).toEqual(after.emitted)
    } else {
      expect(Result.isFailure(swapped) && swapped.failure.why).toMatchObject({
        _tag: 'Invalid',
        at: [],
        origin: { _tag: 'Write', target: ['b'] },
      })
    }
  })
}
