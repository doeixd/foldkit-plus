/**
 * A step's refusal on the history wire (#890): every variant of `Why` is
 * either on the wire or named unrecordable, and the wire format of a stored
 * refusal is what it was before the wire took its names from `Why`.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import { illTyped } from '../src/nodeOps.js'
import { Segment } from '../src/storedPath.js'
import { Origin, Why } from '../src/transitionStep.js'
import { CheckingStages } from '../src/writeStepOrder.js'

const State = Schema.Struct({ n: Schema.Int })
const at = [Segment.Field({ name: 'n' })]
const refusal = illTyped('n', 'an integer', 'x')

/** One refusal of each variant: a variant added to `Why` makes this table fail to compile. */
const sample: { readonly [T in Why['_tag']]: Extract<Why, { readonly _tag: T }> } = {
  Input: Why.Input(),
  Supplied: Why.Supplied(),
  State: Why.State({ at }),
  UnknownMessage: Why.UnknownMessage({ tag: 'Nope' }),
  Guard: Why.Guard({ answer: false }),
  GuardRefused: Why.GuardRefused({ refusal }),
  Evaluation: Why.Evaluation({ refusal }),
  Unwritable: Why.Unwritable({ target: ['n'], detail: 'read only' }),
  Invalid: Why.Invalid({ origin: Origin.Write({ target: ['n'] }), at }),
  Unreadable: Why.Unreadable({ stage: 'Written', at, kind: 'a function' }),
  Unavailable: Why.Unavailable({ stage: 'State', at }),
  Unobservable: Why.Unobservable({ at }),
}

const decode = Schema.decodeUnknownResult(History.WhyWire)

describe('the refusals of a step on the history wire', () => {
  for (const [tag, why] of Object.entries(sample)) {
    if (tag === 'Unobservable') continue
    it(`${tag} converts to the wire, encodes as JSON and decodes to what it was`, () => {
      const wire = Result.getOrThrow(History.whyToWire(why, State.ast))
      expect(wire._tag).toBe(tag)
      const stored = JSON.parse(JSON.stringify(wire))
      expect(Result.getOrThrow(decode(stored))).toEqual(wire)
    })
  }

  it('an observed step refusal is unrecordable, not silently dropped', () => {
    const wire = History.whyToWire(sample.Unobservable, State.ast)
    expect(Result.isFailure(wire)).toBe(true)
  })

  it('every checking stage is a stage a refusal carries on the wire', () => {
    for (const stage of CheckingStages) {
      const wire = Result.getOrThrow(
        History.whyToWire(Why.Unreadable({ stage, at: [], kind: 'a function' }), State.ast),
      )
      expect(Result.isSuccess(decode(JSON.parse(JSON.stringify(wire))))).toBe(true)
    }
    expect(Result.isFailure(decode({ _tag: 'Unreadable', stage: 'Guard', at: [] }))).toBe(true)
  })

  it('a refusal of the input or supplied values carries no place on the wire', () => {
    for (const stage of ['Input', 'Supplied'] as const) {
      const wire = Result.getOrThrow(History.whyToWire(Why.Unavailable({ stage, at }), State.ast))
      expect(wire).toEqual({ _tag: 'Unavailable', stage, at: [] })
      expect(History.isStepOneRefusal(Why.Unavailable({ stage, at }))).toBe(true)
    }
    expect(History.isStepOneRefusal(Why.Unavailable({ stage: 'State', at }))).toBe(false)
  })

  // Refusals stored before the wire took its names from `Why`, written out by hand.
  const stored: ReadonlyArray<unknown> = [
    { _tag: 'Input' },
    { _tag: 'Supplied' },
    { _tag: 'State', at: [{ _tag: 'Field', name: 'n' }] },
    { _tag: 'UnknownMessage' },
    { _tag: 'Guard', answer: false },
    { _tag: 'Guard', answer: null },
    { _tag: 'GuardRefused', reason: 'ill-typed', at: 'n' },
    { _tag: 'Evaluation', reason: 'failed', at: 'op-3' },
    { _tag: 'Unwritable', target: ['n'] },
    {
      _tag: 'Invalid',
      at: [{ _tag: 'Index', index: 2 }],
      origin: { _tag: 'Selection', place: [{ _tag: 'Key', key: 'k' }] },
    },
    { _tag: 'Invalid', at: [], origin: { _tag: 'Write', target: ['n'] } },
    { _tag: 'Unreadable', stage: 'Input', at: [] },
    { _tag: 'Unavailable', stage: 'Written', at: [{ _tag: 'SymbolField', key: 'k' }] },
    // One refusal of evaluation for each reason it gives (#898): the wire reads them from the one list.
    ...[
      'unsafe-integer',
      'non-finite',
      'ill-typed',
      'unmatched',
      'unportable',
      'unsupported',
      'failed',
      'duplicate-key',
      'ambiguous',
    ].map(reason => ({ _tag: 'Evaluation', reason, at: 'op' })),
  ]

  it.each(stored.map(each => [JSON.stringify(each), each] as const))(
    'a stored refusal %s still decodes and encodes to the same JSON',
    (_, each) => {
      const wire = Result.getOrThrow(decode(each))
      expect(JSON.parse(JSON.stringify(wire))).toEqual(each)
    },
  )
})
