/**
 * `#784`: a `True` that holds because no admitted step commits says so
 * (`ProofEvidence.vacuous`), so a guard that can never hold is not reported
 * as a proof like any other.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Num, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'

const State = Schema.Struct({ n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })) })
const Nothing = Schema.Struct({})
const env = Path.from(
  Schema.Struct({ state: State, input: Nothing, supplied: Nothing, next: State }),
)

const guarded = (bound: number) =>
  Transition.make({
    state: State,
    input: Nothing,
    when: ({ state }) => Num.gt(state.n, bound),
    apply: ({ state }) => [Transition.set(state.n, 10)],
  })
/** No admitted state has n > 20, so no step commits, though the write would break the Schema. */
const Dead = Transition.make({
  state: State,
  input: Nothing,
  when: ({ state }) => Num.gt(state.n, 20),
  apply: ({ state }) => [Transition.set(state.n, 99)],
})

/** Whether a True says it is vacuous; none for any other verdict. */
const vacuous = (verdict: Verdict.Verdict<unknown>): Option.Option<boolean> =>
  Verdict.match(verdict, {
    True: ({ evidence }) => Option.map(evidence, ({ vacuous }) => vacuous === true),
    False: () => Option.none(),
    Unknown: () => Option.none(),
  })

describe('a True with no step to hold of', () => {
  it('is marked vacuous by the checker, for a transition and for a goal', () => {
    expect(vacuous(Abstract.checkTransition(State, Dead))).toEqual(Option.some(true))
    expect(vacuous(Abstract.checkGoal(State, Dead, { goal: Eq.equals(env.next.n, 5) }))).toEqual(
      Option.some(true),
    )
  })

  it('is marked vacuous by the prover', async () => {
    const verdict = await Effect.runPromise(Prove.transition(State, Dead, { timeoutMs: 20_000 }))
    expect(vacuous(verdict)).toEqual(Option.some(true))
  })

  it('keeps its mark through a kept proof', async () => {
    const Dying = Machine.make({ state: State, transitions: { Dead, Live: guarded(5) } })
    const [cold, warm] = await Effect.runPromise(
      Effect.all([Prove.machine(Dying), Prove.machine(Dying)]).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    const marks = (report: typeof cold) =>
      report.entries.map(entry => [entry.tag, entry.reused, vacuous(entry.verdict)])
    expect(marks(cold)).toEqual([
      ['Dead', false, Option.some(true)],
      ['Live', false, Option.some(false)],
    ])
    expect(marks(warm)).toEqual([
      ['Dead', true, Option.some(true)],
      ['Live', true, Option.some(false)],
    ])
  })

  it('is not marked where some admitted step commits', () => {
    expect(vacuous(Abstract.checkTransition(State, guarded(5)))).toEqual(Option.some(false))
    expect(
      vacuous(Abstract.checkGoal(State, guarded(5), { goal: Eq.equals(env.next.n, 10) })),
    ).toEqual(Option.some(false))
  })
})
