/**
 * Soundness regressions for the Wave 1 Codex review findings (H1–H4, M1) and
 * confirming review findings (Confirm High 1–3, Mediums 1–2):
 * - H1 / Confirm High 1: `Transition.assemble` snapshots its inputs once into
 *   owned frozen data, rejects overlapping/duplicate write targets on that
 *   snapshot, and is immune to flipping getters and post-assembly mutation.
 * - H2 / Confirm High 3: `Machine.each` preserves loaded child input (flat &
 *   nested key collision), supplied, read-once, and enforces child starting-row
 *   state admission before guard/emits regardless of zero writes or unchanged patches.
 * - H3: Declared-state placement (`Machine.states` / `insideState`) updates only
 *   the guard via `withGuard` and preserves loaded admission intact.
 * - H4 / Confirm High 2 & Mediums 1–2: `Keeps.recorded` carries recorded-only
 *   admission explicitly so `Transition.assemble`, `withStateSchema`, `lift`,
 *   and `Machine.states` preserve and shift recorded obligations without
 *   slicing by count or duplicating live checks.
 * - M1: `Interpreter.load` normalizes `definition.keeps` and `definition.accepts`
 *   once so getter-based definitions cannot bypass admission between check and use.
 *
 * `pnpm mutate packages/metakit/test/soundness-wave1-codex.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Num, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { Segment } from '../src/storedPath.js'
import { EACH_ROW_KEY } from '../src/machineEachRow.js'
import { Origin, Why } from '../src/transitionStep.js'

const profile = Language.safeIntK3
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const loadTransition = async <State, Input, Emit, Supplied>(
  transition: Transition.Transition<State, Input, Emit, Supplied>,
  operators: ReadonlyArray<Parameters<typeof Interpreter.load>[1][number]> = [],
): Promise<Transition.Transition<State, Input, Emit, Supplied>> => {
  const encoded = structuredClone(await run(Artifact.encodeLoadable(transition, { profile })))
  return Result.getOrThrow(Interpreter.load(encoded, operators))
}

/** Encode a transition with `Int` state and `Int` input, then widen input `v` to `Finite` in the `Loadable` so `v = 1.5` can reach `Written` against a loaded `Int` state check. */
const loadWithFiniteV = async <State, Input, Emit, Supplied>(
  transition: Transition.Transition<State, Input, Emit, Supplied>,
): Promise<Transition.Transition<State, Input, Emit, Supplied>> => {
  const encoded = structuredClone(await run(Artifact.encodeLoadable(transition, { profile })))
  return Result.getOrThrow(
    Interpreter.load(
      {
        ...encoded,
        accepts: {
          input: [
            {
              _tag: 'Struct',
              fields: [
                {
                  name: 'v',
                  check: { _tag: 'Number', rules: [{ _tag: 'Finite' }] },
                  optional: false,
                },
              ],
            },
          ],
          supplied: encoded.accepts.supplied,
        },
      },
      [],
    ),
  )
}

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
  }
}

const getterObject = (key: string, extra: Record<string, unknown> = {}) => {
  let calls = 0
  const obj = Object.defineProperty({ ...extra }, key, {
    enumerable: true,
    get() {
      calls++
      return 1
    },
  })
  return { obj, calls: () => calls }
}

const whyOf = (result: Result.Result<{ readonly state: unknown }, Transition.Refused>) =>
  Result.match(result, {
    onSuccess: ({ state }) => ({ ok: true as const, state }),
    onFailure: ({ why }) => ({ ok: false as const, why }),
  })

describe('H1: Transition.assemble rejects duplicate and overlapping write targets', () => {
  const FlatState = Schema.Struct({ x: Schema.Int, y: Schema.Int })
  const NestedState = Schema.Struct({ r: Schema.Struct({ x: Schema.Int, y: Schema.Int }) })
  const EmptyInput = Schema.Struct({})

  const writeX1 = Transition.make({
    state: FlatState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.x, 1)],
  })
  const writeX2 = Transition.make({
    state: FlatState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.x, 2)],
  })
  const writeY2 = Transition.make({
    state: FlatState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.y, 2)],
  })
  const writeRoot = Transition.make({
    state: FlatState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state, { x: 1, y: 1 })],
  })
  const writeParent = Transition.make({
    state: NestedState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.r, { x: 1, y: 1 })],
  })
  const writeChild = Transition.make({
    state: NestedState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.r.x, 2)],
  })

  it('refuses repeated targets, parent-child, child-parent, root-descendant, and descendant-root', () => {
    const cases: ReadonlyArray<readonly [string, () => unknown, RegExp]> = [
      [
        'repeated target',
        () => Transition.assemble({ ...writeX1, writes: [...writeX1.writes, ...writeX2.writes] }),
        /duplicate write target "x"/,
      ],
      [
        'parent followed by child',
        () =>
          Transition.assemble({
            ...writeParent,
            writes: [...writeParent.writes, ...writeChild.writes],
          }),
        /overlapping write targets "r" and "r\.x"/,
      ],
      [
        'child followed by parent',
        () =>
          Transition.assemble({
            ...writeChild,
            writes: [...writeChild.writes, ...writeParent.writes],
          }),
        /overlapping write targets "r" and "r\.x"/,
      ],
      [
        'root followed by descendant',
        () =>
          Transition.assemble({
            ...writeRoot,
            writes: [...writeRoot.writes, ...writeX2.writes],
          }),
        /overlapping write targets "\$" and "x"/,
      ],
      [
        'descendant followed by root',
        () =>
          Transition.assemble({
            ...writeX2,
            writes: [...writeX2.writes, ...writeRoot.writes],
          }),
        /overlapping write targets "\$" and "x"/,
      ],
      [
        'repeated root',
        () =>
          Transition.assemble({
            ...writeRoot,
            writes: [...writeRoot.writes, ...writeRoot.writes],
          }),
        /duplicate write target "\$"/,
      ],
    ]

    for (const [label, build, pattern] of cases) {
      expect(build, label).toThrow(pattern)
    }
  })

  const goalEnv = Path.from(
    Schema.Struct({
      state: FlatState,
      input: EmptyInput,
      supplied: Schema.Struct({}),
      next: FlatState,
    }),
  )

  it('allows disjoint reassembled writes and agrees across step, Abstract.checkGoal, and Prove.transition', async () => {
    const withPost = Transition.make({
      state: FlatState,
      input: EmptyInput,
      apply: ({ state }) => [Transition.set(state.x, 1)],
      ensures: ({ next }) => Eq.is(next.x, 1),
    })
    const disjoint = Transition.assemble({
      ...withPost,
      writes: [...writeX1.writes, ...writeY2.writes],
    })
    const stepped = Result.getOrThrow(Transition.step(disjoint, { x: 0, y: 0 }, {}))
    expect(stepped.state).toEqual({ x: 1, y: 2 })

    const goal = Abstract.checkGoal(FlatState, disjoint, { goal: Eq.is(goalEnv.next.x, 1) })
    expect(Verdict.isTrue(goal)).toBe(true)

    const proved = await run(Prove.transition(FlatState, disjoint))
    expect(Verdict.isTrue(proved)).toBe(true)
  })

  it('prevents the Codex false-True counterexample (checkGoal and Prove.transition) at construction', async () => {
    const claimNextX1 = Transition.make({
      state: FlatState,
      input: EmptyInput,
      apply: ({ state }) => [Transition.set(state.x, 1)],
      ensures: ({ next }) => Eq.is(next.x, 1),
    })

    let combined: typeof claimNextX1 | undefined
    expect(() => {
      combined = Transition.assemble({
        ...claimNextX1,
        writes: [...writeX1.writes, ...writeX2.writes],
      })
    }).toThrow(/duplicate write target "x"/)

    // Concrete disagreement invariant: if construction ever admitted overlapping writes,
    // neither Abstract.checkGoal nor Prove.transition may claim True against concrete { x: 2 }.
    if (combined !== undefined) {
      const concrete = Result.getOrThrow(Transition.step(combined, { x: 0, y: 0 }, {}))
      expect(concrete.state.x).toBe(2)
      const abstractVerdict = Abstract.checkGoal(FlatState, combined, {
        goal: Eq.is(goalEnv.next.x, 1),
      })
      const proved = await run(Prove.transition(FlatState, combined))
      expect(Verdict.isTrue(abstractVerdict)).toBe(false)
      expect(Verdict.isTrue(proved)).toBe(false)
    }
  })
})

describe('H2: Machine.each preserves loaded child input, supplied, read-once, and state admission', () => {
  const Row = Schema.Struct({ id: Schema.String, x: Schema.Int })
  const Rows = Arr.keyed(Row, each => each.id)
  const Outer = Schema.Struct({ rows: Rows })

  it('enforces unused flat input, missing input, invalid supplied, getters, and unreadable values on a loaded child', async () => {
    const UnusedInput = Schema.Struct({ amount: Schema.Int })
    const ChildStep = Transition.make({
      state: Row,
      input: UnusedInput,
      supplied: { limit: Schema.Int },
      apply: ({ state }) => [Transition.set(state.x, 1)],
    })
    const loadedChild = await loadTransition(ChildStep)
    const childMachine = Machine.make({ state: Row, transitions: { SetOne: loadedChild } })
    const outerMachine = Machine.make({
      state: Outer,
      transitions: Machine.each(Path.from(Outer).rows, childMachine).transitions,
    })
    const start = { rows: Keyed.make(Rows, [{ id: 'a', x: 0 }]) }

    // Valid control
    const ok = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', amount: 2 } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(Result.isSuccess(ok)).toBe(true)
    if (Result.isSuccess(ok)) {
      expect(Keyed.toArray(ok.success.state.rows)).toEqual([{ id: 'a', x: 1 }])
    }

    // Invalid unused input field -> Input
    const badInput = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', amount: 1.5 } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(badInput)).toEqual({ ok: false, why: Why.Input() })

    // Missing required unused input field -> Input
    const missingInput = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a' } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(missingInput)).toEqual({ ok: false, why: Why.Input() })

    // Invalid row key -> Input
    const badKey = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 123, amount: 2 } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(badKey)).toEqual({ ok: false, why: Why.Input() })

    // Invalid unused supplied -> Supplied
    const badSupplied = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', amount: 2 } as never },
      { supplied: { limit: 1.5 } as never },
    )
    expect(whyOf(badSupplied)).toEqual({ ok: false, why: Why.Supplied() })

    // Getter on input -> refused unrun
    const gIn = getterObject('amount', { id: 'a' })
    const getterInOut = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: gIn.obj as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(getterInOut)).toEqual({ ok: false, why: Why.Input() })
    expect(gIn.calls()).toBe(0)

    // Getter on supplied -> refused unrun
    const gSup = getterObject('limit')
    const getterSupOut = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', amount: 2 } as never },
      { supplied: gSup.obj as never },
    )
    expect(whyOf(getterSupOut)).toEqual({ ok: false, why: Why.Supplied() })
    expect(gSup.calls()).toBe(0)

    // Unreadable function on input and supplied
    const fnIn = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', amount: () => 1 } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(fnIn)).toEqual({
      ok: false,
      why: Why.Unreadable({
        stage: 'Input',
        at: [Segment.Field({ name: 'amount' })],
        kind: 'a function',
      }),
    })

    const fnSup = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', amount: 2 } as never },
      { supplied: { limit: () => 1 } as never },
    )
    expect(whyOf(fnSup)).toEqual({
      ok: false,
      why: Why.Unreadable({
        stage: 'Supplied',
        at: [Segment.Field({ name: 'limit' })],
        kind: 'a function',
      }),
    })
  })

  it('enforces nested keyed input on key collision for a loaded child', async () => {
    const CollidingInput = Schema.Struct({ id: Schema.String, amount: Schema.Int })
    const ChildStep = Transition.make({
      state: Row,
      input: CollidingInput,
      supplied: { limit: Schema.Int },
      apply: ({ state }) => [Transition.set(state.x, 1)],
    })
    const loadedChild = await loadTransition(ChildStep)
    const childMachine = Machine.make({ state: Row, transitions: { SetOne: loadedChild } })
    const outerMachine = Machine.make({
      state: Outer,
      transitions: Machine.each(Path.from(Outer).rows, childMachine).transitions,
    })
    const start = { rows: Keyed.make(Rows, [{ id: 'a', x: 0 }]) }

    // Valid nested input
    const ok = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', input: { id: 'inner', amount: 2 } } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(Result.isSuccess(ok)).toBe(true)

    // Invalid unused nested field -> Input
    const badNested = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', input: { id: 'inner', amount: 1.5 } } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(badNested)).toEqual({ ok: false, why: Why.Input() })

    // Missing nested field -> Input
    const missingNested = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', input: { id: 'inner' } } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(missingNested)).toEqual({ ok: false, why: Why.Input() })

    // Missing `input` wrapper -> Input
    const flatInsteadOfNested = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', amount: 2 } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(flatInsteadOfNested)).toEqual({ ok: false, why: Why.Input() })

    // Invalid supplied -> Supplied
    const badSup = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', input: { id: 'inner', amount: 2 } } as never },
      { supplied: { limit: 1.5 } as never },
    )
    expect(whyOf(badSup)).toEqual({ ok: false, why: Why.Supplied() })

    // Getter inside nested input -> refused unrun
    const gInner = getterObject('amount', { id: 'inner' })
    const getterOut = Machine.dispatch(
      outerMachine,
      start,
      { _tag: 'SetOne', input: { id: 'a', input: gInner.obj } as never },
      { supplied: { limit: 5 } as never },
    )
    expect(whyOf(getterOut)).toEqual({ ok: false, why: Why.Input() })
    expect(gInner.calls()).toBe(0)
  })

  it('reads flipping nested input and supplied proxies once across flat, nested, and nested-row writes', async () => {
    const PairRow = Schema.Struct({
      id: Schema.String,
      a: Schema.Int,
      b: Schema.Int,
      sub: Schema.Struct({ a: Schema.Int, b: Schema.Int }),
    })
    const PairRows = Arr.keyed(PairRow, each => each.id)
    const PairOuter = Schema.Struct({ rows: PairRows })

    const FlatBoth = Transition.make({
      state: PairRow,
      input: Schema.Struct({ payload: Schema.Struct({ v: Schema.Int }) }),
      supplied: { meta: Schema.Struct({ s: Schema.Int }) },
      apply: ({ state, input, supplied }) => [
        Transition.set(state.a, input.payload.v),
        Transition.set(state.b, input.payload.v),
        Transition.set(state.sub.a, supplied.meta.s),
        Transition.set(state.sub.b, supplied.meta.s),
      ],
    })
    const NestedBoth = Transition.make({
      state: PairRow,
      input: Schema.Struct({ id: Schema.String, payload: Schema.Struct({ v: Schema.Int }) }),
      supplied: { meta: Schema.Struct({ s: Schema.Int }) },
      apply: ({ state, input, supplied }) => [
        Transition.set(state.a, input.payload.v),
        Transition.set(state.b, input.payload.v),
        Transition.set(state.sub.a, supplied.meta.s),
        Transition.set(state.sub.b, supplied.meta.s),
      ],
    })

    const loadedFlat = await loadTransition(FlatBoth)
    const loadedNested = await loadTransition(NestedBoth)
    const child = Machine.make({
      state: PairRow,
      transitions: { Flat: loadedFlat, Nested: loadedNested },
    })
    const parent = Machine.make({
      state: PairOuter,
      transitions: Machine.each(Path.from(PairOuter).rows, child).transitions,
    })
    const start = { rows: Keyed.make(PairRows, [{ id: 'a', a: 0, b: 0, sub: { a: 0, b: 0 } }]) }

    // Flat keyed input + flipping nested input & supplied proxies
    const pIn1 = incrementingProxy('v')
    const pSup1 = incrementingProxy('s')
    const out1 = Result.getOrThrow(
      Machine.dispatch(
        parent,
        start,
        { _tag: 'Flat', input: { id: 'a', payload: pIn1.proxy } as never },
        { supplied: { meta: pSup1.proxy } as never },
      ),
    )
    expect(Keyed.toArray(out1.state.rows)).toEqual([{ id: 'a', a: 1, b: 1, sub: { a: 1, b: 1 } }])
    expect(pIn1.descCalls()).toBe(1)
    expect(pIn1.getCalls()).toBe(0)
    expect(pSup1.descCalls()).toBe(1)
    expect(pSup1.getCalls()).toBe(0)

    // Colliding nested keyed input + flipping nested input & supplied proxies
    const pIn2 = incrementingProxy('v')
    const pSup2 = incrementingProxy('s')
    const out2 = Result.getOrThrow(
      Machine.dispatch(
        parent,
        start,
        {
          _tag: 'Nested',
          input: { id: 'a', input: { id: 'inner', payload: pIn2.proxy } } as never,
        },
        { supplied: { meta: pSup2.proxy } as never },
      ),
    )
    expect(Keyed.toArray(out2.state.rows)).toEqual([{ id: 'a', a: 1, b: 1, sub: { a: 1, b: 1 } }])
    expect(pIn2.descCalls()).toBe(1)
    expect(pIn2.getCalls()).toBe(0)
    expect(pSup2.descCalls()).toBe(1)
    expect(pSup2.getCalls()).toBe(0)
  })

  it('refuses a non-struct loaded child input at placement time', async () => {
    const ScalarInput = Transition.make({
      state: Row,
      input: Schema.Int,
      apply: ({ state, input }) => [Transition.set(state.x, input)],
    })
    const loaded = await loadTransition(ScalarInput)
    const child = Machine.make({ state: Row, transitions: { Set: loaded } })
    expect(() => Machine.each(Path.from(Outer).rows, child)).toThrow(/not a plain struct/)
  })

  it('enforces stricter loaded child row state (State and Written) inside a looser outer list', async () => {
    const StrictRow = Schema.Struct({ id: Schema.String, x: Schema.Int })
    const LooseRow = Schema.Struct({ id: Schema.String, x: Schema.Number })
    const LooseRows = Arr.keyed(LooseRow, each => each.id)
    const LooseOuter = Schema.Struct({ rows: LooseRows })

    const SetVal = Transition.make({
      state: StrictRow,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    const loaded = await loadWithFiniteV(SetVal)
    const child = Machine.make({ state: LooseRow, transitions: { Set: loaded } })
    const parent = Machine.make({
      state: LooseOuter,
      transitions: Machine.each(Path.from(LooseOuter).rows, child).transitions,
    })

    // Valid control: Int start, Int write
    const ok = Machine.dispatch(
      parent,
      { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) },
      { _tag: 'Set', input: { id: 'a', v: 3 } as never },
    )
    expect(Result.isSuccess(ok)).toBe(true)

    // Invalid start row (1.5 violates loaded child's Int, passes outer Number) -> State
    const badStart = Machine.dispatch(
      parent,
      { rows: Keyed.make(LooseRows, [{ id: 'a', x: 1.5 }]) },
      { _tag: 'Set', input: { id: 'a', v: 3 } as never },
    )
    expect(whyOf(badStart)).toEqual({
      ok: false,
      why: Why.State({
        at: [
          Segment.Field({ name: 'rows' }),
          Segment.Key({ key: 'a' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })

    // Invalid written row (1.5 violates loaded child's Int, passes outer Number) -> Invalid
    const badWrite = Machine.dispatch(
      parent,
      { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) },
      { _tag: 'Set', input: { id: 'a', v: 1.5 } as never },
    )
    expect(whyOf(badWrite)).toEqual({
      ok: false,
      why: Why.Invalid({
        origin: Origin.Write({ target: ['rows'] }),
        at: [
          Segment.Field({ name: 'rows' }),
          Segment.Key({ key: 'a' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })
  })
})

describe('H3: Declared-state placement (Machine.states / insideState) preserves loaded admission', () => {
  const StrictChild = Schema.Struct({ x: Schema.Int, y: Schema.Int })
  const LooseChild = Schema.Struct({ x: Schema.Number, y: Schema.Number })
  const ChildInput = Schema.Struct({
    amount: Schema.Int,
    payload: Schema.Struct({ v: Schema.Int }),
  })

  it('preserves unused input, supplied, read-once proxies, and stricter child state inside Machine.states', async () => {
    const ChildAct = Transition.make({
      state: StrictChild,
      input: ChildInput,
      supplied: { limit: Schema.Int, meta: Schema.Struct({ s: Schema.Int }) },
      apply: ({ state, input, supplied }) => [
        Transition.set(state.x, input.payload.v),
        Transition.set(state.y, supplied.meta.s),
      ],
    })
    const ChildWriteVal = Transition.make({
      state: StrictChild,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    const loadedAct = await loadTransition(ChildAct)
    const loadedWrite = await loadWithFiniteV(ChildWriteVal)

    const childMachine = Machine.make({
      state: LooseChild,
      start: { x: 0, y: 0 },
      transitions: { Act: loadedAct, WriteNum: loadedWrite },
    })
    const parent = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { child: childMachine },
      }),
      transitions: () => ({}),
    })

    const activeStart = parent.states.Active({ child: { x: 0, y: 0 } })
    const validInput = { amount: 2, payload: { v: 7 } }
    const validSupplied = { limit: 3, meta: { s: 9 } }

    // Valid control
    const ok = Machine.dispatch(
      parent,
      activeStart,
      { _tag: 'Act', input: validInput as never },
      { supplied: validSupplied as never },
    )
    expect(Result.isSuccess(ok)).toBe(true)
    if (Result.isSuccess(ok)) {
      expect(ok.success.state).toEqual({ _tag: 'Active', child: { x: 7, y: 9 } })
    }

    // Wrong declared state -> Guard
    const idleOut = Machine.dispatch(
      parent,
      parent.states.Idle(),
      { _tag: 'Act', input: validInput as never },
      { supplied: validSupplied as never },
    )
    expect(whyOf(idleOut)).toEqual({ ok: false, why: Why.Guard({ answer: false }) })

    // Invalid unused input field -> Input (previously lost by insideState!)
    const badInput = Machine.dispatch(
      parent,
      activeStart,
      { _tag: 'Act', input: { amount: 1.5, payload: { v: 7 } } as never },
      { supplied: validSupplied as never },
    )
    expect(whyOf(badInput)).toEqual({ ok: false, why: Why.Input() })

    // Invalid unused supplied field -> Supplied (previously lost by insideState!)
    const badSup = Machine.dispatch(
      parent,
      activeStart,
      { _tag: 'Act', input: validInput as never },
      { supplied: { limit: 1.5, meta: { s: 9 } } as never },
    )
    expect(whyOf(badSup)).toEqual({ ok: false, why: Why.Supplied() })

    // Flipping nested proxies -> read once
    const pIn = incrementingProxy('v')
    const pSup = incrementingProxy('s')
    const proxyOut = Result.getOrThrow(
      Machine.dispatch(
        parent,
        activeStart,
        { _tag: 'Act', input: { amount: 2, payload: pIn.proxy } as never },
        { supplied: { limit: 3, meta: pSup.proxy } as never },
      ),
    )
    expect(proxyOut.state).toEqual({ _tag: 'Active', child: { x: 1, y: 1 } })
    expect(pIn.descCalls()).toBe(1)
    expect(pIn.getCalls()).toBe(0)
    expect(pSup.descCalls()).toBe(1)
    expect(pSup.getCalls()).toBe(0)

    // Stricter loaded child state inside declared state (State and Written)
    const badState = Machine.dispatch(parent, parent.states.Active({ child: { x: 1.5, y: 0 } }), {
      _tag: 'WriteNum',
      input: { v: 4 } as never,
    })
    expect(whyOf(badState)).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'child' }), Segment.Field({ name: 'x' })] }),
    })

    const badWritten = Machine.dispatch(parent, activeStart, {
      _tag: 'WriteNum',
      input: { v: 1.5 } as never,
    })
    expect(whyOf(badWritten)).toEqual({
      ok: false,
      why: Why.Invalid({
        origin: Origin.Write({ target: ['child', 'x'] }),
        at: [Segment.Field({ name: 'child' }), Segment.Field({ name: 'x' })],
      }),
    })
  })

  it('preserves loaded admission for Machine.each placed inside Machine.states', async () => {
    const Row = Schema.Struct({ id: Schema.String, x: Schema.Int })
    const LooseRow = Schema.Struct({ id: Schema.String, x: Schema.Number })
    const LooseRows = Arr.keyed(LooseRow, each => each.id)

    const RowStep = Transition.make({
      state: Row,
      input: Schema.Struct({ amount: Schema.Int }),
      supplied: { limit: Schema.Int },
      apply: ({ state }) => [Transition.set(state.x, 1)],
    })
    const loadedRow = await loadTransition(RowStep)
    const childMachine = Machine.make({ state: LooseRow, transitions: { Tick: loadedRow } })
    const parent = Machine.make({
      states: Machine.states({
        Idle: {},
        Open: { rows: Machine.each(LooseRows, childMachine) },
      }),
      transitions: () => ({}),
    })
    const open = parent.states.Open({ rows: Keyed.make(LooseRows, [{ id: 'a', x: 0 }]) })

    expect(
      whyOf(
        Machine.dispatch(
          parent,
          open,
          { _tag: 'Tick', input: { id: 'a', amount: 1.5 } as never },
          { supplied: { limit: 1 } as never },
        ),
      ),
    ).toEqual({ ok: false, why: Why.Input() })

    expect(
      whyOf(
        Machine.dispatch(
          parent,
          open,
          { _tag: 'Tick', input: { id: 'a', amount: 1 } as never },
          { supplied: { limit: 1.5 } as never },
        ),
      ),
    ).toEqual({ ok: false, why: Why.Supplied() })

    const ok = Machine.dispatch(
      parent,
      open,
      { _tag: 'Tick', input: { id: 'a', amount: 1 } as never },
      { supplied: { limit: 1 } as never },
    )
    expect(Result.isSuccess(ok)).toBe(true)
  })
})

describe('H4: Schema-bound binding (withStateSchema) and lifting (Transition.lift) preserve loaded state ownership', () => {
  const StrictState = Schema.Struct({ x: Schema.Int })
  const LooseState = Schema.Struct({ x: Schema.Number })
  const OuterState = Schema.Struct({ child: LooseState })
  const NullableOuter = Schema.Struct({ child: Schema.NullOr(LooseState) })
  const TopState = Schema.Struct({ mid: OuterState })

  it('withStateSchema (Machine.make) keeps stricter loaded Int state under broader Number machine Schema', async () => {
    const SetVal = Transition.make({
      state: StrictState,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    const BroadSetX = Transition.make({
      state: LooseState,
      input: Schema.Struct({ v: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    const loadedStrict = await loadWithFiniteV(SetVal)
    const machine = Machine.make({
      state: LooseState,
      transitions: { StrictSet: loadedStrict, BroadSet: BroadSetX },
    })

    // Valid control
    expect(
      whyOf(Machine.dispatch(machine, { x: 2 }, { _tag: 'StrictSet', input: { v: 3 } })),
    ).toEqual({ ok: true, state: { x: 3 } })

    // Invalid start state (1.5 rejected by loaded Int, accepted by outer Number) -> State
    expect(
      whyOf(Machine.dispatch(machine, { x: 1.5 }, { _tag: 'StrictSet', input: { v: 3 } })),
    ).toEqual({ ok: false, why: Why.State({ at: [Segment.Field({ name: 'x' })] }) })

    // Invalid written state (1.5 rejected by loaded Int, accepted by outer Number) -> Invalid
    expect(
      whyOf(Machine.dispatch(machine, { x: 2 }, { _tag: 'StrictSet', input: { v: 1.5 } })),
    ).toEqual({
      ok: false,
      why: Why.Invalid({
        origin: Origin.Write({ target: ['x'] }),
        at: [Segment.Field({ name: 'x' })],
      }),
    })

    // A frozen `made` state left by a broader arm in the same machine must still be refused by the strict loaded arm
    const broadState = Result.getOrThrow(
      Machine.dispatch(machine, { x: 2 }, { _tag: 'BroadSet', input: { v: 1.5 } }),
    ).state
    expect(
      whyOf(Machine.dispatch(machine, broadState, { _tag: 'StrictSet', input: { v: 3 } })),
    ).toEqual({ ok: false, why: Why.State({ at: [Segment.Field({ name: 'x' })] }) })
  })

  it('Transition.lift keeps and shifts stricter loaded Int state under broader outer Number Schema (single and two-level)', async () => {
    const SetVal = Transition.make({
      state: StrictState,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    const loadedStrict = await loadWithFiniteV(SetVal)

    // Single-level lift with outer Schema from Path.from
    const lifted = Transition.lift(Path.from(OuterState).child, loadedStrict)
    expect(whyOf(Transition.step(lifted, { child: { x: 2 } }, { v: 3 }))).toEqual({
      ok: true,
      state: { child: { x: 3 } },
    })
    expect(whyOf(Transition.step(lifted, { child: { x: 1.5 } }, { v: 3 }))).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'child' }), Segment.Field({ name: 'x' })] }),
    })
    expect(whyOf(Transition.step(lifted, { child: { x: 2 } }, { v: 1.5 }))).toEqual({
      ok: false,
      why: Why.Invalid({
        origin: Origin.Write({ target: ['child', 'x'] }),
        at: [Segment.Field({ name: 'child' }), Segment.Field({ name: 'x' })],
      }),
    })

    // Nullable outer: null child passes State and refuses at Guard; non-Int child refuses at State
    const liftedNullable = Transition.lift(Path.from(NullableOuter).child, loadedStrict)
    expect(whyOf(Transition.step(liftedNullable, { child: null }, { v: 3 }))).toEqual({
      ok: false,
      why: Why.Guard({ answer: false }),
    })
    expect(whyOf(Transition.step(liftedNullable, { child: { x: 1.5 } }, { v: 3 }))).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'child' }), Segment.Field({ name: 'x' })] }),
    })

    // Two-level lift: loaded -> OuterState -> TopState
    const doubleLifted = Transition.lift(Path.from(TopState).mid, lifted)
    expect(whyOf(Transition.step(doubleLifted, { mid: { child: { x: 2 } } }, { v: 4 }))).toEqual({
      ok: true,
      state: { mid: { child: { x: 4 } } },
    })
    expect(whyOf(Transition.step(doubleLifted, { mid: { child: { x: 1.5 } } }, { v: 4 }))).toEqual({
      ok: false,
      why: Why.State({
        at: [
          Segment.Field({ name: 'mid' }),
          Segment.Field({ name: 'child' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })
    expect(whyOf(Transition.step(doubleLifted, { mid: { child: { x: 2 } } }, { v: 1.5 }))).toEqual({
      ok: false,
      why: Why.Invalid({
        origin: Origin.Write({ target: ['mid', 'child', 'x'] }),
        at: [
          Segment.Field({ name: 'mid' }),
          Segment.Field({ name: 'child' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })
  })
})

describe('M1: Interpreter.load reads definition.keeps and definition.accepts once into normalized values', () => {
  const IntState = Schema.Struct({ x: Schema.Int })
  const IntInput = Schema.Struct({ v: Schema.Int })
  const Inc = Transition.make({
    state: IntState,
    input: IntInput,
    apply: ({ state, input }) => [Transition.set(state.x, Num.add(state.x, input.v))],
  })

  it('cannot be bypassed by a flipping keeps getter (valid on read 1, empty on read 2)', async () => {
    const base = structuredClone(await run(Artifact.encodeLoadable(Inc, { profile })))
    let keepsReads = 0
    const flipping: Interpreter.Loadable<typeof IntState.Type, typeof IntInput.Type, never, {}> = {
      bundle: base.bundle,
      accepts: base.accepts,
      get keeps() {
        return keepsReads++ === 0 ? base.keeps : []
      },
    }

    const loaded = Result.getOrThrow(Interpreter.load(flipping, [Num.addOp]))
    expect(keepsReads).toBe(1)
    expect(loaded.keeps.owners.length).toBeGreaterThan(0)

    // Admission must still enforce Int on State
    expect(whyOf(Transition.step(loaded, { x: 1.5 }, { v: 1 }))).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'x' })] }),
    })
    expect(whyOf(Transition.step(loaded, { x: 2 }, { v: 3 }))).toEqual({
      ok: true,
      state: { x: 5 },
    })
  })

  it('refuses a flipping keeps getter that starts empty on read 1 with MissingAdmission', async () => {
    const base = structuredClone(await run(Artifact.encodeLoadable(Inc, { profile })))
    let keepsReads = 0
    const flipping: Interpreter.Loadable<typeof IntState.Type, typeof IntInput.Type, never, {}> = {
      bundle: base.bundle,
      accepts: base.accepts,
      get keeps() {
        return keepsReads++ === 0 ? [] : base.keeps
      },
    }

    const loaded = Interpreter.load(flipping, [Num.addOp])
    expect(keepsReads).toBe(1)
    expect(Result.isFailure(loaded) && loaded.failure._tag).toBe('MissingAdmission')
  })

  it('cannot be bypassed by a flipping accepts getter (strict on read 1, permissive on read 2)', async () => {
    const base = structuredClone(await run(Artifact.encodeLoadable(Inc, { profile })))
    let acceptsReads = 0
    const flipping: Interpreter.Loadable<typeof IntState.Type, typeof IntInput.Type, never, {}> = {
      bundle: base.bundle,
      keeps: base.keeps,
      get accepts() {
        return acceptsReads++ === 0 ? base.accepts : { input: [], supplied: [] }
      },
    }

    const loaded = Result.getOrThrow(Interpreter.load(flipping, [Num.addOp]))
    expect(acceptsReads).toBe(1)
    expect(whyOf(Transition.step(loaded, { x: 2 }, { v: 1.5 }))).toEqual({
      ok: false,
      why: Why.Input(),
    })
  })
})

describe('Confirming review High 1: Transition.assemble read-once snapshot of writes and targets', () => {
  const FlatState = Schema.Struct({ x: Schema.Int, y: Schema.Int })
  const EmptyInput = Schema.Struct({})

  const writeX1 = Transition.make({
    state: FlatState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.x, 1)],
    ensures: ({ next }) => Eq.is(next.x, 1),
  })
  const writeX2 = Transition.make({
    state: FlatState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.x, 2)],
  })
  const writeY2 = Transition.make({
    state: FlatState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.y, 2)],
  })

  it('fixture 1: disjoint writes first read, duplicates subsequently yields stable disjoint snapshot', async () => {
    let reads = 0
    const combined = Transition.assemble({
      stateSchema: writeX1.stateSchema,
      inputSchema: writeX1.inputSchema,
      suppliedSchema: writeX1.suppliedSchema,
      carried: writeX1.carried,
      when: writeX1.when,
      emits: writeX1.emits,
      ensures: writeX1.ensures,
      get writes() {
        return ++reads === 1
          ? [writeX1.writes[0]!, writeY2.writes[0]!]
          : [writeX1.writes[0]!, writeX2.writes[0]!]
      },
    })

    expect(reads).toBe(1)
    expect(combined.writes.map(w => w.target)).toEqual([['x'], ['y']])
    const stepped = Result.getOrThrow(Transition.step(combined, { x: 0, y: 0 }, {}))
    expect(stepped.state).toEqual({ x: 1, y: 2 })
    const proved = await run(Prove.transition(FlatState, combined))
    expect(Verdict.isTrue(proved)).toBe(true)
  })

  it('fixture 2: target getter changing after validation keeps stable validated target', () => {
    let targetReads = 0
    const hostileWrite = {
      _tag: 'WriteEquation' as const,
      get target() {
        return ++targetReads === 1 ? ['y'] : ['x']
      },
      value: writeY2.writes[0]!.value,
    }
    const combined = Transition.assemble({
      ...writeX1,
      writes: [writeX1.writes[0]!, hostileWrite],
    })

    expect(targetReads).toBe(1)
    expect(combined.writes.map(w => w.target)).toEqual([['x'], ['y']])
    const stepped = Result.getOrThrow(Transition.step(combined, { x: 0, y: 0 }, {}))
    expect(stepped.state).toEqual({ x: 1, y: 2 })

    // Element-index getter on the target array itself is also read once
    let elemReads = 0
    const getterTarget: Array<string> = []
    Object.defineProperty(getterTarget, 0, {
      enumerable: true,
      get() {
        return ++elemReads === 1 ? 'y' : 'x'
      },
    })
    getterTarget.length = 1
    const combinedElem = Transition.assemble({
      ...writeX1,
      writes: [
        writeX1.writes[0]!,
        { _tag: 'WriteEquation' as const, target: getterTarget, value: writeY2.writes[0]!.value },
      ],
    })
    expect(elemReads).toBe(1)
    expect(combinedElem.writes[1]!.target).toEqual(['y'])
    expect(Result.getOrThrow(Transition.step(combinedElem, { x: 0, y: 0 }, {})).state).toEqual({
      x: 1,
      y: 2,
    })
  })

  it('fixture 3: mutating target array or writes array after assembly leaves transition unchanged', () => {
    const mutableTarget = ['y']
    const mutableWrites = [
      writeX1.writes[0]!,
      { _tag: 'WriteEquation' as const, target: mutableTarget, value: writeY2.writes[0]!.value },
    ]
    const assembled = Transition.assemble({
      ...writeX1,
      writes: mutableWrites,
    })

    mutableTarget[0] = 'x'
    mutableTarget.push('nested')
    mutableWrites.push(writeX2.writes[0]!)

    expect(assembled.writes).toHaveLength(2)
    expect(assembled.writes[1]!.target).toEqual(['y'])
    expect(Object.isFrozen(assembled.writes[1]!.target)).toBe(true)
    const stepped = Result.getOrThrow(Transition.step(assembled, { x: 0, y: 0 }, {}))
    expect(stepped.state).toEqual({ x: 1, y: 2 })
  })
})

describe('Confirming review High 2 & Mediums 1–2: stateSchema getter and keeps.recorded preservation across assemble', () => {
  const StrictState = Schema.Struct({ x: Schema.Int })
  const LooseState = Schema.Struct({ x: Schema.Number })
  const LooseMid = Schema.Struct({ inner: LooseState })

  it('fixture 4: stateSchema present first read, absent subsequently yields stable owner and enforces State', () => {
    const base = Transition.make({
      state: StrictState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
    })
    let reads = 0
    const assembled = Transition.assemble({
      inputSchema: base.inputSchema,
      suppliedSchema: base.suppliedSchema,
      carried: [],
      when: base.when,
      writes: base.writes,
      emits: base.emits,
      ensures: base.ensures,
      get stateSchema() {
        return ++reads === 1 ? Option.some(StrictState) : Option.none()
      },
    })

    expect(reads).toBe(1)
    expect(Option.isSome(assembled.stateSchema)).toBe(true)
    expect(Option.isSome(assembled.keeps.written)).toBe(true)
    expect(assembled.keeps.owners).toHaveLength(1)
    expect(whyOf(Transition.step(assembled, { x: 1.5 }, {}))).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'x' })] }),
    })
    expect(whyOf(Transition.step(assembled, { x: 2 }, {}))).toEqual({
      ok: true,
      state: { x: 1 },
    })

    // Forged plain recorded.state cannot satisfy state admission when stateSchema and carried are empty
    expect(() =>
      Transition.assemble({
        stateSchema: Option.none(),
        inputSchema: Option.none(),
        suppliedSchema: Option.none(),
        carried: [],
        when: base.when,
        writes: [],
        emits: [],
        ensures: Option.none(),
        keeps: {
          recorded: {
            input: Option.none(),
            supplied: Option.none(),
            state: Option.some({
              written: Option.getOrThrow(base.keeps.written),
              owners: [],
            }),
          },
        },
      }),
    ).toThrow(/untrusted or forged keeps\.recorded/i)
  })

  it('fixture 5: Loaded -> bound -> assemble preserves all admission obligations without duplicating owners', async () => {
    const ChildStep = Transition.make({
      state: StrictState,
      input: Schema.Struct({ amount: Schema.Int, v: Schema.Int }),
      supplied: { limit: Schema.Int },
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    const encoded = structuredClone(await run(Artifact.encodeLoadable(ChildStep, { profile })))
    const loaded = Result.getOrThrow(
      Interpreter.load(
        {
          ...encoded,
          accepts: {
            input: [
              {
                _tag: 'Struct',
                fields: [
                  {
                    name: 'amount',
                    check: { _tag: 'Number', rules: [{ _tag: 'Int' }] },
                    optional: false,
                  },
                  {
                    name: 'v',
                    check: { _tag: 'Number', rules: [{ _tag: 'Finite' }] },
                    optional: false,
                  },
                ],
              },
            ],
            supplied: encoded.accepts.supplied,
          },
        },
        [],
      ),
    )

    const boundMachine = Machine.make({
      state: LooseState,
      transitions: { Set: loaded },
    })
    const bound = boundMachine.transitions.Set
    const reassembled = Transition.assemble({ ...bound })
    const reassembledTwice = Transition.assemble({ ...reassembled })

    // No duplicated owners across successive reassemblies (1 live LooseState + 1 recorded StrictState)
    expect(reassembled.keeps.owners).toHaveLength(2)
    expect(reassembledTwice.keeps.owners).toHaveLength(2)

    for (const target of [reassembled, reassembledTwice]) {
      // Valid control
      expect(whyOf(Transition.step(target, { x: 2 }, { amount: 1, v: 4 }, { limit: 3 }))).toEqual({
        ok: true,
        state: { x: 4 },
      })
      // Stricter recorded State enforced
      expect(whyOf(Transition.step(target, { x: 1.5 }, { amount: 1, v: 4 }, { limit: 3 }))).toEqual(
        {
          ok: false,
          why: Why.State({ at: [Segment.Field({ name: 'x' })] }),
        },
      )
      // Stricter recorded Written enforced
      expect(whyOf(Transition.step(target, { x: 2 }, { amount: 1, v: 1.5 }, { limit: 3 }))).toEqual(
        {
          ok: false,
          why: Why.Invalid({
            origin: Origin.Write({ target: ['x'] }),
            at: [Segment.Field({ name: 'x' })],
          }),
        },
      )
      // Recorded unused Input enforced
      expect(whyOf(Transition.step(target, { x: 2 }, { amount: 1.5, v: 4 }, { limit: 3 }))).toEqual(
        {
          ok: false,
          why: Why.Input(),
        },
      )
      // Recorded Supplied enforced
      expect(whyOf(Transition.step(target, { x: 2 }, { amount: 1, v: 4 }, { limit: 1.5 }))).toEqual(
        {
          ok: false,
          why: Why.Supplied(),
        },
      )
      // Read-once getter refused unrun
      const gIn = getterObject('amount', { v: 4 })
      expect(whyOf(Transition.step(target, { x: 2 }, gIn.obj as never, { limit: 3 }))).toEqual({
        ok: false,
        why: Why.Input(),
      })
      expect(gIn.calls()).toBe(0)
    }
  })

  it('fixture 6: Loaded -> lift -> states -> assemble preserves shifted state, input, and supplied admission', async () => {
    const ChildStep = Transition.make({
      state: StrictState,
      input: Schema.Struct({ amount: Schema.Int, v: Schema.Int }),
      supplied: { limit: Schema.Int },
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    const encoded = structuredClone(await run(Artifact.encodeLoadable(ChildStep, { profile })))
    const loaded = Result.getOrThrow(
      Interpreter.load(
        {
          ...encoded,
          accepts: {
            input: [
              {
                _tag: 'Struct',
                fields: [
                  {
                    name: 'amount',
                    check: { _tag: 'Number', rules: [{ _tag: 'Int' }] },
                    optional: false,
                  },
                  {
                    name: 'v',
                    check: { _tag: 'Number', rules: [{ _tag: 'Finite' }] },
                    optional: false,
                  },
                ],
              },
            ],
            supplied: encoded.accepts.supplied,
          },
        },
        [],
      ),
    )

    const lifted = Transition.lift(Path.from(LooseMid).inner, loaded)
    const midMachine = Machine.make({
      state: LooseMid,
      start: { inner: { x: 0 } },
      transitions: { Act: lifted },
    })
    const parent = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { mid: midMachine },
      }),
      transitions: () => ({}),
    })
    const reassembled = Transition.assemble({ ...parent.transitions.Act })
    const activeStart = parent.states.Active({ mid: { inner: { x: 2 } } })

    // Valid control
    expect(
      whyOf(
        Transition.step(
          reassembled,
          activeStart,
          { amount: 1, v: 5 } as never,
          { limit: 2 } as never,
        ),
      ),
    ).toEqual({
      ok: true,
      state: { _tag: 'Active', mid: { inner: { x: 5 } } },
    })
    // Wrong declared state -> Guard
    expect(
      whyOf(
        Transition.step(
          reassembled,
          parent.states.Idle(),
          { amount: 1, v: 5 } as never,
          { limit: 2 } as never,
        ),
      ),
    ).toEqual({ ok: false, why: Why.Guard({ answer: false }) })
    // Invalid stricter State at [mid, inner, x]
    expect(
      whyOf(
        Transition.step(
          reassembled,
          parent.states.Active({ mid: { inner: { x: 1.5 } } }),
          { amount: 1, v: 5 } as never,
          { limit: 2 } as never,
        ),
      ),
    ).toEqual({
      ok: false,
      why: Why.State({
        at: [
          Segment.Field({ name: 'mid' }),
          Segment.Field({ name: 'inner' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })
    // Invalid stricter Written at [mid, inner, x]
    expect(
      whyOf(
        Transition.step(
          reassembled,
          activeStart,
          { amount: 1, v: 1.5 } as never,
          { limit: 2 } as never,
        ),
      ),
    ).toEqual({
      ok: false,
      why: Why.Invalid({
        origin: Origin.Write({ target: ['mid', 'inner', 'x'] }),
        at: [
          Segment.Field({ name: 'mid' }),
          Segment.Field({ name: 'inner' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })
    // Recorded unused Input and Supplied still enforced
    expect(
      whyOf(
        Transition.step(
          reassembled,
          activeStart,
          { amount: 1.5, v: 5 } as never,
          { limit: 2 } as never,
        ),
      ),
    ).toEqual({ ok: false, why: Why.Input() })
    expect(
      whyOf(
        Transition.step(
          reassembled,
          activeStart,
          { amount: 1, v: 5 } as never,
          { limit: 1.5 } as never,
        ),
      ),
    ).toEqual({ ok: false, why: Why.Supplied() })
  })
})

describe('Confirming review High 3: Machine.each checks child starting-row state admission before guard/emits', () => {
  const StrictRow = Schema.Struct({ id: Schema.String, x: Schema.Int })
  const LooseRow = Schema.Struct({ id: Schema.String, x: Schema.Number })
  const LooseRows = Arr.keyed(LooseRow, each => each.id)
  const LooseOuter = Schema.Struct({ rows: LooseRows })
  const expectedRowStateAt = [
    Segment.Field({ name: 'rows' }),
    Segment.Key({ key: 'a' }),
    Segment.Field({ name: 'x' }),
  ]

  it('fixture 7: keyed child with zero writes and invalid starting row refuses with Why.State (held and plain)', async () => {
    const NoOp = Transition.make({
      state: StrictRow,
      input: Schema.Struct({}),
      apply: () => [],
    })
    const loadedNoOp = await loadTransition(NoOp)
    const child = Machine.make({ state: LooseRow, transitions: { Ping: loadedNoOp } })
    const parent = Machine.make({
      state: LooseOuter,
      transitions: Machine.each(Path.from(LooseOuter).rows, child).transitions,
    })

    // Valid control
    expect(
      whyOf(
        Machine.dispatch(
          parent,
          { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) },
          { _tag: 'Ping', input: { id: 'a' } as never },
        ),
      ).ok,
    ).toBe(true)

    // Invalid starting row on Keyed held list -> Why.State
    expect(
      whyOf(
        Machine.dispatch(
          parent,
          { rows: Keyed.make(LooseRows, [{ id: 'a', x: 1.5 }]) },
          { _tag: 'Ping', input: { id: 'a' } as never },
        ),
      ),
    ).toEqual({ ok: false, why: Why.State({ at: expectedRowStateAt }) })

    // Invalid starting row on plain array (non-held path) -> Why.State
    const PlainOuter = Schema.Struct({ rows: Schema.Array(LooseRow) })
    const plainPing = Transition.assemble({
      ...parent.transitions.Ping,
      stateSchema: Option.some(PlainOuter as never),
    })
    const plainList = { rows: [{ id: 'a', x: 1.5 }] }
    expect(whyOf(Transition.step(plainPing, plainList as never, { id: 'a' } as never))).toEqual({
      ok: false,
      why: Why.State({ at: expectedRowStateAt }),
    })
  })

  it('fixture 8: keyed child with unchanged patch and invalid starting row refuses with Why.State', async () => {
    const SameWrite = Transition.make({
      state: StrictRow,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, state.x)],
    })
    const loadedSame = await loadTransition(SameWrite)
    const child = Machine.make({ state: LooseRow, transitions: { Touch: loadedSame } })
    const parent = Machine.make({
      state: LooseOuter,
      transitions: Machine.each(Path.from(LooseOuter).rows, child).transitions,
    })

    // Valid starting row with unchanged patch succeeds
    const ok = Machine.dispatch(
      parent,
      { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) },
      { _tag: 'Touch', input: { id: 'a' } as never },
    )
    expect(Result.isSuccess(ok)).toBe(true)

    // Invalid starting row with unchanged patch refuses with Why.State
    expect(
      whyOf(
        Machine.dispatch(
          parent,
          { rows: Keyed.make(LooseRows, [{ id: 'a', x: 1.5 }]) },
          { _tag: 'Touch', input: { id: 'a' } as never },
        ),
      ),
    ).toEqual({ ok: false, why: Why.State({ at: expectedRowStateAt }) })
  })

  it('fixture 9: emit-only keyed child with invalid starting row refuses with Why.State before emission', async () => {
    const EmitOnly = Transition.make({
      state: StrictRow,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [Transition.emit('Observed', { x: state.x })],
    })
    const loadedEmit = await loadTransition(EmitOnly)
    const child = Machine.make({ state: LooseRow, transitions: { Report: loadedEmit } })
    const parent = Machine.make({
      state: LooseOuter,
      transitions: Machine.each(Path.from(LooseOuter).rows, child).transitions,
    })

    // Valid starting row emits record
    const ok = Result.getOrThrow(
      Machine.dispatch(
        parent,
        { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) },
        { _tag: 'Report', input: { id: 'a' } as never },
      ),
    )
    expect(ok.emitted).toEqual([{ _tag: 'Observed', x: 2 }])

    // Invalid starting row refuses with Why.State before EmitValues (no emission)
    const refused = Machine.dispatch(
      parent,
      { rows: Keyed.make(LooseRows, [{ id: 'a', x: 1.5 }]) },
      { _tag: 'Report', input: { id: 'a' } as never },
    )
    expect(whyOf(refused)).toEqual({ ok: false, why: Why.State({ at: expectedRowStateAt }) })
  })

  it('fixture 10: invalid addressed row with refusing guard matches direct child refusal precedence (Why.State before Guard/GuardRefused)', async () => {
    const GuardFalse = Transition.make({
      state: StrictRow,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.x, 99),
      apply: () => [],
    })
    const GuardRefuses = Transition.make({
      state: StrictRow,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(Num.add(state.x, Number.MAX_SAFE_INTEGER), 1),
      apply: () => [],
    })
    const loadedFalse = await loadTransition(GuardFalse, [Eq.isOp])
    const loadedRefuses = await loadTransition(GuardRefuses, [Eq.isOp, Num.addOp])
    const child = Machine.make({
      state: LooseRow,
      transitions: { GuardFalse: loadedFalse, GuardRefuses: loadedRefuses },
    })
    const parent = Machine.make({
      state: LooseOuter,
      transitions: Machine.each(Path.from(LooseOuter).rows, child).transitions,
    })

    // Direct child execution refuses Why.State before Guard (false) and before GuardRefused (safe-integer overflow)
    const directFalse = whyOf(Transition.step(loadedFalse, { id: 'a', x: 1.5 }, {}))
    const directRefuses = whyOf(Transition.step(loadedRefuses, { id: 'a', x: 1.5 }, {}))
    expect(directFalse).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'x' })] }),
    })
    expect(directRefuses).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'x' })] }),
    })

    // Lifted Machine.each matches direct precedence on both Keyed and plain arrays
    const PlainOuter = Schema.Struct({ rows: Schema.Array(LooseRow) })
    for (const tag of ['GuardFalse', 'GuardRefuses'] as const) {
      expect(
        whyOf(
          Machine.dispatch(
            parent,
            { rows: Keyed.make(LooseRows, [{ id: 'a', x: 1.5 }]) },
            { _tag: tag, input: { id: 'a' } as never },
          ),
        ),
      ).toEqual({ ok: false, why: Why.State({ at: expectedRowStateAt }) })

      const plainArm = Transition.assemble({
        ...parent.transitions[tag],
        stateSchema: Option.some(PlainOuter as never),
      })
      expect(
        whyOf(
          Transition.step(plainArm, { rows: [{ id: 'a', x: 1.5 }] } as never, { id: 'a' } as never),
        ),
      ).toEqual({ ok: false, why: Why.State({ at: expectedRowStateAt }) })
    }

    // Valid starting row still produces the child's Guard / GuardRefused as expected
    expect(
      whyOf(
        Machine.dispatch(
          parent,
          { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) },
          { _tag: 'GuardFalse', input: { id: 'a' } as never },
        ),
      ),
    ).toEqual({ ok: false, why: Why.Guard({ answer: false }) })
    const validGuardRefused = Machine.dispatch(
      parent,
      { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) },
      { _tag: 'GuardRefuses', input: { id: 'a' } as never },
    )
    expect(Result.isFailure(validGuardRefused) && validGuardRefused.failure.why._tag).toBe(
      'GuardRefused',
    )
  })
})

describe('Round 2 High 1: Unforgeable sealed Keeps.recorded carrier', () => {
  const StrictState = Schema.Struct({ x: Schema.Int })
  const LooseState = Schema.Struct({ x: Schema.Number })
  const EmptyInput = Schema.Struct({})

  const base = Transition.make({
    state: StrictState,
    input: EmptyInput,
    apply: ({ state }) => [Transition.set(state.x, 1)],
  })

  it('rejects forged plain keeps.recorded with real or fake WrittenStage, with or without live stateSchema', () => {
    const forgedPlain = {
      input: Option.none(),
      supplied: Option.none(),
      state: Option.some({
        written: Option.getOrThrow(base.keeps.written),
        owners: base.keeps.owners,
      }),
    }

    // Without live stateSchema: must throw untrusted/forged
    expect(() =>
      Transition.assemble({
        stateSchema: Option.none(),
        inputSchema: Option.none(),
        suppliedSchema: Option.none(),
        carried: [],
        when: base.when,
        writes: base.writes,
        emits: [],
        ensures: Option.none(),
        keeps: { recorded: forgedPlain },
      }),
    ).toThrow(/untrusted or forged keeps\.recorded/i)

    // With live stateSchema: must throw explicitly instead of silently discarding malformed recorded admission
    expect(() =>
      Transition.assemble({
        stateSchema: Option.some(LooseState),
        inputSchema: base.inputSchema,
        suppliedSchema: base.suppliedSchema,
        carried: [],
        when: base.when,
        writes: base.writes,
        emits: [],
        ensures: Option.none(),
        keeps: { recorded: forgedPlain },
      }),
    ).toThrow(/untrusted or forged keeps\.recorded/i)
  })

  it('rejects flipping WrittenStage getter carrier, spread-tampered recorded, Proxy recorded, and malformed keeps', async () => {
    const loaded = await loadTransition(base)
    let copyGetterReads = 0
    const flippingStage = {
      get copy() {
        copyGetterReads++
        return copyGetterReads === 1
          ? (given: unknown) => Result.succeed(given)
          : (given: unknown) => Result.succeed(given)
      },
      check: (_before: unknown, candidate: unknown) => Result.succeed(candidate),
      under: () => flippingStage,
    }

    expect(() =>
      Transition.assemble({
        stateSchema: Option.none(),
        inputSchema: Option.none(),
        suppliedSchema: Option.none(),
        carried: [],
        when: base.when,
        writes: [],
        emits: [],
        ensures: Option.none(),
        keeps: {
          recorded: {
            input: Option.none(),
            supplied: Option.none(),
            state: Option.some({
              written: flippingStage as never,
              owners: base.keeps.owners,
            }),
          },
        },
      }),
    ).toThrow(/untrusted or forged keeps\.recorded/i)
    expect(copyGetterReads).toBe(0)

    // Spread-tampered recorded (attempting to drop recorded.state) is unsealed and rejected
    expect(() =>
      Transition.assemble({
        ...loaded,
        stateSchema: Option.some(LooseState),
        keeps: {
          recorded: {
            ...loaded.keeps.recorded,
            state: Option.none(),
          },
        },
      }),
    ).toThrow(/untrusted or forged keeps\.recorded/i)

    // Proxy wrapping a real sealed recorded object has distinct identity and is rejected
    expect(() =>
      Transition.assemble({
        ...loaded,
        keeps: { recorded: new Proxy(loaded.keeps.recorded, {}) },
      }),
    ).toThrow(/untrusted or forged keeps\.recorded/i)

    // Malformed keeps (null / primitive / null recorded) rejected explicitly even with live stateSchema
    expect(() =>
      Transition.assemble({
        ...base,
        keeps: null as never,
      }),
    ).toThrow(/invalid keeps/i)
    expect(() =>
      Transition.assemble({
        ...base,
        keeps: { recorded: null as never },
      }),
    ).toThrow(/untrusted or forged keeps\.recorded/i)
  })

  it('reads flipping keeps getter once and preserves authentic sealed loaded admission', async () => {
    const loaded = await loadTransition(base)
    let keepsReads = 0
    const reassembled = Transition.assemble({
      stateSchema: Option.some(LooseState),
      inputSchema: Option.none(),
      suppliedSchema: Option.none(),
      carried: [],
      when: loaded.when,
      writes: loaded.writes,
      emits: loaded.emits,
      ensures: loaded.ensures,
      get keeps() {
        return ++keepsReads === 1 ? loaded.keeps : (null as never)
      },
    })

    expect(keepsReads).toBe(1)
    expect(whyOf(Transition.step(reassembled, { x: 1.5 }, {}))).toEqual({
      ok: false,
      why: Why.State({ at: [Segment.Field({ name: 'x' })] }),
    })
    expect(whyOf(Transition.step(reassembled, { x: 2 }, {}))).toEqual({
      ok: true,
      state: { x: 1 },
    })
  })
})

describe('Round 2 High 2 & Mediums 1–2: Starting-row agreement across readers, parentKeeps reassembly, and single starting check', () => {
  const StrictRow = Schema.Struct({ id: Schema.String, x: Schema.Int })
  const LooseRow = Schema.Struct({ id: Schema.String, x: Schema.Number })
  const StrictRows = Arr.keyed(StrictRow, r => r.id)
  const LooseRows = Arr.keyed(LooseRow, r => r.id)
  const StrictOuter = Schema.Struct({ rows: StrictRows })
  const LooseOuter = Schema.Struct({ rows: LooseRows })
  const PlainLooseOuter = Schema.Struct({ rows: Schema.Array(LooseRow) })

  it('High 2: eachGuardFold.judge (can / intent.can / affordances) enforces starting-row admission on held and plain lists', async () => {
    const NoOp = Transition.make({
      state: StrictRow,
      input: Schema.Struct({}),
      apply: () => [],
    })
    const loadedNoOp = await loadTransition(NoOp)
    const child = Machine.make({
      state: LooseRow,
      transitions: { Live: NoOp, Loaded: loadedNoOp },
    })
    const parent = Machine.make({
      state: LooseOuter,
      transitions: Machine.each(Path.from(LooseOuter).rows, child).transitions,
    })

    const badHeld = { rows: Keyed.make(LooseRows, [{ id: 'a', x: 1.5 }]) }
    const okHeld = { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) }
    const badPlain = { rows: [{ id: 'a', x: 1.5 }] }
    const okPlain = { rows: [{ id: 'a', x: 2 }] }

    for (const tag of ['Live', 'Loaded'] as const) {
      const arm = parent.transitions[tag]
      // Fold exposes RowKept obligation metadata for Compile and other readers
      const node = Path.nodeOf(arm.when)
      expect(node._tag).toBe('Rows')
      if (node._tag === 'Rows') {
        expect(Reflect.get(node.fold, EACH_ROW_KEY)).toBeDefined()
      }

      // Held Keyed list: invalid row -> False (with refusal) in can & intent.can, agreeing with step's Why.State
      const canBadHeld = Transition.can(arm, { state: badHeld, input: { id: 'a' } as never })
      expect(Verdict.isFalse(canBadHeld)).toBe(true)
      const intentCanBad = Machine.intent(arm).can({ state: badHeld, input: { id: 'a' } as never })
      expect(Verdict.isFalse(intentCanBad)).toBe(true)

      // Held Keyed list: valid row -> True
      expect(
        Verdict.isTrue(Transition.can(arm, { state: okHeld, input: { id: 'a' } as never })),
      ).toBe(true)

      // Held Keyed list: missing key input -> Unknown / pending
      expect(Verdict.isUnknown(Transition.can(arm, { state: badHeld }))).toBe(true)

      // Plain array: invalid row -> False, valid row -> True
      const plainArm = Transition.assemble({
        ...arm,
        stateSchema: Option.some(PlainLooseOuter as never),
      })
      expect(
        Verdict.isFalse(
          Transition.can(plainArm, { state: badPlain as never, input: { id: 'a' } as never }),
        ),
      ).toBe(true)
      expect(
        Verdict.isTrue(
          Transition.can(plainArm, { state: okPlain as never, input: { id: 'a' } as never }),
        ),
      ).toBe(true)
    }

    // Machine.affordances agrees (pending when key input is absent)
    expect(Machine.affordances(parent, badHeld).pending).toEqual(['Live', 'Loaded'])
  })

  it('Medium 1: Machine.each where ParentRow === ChildRow still enforces child row admission after reassembly with a broader stateSchema', () => {
    const child = Machine.make({
      state: StrictRow,
      transitions: {
        SetX: Transition.make({
          state: StrictRow,
          input: Schema.Struct({ v: Schema.Number }),
          apply: ({ state, input }) => [Transition.set(state.x, input.v as never)],
        }),
      },
    })
    // Originally ParentRow === ChildRow (StrictRow): parentKeeps would have omitted row checks!
    const strictParent = Machine.make({
      state: StrictOuter,
      transitions: Machine.each(Path.from(StrictOuter).rows, child).transitions,
    })

    // Reassemble with a broader stateSchema (LooseRow allows non-integer numbers)
    const broadened = Transition.assemble({
      ...strictParent.transitions.SetX,
      stateSchema: Option.some(LooseOuter as never),
    })
    const broadenedPlain = Transition.assemble({
      ...strictParent.transitions.SetX,
      stateSchema: Option.some(PlainLooseOuter as never),
    })

    // Valid control succeeds
    expect(
      whyOf(
        Transition.step(
          broadened,
          { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) } as never,
          { id: 'a', v: 3 } as never,
        ),
      ).ok,
    ).toBe(true)

    // Invalid starting row (1.5) must still be refused with Why.State on both held and plain lists
    expect(
      whyOf(
        Transition.step(
          broadened,
          { rows: Keyed.make(LooseRows, [{ id: 'a', x: 1.5 }]) } as never,
          { id: 'a', v: 3 } as never,
        ),
      ),
    ).toEqual({
      ok: false,
      why: Why.State({
        at: [
          Segment.Field({ name: 'rows' }),
          Segment.Key({ key: 'a' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })
    expect(
      whyOf(
        Transition.step(
          broadenedPlain,
          { rows: [{ id: 'a', x: 1.5 }] } as never,
          { id: 'a', v: 3 } as never,
        ),
      ),
    ).toEqual({
      ok: false,
      why: Why.State({
        at: [
          Segment.Field({ name: 'rows' }),
          Segment.Key({ key: 'a' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })

    // Partial judgment agrees on invalid starting row after broadening
    expect(
      Verdict.isFalse(
        Transition.can(broadened, {
          state: { rows: Keyed.make(LooseRows, [{ id: 'a', x: 1.5 }]) } as never,
          input: { id: 'a', v: 3 } as never,
        }),
      ),
    ).toBe(true)

    // Invalid post-write value (2 -> 2.5) must still be refused with Why.Invalid
    expect(
      whyOf(
        Transition.step(
          broadened,
          { rows: Keyed.make(LooseRows, [{ id: 'a', x: 2 }]) } as never,
          { id: 'a', v: 2.5 } as never,
        ),
      ),
    ).toEqual({
      ok: false,
      why: Why.Invalid({
        origin: Origin.Write({ target: ['rows'] }),
        at: [
          Segment.Field({ name: 'rows' }),
          Segment.Key({ key: 'a' }),
          Segment.Field({ name: 'x' }),
        ],
      }),
    })
  })

  it('Medium 2: changed row executes starting-row check once (no duplicate written.copy(before) in keepingRows)', () => {
    const seen = new Map<number, number>()
    const CountedInt = Schema.Number.check(
      Schema.makeFilter(n => {
        seen.set(n, (seen.get(n) ?? 0) + 1)
        return Number.isInteger(n)
      }),
    )
    // Include a mutable Date field so `before` is not cached as immutable by `passedOf`,
    // ensuring any duplicate `written.copy(before)` call in `keepingRows` is directly observed.
    const CountedRow = Schema.Struct({ id: Schema.String, x: CountedInt, at: Schema.Date })
    const LooseDateRow = Schema.Struct({ id: Schema.String, x: Schema.Number, at: Schema.Date })
    const LooseDateRows = Arr.keyed(LooseDateRow, r => r.id)
    const LooseDateOuter = Schema.Struct({ rows: LooseDateRows })
    const child = Machine.make({
      state: CountedRow,
      transitions: {
        Inc: Transition.make({
          state: CountedRow,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, Num.add(state.x, 1))],
        }),
      },
    })
    const parent = Machine.make({
      state: LooseDateOuter,
      transitions: Machine.each(Path.from(LooseDateOuter).rows, child).transitions,
    })

    seen.clear()
    const stepped = Machine.dispatch(
      parent,
      { rows: Keyed.make(LooseDateRows, [{ id: 'a', x: 2, at: new Date(1000) }]) },
      { _tag: 'Inc', input: { id: 'a' } as never },
    )
    expect(Result.isSuccess(stepped)).toBe(true)
    // Starting value 2 checked exactly once (in eachGuardFold), written value 3 checked exactly once (in keepingRows)
    expect(seen.get(2)).toBe(1)
    expect(seen.get(3)).toBe(1)
  })
})

describe('W12 item 80 (a): Cross-transform feature matrix (loaded x bound x lifted x each x states x stricter child x overlapping writes x flipping nested input/supplied)', () => {
  const StrictRow = Schema.Struct({ id: Schema.String, x: Schema.Int, note: Schema.String })
  const LooseRow = Schema.Struct({ id: Schema.String, x: Schema.Number, note: Schema.String })
  const LooseRows = Arr.keyed(LooseRow, r => r.id)
  const BoxState = Schema.Struct({ rows: LooseRows })
  const OuterState = Schema.Struct({ box: BoxState })

  it('preserves obligations across loaded -> bound -> each (flat, nested colliding key, opaque fallback) -> lift -> states -> reassemble', async () => {
    // 1. Flat input loaded child with stricter Int row + supplied check
    const FlatChild = Transition.make({
      state: StrictRow,
      input: Schema.Struct({ v: Schema.Int, tag: Schema.Int }),
      supplied: { limit: Schema.Int },
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    // 2. Colliding key (`id`) nested input loaded child
    const CollidingChild = Transition.make({
      state: StrictRow,
      input: Schema.Struct({ id: Schema.Int, v: Schema.Int }),
      supplied: { limit: Schema.Int },
      apply: ({ state, input }) => [Transition.set(state.x, input.v)],
    })
    // 3. Opaque fallback child (exercises steppedField / fallback path in Machine.each)
    const OpaqueChild = Transition.opaque({
      name: 'bumpNote',
      state: StrictRow,
      input: Schema.Struct({ suffix: Schema.String }),
      reads: ({ state, input }) => [state.note, input.suffix],
      writes: ({ state }) => [state.note],
      run: (s, i) => ({ ...s, note: `${s.note}:${i.suffix}` }),
    })

    const loadedFlat = await loadTransition(FlatChild)
    const loadedColliding = await loadTransition(CollidingChild)

    const childMachine = Machine.make({
      state: LooseRow,
      transitions: {
        Flat: loadedFlat,
        Colliding: loadedColliding,
        Opaque: OpaqueChild,
      },
    })
    const boxMachine = Machine.make({
      state: BoxState,
      start: { rows: Keyed.make(LooseRows, []) },
      transitions: Machine.each(Path.from(BoxState).rows, childMachine).transitions,
    })
    const liftedBox = Machine.make({
      state: OuterState,
      start: { box: { rows: Keyed.make(LooseRows, []) } },
      transitions: Machine.lift(Path.from(OuterState).box, boxMachine).transitions,
    })
    const topMachine = Machine.make({
      states: Machine.states({
        Off: {},
        On: { outer: liftedBox },
      }),
      transitions: () => ({}),
    })

    const flatArm = Transition.assemble({ ...topMachine.transitions.Flat })
    const collidingArm = Transition.assemble({ ...topMachine.transitions.Colliding })
    const opaqueArm = Transition.assemble({ ...topMachine.transitions.Opaque })

    const mkOn = (x: number) =>
      topMachine.states.On({
        outer: { box: { rows: Keyed.make(LooseRows, [{ id: 'r1', x, note: 'hi' }]) } },
      })

    // Valid controls
    expect(
      whyOf(
        Transition.step(
          flatArm,
          mkOn(2),
          { id: 'r1', v: 7, tag: 1 } as never,
          { limit: 5 } as never,
        ),
      ).ok,
    ).toBe(true)
    expect(
      whyOf(
        Transition.step(
          collidingArm,
          mkOn(2),
          { id: 'r1', input: { id: 9, v: 8 } } as never,
          { limit: 5 } as never,
        ),
      ).ok,
    ).toBe(true)
    expect(whyOf(Transition.step(opaqueArm, mkOn(2), { id: 'r1', suffix: 'ok' } as never)).ok).toBe(
      true,
    )

    // Wrong phase -> Guard
    expect(
      whyOf(
        Transition.step(
          flatArm,
          topMachine.states.Off(),
          { id: 'r1', v: 7, tag: 1 } as never,
          { limit: 5 } as never,
        ),
      ),
    ).toEqual({ ok: false, why: Why.Guard({ answer: false }) })

    // Stricter child Int starting row inside outer Number -> Why.State across all three (flat, colliding, opaque)
    const matrixCases: ReadonlyArray<{
      readonly arm: Transition.Transition<unknown, unknown, unknown, unknown>
      readonly input: unknown
      readonly supplied: unknown
    }> = [
      {
        arm: flatArm as unknown as Transition.Transition<unknown, unknown, unknown, unknown>,
        input: { id: 'r1', v: 7, tag: 1 },
        supplied: { limit: 5 },
      },
      {
        arm: collidingArm as unknown as Transition.Transition<unknown, unknown, unknown, unknown>,
        input: { id: 'r1', input: { id: 9, v: 8 } },
        supplied: { limit: 5 },
      },
      {
        arm: opaqueArm as unknown as Transition.Transition<unknown, unknown, unknown, unknown>,
        input: { id: 'r1', suffix: 'ok' },
        supplied: undefined,
      },
    ]
    for (const { arm, input, supplied } of matrixCases) {
      expect(whyOf(Transition.step(arm, mkOn(1.5), input, supplied))).toEqual({
        ok: false,
        why: Why.State({
          at: [
            Segment.Field({ name: 'outer' }),
            Segment.Field({ name: 'box' }),
            Segment.Field({ name: 'rows' }),
            Segment.Key({ key: 'r1' }),
            Segment.Field({ name: 'x' }),
          ],
        }),
      })
      // Partial judgment agrees
      expect(
        Verdict.isFalse(
          Transition.can(arm, {
            state: mkOn(1.5),
            input,
            ...(supplied === undefined ? {} : { supplied }),
          }),
        ),
      ).toBe(true)
    }

    // Flipping nested input and supplied proxies read once (no TOCTOU across nested colliding input)
    const nestedV = incrementingProxy('v')
    const supLimit = incrementingProxy('limit')
    const steppedColliding = Transition.step(
      collidingArm,
      mkOn(2),
      { id: 'r1', input: { id: 9, v: 3 } } as never,
      supLimit.proxy as never,
    )
    expect(Result.isSuccess(steppedColliding)).toBe(true)
    expect(supLimit.getCalls() + supLimit.descCalls()).toBeLessThanOrEqual(1)

    const steppedNestedProxy = Transition.step(
      collidingArm,
      mkOn(2),
      {
        id: 'r1',
        input: new Proxy(
          { id: 9, v: 3 },
          {
            get(target, prop, receiver) {
              if (prop === 'v') return nestedV.proxy.v
              return Reflect.get(target, prop, receiver)
            },
            getOwnPropertyDescriptor(target, prop) {
              if (prop === 'v') return Reflect.getOwnPropertyDescriptor(nestedV.proxy, 'v')
              return Reflect.getOwnPropertyDescriptor(target, prop)
            },
          },
        ),
      } as never,
      { limit: 5 } as never,
    )
    expect(Result.isSuccess(steppedNestedProxy)).toBe(true)
    expect(nestedV.getCalls() + nestedV.descCalls()).toBeLessThanOrEqual(1)

    // Overlapping writes still rejected at Transition.assemble even after full transform chain
    expect(() =>
      Transition.assemble({
        ...flatArm,
        writes: [...flatArm.writes, ...flatArm.writes],
      }),
    ).toThrow(/duplicate write target/i)
  })
})
