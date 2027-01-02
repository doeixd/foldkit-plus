/**
 * The rules of the conformance corpus (W4 step A4) and the Schemas each is
 * read against: the CounterAccount slice of the adapter plan §7, one
 * environment for the operator and trap cases, and W1's generated fixture.
 */
import { Schema } from 'effect'
import {
  Bool,
  Eq,
  Expr,
  Opt,
  Num,
  Ord,
  Path,
  Str,
  Transition,
  type Expression,
} from '@doeixd/metakit'
import { shapes } from '../support/shapes.js'
import { Fixture } from '../support/generate.js'

// The slice of the adapter plan, section 7.
export const State = Schema.Struct({
  count: Schema.Int,
  limit: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
  note: Schema.NullOr(Schema.String),
})
const Message = Schema.Union([
  Schema.TaggedStruct('Increment', {}),
  Schema.TaggedStruct('Decrement', {}),
  Schema.TaggedStruct('SetCount', { count: Schema.Int }),
  Schema.TaggedStruct('Add', { delta: Schema.Int }),
])
export const Input = Schema.Struct({ msg: Message })
export const Empty = Schema.Struct({})
export type CounterState = typeof State.Type
export type CounterMessage = typeof Message.Type
type Paths = Transition.TransitionPaths<CounterState, typeof Input.Type, Transition.NoSupplied>

const counterEnv = { state: State }
export const remaining = Expr.in(counterEnv, ({ state }) => Num.sub(state.limit, state.count))
export const canIncrement = Expr.in(counterEnv, ({ state }) =>
  Bool.and(Eq.is(state.status, 'open'), Ord.lt(state.count, state.limit)),
)
export const noteLen = Expr.in(counterEnv, ({ state }) =>
  Opt.getOrElse(Str.len(Str.trim(state.note)), 0),
)

export const UpdateCounter = Transition.make({
  state: State,
  input: Input,
  when: ({ state, input }) => {
    const next = nextCount(state, input)
    return Bool.and(
      Eq.is(state.status, 'open'),
      Bool.and(Ord.lte(0, next), Ord.lte(next, state.limit)),
    )
  },
  apply: ({ state, input }) => [Transition.set(state.count, nextCount(state, input))],
  emits: ({ state, input }) => [
    Transition.emit(
      'CountChanged',
      { previous: state.count, next: nextCount(state, input) },
      { when: Eq.isNot(nextCount(state, input), state.count) },
    ),
  ],
})
function nextCount(
  state: Paths['state'],
  input: Paths['input'],
): Expression<Transition.TransitionEnv<CounterState, typeof Input.Type>, number> {
  return Expr.matchTagsExhaustive(input.msg, {
    Increment: () => Num.add(state.count, 1),
    Decrement: () => Num.sub(state.count, 1),
    SetCount: ({ count }) => count,
    Add: ({ delta }) => Num.add(state.count, delta),
  })
}

export const Freeze = Transition.make({
  state: State,
  input: Empty,
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state }) => [Transition.set(state.status, 'frozen')],
  emits: () => [Transition.emit('Frozen', {})],
})

/**
 * A step whose guard reads no arithmetic, so a sum past the safe range refuses
 * its `add` write and its emit, not its guard.
 */
export const BumpInput = Schema.Struct({ by: Schema.Int })
export const Bump = Transition.make({
  state: State,
  input: BumpInput,
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state, input }) => [Transition.add(state.count, input.by)],
  emits: ({ state, input }) => [Transition.emit('Bumped', { to: Num.add(state.count, input.by) })],
})

/**
 * Writes that a state can make unwritable (#721): a union's tag written alone,
 * which refuses on another variant, and a field of a record that may be null,
 * which refuses where it is. A bundle states what each requires of a slot.
 */
export const Doc = Schema.Struct({
  phase: Schema.Union([
    Schema.TaggedStruct('Closed', {}),
    Schema.TaggedStruct('Editing', { draft: Schema.String }),
  ]),
  inner: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
})
export type DocState = typeof Doc.Type
export const Reopen = Transition.make({
  state: Doc,
  input: Empty,
  apply: ({ state }) => [Transition.set(state.phase._tag, 'Editing')],
})
export const BumpInner = Transition.make({
  state: Doc,
  input: Empty,
  apply: ({ state }) => [Transition.set(state.inner.n, Num.add(state.inner.n, 1))],
})
/** Both: a refused value decides before an unwritable write does. */
export const ReopenAndBump = Transition.make({
  state: Doc,
  input: Empty,
  apply: ({ state }) => [
    Transition.set(state.phase._tag, 'Editing'),
    Transition.set(state.inner.n, Num.add(state.inner.n, 1)),
  ],
})

/**
 * The fields the operator and trap cases read, each nullable so a null can be
 * given in every position; `r` feeds a refusal (`num.add(r, 1)` at the
 * maximum); `value` and `key` are named as `json_each` names its own columns,
 * and `tag`'s literals differ only in case (row 78).
 */
const [caseUpper, caseLower] = shapes.caseOnlyLiterals.literals
const Ops = Schema.Struct({
  i0: Schema.NullOr(Schema.Int),
  i1: Schema.NullOr(Schema.Int),
  t0: Schema.NullOr(Schema.String),
  t1: Schema.NullOr(Schema.String),
  b0: Schema.NullOr(Schema.Boolean),
  b1: Schema.NullOr(Schema.Boolean),
  r: Schema.NullOr(Schema.Int),
  value: Schema.NullOr(Schema.Int),
  key: Schema.NullOr(Schema.String),
  tag: Schema.Literals([caseLower, caseUpper]),
  mode: Schema.NullOr(Schema.Literals(['x', 'y'])),
})
export type OpsRow = typeof Ops.Type
export const opsEnv = { row: Ops }
export type OpsEnv = Path.EnvOf<typeof opsEnv>
export const ops = Path.forSchema(Schema.Struct(opsEnv)).row

/** The Schemas each case's bundle is read against, by the name the corpus records. */
export const envs = {
  counter: counterEnv,
  updateCounter: { state: State, input: Input, supplied: Empty },
  freeze: { state: State, input: Empty, supplied: Empty },
  bump: { state: State, input: BumpInput, supplied: Empty },
  doc: { state: Doc, input: Empty, supplied: Empty },
  ops: opsEnv,
  fixture: Fixture.fields,
} as const
export type EnvName = keyof typeof envs
