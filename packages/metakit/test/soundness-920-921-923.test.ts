/**
 * Rule 42 soundness regressions for #920 (P7), #921 (P5), and #923 (H4):
 * - #920: `Transition.assemble` drops stale `holds` / `optionHold` when rebinding under a new Schema.
 * - #921: `Transition.assemble` refuses parts with no admission check; `Interpreter.load` refuses empty `keeps`.
 * - #923: `Interpreter.load` (and `Machine.dispatch` over a loaded arm) reads `input` and `supplied` once,
 *   agreeing with `Transition.step` and `Compile.transition` on proxies, getters, and unreadable inputs.
 *
 * `pnpm mutate packages/metakit/test/soundness-920-921-923.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Expr, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { Segment } from '../src/storedPath.js'
import { unchecked } from './support/unchecked.js'
import { Why } from '../src/transitionStep.js'
import { HoldPlan } from '../src/writeHolds.js'

const profile = Language.safeIntK3
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

/** Build a proxy whose `key` increments on every `get` and every `getOwnPropertyDescriptor` read. */
const incrementingProxy = (key: string) => {
  let getCalls = 0
  let descCalls = 0
  let value = 0
  const proxy = new Proxy(
    { [key]: 1 },
    {
      get(target, prop, receiver) {
        if (prop === key) {
          getCalls++
          value++
          return value
        }
        return Reflect.get(target, prop, receiver)
      },
      getOwnPropertyDescriptor(target, prop) {
        if (prop === key) {
          descCalls++
          value++
          return { value, writable: true, enumerable: true, configurable: true }
        }
        return Reflect.getOwnPropertyDescriptor(target, prop)
      },
    },
  )
  return {
    proxy,
    getCalls: () => getCalls,
    descCalls: () => descCalls,
    totalReads: () => getCalls + descCalls,
  }
}

/** Build a proxy that only intercepts `get` (leaving own data descriptor intact, as Appendix A3 does). */
const getOnlyProxy = (key: string) => {
  let getCalls = 0
  const proxy = new Proxy(
    { [key]: 1 },
    {
      get(target, prop, receiver) {
        if (prop === key) {
          getCalls++
          return getCalls
        }
        return Reflect.get(target, prop, receiver)
      },
    },
  )
  return { proxy, getCalls: () => getCalls }
}

const getterObject = (key: string) => {
  let calls = 0
  const obj = Object.defineProperty({}, key, {
    enumerable: true,
    get() {
      calls++
      return 1
    },
  })
  return { obj, calls: () => calls }
}

const whySummary = (result: Result.Result<{ readonly state: unknown }, { readonly why: Why }>) =>
  Result.match(result, {
    onSuccess: ({ state }) => ({ ok: true as const, state }),
    onFailure: ({ why }) => ({ ok: false as const, why }),
  })

const compiledSummary = (
  outcome: Compile.Outcome<unknown, unknown>,
): { readonly ok: true; readonly state: unknown } | { readonly ok: false; readonly why: unknown } =>
  outcome.ok ? { ok: true, state: outcome.state } : { ok: false, why: outcome.why }

describe('#920 (P7): Transition.assemble drops stale write hold plans under a new Schema', () => {
  const NullInput = Schema.Struct({ a: Schema.NullOr(Schema.Int) })
  const OptState = Schema.Struct({ a: Schema.Option(Schema.Int) })
  const NullState = Schema.Struct({ a: Schema.NullOr(Schema.Int) })

  it('reassembling an Option(Int) write under NullOr(Int) strips stale optionHold and stores null', () => {
    const optTransition = Transition.make({
      state: OptState,
      input: NullInput,
      apply: ({ state, input }) => [Transition.set(state.a, input.a)],
    })
    expect(optTransition.writes[0]!.optionHold).toBeDefined()

    const freshNull = Transition.make({
      state: NullState,
      input: NullInput,
      apply: ({ state, input }) => [Transition.set(state.a, input.a)],
    })
    const reassembled = Transition.assemble({
      ...optTransition,
      stateSchema: Option.some(NullState as unknown as Schema.Codec<typeof OptState.Type>),
    })

    expect(reassembled.writes[0]!.optionHold).toBeUndefined()
    expect(reassembled.writes[0]!.holds).toBeUndefined()

    const freshOut = Transition.step(freshNull, { a: 1 }, { a: null })
    const reassembledOut = Transition.step(
      reassembled as unknown as typeof freshNull,
      { a: 1 },
      { a: null },
    )
    expect(reassembledOut).toEqual(freshOut)
    expect(Result.getOrThrow(reassembledOut).state).toEqual({ a: null })
  })

  it('reassembling a Set write under a nullable Array replaces the Set plan with the destination Array plan', () => {
    const SetState = Schema.Struct({ tags: Sets.of(Schema.String) })
    const ArrState = Schema.Struct({
      tags: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.String))),
    })
    const setTransition = Transition.make({
      state: SetState,
      input: ArrState,
      apply: ({ state, input }) => [
        Transition.set(state.tags, Expr.fromNode(Path.nodeOf(input.tags))),
      ],
    })
    const source = setTransition.writes[0]!
    expect(source.holds).toBeDefined()

    const fresh = Transition.make({
      state: ArrState,
      input: ArrState,
      apply: ({ state, input }) => [Transition.set(state.tags, input.tags)],
    })
    const reassembled = Transition.assemble({
      ...fresh,
      writes: [{ ...source, value: Expr.fromNode(Path.nodeOf(source.value)) }],
    })
    expect(reassembled.writes[0]!.holds).toBeUndefined()
    expect(reassembled.writes[0]!.optionHold?.held).toEqual(
      HoldPlan.Array({ elements: [], rest: Option.none() }),
    )

    for (const tags of [['z', 'a', 'z'], ['x', null, 'x'], [], null]) {
      const before = { tags: ['old'] }
      const stepped = Result.getOrThrow(Transition.step(reassembled, before, { tags }))
      if (tags !== null) expect(Array.isArray(stepped.state.tags)).toBe(true)
      expect(stepped.state).toEqual({ tags })
      expect(stepped.state).toEqual(
        Result.getOrThrow(Transition.step(fresh, before, { tags })).state,
      )
    }
  })

  it('switching between holds and optionHold on reassembly drops the old field in both directions', () => {
    const SetState = Schema.Struct({ tags: Sets.of(Schema.String) })
    const OptArrState = Schema.Struct({ tags: Schema.Option(Schema.Array(Schema.String)) })
    const NullableTags = Schema.Struct({ tags: Schema.NullOr(Schema.Array(Schema.String)) })

    const setTransition = Transition.make({
      state: SetState,
      input: NullableTags,
      apply: ({ state, input }) => [Transition.set(state.tags, input.tags as never)],
    })
    expect(setTransition.writes[0]!.holds).toBeDefined()
    expect(setTransition.writes[0]!.optionHold).toBeUndefined()

    // holds -> optionHold
    const toOpt = Transition.assemble({
      ...setTransition,
      stateSchema: Option.some(OptArrState as unknown as Schema.Codec<typeof SetState.Type>),
    })
    expect(toOpt.writes[0]!.holds).toBeUndefined()
    expect(toOpt.writes[0]!.optionHold).toBeDefined()

    const optStepped = Result.getOrThrow(
      Transition.step(
        toOpt as unknown as Transition.Transition<
          typeof OptArrState.Type,
          typeof NullableTags.Type
        >,
        { tags: Option.some(['a']) },
        { tags: null },
      ),
    )
    expect(optStepped.state.tags).toEqual(Option.none())

    // optionHold -> holds
    const backToSet = Transition.assemble({
      ...toOpt,
      stateSchema: Option.some(SetState as unknown as Schema.Codec<typeof SetState.Type>),
    })
    expect(backToSet.writes[0]!.optionHold).toBeUndefined()
    expect(backToSet.writes[0]!.holds).toBeDefined()

    const setStepped = Result.getOrThrow(
      Transition.step(
        backToSet as unknown as Transition.Transition<
          typeof SetState.Type,
          typeof NullableTags.Type
        >,
        { tags: new Set<string>() },
        { tags: ['b'] },
      ),
    )
    expect(setStepped.state.tags).toBeInstanceOf(Set)
    expect([...setStepped.state.tags]).toEqual(['b'])
  })
})

describe('#921 (P5): admission required by Transition.assemble and Interpreter.load', () => {
  const IntState = Schema.Struct({ a: Schema.Int })
  const EmptyInput = Schema.Struct({})

  it('Transition.assemble refuses parts with no stateSchema and no carried owners', () => {
    expect(() =>
      Transition.assemble({
        stateSchema: Option.none(),
        inputSchema: Option.none(),
        suppliedSchema: Option.none(),
        carried: [],
        when: Expr.lit(true),
        writes: [],
        emits: [],
        ensures: Option.none(),
      }),
    ).toThrow(/state Schema|carried owner/i)
  })

  it('Transition.assemble still permits carried-only transitions and checks the carried place', () => {
    const Child = Schema.Struct({ a: Schema.Int })
    const assembled = Transition.assemble<{ readonly sub: { readonly a: number } }, {}>({
      stateSchema: Option.none(),
      inputSchema: Option.some(EmptyInput),
      suppliedSchema: Option.none(),
      carried: [{ at: ['sub'], schema: Child }],
      when: Expr.lit(true),
      writes: [],
      emits: [],
      ensures: Option.none(),
    })
    expect(Option.isSome(assembled.keeps.written)).toBe(true)
    const bad = Transition.step(assembled, { sub: { a: 0.5 } }, {})
    expect(whySummary(bad)).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'sub' }), Segment.Field({ name: 'a' })] }),
    })
  })

  it('Interpreter.load refuses a Loadable with empty keeps by name', async () => {
    const Keep = Transition.make({
      state: IntState,
      input: EmptyInput,
      apply: ({ state }) => [Transition.set(state.a, state.a)],
    })
    const written = await run(Artifact.encodeLoadable(Keep, { profile }))
    const loaded = Interpreter.load({ ...written, keeps: [] }, [])
    expect(Result.isFailure(loaded)).toBe(true)
    if (Result.isFailure(loaded)) {
      expect(loaded.failure._tag).toBe('MissingAdmission')
      expect(loaded.failure.message).toMatch(/keeps|state check|admit/i)
    }
  })

  it('Artifact.encodeLoadable refuses a transition whose keeps.owners is empty', async () => {
    const Keep = Transition.make({
      state: IntState,
      input: EmptyInput,
      apply: ({ state }) => [Transition.set(state.a, state.a)],
    })
    const err = await run(Effect.flip(Artifact.encodeLoadable(unchecked(Keep), { profile })))
    expect(err).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [{ at: 'state', reason: 'accepts' }],
    })
  })
})

describe('#923 (H4): Interpreter.load reads input and supplied once, matching reference and compiled', () => {
  const State = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const Input = Schema.Struct({ v: Schema.Int })
  const CopyInput = Transition.make({
    state: State,
    input: Input,
    apply: ({ state, input }) => [
      Transition.set(state.a, input.v),
      Transition.set(state.b, input.v),
    ],
  })
  const CopySupplied = Transition.make({
    state: State,
    input: Schema.Struct({}),
    supplied: { s: Schema.Int },
    apply: ({ state, supplied }) => [
      Transition.set(state.a, supplied.s),
      Transition.set(state.b, supplied.s),
    ],
  })

  const loadBoth = async <S extends Schema.Top, I extends Schema.Top, Sup extends Schema.Top>(
    transition: Transition.Transition<S['Type'], I['Type'], never, Sup['Type']>,
    env: { readonly state: S; readonly input: I; readonly supplied: Sup },
  ) => {
    const written = structuredClone(await run(Artifact.encodeLoadable(transition, { profile })))
    const received = await run(
      Artifact.decodeLoadable(JSON.parse(JSON.stringify(written.bundle)), { env, profile }),
    )
    return {
      written: Result.getOrThrow(Interpreter.load(written, [])),
      received: Result.getOrThrow(Interpreter.load(received, [])),
    }
  }

  it('reads a proxy input at most once and commits { a: 1, b: 1 } across reference, compiled, and loaded', async () => {
    const compiled = Compile.transition(CopyInput)
    const { written, received } = await loadBoth(CopyInput, {
      state: State,
      input: Input,
      supplied: Schema.Struct({}),
    })
    const start = { a: 0, b: 0 }

    // 1. Proxy intercepting both getOwnPropertyDescriptor and get
    for (const runStep of [
      (input: typeof Input.Type) => whySummary(Transition.step(CopyInput, start, input)),
      (input: typeof Input.Type) => compiledSummary(compiled(start, input)),
      (input: typeof Input.Type) => whySummary(Transition.step(written, start, input)),
      (input: typeof Input.Type) => whySummary(Transition.step(received, start, input)),
    ]) {
      const p = incrementingProxy('v')
      const out = runStep(p.proxy as typeof Input.Type)
      expect(out).toEqual({ ok: true, state: { a: 1, b: 1 } })
      expect(p.descCalls()).toBe(1)
      expect(p.getCalls()).toBe(0)
    }

    // 2. Proxy intercepting only get (exact Appendix A3 shape)
    for (const runStep of [
      (input: typeof Input.Type) => whySummary(Transition.step(CopyInput, start, input)),
      (input: typeof Input.Type) => compiledSummary(compiled(start, input)),
      (input: typeof Input.Type) => whySummary(Transition.step(written, start, input)),
      (input: typeof Input.Type) => whySummary(Transition.step(received, start, input)),
    ]) {
      const p = getOnlyProxy('v')
      const out = runStep(p.proxy as typeof Input.Type)
      expect(out).toEqual({ ok: true, state: { a: 1, b: 1 } })
      expect(p.getCalls()).toBe(0)
    }
  })

  it('refuses a getter on input as Input without invoking it across reference, compiled, and loaded', async () => {
    const compiled = Compile.transition(CopyInput)
    const { written, received } = await loadBoth(CopyInput, {
      state: State,
      input: Input,
      supplied: Schema.Struct({}),
    })
    const start = { a: 0, b: 0 }

    for (const [name, runStep] of [
      [
        'reference',
        (input: unknown) => whySummary(Transition.step(CopyInput, start, input as never)),
      ],
      ['compiled', (input: unknown) => compiledSummary(compiled(start, input as never))],
      [
        'loaded written',
        (input: unknown) => whySummary(Transition.step(written, start, input as never)),
      ],
      [
        'loaded received',
        (input: unknown) => whySummary(Transition.step(received, start, input as never)),
      ],
    ] as const) {
      const g = getterObject('v')
      const out = runStep(g.obj)
      expect(out.ok, name).toBe(false)
      if (!out.ok) {
        expect((out.why as { readonly _tag: string })._tag, name).toBe('Input')
      }
      expect(g.calls(), name).toBe(0)
    }
  })

  it('refuses unreadable and non-decoded inputs identically across reference, compiled, and loaded', async () => {
    const compiled = Compile.transition(CopyInput)
    const { written, received } = await loadBoth(CopyInput, {
      state: State,
      input: Input,
      supplied: Schema.Struct({}),
    })
    const start = { a: 0, b: 0 }

    // Function inside input -> Unreadable at Field('v')
    const fnInput = { v: () => 1 }
    const refFn = whySummary(Transition.step(CopyInput, start, fnInput as never))
    expect(refFn).toEqual({
      ok: false,
      why: Why.Unreadable({
        stage: 'Input',
        at: [Segment.Field({ name: 'v' })],
        kind: 'a function',
      }),
    })
    expect(whySummary(Transition.step(written, start, fnInput as never))).toEqual(refFn)
    expect(whySummary(Transition.step(received, start, fnInput as never))).toEqual(refFn)
    expect(compiledSummary(compiled(start, fnInput as never))).toEqual({
      ok: false,
      why: {
        _tag: 'Unreadable',
        stage: 'Input',
        at: [{ _tag: 'Field', name: 'v' }],
        kind: 'a function',
      },
    })

    // Non-plain object for empty Struct({}) input (e.g. 123) -> Input
    const { written: supWritten } = await loadBoth(CopySupplied, {
      state: State,
      input: Schema.Struct({}),
      supplied: Schema.Struct({ s: Schema.Int }),
    })
    const refBadEmpty = whySummary(Transition.step(CopySupplied, start, 123 as never, { s: 1 }))
    expect(refBadEmpty).toEqual({ ok: false, why: Why.Input() })
    expect(whySummary(Transition.step(supWritten, start, 123 as never, { s: 1 }))).toEqual(
      refBadEmpty,
    )
  })

  it('reads a proxy supplied value once and refuses a supplied getter without calling it', async () => {
    const compiled = Compile.transition(CopySupplied)
    const { written, received } = await loadBoth(CopySupplied, {
      state: State,
      input: Schema.Struct({}),
      supplied: Schema.Struct({ s: Schema.Int }),
    })
    const start = { a: 0, b: 0 }

    for (const runStep of [
      (sup: { readonly s: number }) => whySummary(Transition.step(CopySupplied, start, {}, sup)),
      (sup: { readonly s: number }) => compiledSummary(compiled(start, {}, sup)),
      (sup: { readonly s: number }) => whySummary(Transition.step(written, start, {}, sup)),
      (sup: { readonly s: number }) => whySummary(Transition.step(received, start, {}, sup)),
    ]) {
      const p = incrementingProxy('s')
      const out = runStep(p.proxy as { readonly s: number })
      expect(out).toEqual({ ok: true, state: { a: 1, b: 1 } })
      expect(p.descCalls()).toBe(1)
      expect(p.getCalls()).toBe(0)
    }

    for (const [name, runStep] of [
      [
        'reference',
        (sup: unknown) => whySummary(Transition.step(CopySupplied, start, {}, sup as never)),
      ],
      ['compiled', (sup: unknown) => compiledSummary(compiled(start, {}, sup as never))],
      [
        'loaded written',
        (sup: unknown) => whySummary(Transition.step(written, start, {}, sup as never)),
      ],
      [
        'loaded received',
        (sup: unknown) => whySummary(Transition.step(received, start, {}, sup as never)),
      ],
    ] as const) {
      const g = getterObject('s')
      const out = runStep(g.obj)
      expect(out.ok, name).toBe(false)
      if (!out.ok) {
        expect((out.why as { readonly _tag: string })._tag, name).toBe('Supplied')
      }
      expect(g.calls(), name).toBe(0)
    }
  })

  it('Machine.dispatch over a loaded arm preserves read-once and admission on input and supplied', async () => {
    const { written: loadedInput } = await loadBoth(CopyInput, {
      state: State,
      input: Input,
      supplied: Schema.Struct({}),
    })
    const { written: loadedSupplied } = await loadBoth(CopySupplied, {
      state: State,
      input: Schema.Struct({}),
      supplied: Schema.Struct({ s: Schema.Int }),
    })
    const refMachine = Machine.make({
      state: State,
      transitions: { CopyInput, CopySupplied },
    })
    const loadedMachine = Machine.make({
      state: State,
      transitions: { CopyInput: loadedInput, CopySupplied: loadedSupplied },
    })
    const start = { a: 0, b: 0 }

    // Proxy input via Machine.dispatch
    const pInRef = incrementingProxy('v')
    const pInLoaded = incrementingProxy('v')
    expect(
      whySummary(
        Machine.dispatch(refMachine, start, {
          _tag: 'CopyInput',
          input: pInRef.proxy as typeof Input.Type,
        }),
      ),
    ).toEqual({ ok: true, state: { a: 1, b: 1 } })
    expect(
      whySummary(
        Machine.dispatch(loadedMachine, start, {
          _tag: 'CopyInput',
          input: pInLoaded.proxy as typeof Input.Type,
        }),
      ),
    ).toEqual({ ok: true, state: { a: 1, b: 1 } })
    expect(pInLoaded.descCalls()).toBe(1)
    expect(pInLoaded.getCalls()).toBe(0)

    // Getter input via Machine.dispatch
    const gIn = getterObject('v')
    expect(
      whySummary(
        Machine.dispatch(loadedMachine, start, {
          _tag: 'CopyInput',
          input: gIn.obj as never,
        }),
      ),
    ).toEqual({ ok: false, why: Why.Input() })
    expect(gIn.calls()).toBe(0)

    // Invalid input via Machine.dispatch (checks accepts.input wasn't dropped by withStateSchema)
    expect(
      whySummary(
        Machine.dispatch(loadedMachine, start, {
          _tag: 'CopyInput',
          input: { v: 1.5 } as never,
        }),
      ),
    ).toEqual({ ok: false, why: Why.Input() })

    // Proxy supplied via Machine.dispatch
    const pSup = incrementingProxy('s')
    expect(
      whySummary(
        Machine.dispatch(
          loadedMachine,
          start,
          { _tag: 'CopySupplied', input: {} },
          { supplied: pSup.proxy as { readonly s: number } },
        ),
      ),
    ).toEqual({ ok: true, state: { a: 1, b: 1 } })
    expect(pSup.descCalls()).toBe(1)
    expect(pSup.getCalls()).toBe(0)

    // Getter supplied via Machine.dispatch
    const gSup = getterObject('s')
    expect(
      whySummary(
        Machine.dispatch(
          loadedMachine,
          start,
          { _tag: 'CopySupplied', input: {} },
          { supplied: gSup.obj as never },
        ),
      ),
    ).toEqual({ ok: false, why: Why.Supplied() })
    expect(gSup.calls()).toBe(0)

    // Invalid supplied via Machine.dispatch
    expect(
      whySummary(
        Machine.dispatch(
          loadedMachine,
          start,
          { _tag: 'CopySupplied', input: {} },
          { supplied: { s: 1.5 } as never },
        ),
      ),
    ).toEqual({ ok: false, why: Why.Supplied() })
  })
})
