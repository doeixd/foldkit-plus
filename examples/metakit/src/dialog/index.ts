/**
 * The dialog of plan §5.2 on a literal phase field (W5 step 5.2): closed,
 * editing a draft, or asking whether to discard it. Each transition names the
 * phases it leaves and the phase it enters; `RequestClose` has two outcomes,
 * chosen by whether the draft has changed.
 *
 * The draft is an ordinary field, so a closed dialog can still hold one: the
 * invariant says it holds the saved text, and `Discard` resets it by hand.
 */
import { Schema } from 'effect'
import { Eq, Expr, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Machine from '@doeixd/metakit/machine'

// Text without a NUL, which every text comparison refuses: so the prover can show `Edit` keeps the invariant.
export const DialogFields = Schema.Struct({
  saved: Text.schema,
  draft: Text.schema,
  phase: Schema.Literals(['Closed', 'Editing', 'Confirming']),
})

// The phases come from the fields, so the invariant below can name them.
export const { phase, from } = Machine.phases(DialogFields, state => state.phase)

/** A closed dialog holds no unsaved draft. */
export const Dialog = DialogFields.pipe(
  Expr.refine($ => Expr.implies(Eq.is($.phase, phase.Closed.name), Eq.is($.draft, $.saved)), {
    message: 'a closed dialog holds an unsaved draft',
  }),
)

export const Open = from(phase.Closed).to(phase.Editing, ({ state }) => [
  Transition.set(state.draft, state.saved),
])

export const Edit = from(phase.Editing)
  .input(Schema.Struct({ value: Text.schema }))
  .to(phase.Editing, ({ state, input }) => [Transition.set(state.draft, input.value)])

export const RequestClose = from(phase.Editing).choose(({ state }) => [
  { when: Eq.is(state.draft, state.saved), to: phase.Closed },
  { otherwise: true, to: phase.Confirming },
])

export const KeepEditing = from(phase.Confirming).to(phase.Editing)

export const Discard = from(phase.Confirming).to(phase.Closed, ({ state }) => [
  Transition.set(state.draft, state.saved),
])

export const Save = from(phase.Editing, phase.Confirming).to(phase.Closed, ({ state }) => [
  Transition.set(state.saved, state.draft),
])

export const DialogMachine = Machine.make({
  state: Dialog,
  start: { saved: '', draft: '', phase: phase.Closed.name },
  transitions: { Open, Edit, RequestClose, KeepEditing, Discard, Save },
})
