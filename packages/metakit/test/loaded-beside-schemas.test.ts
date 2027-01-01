/**
 * A definition written for a page, loaded and assembled beside Schemas (row
 * 298). Beside its own it is the transition it was made as: its hash is the
 * golden one and every reader answers the same. Beside others, a recorded part
 * the live Schema does not give check for check stays, and each reader that
 * works from the Schemas alone refuses by name.
 *
 * `pnpm mutate packages/metakit/test/loaded-beside-schemas.mutations.ts`.
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Expr, Num, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Node from '@doeixd/metakit/node'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { keepsOf } from '../src/loadedStages.js'
import { produced } from '../src/transitionRecorded.js'
import { portableCheck } from '../src/valueCheck.js'
import { goldenHashes } from './fixtures/golden-hashes.js'
import { goldenTransitions } from './fixtures/golden.js'
import { besideItsOwn, loadedFrom } from './support/loadedSteps.js'
import { smallValues } from './support/smallMachines.js'

/** What every reader of the small agreement answers of `transition`. */
const answersOf = async <S, I, E>(transition: Transition.Transition<S, I, E>) => {
  const state = Option.getOrThrow(transition.stateSchema)
  const input = Option.getOrThrow(transition.inputSchema)
  return {
    compiled: Compile.source(Compile.transition(transition)),
    written: await Effect.runPromise(
      Artifact.encodeLoadable(transition, { profile: Language.safeIntK3 }),
    ),
    abstract: Abstract.checkTransition(state, transition),
    proved: await Effect.runPromise(Prove.transition(state, transition, { timeoutMs: 20_000 })),
    sql: smallValues(input, 1)
      .filter(Schema.is(input))
      .map(each => Sql.toUpdate('t', transition, each, { dialect: 'sqlite' })),
  }
}

describe('a golden transition, loaded and assembled beside its own Schemas', () => {
  it.each(goldenTransitions.filter(([name]) => name !== 'taxed'))(
    '%s has its golden hash, and every reader answers as for it',
    async (name, ask) => {
      await ask(async transition => {
        const again = Option.getOrThrow(await besideItsOwn(transition))
        expect(again).not.toBe(transition)
        expect(await Effect.runPromise(Artifact.transitionHashes(again))).toEqual(
          goldenHashes[`transition ${name}`],
        )
        expect(await answersOf(again)).toEqual(await answersOf(transition))
      })
    },
    60_000,
  )

  it('but for the one that calls an operation, which no page is written', async () => {
    const left = goldenTransitions.filter(([name]) => name === 'taxed')
    expect(left).toHaveLength(1)
    for (const [, ask] of left)
      await ask(async transition => {
        const refused = await Effect.runPromise(
          Effect.flip(Artifact.encodeLoadable(transition, { profile: Language.safeIntK3 })),
        )
        expect(JSON.stringify(refused)).toContain('golden.tax')
      })
  })
})

const NoInput = Schema.Struct({})

describe('a read inside a case, of a definition loaded beside its own Schemas', () => {
  // Only one member holds `size`, so read from the whole union it may be missing.
  const Kind = Schema.Union([
    Schema.TaggedStruct('Sized', { size: Schema.Int }),
    Schema.TaggedStruct('Named', { name: Schema.String }),
  ])
  const State = Schema.Struct({ kind: Kind, size: Schema.Int })
  const hashStays = async <S, I, E>(step: Transition.Transition<S, I, E>) => {
    const again = Option.getOrThrow(await besideItsOwn(step))
    expect(await Effect.runPromise(Artifact.transitionHashes(again))).toEqual(
      await Effect.runPromise(Artifact.transitionHashes(step)),
    )
    expect(await answersOf(again)).toEqual(await answersOf(step))
  }

  it('the tag read inside each arm admits only that case', async () => {
    const step = Transition.make({
      state: Schema.Struct({ kind: Kind, label: Schema.String }),
      input: NoInput,
      apply: ({ state }) => [
        Transition.set(
          state.label,
          Expr.matchTagsExhaustive(state.kind, {
            Sized: value => value._tag,
            Named: value => value._tag,
          }),
        ),
      ],
    })
    const again = Option.getOrThrow(await besideItsOwn(step))
    const match = Path.nodeOf(again.writes[0]!.value)
    if (!Node.$is('Match')(match)) throw Error('expected a match')
    expect(match.cases).toHaveLength(2)
    for (const [tag, arm] of match.cases) {
      if (!Node.$is('Path')(arm)) throw Error('expected a tag read')
      const accepts = Schema.is(Schema.make(Option.getOrThrow(arm.ast)))
      expect(['Sized', 'Named'].filter(accepts)).toEqual([tag])
    }
  })

  it(
    'a case of the state has the hash it was made with',
    () =>
      hashStays(
        Transition.make({
          state: State,
          input: NoInput,
          apply: ({ state }) => [
            Transition.set(
              state.size,
              Expr.matchTagsExhaustive(state.kind, {
                Sized: ({ size }) => Num.add(size, 1),
                Named: () => 0,
              }),
            ),
          ],
        }),
      ),
    60_000,
  )

  it(
    'a case in a case of the input has the hash it was made with',
    () =>
      hashStays(
        Transition.make({
          state: State,
          input: Schema.Struct({ kind: Kind }),
          apply: ({ state, input }) => [
            Transition.set(
              state.size,
              Expr.matchTagsExhaustive(state.kind, {
                Sized: held =>
                  Expr.matchTagsExhaustive(input.kind, {
                    Sized: ({ size }) => Num.add(size, held.size),
                    Named: () => held.size,
                  }),
                Named: () => 0,
              }),
            ),
          ],
        }),
      ),
    60_000,
  )
})

const load = async <S, I, E, P>(transition: Transition.Transition<S, I, E, P>) =>
  Option.getOrThrow(await loadedFrom(transition))

type Recording = {
  readonly keeps: {
    readonly recorded: {
      readonly state: Option.Option<unknown>
      readonly input: Option.Option<unknown>
    }
  }
}
const recordedState = ({ keeps }: Recording) => Option.isSome(keeps.recorded.state)
const recordedInput = ({ keeps }: Recording) => Option.isSome(keeps.recorded.input)

describe('a recorded part is left out only where the live Schema gives the very same checks', () => {
  const Positive = Schema.Int.check(Schema.isGreaterThan(0))
  const lives: Readonly<Record<string, readonly [Schema.Codec<number>, boolean]>> = {
    'the same': [Schema.Int.check(Schema.isGreaterThan(0)), false],
    'a weaker one': [Schema.Int, true],
    'one of another bound': [Schema.Int.check(Schema.isGreaterThan(-5)), true],
    'a stronger one': [Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThan(9)), true],
    'the same and a filter of its own': [
      Schema.Int.check(
        Schema.isGreaterThan(0),
        Schema.makeFilter(n => n !== 5),
      ),
      true,
    ],
  }

  it.each(Object.entries(lives))('beside %s', async (_name, [live, stays]) => {
    const from = await load(
      Transition.make({
        // `tag` is read by no term, so a definition may be written whatever it is checked by.
        state: Schema.Struct({ x: Schema.Int, tag: Positive }),
        input: Schema.Struct({ x: Schema.Int, tag: Positive }),
        apply: ({ state, input }) => [Transition.set(state.x, input.x)],
      }),
    )
    const Live = Schema.Struct({ x: Schema.Int, tag: live })
    const again = Transition.assemble({
      ...from,
      stateSchema: Option.some(Live),
      inputSchema: Option.some(Live),
    })
    expect([recordedState(again), recordedInput(again)]).toEqual([stays, stays])
    // Either way both are asked.
    for (const tag of [-1, 0, 1, 5, 9])
      expect(
        Result.isSuccess(Transition.step(again, { x: 1, tag: 1 }, { x: 1, tag })),
        String(tag),
      ).toBe(tag > 0 && Schema.is(live)(tag))
  })

  it('and never where there is no live Schema', async () => {
    const from = await load(
      Transition.make({ state: Schema.Struct({ x: Positive }), input: NoInput, apply: () => [] }),
    )
    const again = Transition.assemble({ ...from })
    expect([recordedState(again), recordedInput(again)]).toEqual([true, true])
  })

  it('nor where a write must find a variant the live Schema does not ask for', async () => {
    const Doc = Schema.Struct({
      phase: Schema.Union([
        Schema.TaggedStruct('Open', { n: Schema.Int }),
        Schema.TaggedStruct('Shut', { n: Schema.Int }),
      ]),
    })
    const written = structuredClone(
      await Effect.runPromise(
        Artifact.encodeLoadable(
          Transition.make({
            state: Doc,
            input: NoInput,
            apply: ({ state }) => [Transition.set(state.phase._tag, 'Shut')],
          }),
          { profile: Language.safeIntK3 },
        ),
      ),
    )
    // The same definition, written by a build that asks nothing of the state.
    Reflect.deleteProperty(written.bundle.writes[0]!, 'requires')
    const free = Result.getOrThrow(Interpreter.load(written, []))
    const bound = Transition.assemble({ ...free, stateSchema: Option.some(Doc) })
    expect(recordedState(bound)).toBe(true)
  })

  it('nor where a write stores a null another way than the live Schema', async () => {
    const Doc = Schema.Struct({ x: Schema.optionalKey(Schema.NullOr(Schema.Int)) })
    const written = structuredClone(
      await Effect.runPromise(
        Artifact.encodeLoadable(
          Transition.make({
            state: Doc,
            input: NoInput,
            apply: ({ state }) => [Transition.set(state.x, null)],
          }),
          { profile: Language.safeIntK3 },
        ),
      ),
    )
    const beside = () =>
      Transition.assemble({
        ...Result.getOrThrow(Interpreter.load(structuredClone(written), [])),
        stateSchema: Option.some(Doc),
      })
    const after = (step: ReturnType<typeof beside>) =>
      Result.getOrThrow(Transition.step(step, { x: 1 }, {})).state
    expect([recordedState(beside()), after(beside())]).toEqual([false, { x: null }])
    // The same definition, written by a build that leaves the key out for a null.
    Object.assign(written.bundle.writes[0]!.absence, { write: 'omit' })
    expect([recordedState(beside()), after(beside())]).toEqual([true, {}])
  })
})

describe('a write under a tagged union stores a null as the variant held says', () => {
  // One Schema in both members, which a definition for a page takes for one form.
  const Kept = Schema.NullOr(Schema.Int)
  const Held = Schema.Union([
    Schema.TaggedStruct('A', { x: Kept }),
    Schema.TaggedStruct('B', { x: Schema.UndefinedOr(Schema.Int) }),
  ])
  const Both = Schema.Union([
    Schema.TaggedStruct('A', { x: Kept }),
    Schema.TaggedStruct('B', { x: Kept }),
  ])

  it('and a definition that stores it one way for each keeps saying so', async () => {
    const written = structuredClone(
      await Effect.runPromise(
        Artifact.encodeLoadable(
          Transition.make({
            state: Both,
            input: NoInput,
            apply: ({ state }) => [Transition.set(state.x, null)],
          }),
          { profile: Language.safeIntK3 },
        ),
      ),
    )
    // The same write, of a definition whose own check of the state is the live Schema's.
    const own = await Effect.runPromise(
      Artifact.encodeLoadable(Transition.make({ state: Held, input: NoInput, apply: () => [] }), {
        profile: Language.safeIntK3,
      }),
    )
    const loaded = Result.getOrThrow(Interpreter.load({ ...written, keeps: own.keeps }, []))
    const beside = Transition.assemble({
      ...loaded,
      // cast: a Schema of another state is what is asked about
      stateSchema: Option.some(Held as unknown as Schema.Codec<typeof Both.Type>),
    })
    expect(recordedState(beside)).toBe(true)
    const start = { _tag: 'B', x: 5 } as const
    const refused = (step: typeof loaded) =>
      Option.map(Result.getFailure(Transition.step(step, start, {})), ({ why }) => why._tag)
    expect([refused(loaded), refused(beside)]).toEqual([
      Option.some('Invalid'),
      Option.some('Invalid'),
    ])
  })
})

describe('a Redacted at a place whose Schema is Unknown', () => {
  const Any = Schema.Struct({ x: Schema.Unknown })
  const State = Schema.Struct({ n: Schema.Int })

  it('is refused by the definition a page loads, and taken beside the Schemas it was written from', async () => {
    const step = Transition.make({
      state: State,
      input: Any,
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const why = (of: Transition.Transition<typeof State.Type, typeof Any.Type>) =>
      Option.map(
        Result.getFailure(Transition.step(of, { n: 0 }, { x: Redacted.make('a secret') })),
        each => each.why._tag,
      )
    expect([
      why(step),
      why(await load(step)),
      why(Option.getOrThrow(await besideItsOwn(step))),
    ]).toEqual([Option.none(), Option.some('Unreadable'), Option.none()])
  })
})

describe('a step loaded from one Schema beside another asks both', () => {
  const Int = Schema.Struct({ x: Schema.Int })
  const cases = {
    'an input the live Schema takes and the loaded one does not': {
      live: Schema.Struct({ x: Schema.Number }),
      value: { x: 1.5 },
      taken: { live: true, loaded: false },
    },
    'an input the loaded Schema takes and the live one does not': {
      live: Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(0)) }),
      value: { x: 0 },
      taken: { live: false, loaded: true },
    },
  }

  it.each(Object.entries(cases))('%s is refused', async (_, { live, value, taken }) => {
    const step = Transition.assemble({
      ...(await load(
        Transition.make({
          state: Int,
          input: Int,
          apply: ({ state }) => [Transition.set(state.x, 1)],
        }),
      )),
      stateSchema: Option.some(live),
      inputSchema: Option.some(live),
    })
    const good = { x: 1 }
    // One Schema alone refuses the value, so the refusal is that one's.
    expect({ live: Schema.is(live)(value), loaded: Schema.is(Int)(value) }).toEqual(taken)
    const refusedAs = (state: { readonly x: number }, input: { readonly x: number }) =>
      Option.map(Result.getFailure(Transition.step(step, state, input)), each => each.why._tag)
    expect(refusedAs(good, value)).toEqual(Option.some('Input'))
    expect(refusedAs(value, good)).toEqual(Option.some('State'))
    expect(refusedAs(good, good)).toEqual(Option.none())
  })
})

describe('an input either Schema refuses is refused alike by every reader that runs the step', () => {
  const State = Schema.Struct({ x: Schema.Int })
  const Narrow = Schema.Struct({ v: Schema.Int })
  const Live = Schema.Struct({ v: Schema.Number.check(Schema.isGreaterThan(0)) })
  const start = { x: 0 }
  const beside = (from: Transition.Transition<typeof State.Type, typeof Narrow.Type>) =>
    Transition.assemble({
      ...from,
      stateSchema: Option.some(State),
      inputSchema: Option.some(Live),
    })
  const from = () =>
    load(
      Transition.make({
        state: State,
        input: Narrow,
        apply: ({ state, input }) => [Transition.set(state.x, input.v)],
      }),
    )

  /** What each reader answers of `v`: none where it takes the step, or its refusal's reason, with the text where it has one. */
  const refusals = (transition: ReturnType<typeof beside>, v: number) => {
    const machine = Machine.make({ state: State, transitions: { Go: transition } })
    const message = { _tag: 'Go', input: { v } } as const
    const told = (each: Result.Result<unknown, Transition.Refused>) =>
      Option.map(Result.getFailure(each), ({ why, message: text }) => ({ why, text }))
    const recorded = History.record(Result.getOrThrow(History.recording(machine, start)), message)
    return {
      step: told(Transition.step(transition, start, { v })),
      machine: told(Machine.dispatch(machine, start, message)),
      history: Effect.runSync(History.finish(Result.getOrThrow(recorded).recording)).entries.map(
        ({ outcome }) => outcome,
      ),
    }
  }
  const lowered = (transition: ReturnType<typeof beside>, v: number) => {
    const machine = Machine.make({ state: State, transitions: { Go: transition } })
    return [
      Compile.transition(transition)(start, { v }),
      Compile.machine(machine)(start, { _tag: 'Go', input: { v } }),
    ].map(outcome => (outcome.ok ? Option.none() : Option.some(outcome.why)))
  }

  const refused = {
    why: Transition.Why.Input(),
    text: 'the input is not a value of its Schema',
  }
  it.each([
    ['the live Schema alone', -1],
    ['the loaded one alone', 1.5],
    ['both', -0.5],
  ])('refused by %s', async (_, v) => {
    const transition = beside(await from())
    expect(refusals(transition, v)).toMatchObject({
      step: Option.some(refused),
      machine: Option.some(refused),
      history: [{ _tag: 'Refused', why: { _tag: 'Input' } }],
    })
    expect(lowered(transition, v)).toEqual([Option.some(refused.why), Option.some(refused.why)])
  })

  it('refused by neither', async () => {
    const transition = beside(await from())
    expect(refusals(transition, 1)).toMatchObject({
      step: Option.none(),
      machine: Option.none(),
      history: [{ _tag: 'Admitted' }],
    })
    expect(lowered(transition, 1)).toEqual([Option.none(), Option.none()])
  })

  it('and a loaded check that throws refuses the step, never escapes it', async () => {
    const loaded = await from()
    const accepts = {
      ...loaded.accepts,
      input: [
        Transition.Check.Tested({
          test: () => {
            throw new Error('a check threw')
          },
        }),
      ],
    }
    const transition = beside(
      produced<typeof State.Type, typeof Narrow.Type>({
        ...loaded,
        accepts,
        keeps: keepsOf(
          accepts,
          loaded.keeps.owners.map(({ at, check }) => ({
            at,
            check: Option.getOrThrow(portableCheck(check)),
          })),
        ),
      }),
    )
    const unreadable = {
      why: Transition.Why.Unreadable({
        stage: 'Input',
        at: [],
        kind: 'a value whose reading throws',
      }),
      text: 'the input holds a value whose reading throws at root, which no check can read as a value',
    }
    expect(refusals(transition, 1)).toMatchObject({
      step: Option.some(unreadable),
      machine: Option.some(unreadable),
      history: [{ _tag: 'Refused', why: { _tag: 'Unreadable', stage: 'Input' } }],
    })
    // The live Schema is asked first, so a value it refuses never reaches the check that throws.
    expect(refusals(transition, -1).step).toEqual(Option.some(refused))
    expect(() => Compile.transition(transition)).toThrow(/a check that has no plain form/)
  })
})

describe('a reader of the Schemas alone refuses what a loaded definition owes beyond them', () => {
  type Held = { readonly x?: unknown }
  const Narrow: Schema.Codec<Held> = Schema.Struct({ x: Schema.String })
  const Wide: Schema.Codec<Held> = Schema.Struct({ x: Schema.NullOr(Schema.String) })
  const clearing = (state: Schema.Codec<Held>) =>
    Transition.make({ state, input: NoInput, apply: $ => [Transition.set($.state.x, null)] })
  /** The write of a null by a definition whose `x` is text, beside a Schema that takes null too. */
  const bound = async () =>
    Transition.assemble({ ...(await load(clearing(Narrow))), stateSchema: Option.some(Wide) })
  const owed = /recorded state admission beyond its live state Schema/

  it('SQL and the abstract check, where the step refuses the null', async () => {
    const step = await bound()
    expect(Result.isFailure(Transition.step(step, { x: 'hi' }, {}))).toBe(true)
    const sql = Sql.toUpdate('t', step, {}, { dialect: 'sqlite' })
    expect(String(Option.getOrThrow(Result.getFailure(sql)).message)).toMatch(owed)
    const checked = Abstract.checkTransition(Wide, step)
    expect(Verdict.isTrue(checked)).toBe(false)
    expect(JSON.stringify(checked)).toMatch(owed)
    const proved = await Effect.runPromise(Prove.transition(Wide, step, { timeoutMs: 20_000 }))
    expect(JSON.stringify(proved)).toMatch(owed)
    // Of the same writes made from the live Schema both answer.
    expect(Result.isSuccess(Sql.toUpdate('t', clearing(Wide), {}, { dialect: 'sqlite' }))).toBe(
      true,
    )
    expect(Verdict.isTrue(Abstract.checkTransition(Wide, clearing(Wide)))).toBe(true)
  })
})
