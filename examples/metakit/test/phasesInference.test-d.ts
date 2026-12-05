/**
 * Probe of plan W5 step 5.1(a), 2026-12-01: does the section 5.2 dialog infer with
 * today's API, no annotations and no casts? `phase`, `from`, `to` and `choose` do not exist,
 * so the types they would need are written here from public names only, and each
 * `@ts-expect-error` marks a place where today's API stops the design.
 */
import { Schema } from 'effect'
import { Eq, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

// Form 1 (stage 2 of step 5): a literal `phase` field beside ordinary fields.
const LiteralDialog = Schema.Struct({
  saved: Schema.String,
  draft: Schema.String,
  phase: Schema.Literals(['Closed', 'Editing', 'Confirming']),
})

export const Open = Transition.make({
  state: LiteralDialog,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.phase, 'Closed'),
  apply: ({ state }) => [
    Transition.set(state.phase, 'Editing'),
    Transition.set(state.draft, state.saved),
  ],
})

export const Edit = Transition.make({
  state: LiteralDialog,
  input: Schema.Struct({ value: Schema.String }),
  when: ({ state }) => Eq.is(state.phase, 'Editing'),
  apply: ({ state, input }) => [Transition.set(state.draft, input.value)],
})

// Two transitions for one message ("several transitions per message") are not a
// shape `Machine.make` takes: it maps one key to one transition.
export const Dialog = Machine.make({ state: LiteralDialog, transitions: { Open, Edit } })

// A misspelt literal is refused where it is typed (what `phase.Closd` would give).
Transition.make({
  state: LiteralDialog,
  input: Schema.Struct({}),
  apply: ({ state }) => [
    // @ts-expect-error 'Closd' is not a phase
    Transition.set(state.phase, 'Closd'),
  ],
})

// The impossible state is not a type error to construct: `Closed` with a draft is a value.
export const impossible: typeof LiteralDialog.Type = { saved: '', draft: 'x', phase: 'Closed' }

// Form 2 (stage 3): the tagged union, a variant carrying its own fields.
const Closed = Schema.TaggedStruct('Closed', {})
const Editing = Schema.TaggedStruct('Editing', { draft: Schema.String })
const Confirming = Schema.TaggedStruct('Confirming', { draft: Schema.String })
const UnionDialog = Schema.Struct({
  saved: Schema.String,
  phase: Schema.Union([Closed, Editing, Confirming]),
})

// The impossible state is a type error to construct: `Closed` carries no draft.
export const impossibleUnion: typeof UnionDialog.Type = {
  saved: '',
  // @ts-expect-error a Closed phase has no draft
  phase: { _tag: 'Closed', draft: 'x' },
}

// Writing a whole phase value, tag and fields together: a literal of any variant is
// accepted, picked by its tag, and a literal that is no member is refused.
const editing: typeof UnionDialog.Type.phase = { _tag: 'Editing', draft: 'x' }
Transition.make({
  state: UnionDialog,
  input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.set(state.phase, { _tag: 'Closed' }),
    Transition.set(state.phase, editing),
    Transition.set(state.phase, { _tag: 'Editing', draft: 'x' }),
    Transition.set(state.phase, { _tag: 'Confirming', draft: 'y' }),
    // @ts-expect-error a Closed phase has no draft
    Transition.set(state.phase, { _tag: 'Closed', draft: 'x' }),
    // @ts-expect-error 'Editing' needs its draft
    Transition.set(state.phase, { _tag: 'Editing' }),
    // @ts-expect-error 'Editng' is not a phase
    Transition.set(state.phase, { _tag: 'Editng', draft: 'x' }),
    // @ts-expect-error a draft is a string
    Transition.set(state.phase, { _tag: 'Editing', draft: 1 }),
  ],
})

// A field that is no union keeps its type: a number field refuses a string, and the value
// does not widen the field.
Transition.make({
  state: Schema.Struct({ n: Schema.Number, s: Schema.String }),
  input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.set(state.n, 1),
    // @ts-expect-error a number field refuses a string
    Transition.set(state.n, 'x'),
    // @ts-expect-error a string field refuses a number
    Transition.set(state.s, 1),
  ],
})

// A variant's own field is not reachable through the union's path: `draft` exists on
// two of three variants, so the union's accessor has no `draft`. This is what `from(phase.Editing)`
// must supply, and nothing in the public API does.
Transition.make({
  state: UnionDialog,
  input: Schema.Struct({ value: Schema.String }),
  apply: ({ state, input }) => [
    // @ts-expect-error `draft` is not a key of the union Closed | Editing | Confirming
    Transition.set(state.phase.draft, input.value),
  ],
})

// The variant's field read for a guard is refused for the same reason.
Transition.make({
  state: UnionDialog,
  input: Schema.Struct({}),
  // @ts-expect-error `draft` is not a key of the union
  when: ({ state }) => Eq.is(state.phase.draft, state.saved),
  apply: () => [],
})

// Typed variant references: derivable from the Schema's members, with no annotation.
type Variants<U> = U extends { readonly _tag: infer T extends string } ? T : never
export type PhaseNames = Variants<typeof UnionDialog.Type.phase>
export const names: ReadonlyArray<PhaseNames> = ['Closed', 'Editing', 'Confirming']

// The phase reference table is available by value from the Schema: `.members`.
export const phases = {
  Closed: UnionDialog.fields.phase.members[0],
  Editing: UnionDialog.fields.phase.members[1],
  Confirming: UnionDialog.fields.phase.members[2],
}

// `Path.forSchema` over the union reads the tag as a path.
const $dialog = Path.forSchema(UnionDialog)
export const tag = $dialog.phase._tag
