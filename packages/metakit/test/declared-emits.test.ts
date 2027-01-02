/** Declared records use the destination Schema. Ordinary emits retain their logical reads. */
import { Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Sql from '@doeixd/metakit/sql'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { NullOr, Struct, TaggedStruct, UndefinedOr, optionalKey } = Schema

const Int = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
const nothing = Struct({})
const Loose = Struct({ a: optionalKey(Int), o: Schema.Option(Int) })

// One Schema for both: the prover follows a list handed on whole where its Schema is the very same.
const Items = Schema.Array(Loose)
const Rows = Struct({ rows: Items, n: Int })
const Listed = TaggedStruct('Listed', { rows: Items })
const list = Transition.contract({ state: Rows, input: nothing }).emits(Listed)
const listed = list.implement({
  apply: ({ state }) => [Transition.set(state.n, 1)],
  emits: ({ state }) => [Transition.emit('Listed', { rows: state.rows })],
})

const Maybe = Struct({ at: NullOr(Int), n: Int })
const Moved = TaggedStruct('Moved', { at: UndefinedOr(Int) })
const field = Transition.contract({ state: Maybe, input: nothing }).emits(Moved)
type Paths = Transition.TransitionPaths<
  typeof Maybe.Type,
  typeof nothing.Type,
  Transition.NoSupplied
>
const move = {
  apply: ({ state }: Paths) => [Transition.set(state.n, 1)],
  emits: ({ state }: Paths) => [Transition.emit('Moved', { at: state.at })],
}
const moved = field.implement(move)

describe('a declared record', () => {
  it('proves the record at its destination', async () => {
    expect((await Effect.runPromise(Prove.implements(list, listed)))._tag).toBe('True')
    expect((await Effect.runPromise(Prove.implements(field, moved)))._tag).toBe('True')
  })

  it('of a list whose records leave a key out or hold an Option is one its Schema takes (#985)', () => {
    const ran = Transition.step(
      listed,
      { rows: [{ o: Option.none() }, { a: 1, o: Option.some(2) }], n: 0 },
      {},
    )
    expect(Result.getOrThrow(ran).emitted.map(Schema.is(Listed))).toStrictEqual([true])
  })

  it('of a null under a field that may be undefined is one its Schema takes (#985)', () => {
    const ran = Transition.step(moved, { at: null, n: 0 }, {})
    expect(Result.getOrThrow(ran).emitted.map(Schema.is(Moved))).toStrictEqual([true])
  })
})

// Row 325. Only the destination changes. A bundle may refuse a declaration,
// but once encoded it must load and give the same record.
// The portable profile refuses the prover fixture's bounds before reading the emits.
const scalar = Struct({ at: NullOr(Schema.Int), n: Schema.Int })
const base = Transition.contract({ state: scalar, input: nothing })
const nullable = TaggedStruct('Moved', { at: NullOr(Schema.Int) })
const undef = TaggedStruct('Moved', { at: UndefinedOr(Schema.Int) })
const optional = TaggedStruct('Moved', { at: optionalKey(Schema.Int) })
const option = TaggedStruct('Moved', { at: Schema.Option(Schema.Int) })
const destinations = [
  ['undeclared', base.implement(move), nullable, { at: null }, { at: 2 }],
  ['nullable', base.emits(nullable).implement(move), nullable, { at: null }, { at: 2 }],
  ['undefined', base.emits(undef).implement(move), undef, { at: undefined }, { at: 2 }],
  ['optional', base.emits(optional).implement(move), optional, {}, { at: 2 }],
  [
    'Option',
    base.emits(option).implement(move),
    option,
    { at: Option.none() },
    { at: Option.some(2) },
  ],
] as const

it.each(['sqlite', 'postgres'] as const)(
  'declines a %s update that cannot check the declared result',
  dialect => {
    expect(Result.isSuccess(Sql.toUpdate('moves', base.implement(move), {}, { dialect }))).toBe(
      true,
    )
    const declared = base.emits(undef).implement(move)
    const answer = Sql.toUpdate('moves', declared, {}, { dialect })
    expect(Result.isFailure(answer)).toBe(true)
    if (Result.isFailure(answer)) expect(answer.failure.message).toContain('declared record Schema')
  },
)

type Step = Transition.Transition<
  typeof Maybe.Type,
  typeof nothing.Type,
  { readonly _tag: 'Moved' }
>
const inner = Path.from(Struct({ inner: scalar })).inner
const lift = (step: Step) => Transition.lift(inner, step)

for (const [name, step, schema, absent, present] of destinations) {
  describe(`Moved, ${name}`, () => {
    const direct: Step = step
    it('loads only records without a declared destination', async () => {
      const sent = await Effect.runPromise(
        Effect.result(Artifact.encodeLoadable(direct, { profile: Language.safeIntK3 })),
      )
      if (Result.isFailure(sent)) {
        expect(name).not.toBe('undeclared')
        expect(sent.failure).toMatchObject({
          _tag: 'BundleRefusedError',
          refusals: [{ at: expect.stringMatching(/emit/) }],
        })
        return
      }
      expect(name).toBe('undeclared')
      const copy = Result.getOrThrow(
        Interpreter.load(structuredClone(sent.success), Object.values(coreOps)),
      )
      for (const at of [null, 2]) {
        const state = { at, n: 0 }
        expect(Result.getOrThrow(Transition.step(copy, state, {}))).toStrictEqual(
          Result.getOrThrow(Transition.step(direct, state, {})),
        )
      }
    })

    for (const [at, fields] of [
      [null, absent],
      [2, present],
    ] as const) {
      const state = { at, n: 0 }
      const next = { at, n: 1 }
      const live = () => Result.getOrThrow(Transition.step(direct, state, {}))
      it(`agrees across readers for ${at}`, () => {
        const { emitted, state: after } = live()
        expect(emitted).toMatchObject([{ _tag: 'Moved' }])
        expect(after).toStrictEqual(next)
        const lifted = lift(direct)
        const compiled = Compile.transition(direct)
        const nested = Compile.transition(lifted)
        expect(Result.getOrThrow(Transition.step(lifted, { inner: state }, {}))).toStrictEqual({
          state: { inner: next },
          emitted,
        })
        for (const answer of [compiled(state, {}), nested({ inner: state }, {})]) {
          expect(answer.ok).toBe(true)
          if (answer.ok) expect(answer.emitted).toStrictEqual(emitted)
        }
      })
      it(`places ${at} in the destination (#985)`, () => {
        const { emitted } = live()
        expect(emitted).toStrictEqual([{ _tag: 'Moved', ...fields }])
        expect(emitted.map(Schema.is(schema))).toStrictEqual([true])
      })
    }
  })
}

const renamed = base.implement({
  apply: move.apply,
  emits: ({ state }) => [Transition.emit('Moved', { before: state.at })],
})

for (const [name, transform] of [
  ['direct', (step: Step) => step],
  ['lifted', lift],
] as const) {
  describe(`executable identity, ${name}`, () => {
    const hash = async (step: Step) =>
      (await Effect.runPromise(Artifact.transitionHashes(transform(step)))).executable
    const hashes = async () =>
      new Set(await Promise.all(destinations.map(([, step]) => hash(step))))
    it('distinguishes the same value emitted under a different field name', async () => {
      expect(await hashes()).not.toContain(await hash(renamed))
    })
    it('distinguishes every destination (#985)', async () => {
      expect((await hashes()).size).toBe(destinations.length)
    })
  })
}
