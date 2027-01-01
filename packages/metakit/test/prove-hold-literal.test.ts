import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Eq, Expr, Opt, Rec, Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'

const Row = Schema.Struct({ value: Schema.Int })
const State = Schema.Struct({
  box: Row,
  rows: Schema.Array(Row),
  parent: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
})
const before = { box: { value: 0 }, rows: [], parent: null }
const Input = Schema.Struct({ mode: Schema.Literals(['take', 'skip']) })

// A term from the wire can contain a literal the destination type excludes.
const bad = Expr.fromNode<{}, typeof Row.Type>(Path.nodeOf(Expr.lit({ value: null })))
const badRows = Expr.fromNode<{}, ReadonlyArray<typeof Row.Type>>(
  Path.nodeOf(Expr.lit([{ value: null }])),
)

describe('a literal is held before a later write checks its parent', () => {
  it.each(['record', 'rows', 'if', 'match', 'constructor'] as const)(
    'refutes a nested null in the %s case',
    async form => {
      const step = Transition.make({
        state: State,
        input: Input,
        when: ({ state, input }) => Expr.all(Opt.isNone(state.parent), Eq.is(input.mode, 'take')),
        apply: ({ state, input }) => {
          const take = Eq.is(input.mode, 'take')
          const writes = {
            record: Transition.set(state.box, bad),
            rows: Transition.set(state.rows, badRows),
            if: Transition.set(state.rows, Expr.when(take, { then: badRows, else: state.rows })),
            match: Transition.set(
              state.box,
              Expr.match(input.mode, { take: bad, skip: Rec.make(Row, { value: 0 }) }),
            ),
            constructor: Transition.set(
              state.box,
              Expr.when(take, { then: bad, else: Rec.make(Row, { value: 0 }) }),
            ),
          }
          return [writes[form], Transition.set(state.parent.n, 1)]
        },
      })
      const answer = Transition.run(step, before, { mode: 'take' })
      expect(Result.isFailure(answer) && answer.failure.why._tag).toBe('Invalid')
      const proof = await Effect.runPromise(Prove.transition(State, step))
      expect(proof._tag).toBe('False')
    },
    30_000,
  )

  it('can prove a write whose invalid arm is unreachable', async () => {
    const step = Transition.make({
      state: State,
      input: Input,
      when: ({ state }) => Opt.isNone(state.parent),
      apply: ({ state }) => [
        Transition.set(
          state.rows,
          Expr.when(Opt.isSome(state.parent), { then: badRows, else: state.rows }),
        ),
        Transition.set(state.parent.n, 1),
      ],
      // Ask the solver even when the abstract checker sees the missing parent.
      ensures: ({ next }) => Eq.is(next.parent.n, 1),
    })
    const answer = Transition.run(step, before, { mode: 'skip' })
    expect(Result.isFailure(answer) && answer.failure.why._tag).toBe('Unwritable')
    const proof = await Effect.runPromise(Prove.transition(State, step))
    expect(proof._tag).toBe('True')
  }, 30_000)
})
