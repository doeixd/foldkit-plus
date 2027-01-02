/**
 * The writes that change nothing: a value read from the place it is written
 * to, passed through terms that give it back. Each leaves the very state the
 * step was given, in evaluation and on a page (`docs/semantics.md`, "The
 * result"). Step 3 F of the plan changes what a term holds between the read
 * and the write, and none of these may become a change there: a page draws
 * again on a new state. A record or a list a term builds is a change, however
 * equal, and the last cases hold that too.
 *
 * Mutations: `pnpm mutate packages/metakit/test/kept-by-write.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Opt, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'

const Row = Schema.Struct({
  id: Schema.String,
  note: Schema.Option(Schema.Int),
  c: Schema.optionalKey(Schema.Int),
})
const Rows = Arr.keyed(Row, row => row.id)
const State = Schema.Struct({
  row: Row,
  maybe: Schema.NullOr(Row),
  held: Schema.Option(Row),
  note: Schema.Option(Schema.Int),
  list: Schema.Array(Row),
  keyed: Rows,
  cells: Schema.Array(Schema.Int),
  tags: Sets.of(Schema.String),
})
const Input = Schema.Struct({ yes: Schema.Boolean, row: Row })

// Every form of nothing a row can hold, so a form a write does not keep is a new row.
const x = { id: 'x', note: Option.some(1) }
const y = { id: 'y', note: Option.none<number>(), c: 2 }
const state: typeof State.Type = {
  row: x,
  maybe: y,
  held: Option.some(x),
  note: Option.none(),
  list: [x, y],
  keyed: Keyed.make(Rows, [x, y]),
  cells: [1, 2],
  tags: new Set(['b', 'a']),
}

const { state: s, input } = Path.forSchema(Schema.Struct({ state: State, input: Input }))
type Env = Path.EnvOf<{ readonly state: typeof State; readonly input: typeof Input }>
type Same<A> = (value: Expr.Expr<Env, A>) => Expr.Expr<Env, A>

/** Each of `passages`, and each after each: what a read may pass through and still be the read. */
const through = <A>(passages: Readonly<Record<string, Same<A>>>) => {
  const one = Object.entries(passages)
  return [
    ...one,
    ...one.flatMap(([first, f]) =>
      one.map(([then, g]): [string, Same<A>] => [`${first}, ${then}`, value => g(f(value))]),
    ),
  ]
}
const chosen = <A>(value: Expr.Expr<Env, A>): Expr.Expr<Env, A> =>
  Expr.when(input.yes, { then: value, else: value })
const refused = <A>(value: Expr.Expr<Env, A>): Expr.Expr<Env, A> =>
  Expr.when(Expr.not(input.yes), { then: value, else: value })

const of = { state: State, input: Input }
const listed = through({
  chosen,
  'every row kept': (value: Expr.Expr<Env, Path.Read<typeof State.Type.list>>) =>
    Arr.keep(value, row => Eq.isNot(row.id, 'z')),
  'or itself': value => Opt.getOrElse(value, s.list),
})
const keyed = through({
  chosen,
  'every row kept': (value: Expr.Expr<Env, Path.Read<typeof State.Type.keyed>>) =>
    Arr.keep(value, row => Eq.isNot(row.id, 'z')),
  'or itself': value => Opt.getOrElse(value, s.keyed),
})

const fromInput = Transition.make({
  ...of,
  apply: ({ state, input }) => [Transition.set(state.row, input.row)],
})

const kept = [
  { name: 'the same row passed through input', step: fromInput },
  ...through<Path.Read<typeof State.Type.row>>({ chosen, refused }).map(([name, f]) => ({
    name: `a record: ${name}`,
    step: Transition.make({ ...of, apply: at => [Transition.set(at.state.row, f(s.row))] }),
  })),
  ...through<Path.Read<typeof State.Type.maybe>>({ chosen, refused }).map(([name, f]) => ({
    name: `a nullable record: ${name}`,
    step: Transition.make({ ...of, apply: at => [Transition.set(at.state.maybe, f(s.maybe))] }),
  })),
  ...through<Path.Read<typeof State.Type.note>>({ chosen, refused }).map(([name, f]) => ({
    name: `an Option: ${name}`,
    step: Transition.make({ ...of, apply: at => [Transition.set(at.state.note, f(s.note))] }),
  })),
  ...through<Path.Read<typeof State.Type.held>>({ chosen, refused }).map(([name, f]) => ({
    name: `an Option of a record: ${name}`,
    step: Transition.make({ ...of, apply: at => [Transition.set(at.state.held, f(s.held))] }),
  })),
  ...listed.map(([name, f]) => ({
    name: `a list: ${name}`,
    step: Transition.make({ ...of, apply: at => [Transition.set(at.state.list, f(s.list))] }),
  })),
  ...keyed.map(([name, f]) => ({
    name: `a keyed list: ${name}`,
    step: Transition.make({ ...of, apply: at => [Transition.set(at.state.keyed, f(s.keyed))] }),
  })),
  {
    name: 'a nullable record, or another',
    step: Transition.make({
      ...of,
      apply: ({ state }) => [Transition.set(state.maybe, Opt.getOrElse(state.maybe, state.row))],
    }),
  },
  {
    name: 'an Option of a record, or another',
    step: Transition.make({
      ...of,
      apply: ({ state }) => [Transition.set(state.held, Opt.getOrElse(state.held, state.row))],
    }),
  },
  {
    name: 'no row removed',
    step: Transition.make({
      ...of,
      apply: ({ state }) => [
        Transition.removeWhere(state.list, row => Eq.is(row.id, 'z')),
        Transition.removeWhere(state.keyed, row => Eq.is(row.id, 'z')),
      ],
    }),
  },
  {
    name: 'null over what already holds nothing',
    step: Transition.make({ ...of, apply: ({ state }) => [Transition.set(state.note, null)] }),
  },
]

/** A page has no lowering of these, and `Compile` says so. */
const interpreted = [
  {
    name: 'a set',
    step: Transition.make({
      ...of,
      apply: ({ state }) => [Transition.set(state.tags, chosen(s.tags))],
    }),
  },
  {
    name: 'a member it holds, included',
    step: Transition.make({
      ...of,
      apply: ({ state }) => [Transition.include(state.tags, 'a')],
    }),
  },
  {
    name: 'a member it does not hold, excluded',
    step: Transition.make({
      ...of,
      apply: ({ state }) => [Transition.exclude(state.tags, 'z')],
    }),
  },
  {
    name: 'an element put back where it stood',
    step: Transition.make({
      ...of,
      apply: ({ state }) => [
        Transition.set(
          state.cells,
          Arr.with(state.cells, 0, Opt.getOrElse(Arr.at(state.cells, 0), 0)),
        ),
      ],
    }),
  },
  {
    name: 'a field read with rec.get',
    step: Transition.make({
      ...of,
      apply: ({ state }) => [
        Transition.set(
          state.note,
          Rec.get(state.row, row => row.note),
        ),
      ],
    }),
    from: { ...state, note: x.note },
  },
]

const given = { yes: true, row: x }

describe('a value read from the place it is written to leaves the state it was given', () => {
  it.each(kept)('$name', ({ name, step }) => {
    expect(Result.getOrThrow(Transition.step(step, state, given)).state).toBe(state)
    // A page runs a filter over a list it reads from the state, and over no other.
    if (/, every row kept$/.test(name)) {
      expect(() => Compile.transition(step)).toThrow(/a fold over a list not read from the state/)
      return
    }
    const page = Compile.transition(step)(state, given)
    if (!page.ok) throw page.why
    expect(page.state).toBe(state)
    expect(page.writes).toStrictEqual([])
  })

  it.each(interpreted)('$name, which no page runs', ({ step, from = state }) => {
    expect(Result.getOrThrow(Transition.step(step, from, given)).state).toBe(from)
    expect(() => Compile.transition(step)).toThrow(/no lowering|a write to a declared set/)
  })
})

describe('a value built afresh is a change, however equal', () => {
  it.each([
    { name: 'a distinct equal record from the input', step: fromInput },
    {
      name: 'a list of the rows it holds',
      step: Transition.make({
        ...of,
        apply: ({ state }) => [
          Transition.set(state.cells, Arr.make(Schema.Array(Schema.Int), [1, 2])),
        ],
      }),
    },
  ])('$name', ({ step }) => {
    const fresh = { ...given, row: { ...x } }
    const next = Result.getOrThrow(Transition.step(step, state, fresh)).state
    expect(next).not.toBe(state)
    expect(next).toStrictEqual(state)
    const page = Compile.transition(step)(state, fresh)
    if (!page.ok) throw page.why
    expect(page.state).not.toBe(state)
  })
})
