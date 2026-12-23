/**
 * Every prover that asks the solver, asked something false beside records that
 * hold nothing: the counterexample it names is one its Schemas admit, and it
 * refutes the claim as the solver's whole environment does (#948).
 */
import { Effect, Schema, type Layer } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Change from '../src/change.js'
import * as Expr from '../src/expr.js'
import * as Fn from '../src/fn.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import { proveExprEquivalent, proveTransitionEquivalent } from '../src/mutantEquivalence.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Policy from '../src/policy.js'
import * as Prove from '../src/prove.js'
import * as Transition from '../src/transition.js'
import { checkedSolver } from './support/checkedSolver.js'

const options = { timeoutMs: 20_000 }
const Nothing = Schema.Struct({})
const holding = <F extends Schema.Struct.Fields>(fields: F) =>
  Schema.Struct({ ...fields, e: Nothing, o: Schema.Struct({ e: Nothing }) })
const NonNegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const State = holding({ n: NonNegative })
const Input = holding({ by: Schema.Int })
const s = Path.forSchema(State)

const adds = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
})
const policy = Policy.make({
  row: State,
  principal: Input,
  rules: $ => ({ Any: Ord.gte($.row.n, 0), Level: Ord.gt($.principal.by, 3) }),
})
const down = Migration.make({
  from: State,
  to: State,
  transform: ({ from }) => Migration.carry(from, State, { n: Num.sub(from.n, 1) }),
})
const same = Migration.make({
  from: State,
  to: State,
  transform: ({ from }) => Migration.carry(from, State, {}),
})
const Before = Machine.make({ state: State, transitions: { Add: adds } })
const After = Machine.make({
  state: State,
  transitions: {
    Add: Transition.make({
      state: State,
      input: holding({ by: NonNegative }),
      when: ({ input }) => Ord.gt(input.by, 5),
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
    }),
  },
})
const contract = Transition.contract({ state: State, input: Input }).requires(({ state }) =>
  Ord.gte(state.n, 0),
)

const entry = <A, E>(name: string, ask: Effect.Effect<A, E>) => ({
  name,
  ask: (layer: Layer.Layer<never>) =>
    Effect.runPromise(ask.pipe(Effect.provide(layer), Effect.asVoid)),
})

describe('a counterexample is named whole', () => {
  it.each([
    entry('Prove.invariant', Prove.invariant(State, Ord.gt(s.n, 0), options)),
    entry('Prove.implies', Prove.implies(State, Ord.gt(s.n, 1), Ord.gt(s.n, 2), options)),
    entry(
      'Prove.direction',
      Prove.direction({ state: State, input: Input }, Expr.lit(true), Expr.lit(false), options),
    ),
    entry('Prove.schemaDirection', Prove.schemaDirection(Input, holding({ by: NonNegative }))),
    entry('Prove.transition', Prove.transition(State, adds, options)),
    entry('Prove.machine', Prove.machine(Before, options)),
    entry(
      'Prove.fn',
      Prove.fn(Fn.make({ at: State }, ({ at }) => Num.sub(at.n, 1)).returns(NonNegative), options),
    ),
    entry(
      'Prove.policyImplies',
      Prove.policyImplies(policy, policy.rules.Any, policy.rules.Level, options),
    ),
    entry('Prove.policyAllConsistent', Prove.policyAllConsistent(policy, options)),
    entry('Prove.migration', Prove.migration(down, options)),
    entry('Prove.roundTrip', Prove.roundTrip(Migration.reversible({ up: same, down }), options)),
    entry(
      'Prove.machineMigration',
      Prove.machineMigration(
        Migration.machine({
          from: Before,
          to: After,
          state: same,
          commands: ({ from, to }) => [Migration.keep(from.Add, to.Add)],
        }),
        options,
      ),
    ),
    entry(
      'Prove.implements',
      Prove.implements(
        contract,
        Transition.make({
          state: State,
          input: Input,
          when: ({ input }) => Ord.gt(input.by, 0),
          apply: () => [],
        }),
        options,
      ),
    ),
    entry(
      'Prove.changeDecider',
      Change.plan(adds, Ord.gt(s.n, 3), { decide: Prove.changeDecider(options) }),
    ),
    entry(
      'proveExprEquivalent',
      proveExprEquivalent(State, Num.add(s.n, 1), Num.add(s.n, 2), options),
    ),
    entry(
      'proveTransitionEquivalent',
      proveTransitionEquivalent(
        State,
        adds,
        Transition.make({ state: State, input: Input, apply: () => [] }),
        options,
      ),
    ),
  ])(
    '$name',
    async ({ ask }) => {
      const { layer, seen } = checkedSolver()
      await ask(layer)
      expect(seen.faults).toEqual([])
      expect(seen.refuted).toBeGreaterThan(0)
    },
    60_000,
  )
})
