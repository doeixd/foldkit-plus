/**
 * Row 291 (`#870`): a step refuses a start state its Schema refuses, by name,
 * at the `State` stage (`Why.State`, the caller's fault), through every door,
 * before any write can leave it unchanged (and so hand it back) or "repair"
 * it. A start the readers' answers cover (`covers`) is one the `State` check
 * admits, and a no-op step from an admitted start the caller built still
 * gives back that very state.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, type Node, Transition, Verdict } from '@doeixd/metakit'
import { covers } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import { randomOf } from './support/generateTransitions.js'

const S = Schema.Struct({ a: Schema.Int, k: Schema.Int })
type S = typeof S.Type
const Input = Schema.Struct({ v: Schema.NullOr(Schema.Int) })

/** `value`, typed as never null: how a term the types cannot see is null reaches an `Int`. */
const asInt = <Env>(value: { readonly node: Node.Node }): Expr.Expr<Env, number> =>
  Expr.fromNode<Env, number>(value.node)

const arms = {
  NullA: Transition.make({
    state: S,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.a, asInt(input.v))],
  }),
  SameK: Transition.make({
    state: S,
    input: Input,
    apply: ({ state }) => [Transition.set(state.k, state.k)],
  }),
  SetK: Transition.make({
    state: S,
    input: Input,
    apply: ({ state }) => [Transition.set(state.k, 1)],
  }),
  Repair: Transition.make({
    state: S,
    input: Input,
    apply: ({ state }) => [Transition.set(state.a, 1)],
  }),
}
type Arm = keyof typeof arms

/** The `{ k: 0 }` of `#870`: no value of `S`, which declares `a`, as a caller's untyped data reaches a door. */
const bad: S = JSON.parse('{"k":0}')

const machine = Machine.make({ state: S, transitions: arms })
const stateAtA = { _tag: 'State', at: [{ _tag: 'Field', name: 'a' }] }

/** Each door's reason for refusing `arm` from the bad start, as plain data, or `ok`. */
const doors = (arm: Arm): Readonly<Record<string, unknown>> => {
  const plain = (stepped: Result.Result<unknown, Transition.Refused>) =>
    Result.isSuccess(stepped) ? 'ok' : JSON.parse(JSON.stringify(stepped.failure.why))
  const lowered = (outcome: { readonly ok: boolean; readonly why?: unknown }) =>
    outcome.ok ? 'ok' : JSON.parse(JSON.stringify(outcome.why))
  const message = { _tag: arm, input: { v: null } } as const
  const start = bad
  const [updated] = Machine.update(machine, start, message)
  return {
    step: plain(Transition.step(arms[arm], start, { v: null })),
    compiled: lowered(Compile.transition(arms[arm])(start, { v: null })),
    dispatch: plain(Machine.dispatch(machine, start, message)),
    update: updated === start ? 'given back' : 'moved',
    compiledMachine: lowered(Compile.machine(machine)(start, message)),
  }
}

describe('row 291: a start its Schema refuses is refused at the State stage', () => {
  it.each(Object.keys(arms) as ReadonlyArray<Arm>)('through every door: %s', arm => {
    expect(doors(arm)).toEqual({
      step: stateAtA,
      compiled: stateAtA,
      dispatch: stateAtA,
      update: 'given back',
      compiledMachine: stateAtA,
    })
  })

  it('names the place of an UndefinedOr key the start lacks', () => {
    const U = Schema.Struct({ o: Schema.UndefinedOr(Schema.Int) })
    const write = Transition.make({
      state: U,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.o, input.v)],
    })
    const start: typeof U.Type = JSON.parse('{}')
    const stepped = Transition.step(write, start, { v: null })
    expect(Result.isFailure(stepped) && JSON.parse(JSON.stringify(stepped.failure.why))).toEqual({
      _tag: 'State',
      at: [{ _tag: 'Field', name: 'o' }],
    })
    expect(Result.isFailure(stepped) && stepped.failure.reason).toBe(
      'the state is not a value of its Schema at o',
    )
  })

  // Stated, not a defect: `can` reads a guard over what is known in part and no Schema, so it answers over admitted states (row 291).
  it('can, affordances and intent.can answer by the guard alone, where step refuses the start as State', () => {
    const stepped = Transition.step(arms.SetK, bad, { v: null })
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('State')
    expect(Verdict.isTrue(Transition.can(arms.SetK, { state: bad }))).toBe(true)
    expect(Verdict.isTrue(Machine.intent(machine.transitions.SetK).can({ state: bad }))).toBe(true)
    expect(Machine.affordances(machine, bad).available).toContain('SetK')
  })

  it('gives back an admitted start the caller built where the step changes nothing', () => {
    const start: S = { a: 1, k: 0 }
    const stepped = Transition.step(arms.SameK, start, { v: null })
    expect(Result.isSuccess(stepped) && stepped.success.state).toBe(start)
    const compiled = Compile.transition(arms.SameK)(start, { v: null })
    expect(compiled.ok && compiled.state).toBe(start)
  })

  it('a start the readers cover is a start the State stage admits (generated)', () => {
    const fields: ReadonlyArray<readonly [string, Schema.Top, ReadonlyArray<unknown>]> = [
      ['i', Schema.Int, [1, 1.5, null, 'x']],
      ['n', Schema.NullOr(Schema.Int), [null, 2, undefined]],
      ['k', Schema.optionalKey(Schema.Int), [3, undefined, null]],
      ['o', Schema.optional(Schema.Int), [4, undefined, null]],
      ['u', Schema.UndefinedOr(Schema.Int), [undefined, 5, null]],
      ['p', Schema.Option(Schema.Int), [Option.none(), Option.some(6), null]],
      ['r', Schema.Struct({ x: Schema.Int }), [{ x: 1 }, {}, { x: 'y' }]],
    ]
    const random = randomOf(20261219)
    let covered = 0
    let refused = 0
    for (let draw = 0; draw < 1000; draw++) {
      const chosen = fields.filter(() => random.random() < 0.67)
      const Shape = Schema.Struct(
        Object.fromEntries(chosen.map(([name, schema]) => [name, schema])),
      )
      const noop = Transition.make({ state: Shape, input: Schema.Struct({}), apply: () => [] })
      const value: Record<string, unknown> = {}
      for (const [name, , values] of chosen) {
        const at = Math.floor(random.random() * (values.length + 1))
        // One past the list leaves the key out.
        if (at < values.length) value[name] = values[at]
      }
      const stepped = Transition.step(noop, value, {})
      const stateRefused = Result.isFailure(stepped) && stepped.failure.why._tag === 'State'
      if (covers(Shape)(value)) {
        covered++
        expect(stateRefused, JSON.stringify(value)).toBe(false)
      } else if (stateRefused) refused++
    }
    // Both sides of the implication are drawn a counted number of times.
    expect(covered).toBeGreaterThan(30)
    expect(refused).toBeGreaterThan(30)
  })
})
