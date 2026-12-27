/**
 * Steps whose emitted field is one of two terms, the first of which may leave a
 * key out that the second does not know. The Schema of the field is the union of
 * the two, so a record written with the key left out reads as itself.
 */
import { Schema } from 'effect'
import { Eq, Expr, Opt, Transition, type Path } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Spare = Schema.Struct({ a: Schema.optionalKey(Schema.Int), b: Schema.Int })
const Bare = Schema.Struct({ b: Schema.Int })
const State = Schema.Struct({
  n: Schema.Int,
  on: Schema.Literals(['x', 'y']),
  x: Spare,
  y: Bare,
  maybe: Schema.NullOr(Spare),
  xs: Schema.Struct({ in: Schema.Array(Spare) }),
  ys: Schema.Struct({ in: Schema.Array(Bare) }),
})
export const armState: typeof State.Type = {
  n: 0,
  on: 'x',
  x: { b: 0 },
  y: { b: 5 },
  maybe: { b: 0 },
  xs: { in: [{ b: 0 }] },
  ys: { in: [{ b: 5 }] },
}

const Nothing = Schema.Struct({})
type Env = Transition.TransitionEnv<typeof State.Type, typeof Nothing.Type>

const of = <A>(out: (state: Path.PathAccessor<Env, typeof State.Type>) => Expr.Expr<Env, A>) =>
  Machine.make({
    state: State,
    transitions: {
      Go: Transition.make({
        state: State,
        input: Nothing,
        apply: ({ state }) => [Transition.set(state.n, 1)],
        emits: ({ state }) => [Transition.emit('Told', { out: out(state) })],
      }),
    },
  })

export const arms = {
  when: () => of(s => Expr.when(Eq.is(s.on, 'x'), { then: s.x, else: s.y })),
  match: () => of(s => Expr.match(s.on, { x: s.x, y: s.y })),
  coalesce: () => of(s => Opt.getOrElse(s.maybe, s.y)),
  'a list inside a record': () => of(s => Expr.when(Eq.is(s.on, 'x'), { then: s.xs, else: s.ys })),
}
