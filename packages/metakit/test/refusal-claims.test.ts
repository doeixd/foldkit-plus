/**
 * Which refusals break a claim (`refusalClaims.ts`), as an exploration and a
 * witness read it: a step whose result its Schema refuses is a defect, and a
 * step refused for any other reason is none.
 * `pnpm mutate packages/metakit/test/refusal-claims.mutations.ts`
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import { breaksClaim } from '../src/refusalClaims.js'
import * as Temporal from '../src/temporal.js'
import * as Transition from '../src/transition.js'
import { Why } from '../src/transitionStep.js'

const run = <A, E>(effect: Effect.Effect<A, E>): A => Effect.runSync(effect)

const State = Schema.Struct({
  n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
  m: Schema.Int,
})

/** A machine whose one transition adds `by` to `n`, from 1. */
const adding = (by: number) =>
  Machine.make({
    state: State,
    start: { n: 1, m: 0 },
    transitions: {
      Add: Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: () => true,
        apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, by))],
      }),
    },
  })

const explored = (by: number) => run(Temporal.explore(adding(by), { bounds: { maxDepth: 2 } }))

const add = { _tag: 'Sent', arm: 'Add', input: {}, supplied: {} } as const
const atN = [{ _tag: 'Field', name: 'n' }] as const

const witnessed = (
  by: number,
  claim: { at: typeof atN | [{ _tag: 'Field'; name: 'm' }]; origin: 'Write' | 'Selection' },
) =>
  run(
    Effect.result(
      History.witnessTrace(
        adding(by),
        { n: 1, m: 0 },
        [add],
        { _tag: 'StateInvariant', ...claim },
        { reached: true },
      ),
    ),
  )

describe('which refusals break a claim', () => {
  it('a result the Schema refuses is a defect, at its place', () => {
    const found = explored(10)
    expect(found).toMatchObject({
      _tag: 'Defect',
      witness: { claim: { _tag: 'StateInvariant', at: atN, origin: 'Write' } },
    })
  })

  it('a step refused before it has a result is none', () => {
    expect(explored(Number.MAX_SAFE_INTEGER)._tag).not.toBe('Defect')
  })

  it('a witness stands for the refusal at its own place and origin, and for no other', () => {
    expect(Result.isSuccess(witnessed(10, { at: atN, origin: 'Write' }))).toBe(true)
    expect(Result.isSuccess(witnessed(10, { at: atN, origin: 'Selection' }))).toBe(false)
    expect(
      Result.isSuccess(witnessed(10, { at: [{ _tag: 'Field', name: 'm' }], origin: 'Write' })),
    ).toBe(false)
    expect(Result.isSuccess(witnessed(Number.MAX_SAFE_INTEGER, { at: atN, origin: 'Write' }))).toBe(
      false,
    )
  })

  it('a check that could not decide breaks no claim', () => {
    for (const why of [
      Why.Unavailable({ stage: 'Written', at: [] }),
      Why.Unreadable({ stage: 'Written', at: [], kind: 'a function' }),
    ]) {
      expect(breaksClaim('TransitionKeepsSchema', why)).toBe(false)
      expect(breaksClaim('MigrationNeverRefuses', why)).toBe(false)
      expect(breaksClaim('RefinementBegins', why)).toBe(false)
    }
  })
})
