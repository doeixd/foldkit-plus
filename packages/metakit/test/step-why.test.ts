import { expect, it } from 'vitest'
import { underRow } from '../src/stepWhy.js'
import { Segment } from '../src/storedPath.js'
import { Origin, Why } from '../src/transitionStep.js'
import { illTyped } from '../src/nodeOps.js'

const row = [Segment.Field({ name: 'rows' }), Segment.Key({ key: 'x' })]
const at = [Segment.Field({ name: 'qty' })]
const under = [...row, ...at]
const mine = Origin.Write({ target: ['qty'] })
const refusal = illTyped('num.add', 'a number', 'text')

// Every reason, so one added to `WhyOf` has to say here what a row's list makes of it.
const reasons: { readonly [Tag in Why['_tag']]: readonly [given: Why, named: Why] } = {
  State: [Why.State({ at }), Why.State({ at: under })],
  Invalid: [
    Why.Invalid({ origin: mine, at }),
    Why.Invalid({ origin: Origin.Write({ target: ['rows'] }), at: under }),
  ],
  Unreadable: [
    Why.Unreadable({ stage: 'Written', at, kind: 'a function' }),
    Why.Unreadable({ stage: 'Written', at: under, kind: 'a function' }),
  ],
  Unavailable: [
    Why.Unavailable({ stage: 'Written', at }),
    Why.Unavailable({ stage: 'Written', at: under }),
  ],
  Unobservable: [Why.Unobservable({ at }), Why.Unobservable({ at: under })],
  Input: [Why.Input(), Why.Input()],
  Supplied: [Why.Supplied(), Why.Supplied()],
  UnknownMessage: [Why.UnknownMessage({ tag: 'A' }), Why.UnknownMessage({ tag: 'A' })],
  Guard: [Why.Guard({ answer: false }), Why.Guard({ answer: false })],
  GuardRefused: [Why.GuardRefused({ refusal }), Why.GuardRefused({ refusal })],
  Evaluation: [Why.Evaluation({ refusal }), Why.Evaluation({ refusal })],
  Unwritable: [
    Why.Unwritable({ target: ['qty'], detail: 'is missing' }),
    Why.Unwritable({ target: ['qty'], detail: 'is missing' }),
  ],
}

it.each(Object.entries(reasons))('names a refused row under its list: %s', (_, [given, named]) => {
  expect(underRow(given, row, ['rows'])).toStrictEqual(named)
})
