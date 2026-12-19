import * as History from '../src/history.js'
import type { RejectedIsOnTheWire, WireCoversWhy, WireStagesAreWhys } from '../src/historyWire.js'
import type { Why } from '../src/transitionStep.js'

// The wire covers every variant of `Why` (bar the unrecordable one), and its stages are the step's.
const covers: [WireCoversWhy, WireStagesAreWhys, RejectedIsOnTheWire] = [true, true, true]
void covers

// A wire tag is exactly a tag of `Why`: a tag `Why` lacks is no refusal, and each `Why` tag is on the wire.
type WireTag = History.WhyWire['_tag']
const tags: Record<Exclude<Why['_tag'], 'Unobservable'>, WireTag> = {
  Input: 'Input',
  Supplied: 'Supplied',
  State: 'State',
  UnknownMessage: 'UnknownMessage',
  Guard: 'Guard',
  GuardRefused: 'GuardRefused',
  Evaluation: 'Evaluation',
  Unwritable: 'Unwritable',
  Invalid: 'Invalid',
  Unreadable: 'Unreadable',
  Unavailable: 'Unavailable',
}
void tags

// A pattern is derived from the wire: its stage is the wire's, its fields optional.
History.Expect.refused({ _tag: 'Unreadable', stage: 'Written' })
History.Expect.refused({ _tag: 'State' })
// @ts-expect-error `Guard` is no stage of a check
History.Expect.refused({ _tag: 'Unreadable', stage: 'Guard' })
// @ts-expect-error `Input` carries no place
History.Expect.refused({ _tag: 'Input', at: [] })
