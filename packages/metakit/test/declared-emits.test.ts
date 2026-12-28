/**
 * A record a contract declares and a step emits, of a value the state holds. The step should emit one
 * the declared Schema takes (#985); while it does not, `Prove.implements` says so, or that it cannot tell.
 *
 * The casts: the type of an emit refuses a value read where its Schema holds an `Option`, a key left
 * out or an `undefined`. They go when the step emits what the Schema stores.
 */
import { Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'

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
  emits: ({ state }) => [Transition.emit('Listed', { rows: state.rows as never })],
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
  emits: ({ state }: Paths) => [Transition.emit('Moved', { at: state.at as never })],
}
const moved = field.implement(move)

describe('a declared record', () => {
  it('is not proved where the step emits one its Schema refuses, until it emits what the Schema holds', async () => {
    expect((await Effect.runPromise(Prove.implements(list, listed)))._tag).toBe('Unknown')
    expect((await Effect.runPromise(Prove.implements(field, moved)))._tag).toBe('False')
  })

  it.fails('of a list whose records leave a key out or hold an Option is one its Schema takes (#985)', () => {
    const ran = Transition.step(
      listed,
      { rows: [{ o: Option.none() }, { a: 1, o: Option.some(2) }], n: 0 },
      {},
    )
    expect(Result.getOrThrow(ran).emitted.map(Schema.is(Listed))).toStrictEqual([true])
  })

  it.fails('of a null under a field that may be undefined is one its Schema takes (#985)', () => {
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
    const lifted = lift(direct)
    const compiled = Compile.transition(direct)
    const nested = Compile.transition(lifted)
    const loaded: Step[] = []
    beforeAll(async () => {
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
      loaded.push(
        Result.getOrThrow(Interpreter.load(structuredClone(sent.success), Object.values(coreOps))),
      )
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
        for (const copy of loaded) {
          expect(Result.getOrThrow(Transition.step(copy, state, {}))).toStrictEqual({
            state: next,
            emitted,
          })
        }
        expect(Result.getOrThrow(Transition.step(lifted, { inner: state }, {}))).toStrictEqual({
          state: { inner: next },
          emitted,
        })
        for (const answer of [compiled(state, {}), nested({ inner: state }, {})]) {
          expect(answer.ok).toBe(true)
          if (answer.ok) expect(answer.emitted).toStrictEqual(emitted)
        }
      })
      // Only the placement assertion is pending. A refusal or a reader disagreement still fails above.
      const pending =
        name === 'Option' || (at === null && (name === 'undefined' || name === 'optional'))
      it(`places ${at} in the destination (#985)`, { fails: pending }, () => {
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
    const hashes = new Set<string>()
    beforeAll(async () => {
      for (const [, step] of destinations) hashes.add(await hash(step))
    })
    it('distinguishes the same value emitted under a different field name', async () => {
      expect(hashes).not.toContain(await hash(renamed))
    })
    it.fails('distinguishes every destination (#985)', () => {
      expect(hashes.size).toBe(destinations.length)
    })
  })
}
