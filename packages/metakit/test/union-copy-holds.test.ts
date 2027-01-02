/**
 * A tagged union copied whole keeps what each member leaves out, so the step
 * owes no value for a field the member held does not declare.
 */
import { Expr, Num, Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

describe('a tagged union copied whole', () => {
  const Plain = Schema.TaggedStruct('A', { n: Schema.Int })
  const More = Schema.TaggedStruct('B', { n: Schema.Int, d: Schema.String })
  const Union = Schema.Union([Plain, More])
  const proved = async (state: Schema.Top, step: Transition.Transition<any, any, any, any>) =>
    (await Effect.runPromise(Prove.transition(state, step, { timeoutMs: 10_000 })))._tag

  it('is proved with a rule on a field of it, though one member leaves a field out', async () => {
    const Base = Schema.Struct({ x: Union, y: Union, n: Schema.Int })
    const state = Base.pipe(Expr.refine($ => Num.gte($.x.n, 0)))
    const step = Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.y, state.x)],
    })
    expect(await proved(state, step)).toBe('True')
  })

  it.each([
    {
      name: 'a union whose member needs the field',
      to: Schema.Union([Schema.TaggedStruct('A', { n: Schema.Int, d: Schema.String }), More]),
      v: { _tag: 'A', n: 1 },
    },
    {
      name: 'a union whose field takes one text',
      to: Schema.Union([
        Plain,
        Schema.TaggedStruct('B', { n: Schema.Int, d: Schema.Literal('z') }),
      ]),
      v: { _tag: 'B', n: 1, d: 'x' },
    },
  ])('is not proved into $name', async ({ to, v }) => {
    const Base = Schema.Struct({ y: to })
    const step: Transition.Transition<any, any, any, any> = Transition.make({
      state: Base,
      input: Schema.Struct({ v: Union }),
      // cast: the copy is one the types refuse
      apply: ({ state, input }) => [Transition.set(state.y, input.v as never)],
    })
    const start = { y: { _tag: 'B', n: 1, d: 'z' } }
    expect(Result.isFailure(Transition.run(step, start, { v }, {}))).toBe(true)
    expect(await proved(Base, step)).not.toBe('True')
  })
})
