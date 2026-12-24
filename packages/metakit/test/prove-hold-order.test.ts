import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'

const Row = Schema.Struct({ id: Schema.Int })
const State = Schema.Struct({
  lines: Arr.keyed(Row, row => row.id).check(Schema.isMaxLength(2)),
  x: Schema.Int,
})

const step = (appendFirst: boolean) =>
  Transition.make({
    state: State,
    input: Schema.Struct({ row: Row }),
    when: ({ state }) => Eq.is(Arr.count(state.lines), 1),
    apply: ({ state, input }) => {
      const taken = Arr.any(state.lines, row => Eq.is(row.id, input.row.id))
      // Exercise the runtime null boundary even though the destination type excludes null.
      const value = Expr.when(taken, {
        then: Expr.fromNode<{}, number>(Expr.lit(null).node),
        else: 1,
      })
      const write = Transition.set(state.x, value)
      const append = Transition.append(state.lines, input.row)
      return appendFirst ? [append, write] : [write, append]
    },
    ensures: ({ next }) => Eq.is(Arr.count(next.lines), 2),
  })

describe('a successful keyed hold constrains only later writes', () => {
  it('cannot prove an earlier null safe from a later duplicate refusal', async () => {
    const verdict = await Effect.runPromise(Prove.transition(State, step(false)))
    // Until duplicate refusal moves from evaluation to Hold, replay cannot refute this step.
    expect(verdict).toMatchObject({
      _tag: 'Unknown',
      obligation: { value: { kind: 'unreplayed' } },
    })
  }, 30_000)

  it('proves a later null unreachable after the keyed hold', async () => {
    const verdict = await Effect.runPromise(Prove.transition(State, step(true)))
    expect(verdict._tag).toBe('True')
  }, 30_000)

  it.each([true, false])(
    'holds the row before indexing it (duplicate %s)',
    async duplicate => {
      const Line = Schema.Struct({ id: Schema.Int, amount: Schema.Int })
      const Ledger = Schema.Struct({
        lines: Arr.keyed(Line, row => row.id).check(Schema.isMaxLength(2)),
      })
      const append = Transition.make({
        state: Ledger,
        input: Schema.Struct({
          row: Schema.Struct({ id: Schema.Int, amount: Schema.NullOr(Schema.Int) }),
        }),
        when: ({ state, input }) =>
          Expr.all(
            Eq.is(Arr.count(state.lines), 1),
            Eq.is(
              Arr.any(state.lines, row => Eq.is(row.id, input.row.id)),
              duplicate,
            ),
          ),
        apply: ({ state, input }) => [
          Transition.append(state.lines, Expr.fromNode<{}, typeof Line.Type>(input.row.node)),
        ],
        ensures: ({ next }) => Eq.is(Arr.count(next.lines), 2),
      })
      const verdict = await Effect.runPromise(Prove.transition(Ledger, append))
      if (duplicate) {
        expect(verdict).toMatchObject({
          _tag: 'Unknown',
          obligation: { value: { kind: 'unreplayed' } },
        })
      } else {
        expect(verdict._tag).toBe('False')
      }
    },
    30_000,
  )
})
