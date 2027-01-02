import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Num, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Change from '@doeixd/metakit/change'
import * as Graph from '@doeixd/metakit/graph'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'

const state = Schema.Struct({ n: Schema.Int.check(Schema.isBetween({ minimum: -9, maximum: 9 })) })
const input = Schema.Struct({})
const { n } = Path.from(state)
const machine = Machine.make({
  state,
  transitions: {
    Set: Transition.make({ state, input, apply: ({ state }) => [Transition.set(state.n, 2)] }),
    Idle: Transition.make({ state, input, apply: () => [] }),
  },
})
const reads = Graph.readsOf(n, state)
const overlap = () =>
  Graph.apart(Graph.ofState(Transition.footprint(machine.transitions.Set)).writes, reads)

it('a published overlap cannot authorize skipping a later evaluation', () => {
  const first = overlap()
  expect(Verdict.isFalse(first)).toBe(true)
  Reflect.set(first, 'evidence', Option.none())
  Reflect.set(first, '_tag', 'True')

  const plans = Effect.runSync(
    Change.plans({ transitions: [machine.transitions.Set], values: { total: n } }),
  )
  const visible = Visible.make(machine, { n: 1 }, { plans, derived: { total: { expr: n } } })
  const after = Result.getOrThrow(
    Visible.enqueue(visible, {
      id: 'first',
      command: { _tag: 'Sent', arm: 'Set', input: {}, supplied: {} },
    }),
  )
  expect(after.state.n).toBe(2)
  expect(after.derived.total).toBe(2)
  expect(Verdict.isFalse(overlap())).toBe(true)
})

it('the shared proof of a step with no writes stays concrete', () => {
  const apart = () =>
    Graph.apart(Graph.ofState(Transition.footprint(machine.transitions.Idle)).writes, reads)
  const first = apart()
  if (!Verdict.isTrue(first)) throw new Error('expected independent reads')
  const proof = Option.getOrThrow(first.evidence)
  expect(Reflect.set(proof, 'tier', 'solver')).toBe(false)
  expect(Reflect.set(first.evidence, 'value', Verdict.Proved('solver'))).toBe(false)
  expect(Reflect.set(first, '_tag', 'False')).toBe(false)
  expect(apart()).toMatchObject({ _tag: 'True', evidence: { value: { tier: 'concrete' } } })
})

it('no plan can put a premise in another plan’s empty receipt', () => {
  const receipt = () => {
    const plan = Effect.runSync(Change.plan(machine.transitions.Idle, n))
    if (plan._tag !== 'Keep') throw new Error('expected Keep')
    return plan.receipt
  }
  const first = receipt()
  for (const entries of [first.assumptions, first.applied, first.leftAlone])
    expect(Reflect.set(entries, 0, {})).toBe(false)
  expect(Reflect.set(first, 'assumptions', [{}])).toBe(false)
  expect(receipt()).toStrictEqual({ assumptions: [], applied: [], leftAlone: [] })
})

it('an unreplayed assignment cannot turn the next solver question into a proof', async () => {
  const answers: Verdict.Verdict[] = []
  const ask = Prove.changeDecider()
  const decide: Change.Decider = question =>
    Effect.map(ask(question), verdict => {
      answers.push(verdict)
      return verdict
    })
  const run = () =>
    Effect.runPromise(
      Change.plan(machine.transitions.Set, Num.add(n, 1), { decide }).pipe(
        Effect.provideService(Prove.Solver, {
          name: 'invalid environment',
          encoding: 'test',
          solve: () => Effect.succeed(Prove.SolverAnswer.Sat({ env: {}, flat: {} })),
        }),
      ),
    )
  expect((await run())._tag).toBe('Evaluate')
  const first = answers[0]!
  if (!Verdict.isUnknown(first)) throw new Error('expected an unreplayed assignment')
  const obligation = Option.getOrThrow(first.obligation)
  expect(obligation.kind).toBe('unreplayed')
  expect(Reflect.set(obligation, 'kind', 'budget')).toBe(false)
  expect(Reflect.set(first.obligation, 'value', {})).toBe(false)
  Reflect.set(first, 'evidence', Option.none())
  Reflect.set(first, '_tag', 'True')
  expect((await run())._tag).toBe('Evaluate')
  expect(answers.at(-1)).toMatchObject({
    _tag: 'Unknown',
    obligation: { value: { kind: 'unreplayed' } },
  })
})
