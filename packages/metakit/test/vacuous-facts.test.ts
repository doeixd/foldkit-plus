/**
 * `#857`: a `True` reached under a caller's facts (`Prove.assume`) that no
 * admitted value satisfies proves nothing, so it says so
 * (`ProofEvidence.vacuous`, `#784`'s mark) and lists the facts, whichever
 * tier reached it: the checker, which is given the facts, or the solver,
 * which asks whether anything satisfies them (row 274 D 1).
 */
import { Effect, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'

const S = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), m: Schema.Int })
const p = Path.from(S)
const step = Path.from(Schema.Struct({ state: S }))
const Keep = Transition.make({
  state: S,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, state.n)],
})

/**
 * The facts of each case, over the invariant's environment and over the
 * step's: `n < 0` contradicts the Schema where the checker sees it, `m * m < 0`
 * only where the solver does, and `n < 5` admits values.
 */
const facts = {
  checkerSees: [Ord.lt(p.n, 0), Ord.lt(step.state.n, 0)],
  solverSees: [Ord.lt(Num.mul(p.m, p.m), 0), Ord.lt(Num.mul(step.state.m, step.state.m), 0)],
  satisfiable: [Ord.lt(p.n, 5), Ord.lt(step.state.n, 5)],
} as const
type Case = keyof typeof facts
const assumed = (which: Case) => {
  const [invariant, transition] = facts[which]
  return {
    invariant: [Prove.assume(invariant, 'declared')],
    transition: [Prove.assume(transition, 'declared')],
  }
}

/** What a True says of itself: vacuous, and how many assumptions it lists; none for any other verdict. */
const marks = (verdict: Verdict.Verdict<unknown>) =>
  Verdict.match(verdict, {
    True: ({ evidence }) =>
      Option.map(evidence, ({ vacuous, assumptions }) => ({
        vacuous: vacuous === true,
        assumptions: assumptions?.length ?? 0,
      })),
    False: () => Option.none(),
    Unknown: () => Option.none(),
  })

/** A solver that decides nothing, so only the checker can mark a True. */
const noSolver = Layer.succeed(Prove.Solver, {
  name: 'none',
  encoding: 'none',
  solve: () =>
    Effect.succeed(
      Prove.SolverAnswer.Undecided({
        reason: 'no solver',
        obligation: { kind: 'unsupported', detail: 'no solver' },
      }),
    ),
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const timeoutMs = 20_000

describe('a True under facts no admitted value satisfies', () => {
  it.each([
    ['checkerSees', true],
    ['solverSees', true],
    ['satisfiable', false],
  ] as const)(
    'of a step the checker proves, under %s facts: vacuous %s',
    async (which, vacuous) => {
      const verdict = await run(
        Prove.transition(S, Keep, { facts: assumed(which).transition, timeoutMs }),
      )
      expect(marks(verdict)).toEqual(Option.some({ vacuous, assumptions: 1 }))
    },
  )

  it.each(['checkerSees', 'solverSees'] as const)(
    'of a false goal, under %s facts: vacuous',
    async which => {
      const verdict = await run(
        Prove.invariant(S, Ord.lt(p.n, 0), { facts: assumed(which).invariant, timeoutMs }),
      )
      expect(marks(verdict)).toEqual(Option.some({ vacuous: true, assumptions: 1 }))
    },
  )

  it('is not marked where the solver proves a goal under facts that admit values', async () => {
    // n + n = 1 has no integer solution, which intervals do not see.
    const verdict = await run(
      Prove.invariant(S, Bool.not(Eq.equals(Num.add(p.n, p.n), 1)), {
        facts: assumed('satisfiable').invariant,
        timeoutMs,
      }),
    )
    expect(marks(verdict)).toEqual(Option.some({ vacuous: false, assumptions: 1 }))
  })

  it('is marked by the checker itself, with no solver to ask', async () => {
    const [step, goal, live] = await run(
      Effect.all([
        Prove.transition(S, Keep, { facts: assumed('checkerSees').transition }),
        Prove.invariant(S, Ord.lt(p.n, 0), { facts: assumed('checkerSees').invariant }),
        Prove.transition(S, Keep, { facts: assumed('satisfiable').transition }),
      ]).pipe(Effect.provide(noSolver)),
    )
    expect(marks(step)).toEqual(Option.some({ vacuous: true, assumptions: 1 }))
    expect(marks(goal)).toEqual(Option.some({ vacuous: true, assumptions: 1 }))
    expect(marks(live)).toEqual(Option.some({ vacuous: false, assumptions: 1 }))
  })
})
