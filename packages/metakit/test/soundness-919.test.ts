/**
 * Issue #919 (P9 / H5, rule 42): the `State` stage must report `Why.State({ at })`
 * whenever a start state is rejected by a structural/form copy stop (getter-backed
 * field, non-enumerable own property, array hole, inherited declared field, symbol
 * accessor/non-enumerable key, or an unbound-spine stop) — never `Why.Invalid({ origin: Selection })`,
 * which would blame the transition instead of the caller's start state.
 *
 * Values no copy can rebuild (`kind !== undefined`: functions, cycles, throwing reads)
 * remain `Why.Unreadable({ stage: 'State', ... })`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import { checkOf } from '../src/checkOf.js'
import { copied } from '../src/loweredWritten.js'
import { portableCheck } from '../src/valueCheck.js'

const Int = Schema.Int
const NoInput = Schema.Struct({})
const profile = Language.safeIntK3
const operators = Object.values(coreOps)

type PlainSegment =
  | { readonly _tag: 'Field'; readonly name: string | symbol }
  | { readonly _tag: 'Index'; readonly index: number }
  | { readonly _tag: 'Key'; readonly key: unknown }

const plainAt = (at: ReadonlyArray<PlainSegment>): ReadonlyArray<PlainSegment> =>
  at.map(seg =>
    seg._tag === 'Field'
      ? { _tag: 'Field', name: seg.name }
      : seg._tag === 'Index'
        ? { _tag: 'Index', index: seg.index }
        : { _tag: 'Key', key: seg.key },
  )

const normalizeWhy = (why: unknown): unknown => {
  if (typeof why !== 'object' || why === null || !('_tag' in why)) return why
  const tagged = why as {
    readonly _tag: string
    readonly at?: ReadonlyArray<PlainSegment>
    readonly stage?: string
    readonly kind?: string
    readonly origin?: { readonly _tag: string; readonly place?: ReadonlyArray<PlainSegment> }
  }
  switch (tagged._tag) {
    case 'State':
      return { _tag: 'State', at: plainAt(tagged.at ?? []) }
    case 'Unreadable':
      return {
        _tag: 'Unreadable',
        stage: tagged.stage,
        at: plainAt(tagged.at ?? []),
        kind: tagged.kind,
      }
    case 'Invalid':
      return {
        _tag: 'Invalid',
        origin: tagged.origin,
        at: plainAt(tagged.at ?? []),
      }
    default:
      return tagged
  }
}

const field = (name: string | symbol): PlainSegment => ({ _tag: 'Field', name })
const index = (idx: number): PlainSegment => ({ _tag: 'Index', index: idx })
const key = (k: unknown): PlainSegment => ({ _tag: 'Key', key: k })

const loadTransition = async <State, Input, Emit>(
  transition: Transition.Transition<State, Input, Emit>,
  stateSchema: Schema.Top,
  inputSchema: Schema.Top,
) => {
  const encoded = await Effect.runPromise(Artifact.encodeLoadable(transition, { profile }))
  const written = Result.getOrThrow(Interpreter.load(structuredClone(encoded), operators))
  const decoded = await Effect.runPromise(
    Artifact.decodeLoadable(JSON.parse(JSON.stringify(encoded.bundle)), {
      env: { state: stateSchema, input: inputSchema, supplied: NoInput },
      profile,
    }),
  )
  const received = Result.getOrThrow(Interpreter.load(decoded, operators))
  return { written, received }
}

const allDoors = async <State, Input, Emit>(
  transition: Transition.Transition<State, Input, Emit>,
  stateSchema: Schema.Top,
  inputSchema: Schema.Top,
  makeStart: () => State,
  input: Input,
) => {
  const compiled = Compile.transition(transition)
  const { written, received } = await loadTransition(transition, stateSchema, inputSchema)

  const refOut = Transition.step(transition, makeStart(), input)
  const compOut = compiled(makeStart() as never, input as never)
  const writtenOut = Transition.step(written as never, makeStart() as never, input as never)
  const receivedOut = Transition.step(received as never, makeStart() as never, input as never)

  return {
    reference: Result.isSuccess(refOut) ? 'ok' : normalizeWhy(refOut.failure.why),
    compiled: compOut.ok ? 'ok' : normalizeWhy(compOut.why),
    loadedWritten: Result.isSuccess(writtenOut) ? 'ok' : normalizeWhy(writtenOut.failure.why),
    loadedReceived: Result.isSuccess(receivedOut) ? 'ok' : normalizeWhy(receivedOut.failure.why),
  }
}

const expectAll = (outcomes: Awaited<ReturnType<typeof allDoors>>, expected: unknown): void => {
  expect(outcomes).toEqual({
    reference: expected,
    compiled: expected,
    loadedWritten: expected,
    loadedReceived: expected,
  })
}

describe('issue #919: State stage reports Why.State (never Invalid) for structural copy stops', () => {
  const S = Schema.Struct({ a: Int })
  type S = typeof S.Type
  const Noop = Transition.make({
    state: S,
    input: NoInput,
    apply: () => [],
  })
  const Inc = Transition.make({
    state: S,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.a, Num.add(state.a, 1))],
  })

  it('P9: getter-backed field in start state refuses as State across reference, compiled, and loaded (never runs getter)', async () => {
    let calls = 0
    const makeStart = (): S =>
      Object.defineProperty({}, 'a', {
        get: () => {
          calls++
          return 1
        },
        enumerable: true,
      }) as S

    const outcomes = await allDoors(Inc, S, NoInput, makeStart, {})
    expectAll(outcomes, { _tag: 'State', at: [field('a')] })
    expect(calls).toBe(0)
  })

  it('H5: non-enumerable own property in start state refuses as State even with no writes', async () => {
    const makeStart = (): S => Object.defineProperty({}, 'a', { value: 1, enumerable: false }) as S

    expect(Schema.is(S)(makeStart())).toBe(true)
    const outcomes = await allDoors(Noop, S, NoInput, makeStart, {})
    expectAll(outcomes, { _tag: 'State', at: [field('a')] })
  })

  it('symbol-keyed non-enumerable and accessor properties in start state refuse as State', async () => {
    const sym = Symbol('hidden')
    const makeHiddenSym = (): S =>
      Object.defineProperty({ a: 1 }, sym, { value: 2, enumerable: false }) as S
    const makeGetterSym = (): S =>
      Object.defineProperty({ a: 1 }, sym, { get: () => 2, enumerable: true }) as S

    expectAll(await allDoors(Noop, S, NoInput, makeHiddenSym, {}), {
      _tag: 'State',
      at: [key(sym)],
    })
    expectAll(await allDoors(Noop, S, NoInput, makeGetterSym, {}), {
      _tag: 'State',
      at: [key(sym)],
    })
  })

  it('array hole in start state refuses as State at the hole index', async () => {
    const ListState = Schema.Struct({ xs: Schema.Array(Int) })
    const ListNoop = Transition.make({
      state: ListState,
      input: NoInput,
      apply: () => [],
    })
    const makeSparse = (): typeof ListState.Type => {
      const xs: Array<number> = [1]
      xs.length = 2
      return { xs }
    }

    const outcomes = await allDoors(ListNoop, ListState, NoInput, makeSparse, {})
    expectAll(outcomes, { _tag: 'State', at: [field('xs'), index(1)] })
  })

  it('inherited declared field in start state refuses as State at that field', async () => {
    const makeInherited = (): S => Object.create({ a: 1 }) as S

    const outcomes = await allDoors(Noop, S, NoInput, makeInherited, {})
    expectAll(outcomes, { _tag: 'State', at: [field('a')] })
  })

  it('nested accessor inside a struct field refuses as State at the nested path', async () => {
    const Nested = Schema.Struct({ box: Schema.Struct({ b: Int }) })
    const NestedNoop = Transition.make({
      state: Nested,
      input: NoInput,
      apply: () => [],
    })
    const makeNested = (): typeof Nested.Type => ({
      box: Object.defineProperty({}, 'b', { get: () => 1, enumerable: true }) as { b: number },
    })

    const outcomes = await allDoors(NestedNoop, Nested, NoInput, makeNested, {})
    expectAll(outcomes, { _tag: 'State', at: [field('box'), field('b')] })
  })

  it('unbound-spine getter stop refuses as State in both reference and lowered copied()', () => {
    const Count = Transition.make({
      state: Int,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state, Num.add(state, 1))],
    })
    type Root = { readonly box: { readonly count: number }; readonly other: unknown }
    const Lifted = Transition.lift(Path.of<Root>().box.count, Count)

    const getterRoot = {
      box: Object.defineProperty({}, 'count', { get: () => 1, enumerable: true }),
      other: 0,
    } as unknown as Root

    const refOut = Transition.step(Lifted, getterRoot, {})
    expect(Result.isFailure(refOut) && normalizeWhy(refOut.failure.why)).toEqual({
      _tag: 'State',
      at: [field('box'), field('count')],
    })

    const kept = [[Option.getOrThrow(portableCheck(checkOf(Int))), ['box', 'count']] as const]
    const loweredOut = copied(kept, getterRoot)
    expect(!loweredOut.ok && normalizeWhy(loweredOut.why)).toEqual({
      _tag: 'State',
      at: [field('box'), field('count')],
    })
  })

  it('unreadable values (functions, cycles) at State still refuse as Unreadable, not State', async () => {
    const WithFn = Schema.Struct({ u: Schema.Unknown })
    const FnNoop = Transition.make({
      state: WithFn,
      input: NoInput,
      apply: () => [],
    })
    const outcomes = await allDoors(FnNoop, WithFn, NoInput, () => ({ u: () => 1 }), {})
    expectAll(outcomes, {
      _tag: 'Unreadable',
      stage: 'State',
      at: [field('u')],
      kind: 'a function',
    })

    const cyclic: Record<string, unknown> = {}
    cyclic['self'] = cyclic
    const cycleOutcomes = await allDoors(FnNoop, WithFn, NoInput, () => ({ u: cyclic }), {})
    expectAll(cycleOutcomes, {
      _tag: 'Unreadable',
      stage: 'State',
      at: [field('u'), key('self')],
      kind: 'a value that holds itself',
    })
  })
})
