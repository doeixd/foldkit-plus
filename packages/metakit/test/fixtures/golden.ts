/**
 * The golden definitions of W4 step C7: a few of every kind MetaKit hashes,
 * whose expected hashes are in `golden-hashes.ts`. `c7-golden.test.ts`
 * recomputes each and fails on any difference, so a change to the canonical
 * form cannot pass unnoticed and leave stored evidence keyed by a hash that no
 * longer means what it did.
 *
 * To change the canonical form on purpose, bump the version of every domain
 * whose payload changed in `src/hash.ts` (`metakit/transition@4` to `@5`),
 * which changes every hash of that kind at once, then regenerate the file
 * with `UPDATE_GOLDEN=1 npx vitest run packages/metakit/test/c7-golden.test.ts`
 * (that run still compares against the old file and fails; format the file
 * and run again), and say in the commit which domains moved and why. A hash that moved with
 * no domain bumped is the defect this fixture is here to catch.
 *
 * Changing a definition here changes its golden; adding one adds a line.
 * `transition bump grows`, `fn clamp`, `operation scale` and `machine counter
 * started` are the four C4 pinned (`1405e6853`), with the same hashes.
 */
import { Effect, Schema } from 'effect'
import { Bool, Eq, Expr, Opt, Num, Ord, Path, Str } from '../../src/index.js'
import * as Artifact from '../../src/artifact.js'
import { Id, Money, Text } from '../../src/domain.js'
import * as Fn from '../../src/fn.js'
import * as Machine from '../../src/machine.js'
import * as Operation from '../../src/operation.js'
import * as Transition from '../../src/transition.js'

/** A definition's hashes: one for an expression or a Schema, two for the rest. */
export type Golden =
  | { readonly hash: string }
  | { readonly executable: string; readonly contract: string }

const one = <E>(hash: Effect.Effect<string, E>) => Effect.map(hash, value => ({ hash: value }))

// Schemas.
const Counter = Schema.Struct({ n: Schema.Int })
const NoInput = Schema.Struct({})
const Account = Schema.Struct({
  id: Id.make('Account'),
  owner: Text.schema,
  balance: Money.make('USD'),
  note: Schema.NullOr(Schema.String),
  status: Schema.Literals(['open', 'frozen']),
})
const Message = Schema.Union([
  Schema.TaggedStruct('Increment', {}),
  Schema.TaggedStruct('Add', { delta: Schema.Int }),
])
const Bounded = Schema.Struct({
  n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  label: Schema.optionalKey(Schema.String),
})
const State = Schema.Struct({
  count: Schema.Int,
  limit: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
  note: Schema.NullOr(Schema.String),
})

// Derived operations.
const tax = Operation.derived({
  id: 'golden.tax',
  version: 1,
  definition: Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)).returns(Schema.Int),
  args: p => [p.x],
})
const total = Operation.derived({
  id: 'golden.total',
  version: 1,
  definition: Fn.make({ y: Schema.Int }, ({ y }) => Num.add(y, Opt.getOrElse(tax(y), 0))).returns(
    Schema.Int,
  ),
  args: p => [p.y],
})
const scaleDefinition = Fn.params({ x: Schema.Int })
  .returns(Schema.Int)
  .ensures(({ params, result }) => Ord.gte(result, params.x))
  .body(({ x }) => Num.mul(x, 2))
const scale = Operation.derived({
  id: 'golden.scale',
  version: 1,
  definition: scaleDefinition,
  args: p => [p.x],
  claims: { monotone: ['up'] },
})
const headroomDefinition = Fn.params({ limit: Schema.Int, used: Schema.Int })
  .where(({ limit, used }) => Ord.lte(used, limit))
  .returns(Schema.Int)
  .body(({ limit, used }) => Num.sub(limit, used))
const headroom = Operation.derived({
  id: 'golden.headroom',
  version: 1,
  definition: headroomDefinition,
  args: p => [p.limit, p.used],
})

// Functions.
const clamp = Fn.params({ x: Schema.Int, cap: Schema.Int })
  .where(({ cap }) => Ord.gte(cap, 0))
  .returns(Schema.Int)
  .ensures(({ params, result }) => Ord.lte(result, params.cap))
  .body(({ x, cap }) => Num.min(x, Num.add(cap, 0)))
const affine = Fn.make({ x: Schema.Int }, ({ x }) => Num.add(Num.mul(x, 3), 7))
const greeting = Fn.make({ name: Schema.String }, ({ name }) =>
  Str.concat('hello ', Str.trim(name)),
).returns(Schema.String)
const viaTotal = Fn.make({ z: Schema.Int }, ({ z }) => Opt.getOrElse(total(z), 0)).returns(
  Schema.Int,
)

// Expressions.
const row = { row: Account }
const env = { state: State }

// Transitions.
const bump = Transition.make({
  state: Counter,
  input: NoInput,
  when: ({ state }) => Ord.lt(state.n, 9),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})
const bumpGrows = Transition.make({
  state: Counter,
  input: NoInput,
  when: ({ state }) => Ord.lt(state.n, 9),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
  ensures: ({ state, next }) => Ord.gt(next.n, state.n),
})
const reset = Transition.make({
  state: Counter,
  input: NoInput,
  apply: ({ state }) => [Transition.set(state.n, 0)],
})
const taxed = Transition.make({
  state: Counter,
  input: NoInput,
  apply: ({ state }) => [Transition.set(state.n, Opt.getOrElse(tax(state.n), 0))],
})
const update = Transition.make({
  state: State,
  input: Schema.Struct({ msg: Message }),
  when: ({ state }) => Bool.and(Eq.is(state.status, 'open'), Ord.lt(state.count, state.limit)),
  apply: ({ state, input }) => [
    Transition.set(
      state.count,
      Expr.matchTagsExhaustive(input.msg, {
        Increment: () => Num.add(state.count, 1),
        Add: ({ delta }) => Num.add(state.count, delta),
      }),
    ),
  ],
  emits: ({ state }) => [Transition.emit('Changed', { previous: state.count })],
})
const freeze = Transition.make({
  state: State,
  input: NoInput,
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state }) => [Transition.set(state.status, 'frozen')],
  emits: () => [Transition.emit('Frozen', {})],
})
const deposit = Transition.make({
  state: State,
  input: Schema.Struct({ amount: Schema.Int }),
  when: ({ state, input }) => Ord.lte(Num.add(state.count, input.amount), state.limit),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.amount))],
  ensures: ({ next }) => Ord.lte(next.count, next.limit),
})

// Machines.
const counter = Machine.make({ state: Counter, transitions: { Inc: bump, Reset: reset } })
const counterStarted = Machine.make({
  state: Counter,
  transitions: { Inc: bump, Reset: reset },
  start: { n: 0 },
})
const ledger = Machine.make({ state: State, transitions: { Update: update, Freeze: freeze } })
const Board = Schema.Struct({ left: Counter, right: Counter })
const board = Machine.compose({
  state: Board,
  transitions: {},
  children: {
    Left: Machine.lift(Path.from(Board).left, counter),
    Right: Machine.lift(Path.from(Board).right, counter),
  },
})

/** What is asked of a golden transition, given it with its own types. */
type Ask<R> = <S, I, E>(transition: Transition.Transition<S, I, E>) => R

/** Every golden transition, for a test that asks more of it than its hash. */
export const goldenTransitions: ReadonlyArray<readonly [string, <R>(ask: Ask<R>) => R]> = [
  ['bump', ask => ask(bump)],
  ['bump grows', ask => ask(bumpGrows)],
  ['reset', ask => ask(reset)],
  ['taxed', ask => ask(taxed)],
  ['update', ask => ask(update)],
  ['freeze', ask => ask(freeze)],
  ['deposit', ask => ask(deposit)],
]

/** Every golden definition, by a name used only to report a mismatch. */
export const goldens: ReadonlyArray<readonly [string, Effect.Effect<Golden, unknown>]> = [
  ['schema Int', one(Artifact.schemaFingerprint(Schema.Int))],
  ['schema String', one(Artifact.schemaFingerprint(Schema.String))],
  ['schema Counter', one(Artifact.schemaFingerprint(Counter))],
  ['schema Account', one(Artifact.schemaFingerprint(Account))],
  ['schema Message', one(Artifact.schemaFingerprint(Message))],
  ['schema Bounded', one(Artifact.schemaFingerprint(Bounded))],
  ['expr literal', one(Artifact.fingerprint(Expr.lit(42)))],
  ['expr path', one(Artifact.fingerprint(Expr.in(row, ({ row }) => row.balance)))],
  [
    'expr arithmetic',
    one(Artifact.fingerprint(Expr.in(env, ({ state }) => Num.sub(state.limit, state.count)))),
  ],
  [
    'expr conjunction',
    one(
      Artifact.fingerprint(
        Expr.in(env, ({ state }) =>
          Bool.and(Eq.is(state.status, 'open'), Ord.lt(state.count, state.limit)),
        ),
      ),
    ),
  ],
  [
    'expr null and text',
    one(
      Artifact.fingerprint(
        Expr.in(env, ({ state }) => Opt.getOrElse(Str.len(Str.trim(state.note)), 0)),
      ),
    ),
  ],
  [
    'expr conditional',
    one(
      Artifact.fingerprint(
        Expr.in(env, ({ state }) =>
          Expr.when(Ord.gt(state.count, 0), { then: state.count, else: 0 }),
        ),
      ),
    ),
  ],
  [
    'expr match',
    one(
      Artifact.fingerprint(
        Expr.in({ msg: Message }, ({ msg }) =>
          Expr.matchTagsExhaustive(msg, { Increment: () => 1, Add: ({ delta }) => delta }),
        ),
      ),
    ),
  ],
  ['expr derived call', one(Artifact.fingerprint(Expr.in(env, ({ state }) => tax(state.count))))],
  [
    'expr nested derived call',
    one(Artifact.fingerprint(Expr.in(env, ({ state }) => total(state.limit)))),
  ],
  ['operation tax', Artifact.operationHashes(tax)],
  ['operation total', Artifact.operationHashes(total)],
  ['operation scale', Artifact.operationHashes(scale)],
  ['operation headroom', Artifact.operationHashes(headroom)],
  ['fn clamp', Artifact.fnHashes(clamp)],
  ['fn affine', Artifact.fnHashes(affine)],
  ['fn greeting', Artifact.fnHashes(greeting)],
  ['fn via total', Artifact.fnHashes(viaTotal)],
  ['fn scale definition', Artifact.fnHashes(scaleDefinition)],
  ['transition bump', Artifact.transitionHashes(bump)],
  ['transition bump grows', Artifact.transitionHashes(bumpGrows)],
  ['transition reset', Artifact.transitionHashes(reset)],
  ['transition taxed', Artifact.transitionHashes(taxed)],
  ['transition update', Artifact.transitionHashes(update)],
  ['transition freeze', Artifact.transitionHashes(freeze)],
  ['transition deposit', Artifact.transitionHashes(deposit)],
  ['machine counter', Artifact.machineHashes(counter)],
  ['machine counter started', Artifact.machineHashes(counterStarted)],
  ['machine ledger', Artifact.machineHashes(ledger)],
  ['machine board', Artifact.machineHashes(board)],
]
