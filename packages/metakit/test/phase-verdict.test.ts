/**
 * A transition built with `from` is judged false, with the phase as the
 * reason, wherever the state's phase is known and is not one it leaves,
 * whatever else is unknown: the phase decides before any condition is
 * asked, so the step refuses it at its guard on every completion, and
 * `Machine.affordances` answers disabled, not pending.
 * `pnpm mutate packages/metakit/test/phase-verdict.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Num, Ord, Transition, Verdict } from '@doeixd/metakit'
import type { Expression, NoSupplied } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { randomOf } from './support/generateTransitions.js'

const Checkout = Schema.Struct({
  step: Schema.Union([
    Schema.TaggedStruct('Idle', {}),
    Schema.TaggedStruct('Paying', { orderId: Schema.String }),
    Schema.TaggedStruct('Paid', { receipt: Schema.String }),
  ]),
})
const checkout = Machine.phases(Checkout, state => state.step)

const Pay = checkout
  .from(checkout.phase.Idle)
  .input(Schema.Struct({ orderId: Schema.String }))
  .to(checkout.phase.Paying, ({ input }) => ({ with: { orderId: input.orderId } }))
const Settled = checkout
  .from(checkout.phase.Paying)
  .input(Schema.Struct({ orderId: Schema.String, receipt: Schema.String }))
  .choose(({ input, variant }) => [
    {
      when: Eq.is(variant.orderId, input.orderId),
      to: checkout.phase.Paid,
      with: { receipt: input.receipt },
    },
  ])
const Cancel = checkout.from(checkout.phase.Paying).to(checkout.phase.Idle)

const Checkouts = Machine.make({
  state: Checkout,
  start: { step: { _tag: 'Idle' } },
  transitions: { Pay, Settled, Cancel },
})

describe('a verdict that uses the phase', () => {
  it('judges Settled from Idle false, with no witness, with no input given', () => {
    const verdict = Transition.can(Settled, { state: { step: { _tag: 'Idle' } } })
    expect(verdict).toEqual(Verdict.False(Option.none()))
  })

  it('answers disabled for Settled from Idle in affordances, and through an intent', () => {
    expect(Machine.affordances(Checkouts, { step: { _tag: 'Idle' } })).toEqual({
      available: ['Pay'],
      disabled: ['Settled', 'Cancel'],
      pending: [],
    })
    const settled = Machine.intent(Checkouts.transitions.Settled)
    expect(Verdict.isFalse(settled.can({ state: { step: { _tag: 'Idle' } } }))).toBe(true)
    expect(
      Verdict.isUnknown(settled.can({ state: { step: { _tag: 'Paying', orderId: 'o' } } })),
    ).toBe(true)
  })

  it('refuses a condition that would refuse in another phase at its guard, not as refused', () => {
    // The condition is never asked outside `Paying`: an id holding a NUL refuses only there.
    const idle = Transition.step(
      Settled,
      { step: { _tag: 'Idle' } },
      { orderId: 'a\u0000', receipt: 'r' },
    )
    expect(Result.isFailure(idle) && idle.failure.why._tag).toBe('Guard')
    const paying = Transition.step(
      Settled,
      { step: { _tag: 'Paying', orderId: 'o' } },
      { orderId: 'a\u0000', receipt: 'r' },
    )
    expect(Result.isFailure(paying) && paying.failure.why._tag).toBe('GuardRefused')
  })
})

// --- the generated sweep --------------------------------------------------------

const State = Schema.Struct({
  n: Schema.Number,
  t: Schema.String,
  ph: Schema.Union([
    Schema.TaggedStruct('A', {}),
    Schema.TaggedStruct('B', { d: Schema.String }),
    Schema.TaggedStruct('C', { d: Schema.String }),
  ]),
})
type State = typeof State.Type
const Input = Schema.Struct({ s: Schema.String, m: Schema.Number })
type Input = typeof Input.Type
const { phase, from } = Machine.phases(State, state => state.ph)

const leavings = [
  [phase.A],
  [phase.B],
  [phase.C],
  [phase.A, phase.B],
  [phase.A, phase.C],
  [phase.B, phase.C],
  [phase.A, phase.B, phase.C],
] as const

/** Values a condition refuses for (NUL text, NaN, a zero divisor) beside plain ones. */
const numbers = [0, 1, -1, 3, NaN, Infinity]
const texts = ['', 'a', 'a\u0000b']
const variants: ReadonlyArray<State['ph']> = [
  { _tag: 'A' },
  { _tag: 'B', d: 'a' },
  { _tag: 'C', d: 'a\u0000b' },
]
const states: ReadonlyArray<State> = variants.flatMap(ph =>
  numbers.flatMap(n => texts.map(t => ({ n, t, ph }))),
)
const inputs: ReadonlyArray<Input> = texts.flatMap(s => numbers.map(m => ({ s, m })))

type Paths = Transition.TransitionPaths<State, Input, NoSupplied>
type Condition = (env: {
  readonly state: Paths['state']
  readonly input: Paths['input']
}) => Expression<Transition.TransitionEnv<State, Input, NoSupplied>, boolean>

/** Conditions, some of which evaluation refuses on values above. */
const conditions: ReadonlyArray<Condition> = [
  ({ state, input }) => Eq.is(state.t, input.s),
  ({ state, input }) => Ord.lt(state.n, input.m),
  ({ state, input }) => Ord.gt(Num.div(state.n, input.m, { rounding: 'floor' }), 1),
  ({ state }) => Eq.is(state.t, 'a'),
  ({ input }) => Ord.gte(input.m, 1),
]

type Partial = 'tag' | 'state' | 'all'

/** Completions of a partial environment each answer is run on. */
const completionsPer = 16

/** At most `cap` of `all`, spread over it from an offset that varies with `turn`. */
const spread = <A>(all: ReadonlyArray<A>, cap: number, turn: number): ReadonlyArray<A> =>
  all.length <= cap
    ? all
    : Array.from(
        { length: cap },
        (_, n) => all[(Math.floor((n * all.length) / cap) + turn) % all.length]!,
      )

const generate = (seed: number, count: number) => {
  const { random, pick } = randomOf(seed)
  return Array.from({ length: count }, () => {
    const leaving = pick(leavings)
    const first = pick(conditions)
    const second = pick(conditions)
    const shape = Math.floor(random() * 4)
    const transition =
      shape === 0
        ? from(...leaving)
            .input(Input)
            .to(phase.A)
        : shape === 1
          ? from(...leaving)
              .input(Input)
              .choose(paths => [{ when: first(paths), to: phase.A }])
          : shape === 2
            ? from(...leaving)
                .input(Input)
                .choose(paths => [
                  { when: first(paths), to: phase.A },
                  { otherwise: true, to: phase.A },
                ])
            : from(...leaving)
                .input(Input)
                .choose(paths => [
                  { when: first(paths), to: phase.A },
                  { when: second(paths), to: phase.A },
                ])
    return { leaving: leaving.map(ref => ref.name), transition }
  })
}

type Guarded = 'holds' | 'false' | 'refused'

const atGuard = (
  transition: Transition.Transition<State, Input>,
  state: State,
  input: Input,
): Guarded =>
  Result.match(Transition.step(transition, state, input), {
    onSuccess: (): Guarded => 'holds',
    onFailure: ({ why }) =>
      Transition.Why.$match(why, {
        Guard: (): Guarded => 'false',
        GuardRefused: (): Guarded => 'refused',
        Input: () => {
          throw new Error(`an input the Schema refuses was drawn: ${JSON.stringify(input)}`)
        },
        Supplied: (): Guarded => 'holds',
        UnknownMessage: (): Guarded => 'holds',
        Evaluation: (): Guarded => 'holds',
        Unwritable: (): Guarded => 'holds',
        Invalid: (): Guarded => 'holds',
        Unreadable: (): Guarded => 'holds',
        Unavailable: (): Guarded => 'holds',
        Unobservable: (): Guarded => 'holds',
        PlatformChanged: (): Guarded => 'holds',
      }),
  })

describe('the judge on generated phase transitions', () => {
  it('never answers Unknown where the phase alone decides, and every answer is the step on every completion', () => {
    const generated = generate(20261205, 200)
    const failures: Array<string> = []
    const counts = { decidedByPhase: 0, refusedWitness: 0, unknown: 0, held: 0 }
    for (const [index, { leaving, transition }] of generated.entries()) {
      for (const state of states.filter((_, n) => (n + index) % 3 === 0)) {
        for (const partial of ['tag', 'state', 'all'] as const satisfies ReadonlyArray<Partial>) {
          for (const input of partial === 'all'
            ? inputs.filter((_, n) => (n + index) % 4 === 0)
            : [inputs[0]!]) {
            const env =
              partial === 'tag'
                ? { state: { ph: { _tag: state.ph._tag } } }
                : partial === 'state'
                  ? { state }
                  : { state, input }
            const verdict = Transition.can(transition, env)
            const completions =
              partial === 'all'
                ? [[state, input] as const]
                : spread(
                    (partial === 'tag'
                      ? states.filter(each => each.ph._tag === state.ph._tag)
                      : [state]
                    ).flatMap(each => inputs.map(given => [each, given] as const)),
                    completionsPer,
                    index,
                  )
            const where = `#${index} from(${leaving.join(', ')}) on ${JSON.stringify(env)}`
            const outside = !leaving.includes(state.ph._tag)
            if (outside) {
              counts.decidedByPhase++
              if (!Verdict.isFalse(verdict) || Option.isSome(verdict.witness)) {
                failures.push(`${where}: the phase decides, judged ${JSON.stringify(verdict)}`)
              }
            }
            Verdict.match(verdict, {
              True: () => {
                counts.held++
                for (const [s, i] of completions) {
                  if (atGuard(transition, s, i) !== 'holds')
                    failures.push(`${where}: True, step refuses on ${JSON.stringify([s, i])}`)
                }
              },
              False: ({ witness }) => {
                if (Option.isSome(witness)) counts.refusedWitness++
                const expected: Guarded = Option.isSome(witness) ? 'refused' : 'false'
                for (const [s, i] of completions) {
                  const got = atGuard(transition, s, i)
                  if (got !== expected)
                    failures.push(`${where}: False, step ${got} on ${JSON.stringify([s, i])}`)
                }
              },
              Unknown: () => {
                counts.unknown++
              },
            })
          }
        }
      }
    }
    expect(failures.slice(0, 5)).toEqual([])
    // Each kind of answer was drawn, so the sweep is not vacuous.
    expect(counts.decidedByPhase).toBeGreaterThan(100)
    expect(counts.refusedWitness).toBeGreaterThan(0)
    expect(counts.held).toBeGreaterThan(0)
    expect(counts.unknown).toBeGreaterThan(0)
  }, 60_000)
})
