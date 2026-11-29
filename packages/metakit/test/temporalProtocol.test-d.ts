import { Option } from 'effect'
import { expectTypeOf } from 'vitest'
import * as Temporal from '../src/temporal.js'

const expireVsRestore = Temporal.obligation({
  name: 'expire-vs-restore',
  over: ['ExpireUndo', 'Restore'],
  shows: 'valid protocol obligation',
})
const elsewhere = Temporal.obligation({
  name: 'elsewhere',
  over: ['ExpireUndo'],
  shows: 'not in the protocol',
})
const Proto = Temporal.protocol([expireVsRestore])

const scenario: Temporal.Scenario<number, 'expire', 'ExpireUndo' | 'Restore'> = {
  initial: () => 0,
  steps: [{ name: 'expire', of: 'ExpireUndo', run: n => n }],
  holds: () => Option.none(),
}

// The protocol's names come from its obligations.
expectTypeOf(Proto.names).toEqualTypeOf<ReadonlyArray<'expire-vs-restore'>>()
// A discharge of the protocol's obligation names it.
expectTypeOf(
  Proto.discharge(expireVsRestore, scenario).obligation,
).toEqualTypeOf<'expire-vs-restore'>()
// @ts-expect-error an obligation the protocol was not made from
Proto.discharge(elsewhere, scenario)

// A hand-written discharge is made from the obligation and names it.
expectTypeOf(
  Temporal.discharged(expireVsRestore, { result: Temporal.WalkResult.Held({ seed: 1, runs: 1 }) })
    .obligation,
).toEqualTypeOf<'expire-vs-restore'>()
