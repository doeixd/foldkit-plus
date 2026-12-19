/**
 * The tagged-union dialog of plan §5.2 (W5 step 5.3) at the type level, with
 * no annotation and no cast: the impossible state is a type error to
 * construct; a variant's field is reached through `variant` inside a
 * transition that leaves only variants declaring it, and not through the
 * union's path or from a phase that lacks it; entering a variant needs its
 * fields and no others. Each `@ts-expect-error` must be used for
 * `tsc -b examples/metakit` to pass.
 */
import { Schema } from 'effect'
import { Eq, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { Dialog, DialogFields, Phase, from, phase, within } from '../src/dialogVariants/index.js'

// A closed dialog holds no draft: the impossible state is not a value of the Schema's type.
export const impossible: typeof Dialog.Type = {
  saved: '',
  // @ts-expect-error a Closed phase has no draft
  phase: { _tag: phase.Closed.name, draft: 'x' },
}
// @ts-expect-error an Editing phase needs its draft
export const draftless: typeof Dialog.Type = { saved: '', phase: { _tag: phase.Editing.name } }

// Inside a transition from Editing, the variant's draft is a typed path, read and written.
export const Typed = from(phase.Editing).to(phase.Editing, ({ variant, state }) => [
  Transition.set(variant.draft, state.saved),
])

// Through the union's path it is not: `draft` is not a field of every variant.
export const Untyped = from(phase.Editing).to(phase.Editing, ({ state }) => [
  // @ts-expect-error `draft` is not a key of Closed | Editing | Confirming
  Transition.set(state.phase.draft, state.saved),
])

// From a phase that lacks it, `variant` has no draft.
export const FromClosed = from(phase.Closed).to(phase.Closed, ({ variant, state }) => [
  // @ts-expect-error a Closed phase has no draft
  Transition.set(variant.draft, state.saved),
])

// From two phases that both declare it, it is there.
export const Both = from(phase.Editing, phase.Confirming).to(phase.Closed, ({ state, variant }) => [
  Transition.set(state.saved, variant.draft),
])

// Entering a variant gives its fields, typed: none missing and none of the wrong type. A field
// the variant does not declare is not caught here (a callback's return is not checked for excess
// keys); `Machine.phases` throws for it where the transition is defined.
// @ts-expect-error entering Editing from Closed gives its draft
export const NoFields = from(phase.Closed).to(phase.Editing)
export const WrongType = from(phase.Closed).to(phase.Editing, () => ({
  // @ts-expect-error a draft is text
  with: { draft: 1 },
}))
// @ts-expect-error Closed has no fields to give
export const IntoClosed = from(phase.Editing).to(phase.Closed, () => ({ with: {} }))

// A misspelt phase is an unknown property where it is typed.
// @ts-expect-error `Editng` is not a phase
export const Misspelt = from(phase.Editng)

// A phase of another state's phases is refused.
const Other = Schema.Struct({
  phase: Schema.Union([Phase.cases.Closed, Schema.TaggedStruct('Done', {})]),
})
const other = Machine.phases(Other, state => state.phase)
// @ts-expect-error a phase of another state
export const Foreign = from(other.phase.Closed)

// `within` reads a variant's own field, and only that variant's.
export const Scoped = within(phase.Confirming, asking => Eq.is(asking.draft, 'x'))
// @ts-expect-error a Closed phase has no draft
export const ScopedWrong = within(phase.Closed, shut => Eq.is(shut.draft, 'x'))

// The literal tag is typed by the Schema, so the phase table and the start agree with it.
export const tags: ReadonlyArray<(typeof DialogFields.Type)['phase']['_tag']> = [
  phase.Closed.name,
  phase.Editing.name,
  phase.Confirming.name,
]
