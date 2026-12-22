/**
 * Soundness regression tests for H1-H9 (and H6 replay half) of the second
 * fresh machine-core soundness pass
 * (`docs/design/metakit/probes/soundness-machine2-2026-12-06.md`).
 *
 * `pnpm mutate packages/metakit/test/soundness-machine2b.mutations.ts`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Expr, Num, Ord, Path, Sets, Transition } from '../src/index.js'
import * as Compile from '../src/compile.js'
import * as Text from '../src/domain/text.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import * as Lowered from '../src/lowered.js'
import * as LoweredObserved from '../src/loweredObserved.js'
import * as Machine from '../src/machine.js'
import { isHeldList } from '../src/pathStore.js'
import { observedPlanOf } from '../src/transitionObserve.js'

const folder = join(import.meta.dirname, `.soundness-machine2b-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let written = 0
const printed = async <F extends (...args: never) => unknown>(compiled: F): Promise<F> => {
  const file = join(folder, `step${written++}.mjs`)
  writeFileSync(file, Compile.source(compiled))
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return mod.default
}

const decodeWrites = Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))
const decodeWritesResult = Schema.decodeUnknownResult(Schema.Array(Machine.ObservedWrite))

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Strict structural diff distinguishing Option, Keyed/KeyedTable, Set, arrays, own keys, undefined, NaN, Infinity, -0. */
const strictDiff = (
  left: unknown,
  right: unknown,
  at = '$',
  checkHeldList = true,
): string | undefined => {
  if (Object.is(left, right)) return undefined
  if (Option.isOption(left) || Option.isOption(right)) {
    if (!Option.isOption(left) || !Option.isOption(right)) {
      return `${at}: Option mismatch (${String(Option.isOption(left))} vs ${String(Option.isOption(right))})`
    }
    if (Option.isNone(left) && Option.isNone(right)) return undefined
    if (Option.isSome(left) && Option.isSome(right)) {
      return strictDiff(left.value, right.value, `${at}.value`, checkHeldList)
    }
    return `${at}: Option None vs Some`
  }
  if (checkHeldList && (isHeldList(left) || isHeldList(right))) {
    if (!isHeldList(left) || !isHeldList(right)) return `${at}: HeldList mismatch`
    if (left.keyField !== right.keyField) {
      return `${at}: HeldList keyField ${left.keyField} vs ${right.keyField}`
    }
    return strictDiff(left.toArray(), right.toArray(), `${at}[HeldList]`, checkHeldList)
  }
  if (Lowered.isTable(left) || Lowered.isTable(right)) {
    if (!Lowered.isTable(left) || !Lowered.isTable(right)) return `${at}: KeyedTable mismatch`
    if (left.keyField !== right.keyField) {
      return `${at}: KeyedTable keyField ${left.keyField} vs ${right.keyField}`
    }
    return strictDiff(left.toArray(), right.toArray(), `${at}[KeyedTable]`, checkHeldList)
  }
  if (left instanceof Set || right instanceof Set) {
    if (!(left instanceof Set) || !(right instanceof Set)) return `${at}: Set mismatch`
    if (left.size !== right.size) return `${at}: Set size ${left.size} vs ${right.size}`
    for (const item of left) {
      if (!right.has(item)) return `${at}: Set missing ${String(item)}`
    }
    return undefined
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return `${at}: Array mismatch`
    if (left.length !== right.length) return `${at}: length ${left.length} vs ${right.length}`
    for (let i = 0; i < left.length; i++) {
      const diff = strictDiff(left[i], right[i], `${at}[${i}]`, checkHeldList)
      if (diff !== undefined) return diff
    }
    return undefined
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left).sort()
    const rightKeys = Object.keys(right).sort()
    if (leftKeys.length !== rightKeys.length || leftKeys.some((k, i) => k !== rightKeys[i])) {
      return `${at}: own keys [${leftKeys.join(',')}] vs [${rightKeys.join(',')}]`
    }
    for (const key of leftKeys) {
      const diff = strictDiff(left[key], right[key], `${at}.${key}`, checkHeldList)
      if (diff !== undefined) return diff
    }
    return undefined
  }
  return `${at}: ${String(left)} !== ${String(right)}`
}

/** Convert interpreter state to cold-page representation (plain Options, KeyedTables, Sets kept). */
const toColdPage = (value: unknown, plan?: LoweredObserved.ObservedPlan): unknown => {
  const convert = (v: unknown): unknown => {
    if (Option.isOption(v)) {
      return Option.match(v, {
        onNone: () => ({ _tag: 'None' }),
        onSome: inner => ({ _tag: 'Some', value: convert(inner) }),
      })
    }
    if (v instanceof Set) return new Set([...v].map(convert))
    if (isHeldList(v)) return v.toArray().map(convert)
    if (Array.isArray(v)) return v.map(convert)
    if (isRecord(v)) {
      return Object.fromEntries(Object.keys(v).map(k => [k, convert(v[k])]))
    }
    return v
  }
  const plain = convert(value)
  return plan === undefined ? plain : LoweredObserved.hold(plain, plan)
}

const jsonPlan = (schema: Schema.Top): LoweredObserved.ObservedPlan => {
  const plan = observedPlanOf(schema)
  expect(plan).toBeDefined()
  return JSON.parse(JSON.stringify(plan))
}

describe('H1: Compile wraps Option on absent optionalKey(Option), patch rows, and ByVariant union fields', () => {
  it('H1 #1: Transition.set on absent optionalKey(Option(String)) wraps non-null and leaves null absent', async () => {
    const State = Schema.Struct({
      note: Schema.optionalKey(Schema.Option(Schema.String)),
    })
    const Input = Schema.Struct({ val: Schema.NullOr(Schema.String) })
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.note, input.val)],
    })
    const compiled = Compile.transition(t)
    const lowered = await printed(compiled)

    // Absent key + non-null write -> Some('hello')
    const refSome = Result.getOrThrow(Transition.step(t, {}, { val: 'hello' }))
    const inSome = compiled({}, { val: 'hello' })
    const lowSome = lowered({}, { val: 'hello' })
    expect(refSome.state).toEqual({ note: Option.some('hello') })
    expect(inSome).toEqual({
      ok: true,
      state: { note: Option.some('hello') },
      emitted: [],
      writes: [['note']],
    })
    expect(lowSome).toEqual({
      ok: true,
      state: { note: { _tag: 'Some', value: 'hello' } },
      emitted: [],
      writes: [['note']],
    })

    // Absent key + null write -> stays absent (no-op identity)
    const empty: Compile.Held<typeof State.Type> = {}
    const refNull = Result.getOrThrow(Transition.step(t, {}, { val: null }))
    const inNull = compiled(empty, { val: null })
    const lowNull = lowered(empty, { val: null })
    expect(Object.hasOwn(refNull.state, 'note')).toBe(false)
    // The first step copies the page's own state (row 240); a step from the copy gives it back.
    expect(inNull.ok && inNull.state).toEqual(empty)
    expect(lowNull).toEqual(inNull)
    if (!inNull.ok || !lowNull.ok) throw new Error('a no-op was refused')
    const inAgain = compiled(inNull.state, { val: null })
    const lowAgain = lowered(lowNull.state, { val: null })
    expect(inAgain.ok && inAgain.state === inNull.state).toBe(true)
    expect(lowAgain.ok && lowAgain.state === lowNull.state).toBe(true)

    // Present Some -> null write -> None; present None -> null write -> no-op identity
    const heldSome: Compile.Held<typeof State.Type> = { note: { _tag: 'Some', value: 'hello' } }
    const lowClear = lowered(heldSome, { val: null })
    const inClear = compiled(heldSome, { val: null })
    expect(inClear.ok && inClear.state).toEqual({ note: Option.none() })
    expect(lowClear.ok && lowClear.state).toEqual({ note: { _tag: 'None' } })

    const heldNone: Compile.Held<typeof State.Type> = { note: { _tag: 'None' } }
    // The first step copies the page's own state (row 240); a step from the copy gives it back.
    for (const [held, val] of [
      [heldNone, null],
      [heldSome, 'hello'],
    ] as const) {
      const first = lowered(held, { val })
      if (!first.ok) throw new Error('a no-op was refused')
      expect(first.state).toEqual(held)
      const again = lowered(first.state, { val })
      expect(again.ok && again.state === first.state).toBe(true)
    }
  })

  it('H1 #2: Transition.patch on keyed row with absent optionalKey(Option(String)) wraps non-null and leaves null absent', async () => {
    const Row = Schema.Struct({
      id: Schema.String,
      note: Schema.optionalKey(Schema.Option(Schema.String)),
    })
    const Items = Arr.keyed(Row, r => r.id)
    const State = Schema.Struct({ items: Items })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({ id: Schema.String, note: Schema.NullOr(Schema.String) }),
      apply: ({ state, input }) => [
        Transition.patch(state.items, input.id, () => ({ note: input.note })),
      ],
    })
    const compiled = Compile.transition(t)
    const lowered = await printed(compiled)

    const s0Interp = { items: Keyed.make(Items, [{ id: '1' }]) }
    const s0Page: Compile.Held<typeof State.Type> = { items: Lowered.keyed('id', [{ id: '1' }]) }

    const refSome = Result.getOrThrow(Transition.step(t, s0Interp, { id: '1', note: 'hello' }))
    const inSome = compiled(s0Page, { id: '1', note: 'hello' })
    const lowSome = lowered(s0Page, { id: '1', note: 'hello' })
    expect(refSome.state.items.toArray()).toEqual([{ id: '1', note: Option.some('hello') }])
    expect(inSome.ok && inSome.state.items.toArray()).toEqual([
      { id: '1', note: Option.some('hello') },
    ])
    expect(lowSome.ok && lowSome.state.items.toArray()).toEqual([
      { id: '1', note: { _tag: 'Some', value: 'hello' } },
    ])

    // Absent key + null -> stays absent (no-op identity)
    const inNull = compiled(s0Page, { id: '1', note: null })
    const lowNull = lowered(s0Page, { id: '1', note: null })
    // The first step copies the page's own state (row 240); a step from the copy gives it back.
    if (!inNull.ok || !lowNull.ok) throw new Error('a no-op was refused')
    const inAgain = compiled(inNull.state, { id: '1', note: null })
    const lowAgain = lowered(lowNull.state, { id: '1', note: null })
    expect(inAgain.ok && inAgain.state === inNull.state).toBe(true)
    expect(lowAgain.ok && lowAgain.state === lowNull.state).toBe(true)
  })

  it('H1 #3: ByVariant union where variant A has optionalKey(Option) (absent) and variant B has NullOr', async () => {
    const VarA = Schema.TaggedStruct('A', {
      shared: Schema.optionalKey(Schema.Option(Schema.String)),
    })
    const VarB = Schema.TaggedStruct('B', { shared: Schema.NullOr(Schema.String) })
    const State = Schema.Union([VarA, VarB])
    const t = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.NullOr(Schema.String) }),
      apply: ({ state, input }) => [
        Transition.set(
          Path.compose(state, Path.make<typeof State.Type, string | null>(['shared'])),
          input.v,
        ),
      ],
    })
    const compiled = Compile.transition(t)
    const lowered = await printed(compiled)

    // Variant A with absent shared -> wraps in Some
    const sA: Compile.Held<typeof State.Type> = { _tag: 'A' }
    const refA = Result.getOrThrow(Transition.step(t, { _tag: 'A' }, { v: 'hello' }))
    const inA = compiled(sA, { v: 'hello' })
    const lowA = lowered(sA, { v: 'hello' })
    expect(refA.state).toEqual({ _tag: 'A', shared: Option.some('hello') })
    expect(inA.ok && inA.state).toEqual({ _tag: 'A', shared: Option.some('hello') })
    expect(lowA.ok && lowA.state).toEqual({ _tag: 'A', shared: { _tag: 'Some', value: 'hello' } })

    // Variant A with absent shared + null -> stays absent (no-op)
    const lowANull = lowered(sA, { v: null })
    if (!lowANull.ok) throw new Error('a no-op was refused')
    // The first step copies the page's own state (row 240); a step from the copy gives it back.
    const lowAgain = lowered(lowANull.state, { v: null })
    expect(lowAgain.ok && lowAgain.state === lowANull.state).toBe(true)

    // Variant B -> raw string, not wrapped in Option
    const sB: Compile.Held<typeof State.Type> = { _tag: 'B', shared: null }
    const inB = compiled(sB, { v: 'hello' })
    const lowB = lowered(sB, { v: 'hello' })
    expect(inB.ok && inB.state).toEqual({ _tag: 'B', shared: 'hello' })
    expect(lowB).toEqual(inB)
  })
})

describe('H2: Compile preserves nested Option holds in structs, keyed rows, and Machine.states child start states', () => {
  it('H2 #1: Struct holding Option written whole from plain input', async () => {
    const Box = Schema.Struct({ note: Schema.Option(Schema.String) })
    const State = Schema.Struct({ box: Box })
    const PlainBox = Schema.Struct({ note: Schema.NullOr(Schema.String) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({ box: PlainBox }),
      // @ts-expect-error raw nullable field held as Option by write hold plan
      apply: ({ state, input }) => [Transition.set(state.box, input.box)],
    })
    const compiled = Compile.transition(t)
    const lowered = await printed(compiled)

    const s0Page: Compile.Held<typeof State.Type> = { box: { note: { _tag: 'None' } } }
    const ref = Result.getOrThrow(
      Transition.step(t, { box: { note: Option.none() } }, { box: { note: 'hi' } }),
    )
    const inProc = compiled(s0Page, { box: { note: 'hi' } })
    const low = lowered(s0Page, { box: { note: 'hi' } })
    expect(ref.state).toEqual({ box: { note: Option.some('hi') } })
    expect(inProc.ok && inProc.state).toEqual({ box: { note: Option.some('hi') } })
    expect(low.ok && low.state).toEqual({ box: { note: { _tag: 'Some', value: 'hi' } } })
  })

  it('H2 #2: Struct holding both Keyed list and Option written whole', async () => {
    const Row = Schema.Struct({ id: Schema.String })
    const Items = Arr.keyed(Row, r => r.id)
    const Box = Schema.Struct({
      note: Schema.Option(Schema.String),
      items: Items,
    })
    const State = Schema.Struct({ box: Box })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        // @ts-expect-error raw struct fields held as Option and Keyed by write hold plan
        Transition.set(state.box, { note: 'hi', items: [{ id: '1' }] }),
      ],
    })
    const compiled = Compile.transition(t)
    const lowered = await printed(compiled)

    const s0Page: Compile.Held<typeof State.Type> = {
      box: { note: { _tag: 'None' }, items: Lowered.keyed('id', []) },
    }
    const inProc = compiled(s0Page, {})
    const low = lowered(s0Page, {})
    expect(inProc.ok).toBe(true)
    expect(low.ok).toBe(true)
    if (low.ok) {
      expect(low.state.box.note).toEqual({ _tag: 'Some', value: 'hi' })
      expect(Lowered.isTable(low.state.box.items)).toBe(true)
      expect(low.state.box.items.toArray()).toEqual([{ id: '1' }])
    }
  })

  it('H2 #3: Keyed list whose rows declare Option written whole from plain array', async () => {
    const Row = Schema.Struct({ id: Schema.String, note: Schema.Option(Schema.String) })
    const Items = Arr.keyed(Row, r => r.id)
    const State = Schema.Struct({ items: Items })
    const RawRow = Schema.Struct({ id: Schema.String, note: Schema.NullOr(Schema.String) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({ rows: Schema.Array(RawRow) }),
      // @ts-expect-error raw rows held as Keyed with Option fields by write hold plan
      apply: ({ state, input }) => [Transition.set(state.items, input.rows)],
    })
    const compiled = Compile.transition(t)
    const lowered = await printed(compiled)

    const s0Page: Compile.Held<typeof State.Type> = { items: Lowered.keyed('id', []) }
    const inp = {
      rows: [
        { id: '1', note: 'hello' },
        { id: '2', note: null },
      ],
    }
    const low = lowered(s0Page, inp)
    const inProc = compiled(s0Page, inp)
    expect(low.ok).toBe(true)
    expect(inProc.ok).toBe(true)
    if (low.ok && inProc.ok) {
      expect(Lowered.isTable(low.state.items)).toBe(true)
      expect(low.state.items.toArray()).toEqual([
        { id: '1', note: { _tag: 'Some', value: 'hello' } },
        { id: '2', note: { _tag: 'None' } },
      ])
      expect(inProc.state.items.toArray()).toEqual([
        { id: '1', note: Option.some('hello') },
        { id: '2', note: Option.none() },
      ])
    }
  })

  it('H2 #4: Machine.states entering state with child whose start holds Option and nested Keyed+Option rows', async () => {
    const Row = Schema.Struct({
      id: Schema.String,
      qty: Schema.Number,
      note: Schema.Option(Schema.String),
    })
    const RowMachine = Machine.make({
      state: Row,
      transitions: {
        Bump: Transition.make({
          state: Row,
          input: Schema.Struct({ by: Schema.Int }),
          when: ({ state, input }) => Ord.gt(Num.add(state.qty, input.by), 0),
          apply: ({ state, input }) => [Transition.add(state.qty, input.by)],
        }),
      },
    })
    const Items = Arr.keyed(Row, r => r.id)
    const Inner = Machine.make({
      states: Machine.states({
        Open: { items: Machine.each(Items, RowMachine), label: Schema.Option(Schema.String) },
        Closed: { total: Schema.Number },
      }),
      start: ({ state }) =>
        state.Open({
          items: Keyed.make(Items, [
            { id: 'r1', qty: 1, note: Option.none() },
            { id: 'r2', qty: 2, note: Option.some('init') },
          ]),
          label: Option.some('initial'),
        }),
      transitions: ({ state, on }) => ({
        Close: on(Schema.Struct({}))
          .from(state.Open)
          .to(state.Closed, () => ({ total: 0 })),
      }),
    })
    const Outer = Machine.make({
      states: Machine.states({
        Idle: {},
        Working: { inner: Inner },
      }),
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({
        Start: from(state.Idle).to(state.Working),
      }),
    })

    const compiled = Compile.machine(Outer)
    const lowered = await printed(compiled)
    const s0 = Option.getOrThrow(Outer.start)
    const disp = Result.getOrThrow(Machine.dispatch(Outer, s0, { _tag: 'Start', input: {} }))
    const inProc = compiled(s0, { _tag: 'Start', input: {} })
    const low = lowered(s0, { _tag: 'Start', input: {} })

    expect(inProc.ok).toBe(true)
    expect(low.ok).toBe(true)
    if (low.ok && inProc.ok && low.state._tag === 'Working' && low.state.inner._tag === 'Open') {
      expect(low.state.inner.label).toEqual({ _tag: 'Some', value: 'initial' })
      expect(Lowered.isTable(low.state.inner.items)).toBe(true)
      expect(low.state.inner.items.toArray()).toEqual([
        { id: 'r1', qty: 1, note: { _tag: 'None' } },
        { id: 'r2', qty: 2, note: { _tag: 'Some', value: 'init' } },
      ])
      expect(
        strictDiff(toColdPage(disp.state, jsonPlan(Outer.stateSchema)), low.state, '$', false),
      ).toBeUndefined()
    }
  })
})

describe('H3: Compile rekeys when copying a Keyed list into a target keyed by a different field', () => {
  it('rekeys Keyed(id) -> Keyed(sku) and refuses duplicate sku', async () => {
    const Row = Schema.Struct({ id: Schema.String, sku: Schema.String })
    const ById = Arr.keyed(Row, r => r.id)
    const BySku = Arr.keyed(Row, r => r.sku)
    const State = Schema.Struct({ byId: ById, bySku: BySku })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      // @ts-expect-error copying Keyed(id) into Keyed(sku) triggers rekeying at runtime
      apply: ({ state }) => [Transition.set(state.bySku, state.byId)],
    })
    const compiled = Compile.transition(t)
    const lowered = await printed(compiled)

    // Duplicate sku across distinct ids -> Evaluation(duplicate-key) on "sku"
    const dupRows = [
      { id: '1', sku: 'S1' },
      { id: '2', sku: 'S1' },
    ]
    const dupInterp = { byId: Keyed.make(ById, dupRows), bySku: Keyed.make(BySku, []) }
    const dupPage: Compile.Held<typeof State.Type> = {
      byId: Lowered.keyed('id', dupRows),
      bySku: Lowered.keyed('sku', []),
    }
    const refDup = Transition.step(t, dupInterp, {})
    const inDup = compiled(dupPage, {})
    const lowDup = lowered(dupPage, {})
    expect(Result.isFailure(refDup)).toBe(true)
    expect(inDup.ok).toBe(false)
    expect(lowDup.ok).toBe(false)
    if (!lowDup.ok && !inDup.ok) {
      expect(lowDup.why._tag).toBe('Evaluation')
      expect(lowDup.why).toEqual(inDup.why)
      if (lowDup.why._tag === 'Evaluation') {
        expect(lowDup.why.refusal.reason).toBe('duplicate-key')
        expect(lowDup.why.refusal.detail).toContain('"sku"')
      }
    }

    // Distinct skus -> target table has keyField === 'sku'
    const okRows = [{ id: '1', sku: 'S1' }]
    const okPage: Compile.Held<typeof State.Type> = {
      byId: Lowered.keyed('id', okRows),
      bySku: Lowered.keyed('sku', []),
    }
    const inOk = compiled(okPage, {})
    const lowOk = lowered(okPage, {})
    expect(inOk.ok).toBe(true)
    expect(lowOk.ok).toBe(true)
    if (lowOk.ok && inOk.ok) {
      expect(Lowered.isTable(lowOk.state.bySku)).toBe(true)
      expect(lowOk.state.bySku.keyField).toBe('sku')
      expect(inOk.state.bySku.keyField).toBe('sku')
      expect(lowOk.state.bySku.toArray()).toEqual(okRows)
    }

    // Also test conditional If branch mixing Keyed(sku) and Keyed(id) into Keyed(sku)
    const tIf = Transition.make({
      state: State,
      input: Schema.Struct({ useSku: Schema.Boolean }),
      apply: ({ state, input }) => [
        Transition.set(
          state.bySku,
          // @ts-expect-error conditional branch mixes Keyed(sku) and Keyed(id)
          Expr.when(input.useSku, { then: state.bySku, else: state.byId }),
        ),
      ],
    })
    const lowIf = await printed(Compile.transition(tIf))
    const ifDup = lowIf(dupPage, { useSku: false })
    expect(ifDup.ok).toBe(false)

    // Also test Lowered.holdKeyed directly rekeying a structured KeyedTable into a scalar Keyed plan
    const StructuredRow = Schema.Struct({ id: Text.wellFormed, sku: Text.wellFormed })
    const ByTuple = Arr.keyed(
      StructuredRow,
      Key.by(r => [r.id, r.sku]),
    )
    const structTable = Keyed.make(ByTuple, [{ id: '1', sku: 'S1' }])
    // @ts-expect-error `hold` takes a plan that holds no keyed list
    expect(() => Lowered.hold(structTable, { _tag: 'Keyed', field: 'sku' })).toThrow(/holdKeyed/)
    const rekeyed = Lowered.holdKeyed(structTable, { _tag: 'Keyed', field: 'sku' })
    expect(Lowered.isTable(rekeyed)).toBe(true)
    if (Lowered.isTable(rekeyed)) {
      expect(rekeyed.keyField).toBe('sku')
      expect(rekeyed.structured).toBeUndefined()
    }
  })
})

describe('H4: Machine.each preserves semantics.md §6 write refusal order between holdWrite and writeChecks', () => {
  it('reports write 0 duplicate-key (Evaluation) before write 1 missing parent (Unwritable), and reverse order too', () => {
    const SubRow = Schema.Struct({ k: Schema.String })
    const SubItems = Arr.keyed(SubRow, r => r.k)
    const Row = Schema.Struct({
      id: Schema.String,
      subItems: SubItems,
      meta: Schema.NullOr(Schema.Struct({ count: Schema.Number })),
    })
    const child = Machine.make({
      state: Row,
      transitions: {
        HoldThenUnwritable: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(state.subItems, [{ k: 'dup' }, { k: 'dup' }]),
            Transition.set(
              Path.compose(state, Path.make<typeof Row.Type, number>(['meta', 'count'])),
              1,
            ),
          ],
        }),
        UnwritableThenHold: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(
              Path.compose(state, Path.make<typeof Row.Type, number>(['meta', 'count'])),
              1,
            ),
            Transition.set(state.subItems, [{ k: 'dup' }, { k: 'dup' }]),
          ],
        }),
      },
    })
    const Items = Arr.keyed(Row, r => r.id)
    const ParentState = Schema.Struct({ items: Items })
    const parent = Machine.compose({
      state: ParentState,
      transitions: {},
      children: { Row: Machine.each(Path.from(ParentState).items, child) },
    })

    const row0: typeof Row.Type = { id: '1', subItems: Keyed.make(SubItems, []), meta: null }

    // Write 0 duplicate-key before Write 1 Unwritable
    const d1 = Machine.dispatch(child, row0, { _tag: 'HoldThenUnwritable', input: {} })
    const e1Held = Machine.dispatch(
      parent,
      { items: Keyed.make(Items, [row0]) },
      { _tag: 'RowHoldThenUnwritable', input: { id: '1' } },
    )
    expect(Result.isFailure(d1)).toBe(true)
    expect(Result.isFailure(e1Held)).toBe(true)
    if (Result.isFailure(d1) && Result.isFailure(e1Held)) {
      expect(d1.failure.why._tag).toBe('Evaluation')
      expect(e1Held.failure.why._tag).toBe('Evaluation')
      if (d1.failure.why._tag === 'Evaluation' && e1Held.failure.why._tag === 'Evaluation') {
        expect(e1Held.failure.why.refusal.reason).toBe('duplicate-key')
        expect(e1Held.failure.why.refusal.reason).toBe(d1.failure.why.refusal.reason)
      }
    }

    // Reverse: Write 0 Unwritable before Write 1 duplicate-key
    const d2 = Machine.dispatch(child, row0, { _tag: 'UnwritableThenHold', input: {} })
    const e2Held = Machine.dispatch(
      parent,
      { items: Keyed.make(Items, [row0]) },
      { _tag: 'RowUnwritableThenHold', input: { id: '1' } },
    )
    expect(Result.isFailure(d2)).toBe(true)
    expect(Result.isFailure(e2Held)).toBe(true)
    if (Result.isFailure(d2) && Result.isFailure(e2Held)) {
      expect(d2.failure.why._tag).toBe('Unwritable')
      expect(e2Held.failure.why._tag).toBe('Unwritable')
      expect(e2Held.failure.why).toEqual(d2.failure.why)
    }
  })
})

describe('H5: Machine.each preserves opaque Option.none() on absent optionalKey(Option) and undefined on optional(S)', () => {
  it('H5 #1: Transition.opaque writing Option.none() onto absent optionalKey(Option) keeps the own key', () => {
    const Row = Schema.Struct({
      id: Schema.String,
      note: Schema.optionalKey(Schema.Option(Schema.String)),
      sub: Schema.Struct({ n: Schema.Number }),
    })
    const child = Machine.make({
      state: Row,
      transitions: {
        SetNone: Transition.opaque({
          name: 'SetNone',
          state: Row,
          input: Schema.Struct({}),
          reads: ({ state }) => [state],
          writes: ({ state }) => [state],
          run: state => ({ ...state, note: Option.none() }),
        }),
        SetSome: Transition.opaque({
          name: 'SetSome',
          state: Row,
          input: Schema.Struct({}),
          reads: ({ state }) => [state],
          writes: ({ state }) => [state],
          run: state => ({ ...state, note: Option.some('hi') }),
        }),
      },
    })
    const Items = Arr.keyed(Row, r => r.id)
    const ParentState = Schema.Struct({ items: Items })
    const parent = Machine.compose({
      state: ParentState,
      transitions: {},
      children: { Row: Machine.each(Path.from(ParentState).items, child) },
    })

    const row0: typeof Row.Type = { id: '1', sub: { n: 1 } }
    const directNone = Result.getOrThrow(
      Machine.dispatch(child, row0, { _tag: 'SetNone', input: {} }),
    )
    const eachNone = Result.getOrThrow(
      Machine.dispatch(
        parent,
        { items: Keyed.make(Items, [row0]) },
        { _tag: 'RowSetNone', input: { id: '1' } },
      ),
    )
    expect(strictDiff(directNone.state, eachNone.state.items.toArray()[0])).toBeUndefined()
    expect(Object.hasOwn(eachNone.state.items.toArray()[0]!, 'note')).toBe(true)
    expect(Option.isNone(eachNone.state.items.toArray()[0]!.note!)).toBe(true)

    const directSome = Result.getOrThrow(
      Machine.dispatch(child, row0, { _tag: 'SetSome', input: {} }),
    )
    const eachSome = Result.getOrThrow(
      Machine.dispatch(
        parent,
        { items: Keyed.make(Items, [row0]) },
        { _tag: 'RowSetSome', input: { id: '1' } },
      ),
    )
    expect(strictDiff(directSome.state, eachSome.state.items.toArray()[0])).toBeUndefined()
  })

  it('H5 #2: Transition.opaque writing undefined onto optional(S) preserves undefined rather than null', () => {
    const Row = Schema.Struct({
      id: Schema.String,
      opt: Schema.optional(Schema.String),
    })
    const child = Machine.make({
      state: Row,
      transitions: {
        Undef: Transition.opaque({
          name: 'Undef',
          state: Row,
          input: Schema.Struct({}),
          reads: ({ state }) => [state],
          writes: ({ state }) => [state],
          run: state => ({ ...state, opt: undefined }),
        }),
        Delete: Transition.opaque({
          name: 'Delete',
          state: Row,
          input: Schema.Struct({}),
          reads: ({ state }) => [state],
          writes: ({ state }) => [state],
          run: state => ({ id: state.id }),
        }),
      },
    })
    const Items = Arr.keyed(Row, r => r.id)
    const ParentState = Schema.Struct({ items: Items })
    const parent = Machine.compose({
      state: ParentState,
      transitions: {},
      children: { Row: Machine.each(Path.from(ParentState).items, child) },
    })

    const row0: typeof Row.Type = { id: '1', opt: 'a' }
    const directUndef = Result.getOrThrow(
      Machine.dispatch(child, row0, { _tag: 'Undef', input: {} }),
    )
    const eachUndef = Result.getOrThrow(
      Machine.dispatch(
        parent,
        { items: Keyed.make(Items, [row0]) },
        { _tag: 'RowUndef', input: { id: '1' } },
      ),
    )
    const rowAfter = eachUndef.state.items.toArray()[0]!
    expect(strictDiff(directUndef.state, rowAfter)).toBeUndefined()
    expect(Object.hasOwn(rowAfter, 'opt')).toBe(true)
    expect(rowAfter.opt).toBeUndefined()
    expect(Schema.is(Row)(rowAfter)).toBe(true)

    const directDel = Result.getOrThrow(
      Machine.dispatch(child, row0, { _tag: 'Delete', input: {} }),
    )
    const eachDel = Result.getOrThrow(
      Machine.dispatch(
        parent,
        { items: Keyed.make(Items, [row0]) },
        { _tag: 'RowDelete', input: { id: '1' } },
      ),
    )
    expect(strictDiff(directDel.state, eachDel.state.items.toArray()[0])).toBeUndefined()
    expect(Object.hasOwn(eachDel.state.items.toArray()[0]!, 'opt')).toBe(false)
  })
})

describe('H5 #3: an opaque write below a field of the row is stored as the child stores it', () => {
  const Sub = Schema.Struct({
    n: Schema.Int,
    opt: Schema.optional(Schema.String),
    note: Schema.optionalKey(Schema.Option(Schema.String)),
    both: Schema.optionalKey(Schema.NullOr(Schema.Option(Schema.Int))),
  })
  const Row = Schema.Struct({ id: Schema.String, sub: Sub })
  const Rows = Arr.keyed(Row, row => row.id)
  const State = Schema.Struct({ rows: Rows })

  it.each<readonly [string, Partial<typeof Sub.Type>, Partial<typeof Sub.Type>]>([
    ['an undefined on an absent key', {}, { opt: undefined }],
    ['a none on an absent key', {}, { note: Option.none() }],
    ['a null on an absent key', {}, { both: null }],
    ['a null where a none is held', { both: Option.none() }, { both: null }],
    ['a none where a null is held', { both: null }, { both: Option.none() }],
  ])('%s', (_, held, change) => {
    const Change = Transition.opaque({
      name: 'Change',
      state: Row,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state.sub.opt, state.sub.note, state.sub.both],
      run: state => ({ ...state, sub: { ...state.sub, ...change } }),
    })
    const row: typeof Row.Type = { id: 'a', sub: { n: 1, ...held } }
    const each = Machine.each(
      Path.from(State).rows,
      Machine.make({ state: Row, transitions: { Change } }),
    )
    const direct = Result.getOrThrow(Transition.step(Change, row, {}))
    const placed = Result.getOrThrow(
      Transition.step(each.transitions.Change, { rows: Keyed.make(Rows, [row]) }, { id: 'a' }),
    )
    expect(Keyed.toArray(placed.state.rows)).toStrictEqual([direct.state])
  })
})

describe('H6 (replay half): Schema.Record index signatures rebuild held values on applyObserved and lowered/observed', () => {
  it('rebuilds Keyed, Set, and Option inside Schema.Record for both single-key and whole-record writes across JSON', () => {
    const Row = Schema.Struct({ id: Text.wellFormed, n: Schema.Int })
    const Items = Arr.keyed(Row, r => r.id)
    const Tags = Sets.of(Schema.String)
    const State = Schema.Struct({
      buckets: Schema.Record(Schema.String, Items),
      tagMap: Schema.Record(Schema.String, Tags),
      optMap: Schema.Record(Schema.String, Schema.Option(Schema.String)),
    })

    const WriteKey = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          Path.compose(
            state.buckets,
            Path.make<(typeof State.Type)['buckets'], ReadonlyArray<typeof Row.Type>>(['a']),
          ),
          [{ id: '1', n: 10 }],
        ),
      ],
    })
    const WriteWhole = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        // @ts-expect-error raw arrays/strings held by Schema.Record hold plan
        Transition.set(state.buckets, { a: [{ id: '1', n: 10 }], b: [{ id: '2', n: 20 }] }),
        // @ts-expect-error raw arrays held as Sets by Schema.Record hold plan
        Transition.set(state.tagMap, { t1: ['x', 'y'] }),
        // @ts-expect-error raw string/null held as Option by Schema.Record hold plan
        Transition.set(state.optMap, { o1: 'hi', o2: null }),
      ],
    })

    const plan = jsonPlan(State)
    const s0: typeof State.Type = { buckets: {}, tagMap: {}, optMap: {} }

    for (const transition of [WriteKey, WriteWhole]) {
      const obs = Result.getOrThrow(Machine.stepObserved(transition, s0, {}))
      expect(Result.isSuccess(decodeWritesResult(obs.writes))).toBe(true)
      const rt = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
      const expectedCold = toColdPage(obs.state, plan)

      for (const writes of [obs.writes, rt]) {
        const repSchema = Machine.applyObserved(s0, writes, { schema: State })
        const repPlan = Machine.applyObserved(s0, writes, { plan })
        expect(strictDiff(obs.state, repSchema)).toBeUndefined()
        expect(strictDiff(obs.state, repPlan)).toBeUndefined()
        expect(Schema.is(State)(repSchema)).toBe(true)

        const repLow = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })
        expect(strictDiff(expectedCold, repLow, '$', false)).toBeUndefined()
      }
    }
  })
})

describe('H7: observedPlanOf handles untagged unions mixing Keyed or Set with Struct(s)', () => {
  it('rebuilds Keyed and Set in untagged unions across JSON in Machine.applyObserved and lowered/observed', () => {
    const Row = Schema.Struct({ id: Text.wellFormed, n: Schema.Int })
    const Items = Arr.keyed(Row, r => r.id)
    const Tags = Sets.of(Schema.String)
    const Err = Schema.Struct({ error: Schema.String })
    const OptErr = Schema.Struct({ error: Schema.Option(Schema.String) })
    const State = Schema.Struct({
      keyedOrErr: Schema.Union([Items, Err]),
      setOrErr: Schema.Union([Tags, Err]),
      keyedOrOptErr: Schema.Union([Items, OptErr]),
    })

    const SwitchToHeld = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.keyedOrErr, [{ id: '1', n: 10 }]),
        Transition.set(state.setOrErr, ['a', 'b']),
        Transition.set(state.keyedOrOptErr, [{ id: '2', n: 20 }]),
      ],
    })
    const SwitchToStruct = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        // @ts-expect-error raw nullable field held as Option by union hold plan
        Transition.set(state.keyedOrOptErr, { error: 'boom' }),
      ],
    })

    const plan = jsonPlan(State)
    const s0: typeof State.Type = {
      keyedOrErr: { error: 'init' },
      setOrErr: { error: 'init' },
      keyedOrOptErr: { error: Option.none() },
    }

    const obs1 = Result.getOrThrow(Machine.stepObserved(SwitchToHeld, s0, {}))
    const rt1 = decodeWrites(JSON.parse(JSON.stringify(obs1.writes)))
    for (const writes of [obs1.writes, rt1]) {
      const repSchema = Machine.applyObserved(s0, writes, { schema: State })
      const repPlan = Machine.applyObserved(s0, writes, { plan })
      expect(strictDiff(obs1.state, repSchema)).toBeUndefined()
      expect(strictDiff(obs1.state, repPlan)).toBeUndefined()
      expect(isHeldList(repSchema.keyedOrErr)).toBe(true)
      expect(repSchema.setOrErr instanceof Set).toBe(true)
      expect(isHeldList(repSchema.keyedOrOptErr)).toBe(true)

      const repLow = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })
      expect(strictDiff(toColdPage(obs1.state, plan), repLow, '$', false)).toBeUndefined()
    }

    const obs2 = Result.getOrThrow(Machine.stepObserved(SwitchToStruct, obs1.state, {}))
    const rt2 = decodeWrites(JSON.parse(JSON.stringify(obs2.writes)))
    const rep2 = Machine.applyObserved(obs1.state, rt2, { schema: State })
    expect(strictDiff(obs2.state, rep2)).toBeUndefined()
    const repLow2 = LoweredObserved.applyObserved(toColdPage(obs1.state, plan), rt2, { plan })
    expect(strictDiff(toColdPage(obs2.state, plan), repLow2, '$', false)).toBeUndefined()
  })
})

describe('H8: Machine.stepObserved agrees with Transition.step on undefined produced by Transition.opaque', () => {
  it('H8 #1: optional(String) set to undefined agrees between Transition.step, stepObserved, and JSON replay', () => {
    const State = Schema.Struct({
      a: Schema.Number,
      opt: Schema.optional(Schema.String),
      sub: Schema.Struct({ opt: Schema.optional(Schema.String) }),
    })
    const t = Transition.opaque({
      name: 'SetUndef',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state],
      writes: ({ state }) => [state],
      run: state => ({ ...state, opt: undefined, sub: { opt: undefined } }),
    })
    const s0: typeof State.Type = { a: 1, opt: 'x', sub: { opt: 'y' } }
    const stepped = Result.getOrThrow(Transition.step(t, s0, {}))
    const obs = Result.getOrThrow(Machine.stepObserved(t, s0, {}))

    expect(strictDiff(stepped.state, obs.state)).toBeUndefined()
    expect(Object.hasOwn(obs.state, 'opt')).toBe(true)
    expect(Object.hasOwn(obs.state.sub, 'opt')).toBe(true)
    expect(Result.isSuccess(decodeWritesResult(obs.writes))).toBe(true)

    const rt = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
    for (const writes of [obs.writes, rt]) {
      expect(
        strictDiff(stepped.state, Machine.applyObserved(s0, writes, { schema: State })),
      ).toBeUndefined()
      expect(strictDiff(stepped.state, LoweredObserved.applyObserved(s0, writes))).toBeUndefined()
    }
  })

  it('H8 #2: required UndefinedOr / array undefined agrees between Transition.step, stepObserved, and JSON replay', () => {
    const State = Schema.Struct({
      a: Schema.Number,
      req: Schema.UndefinedOr(Schema.String),
      xs: Schema.Array(Schema.UndefinedOr(Schema.Number)),
    })
    const t = Transition.opaque({
      name: 'ReqUndef',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state],
      writes: ({ state }) => [state],
      run: state => ({ ...state, req: undefined, xs: [1, undefined, 3] }),
    })
    const s0: typeof State.Type = { a: 1, req: 'ok', xs: [1, 2, 3] }
    const stepped = Result.getOrThrow(Transition.step(t, s0, {}))
    const obs = Result.getOrThrow(Machine.stepObserved(t, s0, {}))

    expect(strictDiff(stepped.state, obs.state)).toBeUndefined()
    expect(Result.isSuccess(decodeWritesResult(obs.writes))).toBe(true)

    const rt = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
    for (const writes of [obs.writes, rt]) {
      expect(
        strictDiff(stepped.state, Machine.applyObserved(s0, writes, { schema: State })),
      ).toBeUndefined()
      expect(strictDiff(stepped.state, LoweredObserved.applyObserved(s0, writes))).toBeUndefined()
    }
  })
})

describe('H9: Machine.stepObserved encodes NaN / Infinity / -Infinity losslessly across JSON and ObservedWrite decode', () => {
  it('rebuilds NaN, Infinity, -Infinity, and escaped sentinel records exactly before and after JSON round-trip', () => {
    const State = Schema.Struct({ n: Schema.Number })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({ x: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.n, input.x)],
    })
    const s0 = { n: 1 }

    for (const x of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const stepped = Result.getOrThrow(Transition.step(t, s0, { x }))
      const obs = Result.getOrThrow(Machine.stepObserved(t, s0, { x }))
      expect(strictDiff(stepped.state, obs.state)).toBeUndefined()
      expect(Result.isSuccess(decodeWritesResult(obs.writes))).toBe(true)

      const rt = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
      for (const writes of [obs.writes, rt]) {
        const repInterp = Machine.applyObserved(s0, writes, { schema: State })
        const repLow = LoweredObserved.applyObserved(s0, writes)
        expect(Object.is(repInterp.n, x)).toBe(true)
        expect(Object.is(repLow.n, x)).toBe(true)
        expect(strictDiff(stepped.state, repInterp)).toBeUndefined()
        expect(strictDiff(stepped.state, repLow)).toBeUndefined()
      }
    }

    // Raw NaN / Infinity / -Infinity are rejected by ObservedWrite Schema
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        Result.isFailure(decodeWritesResult([{ kind: 'path', path: ['n'], value: bad }])),
      ).toBe(true)
      expect(
        Result.isFailure(
          decodeWritesResult([{ kind: 'path', path: ['n'], value: { nested: [bad] } }]),
        ),
      ).toBe(true)
    }

    // User plain record colliding with wire sentinel _id round-trips losslessly
    const LitState = Schema.Struct({ payload: Schema.Unknown })
    const WriteSentinel = Transition.opaque({
      name: 'WriteSentinel',
      state: LitState,
      input: Schema.Struct({ payload: Schema.Unknown }),
      reads: () => [],
      writes: ({ state }) => [state.payload],
      run: (_s, input) => ({ payload: input.payload }),
    })
    for (const literal of [
      { _id: 'metakit/Undefined' },
      { _id: 'metakit/NonFinite', value: 'NaN' },
      { _id: 'metakit/Escape', value: { _id: 'metakit/Undefined' } },
    ]) {
      const obs = Result.getOrThrow(
        Machine.stepObserved(WriteSentinel, { payload: null }, { payload: literal }),
      )
      const rt = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
      expect(strictDiff(obs.state, Machine.applyObserved({ payload: null }, rt))).toBeUndefined()
      expect(
        strictDiff(obs.state, LoweredObserved.applyObserved({ payload: null }, rt)),
      ).toBeUndefined()
    }
  })
})
