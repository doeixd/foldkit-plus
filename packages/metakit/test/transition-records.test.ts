/**
 * A transition records what its step reads of its Schemas when it is
 * assembled (W12 item 41 part (i)): `accepts`, the checks of its input and
 * supplied values, and each write's `variant`, what the state must hold for
 * it to go. The step and the bundle encoder read those records, never the
 * Schema: a record that says otherwise than the Schema decides.
 * `pnpm mutate packages/metakit/test/transition-records.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { produced } from '../src/transitionRecorded.js'

const Phase = Schema.Union([
  Schema.TaggedStruct('Closed', {}),
  Schema.TaggedStruct('Editing', { draft: Schema.String }),
])
const Doc = Schema.Struct({ phase: Phase, n: Schema.Int })
type Doc = typeof Doc.Type
const Input = Schema.Struct({ text: Schema.String })
type Env = Transition.TransitionEnv<Doc, typeof Input.Type, NoSupplied>

/** `phase.draft`, a field of one variant only, through the accessor's untyped side. */
const draftOf = (phase: unknown): Path.StatePath<Env, string | null> =>
  (phase as { readonly draft: Path.StatePath<Env, string | null> }).draft

const Draft = Transition.make({
  state: Doc,
  input: Input,
  apply: ({ state, input }) => [Transition.set(draftOf(state.phase), input.text)],
})
const Reopen = Transition.make({
  state: Doc,
  input: Input,
  apply: ({ state }) => [Transition.set(state.phase._tag, 'Editing')],
})

const editing: Doc = { phase: { _tag: 'Editing', draft: 'a' }, n: 0 }

const admitted = (
  checks: Transition.Transition<unknown, unknown>['accepts']['input'],
  value: unknown,
) => checks.length > 0 && checks.every(check => Transition.admits(check, value))

const whyOf = (stepped: Result.Result<unknown, Transition.Refused>): unknown =>
  Result.match(stepped, { onSuccess: () => 'stepped', onFailure: refused => refused.why })

describe('a transition records what its step reads, when it is assembled', () => {
  it('records the union a write passes through and the variants that declare its field', () => {
    expect(Draft.writes[0]!.variant).toEqual(
      Result.succeed({
        checks: [{ at: ['phase'], tag: '_tag', field: 'draft', allowed: ['Editing'] }],
        tagWrite: Option.none(),
      }),
    )
    expect(Reopen.writes[0]!.variant).toEqual(
      Result.succeed({ checks: [], tagWrite: Option.some({ at: ['phase'], tag: '_tag' }) }),
    )
  })

  it('records a lifted write under the outer Schema, from the path it is lifted along', () => {
    const Outer = Schema.Struct({ doc: Doc })
    const lifted = Transition.lift(Path.from(Outer).doc, Draft)
    expect(lifted.writes[0]!.variant).toEqual(
      Result.succeed({
        checks: [{ at: ['doc', 'phase'], tag: '_tag', field: 'draft', allowed: ['Editing'] }],
        tagWrite: Option.none(),
      }),
    )
  })

  it('records the input and supplied checks a step tests', () => {
    const Stamp = Transition.make({
      state: Doc,
      input: Input,
      supplied: { now: Schema.Int },
      apply: ({ state, supplied }) => [Transition.set(state.n, supplied.now)],
    })
    expect(admitted(Stamp.accepts.input, { text: 'x' })).toBe(true)
    expect(admitted(Stamp.accepts.input, { text: 1 })).toBe(false)
    expect(admitted(Stamp.accepts.supplied, { now: 3 })).toBe(true)
    expect(admitted(Stamp.accepts.supplied, { now: 1.5 })).toBe(false)
  })

  it('records nothing to check for a state with no Schema, and the input a list child is lifted with', () => {
    const Item = Schema.Struct({ sku: Schema.String, n: Schema.Int })
    const Bump = Transition.make({
      state: Item,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const List = Schema.Struct({ items: Arr.keyed(Item, item => item.sku) })
    const each = Machine.each(
      Path.from(List).items,
      Machine.make({ state: Item, transitions: { Bump } }),
    )
    const lifted = each.transitions.Bump
    expect(lifted.writes.map(write => write.variant)).toEqual([
      Result.succeed({ checks: [], tagWrite: Option.none() }),
    ])
    expect(admitted(lifted.accepts.input, { sku: 'a' })).toBe(true)
    expect(admitted(lifted.accepts.input, {})).toBe(false)
  })
})

describe('the step and the bundle read the records, not the Schema', () => {
  /** `Draft` built with other records, as only a producer inside the package can. */
  const doctor = (records: Partial<Pick<typeof Draft, 'accepts' | 'writes'>>): typeof Draft =>
    produced({ ...Draft, ...records })
  it('refuses an input its record refuses, though its Schema takes it', () => {
    const doctored = doctor({
      accepts: { ...Draft.accepts, input: [Transition.Check.Literals({ values: [] })] },
    })
    expect(whyOf(Transition.step(Draft, editing, { text: 'b' }))).toBe('stepped')
    expect(whyOf(Transition.step(doctored, editing, { text: 'b' }))).toEqual(Transition.Why.Input())
  })

  it('refuses a write its variant record refuses, though the variant the state holds declares the field', () => {
    const detail = 'is refused by its record'
    const doctored = doctor({
      writes: [{ ...Draft.writes[0]!, variant: Result.fail(detail) }],
    })
    expect(whyOf(Transition.step(doctored, editing, { text: 'b' }))).toEqual(
      Transition.Why.Unwritable({ target: ['phase', 'draft'], detail }),
    )
  })

  it('states in a bundle what the variant record requires', async () => {
    const doctored = doctor({
      writes: [{ ...Draft.writes[0]!, variant: Result.fail('is refused by its record') }],
    })
    const refused = await Effect.runPromise(
      Effect.flip(Artifact.encodeTransitionBundle(doctored, { profile: Language.safeIntK3 })),
    )
    expect(refused instanceof Artifact.BundleRefusedError ? refused.refusals : []).toContainEqual({
      at: 'write:phase.draft',
      reason: 'write',
      detail: '"phase.draft" is refused by its record',
    })
  })
})
