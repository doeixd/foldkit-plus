/**
 * The dialog of plan §5.2 with phases that carry their own fields (W5 step
 * 5.3): closed, editing a draft, or asking whether to discard it. The draft
 * belongs to the two phases that have one, so a closed dialog holding a draft
 * is not a value at all, and entering a phase writes the whole variant: no
 * transition resets the draft by hand.
 */
import { Schema } from 'effect'
import { Bool, Eq, Expr, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Machine from '@doeixd/metakit/machine'

// Text without a NUL, which every text comparison refuses: so the prover can decide each step.
export const Closed = Schema.TaggedStruct('Closed', {})
export const Editing = Schema.TaggedStruct('Editing', { draft: Text.schema })
export const Confirming = Schema.TaggedStruct('Confirming', { draft: Text.schema })

export const DialogFields = Schema.Struct({
  saved: Text.schema,
  phase: Schema.Union([Closed, Editing, Confirming]),
})

// The phases come from the fields, so the invariant below can name them.
export const { phase, from, within } = Machine.phases(DialogFields, state => state.phase)

/** A dialog asks before discarding only a draft that differs from what is saved. */
export const Dialog = DialogFields.pipe(
  Expr.refine($ => within(phase.Confirming, asking => Bool.not(Eq.is(asking.draft, $.saved))), {
    message: 'a dialog asks before discarding a draft that is saved already',
  }),
)

export const Open = from(phase.Closed).to(phase.Editing, ({ state }) => ({
  with: { draft: state.saved },
}))

export const Edit = from(phase.Editing)
  .input(Schema.Struct({ value: Text.schema }))
  .to(phase.Editing, ({ input }) => ({ with: { draft: input.value } }))

export const RequestClose = from(phase.Editing).choose(({ state, variant }) => [
  { when: Eq.is(variant.draft, state.saved), to: phase.Closed },
  { otherwise: true, to: phase.Confirming, with: { draft: variant.draft } },
])

export const KeepEditing = from(phase.Confirming).to(phase.Editing, ({ variant }) => ({
  with: { draft: variant.draft },
}))

export const Discard = from(phase.Confirming).to(phase.Closed)

export const Save = from(phase.Editing, phase.Confirming).to(phase.Closed, ({ state, variant }) => [
  Transition.set(state.saved, variant.draft),
])

export const DialogMachine = Machine.make({
  state: Dialog,
  start: { saved: '', phase: { _tag: phase.Closed.name } },
  transitions: { Open, Edit, RequestClose, KeepEditing, Discard, Save },
})
