import { Schema } from 'effect'
import { Expr, Num, Ord, Transition } from '../src/index.js'
import * as Machine from '../src/machine.js'

const Idle = Schema.Struct({ kind: Schema.Literal('idle') })
const Active = Schema.Struct({ kind: Schema.Literal('active'), count: Schema.Int })
const Status = Schema.Union([Idle, Active])

const State = Schema.Struct({
  base: Schema.Int,
  status: Status,
})

// Narrowed branch accessors on a `kind`-discriminated union compile cleanly and infer `number`.
const matched = Expr.in({ status: Status }, ({ status }) =>
  Expr.matchTagsExhaustive(status, {
    idle: () => 0,
    active: ({ count }) => count,
  }),
)
Num.add(matched, 1)

// Partial match on a nullable `kind`-discriminated union compiles cleanly and infers `number`.
const partial = Expr.in({ status: Schema.NullOr(Status) }, ({ status }) =>
  Expr.matchTags(
    status,
    {
      active: ({ count }) => count,
    },
    0,
  ),
)
Num.add(partial, 1)

// Missing branch in matchTagsExhaustive is rejected at compile time.
Expr.in({ status: Status }, ({ status }) =>
  // @ts-expect-error missing `active` case
  Expr.matchTagsExhaustive(status, {
    idle: () => 0,
  }),
)

// Accessing another variant's field is rejected at compile time.
Expr.in({ status: Status }, ({ status }) =>
  Expr.matchTagsExhaustive(status, {
    // @ts-expect-error `idle` variant has no `count` field
    idle: ({ count }) => count,
    active: ({ count }) => count,
  }),
)

// Unknown tag in partial matchTags is rejected at compile time.
Expr.in({ status: Status }, ({ status }) =>
  Expr.matchTags(
    status,
    {
      // @ts-expect-error `paused` is not a variant of Status
      paused: () => 0,
    },
    0,
  ),
)

// Non-discriminated union is rejected at compile time.
const Undiscriminated = Schema.Union([
  Schema.Struct({ a: Schema.Int }),
  Schema.Struct({ b: Schema.String }),
])
Expr.in({ value: Undiscriminated }, ({ value }) =>
  // @ts-expect-error Undiscriminated has no discriminant key
  Expr.matchTagsExhaustive(value, {}),
)

// Transition.replace omits `kind` and checks payload fields.
Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.replace(state.status, Active, { count: state.base })],
})

Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.replace(state.status, Idle, {})],
})

Transition.make({
  state: State,
  input: Schema.Struct({}),
  // @ts-expect-error Active requires `count`
  apply: ({ state }) => [Transition.replace(state.status, Active, {})],
})

// Machine.phases works on a `kind`-discriminated union with narrowed `variant`, `with`, and `within`.
const { phase, from, within } = Machine.phases(State, state => state.status)
from(phase.idle).to(phase.active, ({ state }) => ({ with: { count: state.base } }))
from(phase.active).to(phase.idle)
within(phase.active, active => Ord.gte(active.count, 0))

// @ts-expect-error entering `active` requires `with: { count }`
from(phase.idle).to(phase.active)

// @ts-expect-error `idle` has no payload fields to give as `with`
from(phase.active).to(phase.idle, () => ({ with: {} }))

// @ts-expect-error `idle` variant has no `count` field inside `within`
within(phase.idle, idle => Ord.gte(idle.count, 0))

const LooseState = Schema.Struct({ status: Undiscriminated })
// @ts-expect-error undiscriminated union is rejected by Machine.phases
Machine.phases(LooseState, state => state.status)

// Nullable / Option unions are rejected by matchTagsExhaustive.
Expr.in({ status: Schema.NullOr(Status) }, ({ status }) =>
  // @ts-expect-error nullable union cannot be matched exhaustively
  Expr.matchTagsExhaustive(status, {
    idle: () => 0,
    active: () => 1,
  }),
)

Expr.in({ status: Schema.Option(Status) }, ({ status }) =>
  // @ts-expect-error Option union cannot be matched exhaustively
  Expr.matchTagsExhaustive(status, {
    idle: () => 0,
    active: () => 1,
  }),
)

// Ambiguous union (two non-_tag string-literal keys) is rejected.
const Ambiguous = Schema.Union([
  Schema.Struct({ a: Schema.Literal('x'), b: Schema.Literal('y') }),
  Schema.Struct({ a: Schema.Literal('z'), b: Schema.Literal('w') }),
])
Expr.in({ value: Ambiguous }, ({ value }) =>
  // @ts-expect-error ambiguous discriminant keys
  Expr.matchTagsExhaustive(value, { x: () => 1, z: () => 2 }),
)

// Extra tag in matchTagsExhaustive is rejected.
Expr.in({ status: Status }, ({ status }) =>
  Expr.matchTagsExhaustive(status, {
    idle: () => 0,
    active: ({ count }) => count,
    // @ts-expect-error `paused` is not a variant of Status
    paused: () => 2,
  }),
)

// Partial matchTags on undiscriminated union is rejected.
Expr.in({ value: Undiscriminated }, ({ value }) =>
  // @ts-expect-error Undiscriminated has no discriminant key
  Expr.matchTags(value, {}, 0),
)

// Single struct is rejected by matchTagsExhaustive (requires a 2+ member union).
const SingleStruct = Schema.Struct({ kind: Schema.Literal('only'), x: Schema.Int })
Expr.in({ value: SingleStruct }, ({ value }) =>
  // @ts-expect-error single struct is not a union
  Expr.matchTagsExhaustive(value, { only: ({ x }) => x }),
)

// Passing `kind` explicitly in Transition.replace is rejected.
Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.replace(state.status, Active, {
      // @ts-expect-error `kind` is omitted from ReplaceFields
      kind: 'active',
      count: state.base,
    }),
  ],
})

// `_tag` is preferred when both `_tag` and `kind` are valid discriminants.
const Dual = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal('First'), kind: Schema.Literal('a'), x: Schema.Int }),
  Schema.Struct({ _tag: Schema.Literal('Second'), kind: Schema.Literal('b'), y: Schema.Int }),
])
Expr.in({ item: Dual }, ({ item }) =>
  Expr.matchTagsExhaustive(item, {
    First: ({ x }) => x,
    Second: ({ y }) => y,
  }),
)

// Shared constant literal field does not make the union ambiguous.
const Versioned = Schema.Union([
  Schema.Struct({ version: Schema.Literal('v1'), kind: Schema.Literal('a'), x: Schema.Int }),
  Schema.Struct({ version: Schema.Literal('v1'), kind: Schema.Literal('b'), y: Schema.Int }),
])
Expr.in({ item: Versioned }, ({ item }) =>
  Expr.matchTagsExhaustive(item, {
    a: ({ x }) => x,
    b: ({ y }) => y,
  }),
)

// Non-literal `_tag: Schema.Int` yields `kind` as discriminant and requires `_tag` in Transition.replace.
const IntTagA = Schema.Struct({ _tag: Schema.Int, kind: Schema.Literal('a') })
const IntTagB = Schema.Struct({ _tag: Schema.Int, kind: Schema.Literal('b') })
const IntTagState = Schema.Struct({ item: Schema.Union([IntTagA, IntTagB]) })

Transition.make({
  state: IntTagState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.replace(state.item, IntTagB, { _tag: 1 })],
})

Transition.make({
  state: IntTagState,
  input: Schema.Struct({}),
  // @ts-expect-error non-literal `_tag` is required in ReplaceFields
  apply: ({ state }) => [Transition.replace(state.item, IntTagB, {})],
})
