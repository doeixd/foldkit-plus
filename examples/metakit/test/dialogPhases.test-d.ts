/**
 * W5 step 5.2: the dialog's phases infer with no annotation, and each mistake
 * is a type error on the line it is made.
 */
import { Schema } from 'effect'
import { Eq, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { DialogFields, DialogMachine, from, phase } from '../src/dialog/index.js'

// Each phase is a typed reference named by its literal.
export const editing: Machine.Phase<typeof DialogFields.Type, 'Editing'> = phase.Editing

// @ts-expect-error a misspelt phase is no property of `phase`
export const misspelt = phase.Editng

// @ts-expect-error from takes a reference, not the phase's text
from('Closed')

// @ts-expect-error an edge to a phase the field does not have
from(phase.Closed).to(phase.Archived)

// @ts-expect-error to takes a reference, not the phase's text
from(phase.Closed).to('Editing')

from(phase.Editing).choose(({ state }) => [
  { when: Eq.is(state.draft, state.saved), to: phase.Closed },
  // @ts-expect-error a choose alternative must enter a phase reference
  { otherwise: true, to: 'Confirming' },
])

from(phase.Editing).choose(({ state }) => [
  // @ts-expect-error a condition is a boolean
  { when: state.draft, to: phase.Closed },
])

// A phase of another machine's field is a type error.
const Other = Schema.Struct({
  draft: Schema.String,
  stage: Schema.Literals(['Closed', 'Open']),
})
const other = Machine.phases(Other, state => state.stage)
// @ts-expect-error the phase of another state
from(other.phase.Closed).to(phase.Editing)

// The input given with `input` types the writes.
from(phase.Editing)
  .input(Schema.Struct({ value: Schema.String }))
  .to(phase.Editing, ({ state, input }) => [
    // @ts-expect-error the input has no `count`
    Transition.set(state.draft, input.count),
  ])

// The machine's messages are inferred from the transitions, with their inputs.
const closed = { saved: '', draft: '', phase: phase.Closed.name }
Machine.update(DialogMachine, closed, { _tag: 'Edit', input: { value: 'x' } })
// @ts-expect-error Edit carries a value
Machine.update(DialogMachine, closed, { _tag: 'Edit', input: {} })

// The readers' phases are the machine's.
export const unreachable: ReadonlyArray<
  Machine.Phase<typeof DialogFields.Type, 'Closed' | 'Editing' | 'Confirming'>
> = Machine.reachability(DialogMachine).unreachable
