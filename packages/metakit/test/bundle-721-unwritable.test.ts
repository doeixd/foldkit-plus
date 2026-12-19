/**
 * A transition bundle carries what decides `Unwritable` (#721): each write
 * states what it `requires` of the state before the step, each read from a
 * slot (a record above the target holds a value; a union holds a variant
 * declaring the field; a tag written alone keeps the tag held), so a host
 * running the bundle from its slots alone gives the reference's outcome. A
 * write whose requirement no slot can read is refused when the bundle is
 * written, and decoding refuses requirements its env does not give.
 * `pnpm mutate packages/metakit/test/bundle-721-unwritable.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Transition } from '@doeixd/metakit'
import type { NoSupplied, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Language from '@doeixd/metakit/language'
import { liveRoots, replay } from './corpus/replay.js'

const profile = Language.safeIntK3
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const refusalsOf = <A>(effect: Effect.Effect<A, unknown>) =>
  run(Effect.flip(effect)).then(error =>
    error instanceof Artifact.BundleRefusedError ? error.refusals : [],
  )

const Phase = Schema.Union([
  Schema.TaggedStruct('Closed', {}),
  Schema.TaggedStruct('Editing', { draft: Schema.String }),
])
const Doc = Schema.Struct({ phase: Phase, inner: Schema.NullOr(Schema.Struct({ n: Schema.Int })) })
type Doc = typeof Doc.Type
const Input = Schema.Struct({ text: Schema.String })
type Env = Transition.TransitionEnv<Doc, typeof Input.Type, NoSupplied>
const env = { state: Doc, input: Input, supplied: Schema.Struct({}) }

/**
 * `phase.draft` reached through the accessor's untyped side, as a Proxy reads
 * any name: the typed accessor refuses a field of only some variants, and the
 * write it builds is the subject here.
 */
const draftOf = (phase: unknown): Path.StatePath<Env, string | null> =>
  (phase as { readonly draft: Path.StatePath<Env, string | null> }).draft

const Reopen = Transition.make({
  state: Doc,
  input: Input,
  apply: ({ state }) => [Transition.set(state.phase._tag, 'Editing')],
})
const BumpInner = Transition.make({
  state: Doc,
  input: Input,
  apply: ({ state }) => [Transition.set(state.inner.n, Num.add(state.inner.n, 1))],
})
const Draft = Transition.make({
  state: Doc,
  input: Input,
  apply: ({ state, input }) => [Transition.set(draftOf(state.phase), input.text)],
})

const docs: ReadonlyArray<Doc> = [
  { phase: { _tag: 'Closed' }, inner: null },
  { phase: { _tag: 'Editing', draft: 'x' }, inner: { n: 1 } },
]

describe('a write states what it requires of a slot (#721)', () => {
  it('requires a tag written alone to keep the tag held', async () => {
    const bundle = await run(Artifact.encodeTransitionBundle(Reopen, { profile }))
    expect(bundle.writes[0]?.requires).toEqual([
      { _tag: 'KeepsTag', slot: ['state', 'phase', '_tag'] },
    ])
    expect(bundle.slots).toEqual([
      {
        path: ['state', 'phase', '_tag'],
        kind: 'text',
        nullable: false,
        literals: ['Closed', 'Editing'],
      },
    ])
  })

  it('requires the record above the target to hold a value, read from a field that is never null in it', async () => {
    const bundle = await run(Artifact.encodeTransitionBundle(BumpInner, { profile }))
    expect(bundle.writes[0]?.requires).toEqual([{ _tag: 'Present', slot: ['state', 'inner', 'n'] }])
  })

  it('requires a union to hold a variant that declares the field written', async () => {
    const bundle = await run(Artifact.encodeTransitionBundle(Draft, { profile }))
    expect(bundle.writes[0]?.requires).toEqual([
      { _tag: 'Variant', slot: ['state', 'phase', '_tag'], allowed: ['Editing'] },
    ])
  })

  it('states nothing for a write no state makes unwritable', async () => {
    const Plain = Transition.make({
      state: Schema.Struct({ n: Schema.Int }),
      input: Input,
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const bundle = await run(Artifact.encodeTransitionBundle(Plain, { profile }))
    expect('requires' in bundle.writes[0]!).toBe(false)
  })

  it.each([
    ['KeepsTag', Reopen],
    ['Present', BumpInner],
    ['Variant', Draft],
  ] as const)(
    'runs a %s requirement from the slots to the reference’s outcome',
    async (_name, rule) => {
      const bundle = await run(Artifact.encodeTransitionBundle(rule, { profile }))
      const vectors = Conformance.bundleVectors(
        rule,
        bundle,
        docs.map(state => ({ state, input: { text: 'z' }, supplied: {} })),
      )
      expect(vectors.map(({ expected }) => expected)).toContainEqual({
        step: 'refused',
        reason: 'unwritable',
      })
      const roots = await run(liveRoots(bundle, env))
      for (const { slots, expected } of vectors) {
        const answer = replay(bundle, slots, (index, at) =>
          Result.merge(Expr.evalResult(roots.get(index)!, at)),
        )
        expect(answer).toEqual(expected)
      }
    },
  )
})

describe('what no slot can tell is refused (#721)', () => {
  it('refuses a write under a record that may be null with no field that is never null in it', async () => {
    const Loose = Schema.Struct({
      inner: Schema.NullOr(Schema.Struct({ n: Schema.NullOr(Schema.Int) })),
    })
    const Write = Transition.make({
      state: Loose,
      input: Input,
      apply: ({ state }) => [Transition.set(state.inner.n, 1)],
    })
    expect(await refusalsOf(Artifact.encodeTransitionBundle(Write, { profile }))).toEqual([
      {
        at: 'write:inner.n',
        reason: 'write',
        detail:
          '"inner" may hold no value, which refuses the step, and no field under it that a slot reads holds a value wherever it does',
      },
    ])
  })

  it('refuses a bundle whose requires are not the ones its env gives', async () => {
    const bundle = await run(Artifact.encodeTransitionBundle(Reopen, { profile }))
    const { requires: _dropped, ...write } = bundle.writes[0]!
    const tampered = { ...bundle, writes: [write] }
    const refusals = await refusalsOf(
      Artifact.decodeBundle(JSON.parse(JSON.stringify(tampered)), { env, profile }),
    )
    expect(refusals.map(({ at, reason }) => [at, reason])).toEqual([['write:phase._tag', 'write']])
  })
})
