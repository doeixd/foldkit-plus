/**
 * What a write stores for a `null` where its field belongs to some variants of
 * a union: the form the variants that have it declare, for the transition, for
 * the definition a page loads, and for that definition assembled beside its own
 * Schemas. Generated: each form of absence, in a field of every variant and of
 * one, with the tag written beside the field and without, and each two forms in
 * a field of two variants, which no definition states.
 *
 * What a bundle states is held to what it states for the same field of a
 * plain struct, where no variant has a say.
 *
 * `pnpm mutate packages/metakit/test/absence-by-variant.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Sql from '@doeixd/metakit/sql'
import { fields, rowIn, type Field, type Form } from './support/absenceFields.js'
import { besideItsOwn, loadedFrom } from './support/loadedSteps.js'

const profile = Language.safeIntK3

/** Each form of absence a slot may have, and the field that has none; a slot takes no `Option`, and no Schema whose kind it cannot say. */
const forms: ReadonlyArray<Field> = [
  { label: 'Int', schema: Schema.Int, admits: [], value: 1, takesItself: false, unprinted: false },
  ...fields.filter(({ admits, takesItself }) => !takesItself && !admits.includes('none')),
]

/** The same forms of a text of one word: two such fields that differ still read as one slot. */
const word = Schema.Literal('on')
const textForms: ReadonlyArray<Field> = [
  { label: 'a word', schema: word, admits: [], value: 'on', takesItself: false, unprinted: false },
  {
    label: 'NullOr',
    schema: Schema.NullOr(word),
    admits: ['null'],
    value: 'on',
    takesItself: false,
    unprinted: false,
  },
  {
    label: 'optionalKey',
    schema: Schema.optionalKey(word),
    admits: ['left out'],
    value: 'on',
    takesItself: false,
    unprinted: false,
  },
  {
    label: 'UndefinedOr',
    schema: Schema.UndefinedOr(word),
    admits: ['undefined'],
    value: 'on',
    takesItself: false,
    unprinted: false,
  },
]

type Variant = { readonly _tag: string; readonly x?: unknown; readonly y?: number }
const variant = (tag: string, field?: Field): Schema.Codec<Variant> =>
  field === undefined
    ? Schema.TaggedStruct(tag, { y: Schema.Int })
    : Schema.TaggedStruct(tag, { x: field.schema })

interface Shape {
  readonly label: string
  readonly held: Readonly<Record<string, Field | undefined>>
}

const shapes: ReadonlyArray<Shape> = forms.flatMap(field => [
  { label: `${field.label} of every variant`, held: { A: field, B: field } },
  { label: `${field.label} of one variant`, held: { A: field, C: undefined } },
  { label: `${field.label} of two variants of three`, held: { A: field, B: field, C: undefined } },
])

/** Two variants whose field is one kind of value and holds none in forms that differ. */
const differing: ReadonlyArray<Shape> = textForms.flatMap((field, at) =>
  textForms.slice(at + 1).map(other => ({
    label: `${field.label} of one variant, ${other.label} of another`,
    held: { A: field, B: other, C: undefined },
  })),
)

const Input = Schema.Struct({ v: Schema.NullOr(Schema.Int) })

const stateOf = ({ held }: Shape) => {
  const [first, ...rest] = Object.entries(held).map(([tag, field]) => variant(tag, field))
  return Schema.Struct({ u: Schema.Union([first!, ...rest]) })
}

const writes = {
  'the field alone': (shape: Shape) =>
    Transition.make({
      state: stateOf(shape),
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.u.x, input.v)],
    }),
  'the tag beside it': (shape: Shape) =>
    Transition.make({
      state: stateOf(shape),
      input: Input,
      apply: ({ state, input }) => [
        Transition.set(state.u._tag, 'A'),
        Transition.set(state.u.x, input.v),
      ],
    }),
}

const cases = Object.entries(writes).flatMap(([way, make]) =>
  shapes.map(shape => ({ name: `${shape.label}, ${way}`, shape, make })),
)

/** Each state of `shape`: every variant, holding a value and each absence its field admits. */
const statesOf = ({ held }: Shape): ReadonlyArray<{ readonly u: Variant }> =>
  Object.entries(held).flatMap(([_tag, field]): ReadonlyArray<{ readonly u: Variant }> => {
    if (field === undefined) return [{ u: { _tag, y: 1 } }]
    const absent = field.admits.map((form: Form) => ({
      u: form === 'left out' ? { _tag } : { _tag, x: rowIn[form].a },
    }))
    return [{ u: { _tag, x: field.value } }, ...absent]
  })

/** What a step from each state of `shape` gives, of a null and of a value. */
const stepsOf = (
  shape: Shape,
  transition: Transition.Transition<{ readonly u: Variant }, typeof Input.Type>,
) =>
  statesOf(shape).flatMap(state =>
    [null, 2].map(v =>
      Result.match(Transition.step(transition, state, { v }), {
        onFailure: refused => ({ state, v, refused: refused.why }),
        onSuccess: after => ({ state, v, after: after.state }),
      }),
    ),
  )

const encoded = <S, I, E, P>(transition: Transition.Transition<S, I, E, P>) =>
  Effect.runPromise(Artifact.encodeLoadable(transition, { profile }))

/** What a bundle states of a null written to `field` in a plain struct. */
const plainly = async (field: Field) => {
  const state: Schema.Codec<{ readonly x?: unknown }> = Schema.Struct({ x: field.schema })
  const { bundle } = await encoded(
    Transition.make({
      state,
      input: Input,
      apply: $ => [Transition.set($.state.x, $.input.v)],
    }),
  )
  return bundle.writes[0]!.absence
}

describe('a null written where the variant says how it is held', () => {
  it.each(cases)('$name: loaded, and assembled beside its own Schemas', async ({ shape, make }) => {
    const transition = make(shape)
    const steps = stepsOf(shape, transition)
    // The table says something only where some null is stored and some write is refused or kept.
    expect(steps.some(each => 'after' in each)).toBe(true)

    const loaded = Option.getOrThrow(await loadedFrom(transition))
    expect(stepsOf(shape, loaded)).toStrictEqual(steps)

    const again = Option.getOrThrow(await besideItsOwn(transition))
    expect(stepsOf(shape, again)).toStrictEqual(steps)
    expect(await Effect.runPromise(Artifact.transitionHashes(again))).toEqual(
      await Effect.runPromise(Artifact.transitionHashes(transition)),
    )
    expect(await encoded(again)).toEqual(await encoded(transition))
    const state = Option.getOrThrow(transition.stateSchema)
    expect(Abstract.checkTransition(state, again)).toEqual(
      Abstract.checkTransition(state, transition),
    )
    for (const v of [null, 2])
      expect(Sql.toUpdate('t', again, { v })).toEqual(Sql.toUpdate('t', transition, { v }))
  })

  it.each(cases)('$name: a bundle states what a plain struct does', async ({ shape, make }) => {
    const { bundle } = await encoded(make(shape))
    expect(bundle.writes.at(-1)!.absence).toEqual(await plainly(shape.held['A']!))
  })

  it.each(forms)('$label, in a record only one variant holds it in', async field => {
    type Inner = { readonly x?: unknown; readonly y?: number }
    const holding: Schema.Codec<Inner> = Schema.Struct({ x: field.schema })
    const lacking: Schema.Codec<Inner> = Schema.Struct({ y: Schema.Int })
    const transition = Transition.make({
      state: Schema.Struct({
        u: Schema.Union([
          Schema.TaggedStruct('A', { r: holding }),
          Schema.TaggedStruct('B', { r: lacking }),
        ]),
      }),
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.u.r.x, input.v)],
    })
    const again = Option.getOrThrow(await besideItsOwn(transition))
    expect(await Effect.runPromise(Artifact.transitionHashes(again))).toEqual(
      await Effect.runPromise(Artifact.transitionHashes(transition)),
    )
    for (const u of [
      { _tag: 'A', r: { x: field.value } },
      { _tag: 'B', r: { y: 1 } },
    ] as const)
      expect(Transition.step(again, { u }, { v: null })).toStrictEqual(
        Transition.step(transition, { u }, { v: null }),
      )
  })

  it.each(differing)('$label: no bundle states it, and the refusal says so', async shape => {
    const transition = Transition.make({
      state: stateOf(shape),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.u.x, 'on')],
    })
    const refused = await Effect.runPromise(
      Effect.flip(Artifact.encodeLoadable(transition, { profile })),
    )
    expect(refused).toMatchObject({
      refusals: [{ at: 'write:u.x', detail: expect.stringContaining('declare the field alike') }],
    })
  })
})

describe('a definition written before its variants had a say', () => {
  // What every build before wrote for a field of one variant: the form a reader gives another variant.
  const byReader = { write: 'null', forms: ['null'] }
  const stale = async (shape: Shape) => {
    const transition = writes['the field alone'](shape)
    const written = structuredClone(await encoded(transition))
    Object.assign(written.bundle.writes[0]!.absence, byReader)
    return { transition, written }
  }
  const ofOne = (field: Field): Shape => ({
    label: field.label,
    held: { A: field, C: undefined },
  })
  const wrong = forms.filter(({ admits }) => !(admits.length === 1 && admits[0] === 'null'))

  it.each(wrong)('$label: received, it is refused by name', async field => {
    const { written } = await stale(ofOne(field))
    const options = {
      env: { state: stateOf(ofOne(field)), input: Input, supplied: Schema.Struct({}) },
      profile,
    }
    for (const decoded of [
      Effect.asVoid(Artifact.decodeLoadable(written.bundle, options)),
      Effect.asVoid(Artifact.decodeBundle(written.bundle, options)),
    ])
      expect(JSON.stringify(await Effect.runPromise(Effect.flip(decoded)))).toContain(
        'the bundle states a null that stores null',
      )
  })

  it.each(wrong)(
    '$label: beside its Schemas, no reader takes it for the transition',
    async field => {
      const { transition, written } = await stale(ofOne(field))
      const beside = Transition.assemble({
        ...Result.getOrThrow(Interpreter.load(written, Object.values(coreOps))),
        stateSchema: transition.stateSchema,
        inputSchema: transition.inputSchema,
        suppliedSchema: transition.suppliedSchema,
      })
      expect(
        Option.getOrThrow(Result.getFailure(Sql.toUpdate('t', beside, { v: 2 }))),
      ).toMatchObject({ message: expect.stringContaining('beyond its live state Schema') })
    },
  )
})
