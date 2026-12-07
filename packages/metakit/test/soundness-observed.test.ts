/**
 * Soundness regression tests for H11, H12, and H13 of the machine core
 * soundness pass (`docs/design/metakit/probes/soundness-machine-2026-12-06.md`).
 *
 * `pnpm mutate packages/metakit/test/soundness-observed.mutations.ts`.
 */
import { Equal, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Sets, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import { isHeldList } from '../src/pathStore.js'
import { observedPlanOf } from '../src/transitionObservePlan.js'

const decodeWritesStrict = Schema.decodeUnknownResult(Schema.Array(Machine.ObservedWrite))
const decodeWrites = Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Strict structural equality distinguishing `Option`, `HeldList`/`KeyedTable`, `Set`, arrays, and own keys. */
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
    if (left.keyField !== right.keyField) return `${at}: HeldList keyField mismatch`
    return strictDiff(left.toArray(), right.toArray(), `${at}[HeldList]`, checkHeldList)
  }
  if (Lowered.isTable(left) || Lowered.isTable(right)) {
    if (!Lowered.isTable(left) || !Lowered.isTable(right)) return `${at}: KeyedTable mismatch`
    if (left.keyField !== right.keyField) return `${at}: KeyedTable keyField mismatch`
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

/** Convert an interpreter state to the cold-page shape (plain Options, KeyedTables, Sets kept). */
const toColdPage = (value: unknown, plan: LoweredObserved.ObservedPlan | undefined): unknown => {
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

/** Round-trip a derived `ObservedPlan` through JSON to prove it is pure JSON data. */
const jsonPlan = (schema: Schema.Top): LoweredObserved.ObservedPlan => {
  const plan = observedPlanOf(schema)
  expect(plan).toBeDefined()
  return JSON.parse(JSON.stringify(plan))
}

describe('H11: observed writes preserve Sets.of and Keyed after JSON round-trip when prior lacks them', () => {
  it('H11 #1: Machine.states Idle -> Active holding Keyed + Sets.of survives JSON round-trip in both folds', () => {
    const Item = Schema.Struct({ id: Text.wellFormed, qty: Schema.Int })
    const Items = Arr.keyed(Item, i => i.id)
    const Tags = Sets.of(Schema.String)

    const m = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { items: Items, tags: Tags },
      }),
      transitions: ({ state, from }) => ({
        Start: from(state.Idle).to(state.Active, () => ({
          items: [{ id: 'a', qty: 1 }],
          tags: ['x', 'y'],
        })),
      }),
    })

    const plan = jsonPlan(m.stateSchema)
    const s0 = m.states.Idle()
    const stepped = Result.getOrThrow(Machine.stepObserved(m.transitions.Start, s0, {}))
    expect(Result.isSuccess(decodeWritesStrict(stepped.writes))).toBe(true)

    const wire: unknown = JSON.parse(JSON.stringify(stepped.writes))
    const decoded = decodeWrites(wire)
    expect(decoded[0]?.kind).toBe('path')
    if (decoded[0]?.kind === 'path' && isRecord(decoded[0].value)) {
      expect(decoded[0].value['tags']).toEqual(['x', 'y'])
    }

    const expectedCold = toColdPage(stepped.state, plan)
    for (const writes of [stepped.writes, decoded]) {
      const byPlan = Machine.applyObserved(s0, writes, { plan })
      const bySchema = Machine.applyObserved(s0, writes, { schema: m.stateSchema })
      expect(strictDiff(stepped.state, byPlan)).toBeUndefined()
      expect(strictDiff(stepped.state, bySchema)).toBeUndefined()
      expect(Schema.is(m.stateSchema)(byPlan)).toBe(true)
      expect(Schema.is(m.stateSchema)(bySchema)).toBe(true)

      const lowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })
      expect(strictDiff(expectedCold, lowered, '$', false)).toBeUndefined()
    }
  })

  it('H11 #2: Option.none() -> Option.some(Set), null -> Set, and absent optionalKey -> Set survive JSON round-trip in both folds', () => {
    const Tags = Sets.of(Schema.String)
    const State = Schema.Struct({
      optTags: Schema.Option(Tags),
      nullTags: Schema.NullOr(Tags),
      maybeTags: Schema.optionalKey(Tags),
    })
    const SetAll = Transition.opaque({
      name: 'set-all-tags',
      state: State,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state.optTags, state.nullTags, state.maybeTags],
      run: () => ({
        optTags: Option.some(new Set(['a', 'b'])),
        nullTags: new Set(['c']),
        maybeTags: new Set(['d']),
      }),
    })

    const plan = jsonPlan(State)
    const s0: typeof State.Type = { optTags: Option.none(), nullTags: null }
    const stepped = Result.getOrThrow(Machine.stepObserved(SetAll, s0, {}))
    expect(Result.isSuccess(decodeWritesStrict(stepped.writes))).toBe(true)

    const decoded = decodeWrites(JSON.parse(JSON.stringify(stepped.writes)))
    const expectedCold = toColdPage(stepped.state, plan)

    for (const writes of [stepped.writes, decoded]) {
      const byPlan = Machine.applyObserved(s0, writes, { plan })
      const bySchema = Machine.applyObserved(s0, writes, { schema: State })
      expect(strictDiff(stepped.state, byPlan)).toBeUndefined()
      expect(strictDiff(stepped.state, bySchema)).toBeUndefined()
      expect(Schema.is(State)(byPlan)).toBe(true)
      expect(Schema.is(State)(bySchema)).toBe(true)

      const lowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })
      expect(strictDiff(expectedCold, lowered, '$', false)).toBeUndefined()
    }
  })

  it('H11 #3: membership write on Keyed list whose rows hold Sets.of preserves both existing and appended Sets across JSON', () => {
    const Row = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.String) })
    const Rows = Arr.keyed(Row, r => r.id)
    const State = Schema.Struct({ rows: Rows })
    const AppendRow = Transition.opaque({
      name: 'append-row',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.rows],
      writes: ({ state }) => [state.rows],
      run: s => ({
        rows: Keyed.make(Rows, [...Keyed.toArray(s.rows), { id: 'r2', tags: new Set(['k']) }]),
      }),
    })

    const plan = jsonPlan(State)
    const s0: typeof State.Type = {
      rows: Keyed.make(Rows, [{ id: 'r1', tags: new Set(['a']) }]),
    }
    const stepped = Result.getOrThrow(Machine.stepObserved(AppendRow, s0, {}))
    expect(Result.isSuccess(decodeWritesStrict(stepped.writes))).toBe(true)

    const decoded = decodeWrites(JSON.parse(JSON.stringify(stepped.writes)))
    const expectedCold = toColdPage(stepped.state, plan)

    for (const writes of [stepped.writes, decoded]) {
      const byPlan = Machine.applyObserved(s0, writes, { plan })
      const bySchema = Machine.applyObserved(s0, writes, { schema: State })
      expect(strictDiff(stepped.state, byPlan)).toBeUndefined()
      expect(strictDiff(stepped.state, bySchema)).toBeUndefined()
      expect(Schema.is(State)(byPlan)).toBe(true)

      const lowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })
      expect(strictDiff(expectedCold, lowered, '$', false)).toBeUndefined()
    }

    // Even without a plan, existing row r1 keeps its Set rather than turning into `{}`!
    const noPlanInterp = Machine.applyObserved(s0, decoded)
    expect(Keyed.toArray(noPlanInterp.rows)[0]?.tags).toEqual(new Set(['a']))
    const noPlanCold = LoweredObserved.applyObserved(
      { rows: Lowered.keyed('id', [{ id: 'r1', tags: new Set(['a']) }]) },
      decoded,
    )
    expect(noPlanCold.rows.toArray()[0]?.tags).toEqual(new Set(['a']))
  })

  it('H11 #4: Option.none() -> Option.some(Keyed) (scalar and structured) rebuilds Keyed after JSON round-trip in both folds', () => {
    const Row = Schema.Struct({ id: Text.wellFormed, n: Schema.Int })
    const Rows = Arr.keyed(Row, r => r.id)
    const GridRow = Schema.Struct({
      tenant: Text.wellFormed,
      sku: Text.wellFormed,
      n: Schema.Int,
      tags: Sets.of(Schema.String),
    })
    const Grid = Arr.keyed(
      GridRow,
      Key.by(r => [r.tenant, r.sku]),
    )
    const State = Schema.Struct({
      optRows: Schema.Option(Rows),
      optGrid: Schema.Option(Grid),
    })
    const Fill = Transition.opaque({
      name: 'fill-opt-keyed',
      state: State,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state.optRows, state.optGrid],
      run: () => ({
        optRows: Option.some(Keyed.make(Rows, [{ id: 'a', n: 1 }])),
        optGrid: Option.some(
          Keyed.make(Grid, [{ tenant: 't1', sku: 's1', n: 2, tags: new Set(['g']) }]),
        ),
      }),
    })

    const plan = jsonPlan(State)
    const s0: typeof State.Type = { optRows: Option.none(), optGrid: Option.none() }
    const stepped = Result.getOrThrow(Machine.stepObserved(Fill, s0, {}))
    expect(Result.isSuccess(decodeWritesStrict(stepped.writes))).toBe(true)

    const decoded = decodeWrites(JSON.parse(JSON.stringify(stepped.writes)))
    const expectedCold = toColdPage(stepped.state, plan)

    for (const writes of [stepped.writes, decoded]) {
      const byPlan = Machine.applyObserved(s0, writes, { plan })
      const bySchema = Machine.applyObserved(s0, writes, { schema: State })
      expect(strictDiff(stepped.state, byPlan)).toBeUndefined()
      expect(strictDiff(stepped.state, bySchema)).toBeUndefined()
      expect(Equal.equals(stepped.state.optRows, byPlan.optRows)).toBe(true)
      expect(Equal.equals(stepped.state.optGrid, byPlan.optGrid)).toBe(true)
      expect(Schema.is(State)(byPlan)).toBe(true)
      expect(Schema.is(State)(bySchema)).toBe(true)

      const lowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })
      expect(strictDiff(expectedCold, lowered, '$', false)).toBeUndefined()
    }
  })

  it('H11 #5: keyed-field into absent/null row Set or Keyed, keyed-insert of row with Set, and Array/Tuple of Sets survive JSON', () => {
    const Sub = Schema.Struct({ sid: Text.wellFormed, v: Schema.Int })
    const Subs = Arr.keyed(Sub, s => s.sid)
    const GridRow = Schema.Struct({
      tenant: Text.wellFormed,
      sku: Text.wellFormed,
      tags: Schema.optionalKey(Sets.of(Schema.String)),
      subs: Schema.NullOr(Subs),
    })
    const Grid = Arr.keyed(
      GridRow,
      Key.by(r => [r.tenant, r.sku]),
    )
    const State = Schema.Struct({
      grid: Grid,
      list: Schema.Array(Schema.Struct({ tags: Sets.of(Schema.String) })),
      pair: Schema.NullOr(Schema.Tuple([Sets.of(Schema.String), Schema.Int])),
    })

    const RenameWithSet = Transition.make({
      state: State,
      input: Schema.Struct({ nextSku: Text.wellFormed }),
      apply: ({ state, input }) => [
        Transition.patch(state.grid, ['t1', 's1'], () => ({ sku: input.nextSku })),
      ],
    })

    const plan = jsonPlan(State)
    const s0: typeof State.Type = {
      grid: Keyed.make(Grid, [{ tenant: 't1', sku: 's1', tags: new Set(['k']), subs: null }]),
      list: [],
      pair: null,
    }

    // 1. Structured key rename (keyed-remove + keyed-insert) on a row holding a Set
    const renamed = Result.getOrThrow(Machine.stepObserved(RenameWithSet, s0, { nextSku: 's2' }))
    expect(renamed.writes.map(w => w.kind)).toEqual(['keyed-remove', 'keyed-insert'])
    const decodedRename = decodeWrites(JSON.parse(JSON.stringify(renamed.writes)))
    for (const writes of [renamed.writes, decodedRename]) {
      const byPlan = Machine.applyObserved(s0, writes, { plan })
      expect(strictDiff(renamed.state, byPlan)).toBeUndefined()
      expect(Schema.is(State)(byPlan)).toBe(true)
      const lowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })
      expect(strictDiff(toColdPage(renamed.state, plan), lowered, '$', false)).toBeUndefined()
    }

    // 2. keyed-field setting absent optionalKey(Set) + null Keyed, plus Array and Tuple writes
    const s1: typeof State.Type = {
      grid: Keyed.make(Grid, [{ tenant: 't1', sku: 's1', subs: null }]),
      list: [],
      pair: null,
    }
    const gridId = JSON.stringify({ tuple: ['tenant', 'sku'] })
    const syntheticWrites = decodeWrites(
      JSON.parse(
        JSON.stringify([
          {
            kind: 'keyed-field',
            path: ['grid'],
            key: { field: gridId, value: ['t1', 's1'] },
            field: 'tags',
            value: ['p', 'q'],
          },
          {
            kind: 'keyed-field',
            path: ['grid'],
            key: { field: gridId, value: ['t1', 's1'] },
            field: 'subs',
            value: [{ sid: 'x', v: 7 }],
          },
          {
            kind: 'path',
            path: ['list'],
            value: [{ tags: ['l1'] }, { tags: ['l2'] }],
          },
          {
            kind: 'path',
            path: ['pair'],
            value: [['t'], 9],
          },
        ]),
      ),
    )
    const expected: typeof State.Type = {
      grid: Keyed.make(Grid, [
        {
          tenant: 't1',
          sku: 's1',
          tags: new Set(['p', 'q']),
          subs: Keyed.make(Subs, [{ sid: 'x', v: 7 }]),
        },
      ]),
      list: [{ tags: new Set(['l1']) }, { tags: new Set(['l2']) }],
      pair: [new Set(['t']), 9],
    }
    const repInterp = Machine.applyObserved(s1, syntheticWrites, { plan })
    expect(strictDiff(expected, repInterp)).toBeUndefined()
    expect(Schema.is(State)(repInterp)).toBe(true)
    const repLowered = LoweredObserved.applyObserved(toColdPage(s1, plan), syntheticWrites, {
      plan,
    })
    expect(strictDiff(toColdPage(expected, plan), repLowered, '$', false)).toBeUndefined()
  })
})

describe('H12: nested undefined on Schema.optional/UndefinedOr fields passes ObservedWrite decode, agrees with Transition.step, and preserves own-key parity', () => {
  it('H12 #1: Transition.opaque writing { a: undefined, b: 2 } onto Schema.optional encodes undefined losslessly and matches Transition.step', () => {
    const Sub = Schema.Struct({ a: Schema.optional(Schema.Number), b: Schema.Number })
    const State = Schema.Struct({ sub: Sub })
    const WriteUndef = Transition.opaque({
      name: 'set-undef-nested',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.sub],
      writes: ({ state }) => [state.sub],
      run: () => ({ sub: { a: undefined, b: 2 } }),
    })

    const s0: typeof State.Type = { sub: { a: 1, b: 1 } }
    const direct = Result.getOrThrow(Transition.step(WriteUndef, s0, {}))
    const stepped = Result.getOrThrow(Machine.stepObserved(WriteUndef, s0, {}))

    const beforeDecode = decodeWritesStrict(stepped.writes)
    expect(Result.isSuccess(beforeDecode)).toBe(true)

    const afterDecode = decodeWritesStrict(JSON.parse(JSON.stringify(stepped.writes)))
    expect(Result.isSuccess(afterDecode)).toBe(true)
    const decoded = Result.getOrThrow(afterDecode)

    expect(strictDiff(direct.state, stepped.state)).toBeUndefined()
    expect(Object.hasOwn(stepped.state.sub, 'a')).toBe(true)
    expect(stepped.state.sub.a).toBeUndefined()
    expect(Schema.is(State)(stepped.state)).toBe(true)

    const replayDirect = Machine.applyObserved(s0, stepped.writes)
    const replayJson = Machine.applyObserved(s0, decoded)
    const replayLowered = LoweredObserved.applyObserved(s0, decoded)

    expect(strictDiff(stepped.state, replayDirect)).toBeUndefined()
    expect(strictDiff(stepped.state, replayJson)).toBeUndefined()
    expect(strictDiff(stepped.state, replayLowered)).toBeUndefined()
  })

  it('H12 #2: declarative Transition.set with optional undefined input, plus Option/Keyed nested optional undefined round-trip losslessly', () => {
    const Sub = Schema.Struct({ a: Schema.optional(Schema.Number), b: Schema.Number })
    const Row = Schema.Struct({ id: Text.wellFormed, note: Schema.optional(Schema.String) })
    const Rows = Arr.keyed(Row, r => r.id)
    const State = Schema.Struct({
      sub: Sub,
      optSub: Schema.Option(Sub),
      rows: Rows,
    })

    const SetSub = Transition.make({
      state: State,
      input: Schema.Struct({ sub: Sub }),
      apply: ({ state, input }) => [Transition.set(state.sub, input.sub)],
    })

    const SetOptAndRow = Transition.opaque({
      name: 'set-opt-and-row',
      state: State,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state.optSub, state.rows],
      run: s => ({
        ...s,
        optSub: Option.some({ a: undefined, b: 9 }),
        rows: Keyed.make(Rows, [{ id: 'r1', note: undefined }]),
      }),
    })

    const plan = jsonPlan(State)
    const s0: typeof State.Type = {
      sub: { a: 5, b: 2 },
      optSub: Option.none(),
      rows: Keyed.make(Rows, [{ id: 'r1', note: 'hi' }]),
    }

    const d1 = Result.getOrThrow(Transition.step(SetSub, s0, { sub: { a: undefined, b: 7 } }))
    const r1 = Result.getOrThrow(Machine.stepObserved(SetSub, s0, { sub: { a: undefined, b: 7 } }))
    expect(strictDiff(d1.state, r1.state)).toBeUndefined()
    expect(Result.isSuccess(decodeWritesStrict(r1.writes))).toBe(true)
    const w1 = decodeWrites(JSON.parse(JSON.stringify(r1.writes)))
    expect(Object.hasOwn(r1.state.sub, 'a')).toBe(true)
    expect(r1.state.sub.a).toBeUndefined()
    expect(Schema.is(State)(r1.state)).toBe(true)
    expect(strictDiff(r1.state, Machine.applyObserved(s0, w1, { plan }))).toBeUndefined()
    expect(
      strictDiff(
        toColdPage(r1.state, plan),
        LoweredObserved.applyObserved(toColdPage(s0, plan), w1, { plan }),
        '$',
        false,
      ),
    ).toBeUndefined()

    const d2 = Result.getOrThrow(Transition.step(SetOptAndRow, r1.state, {}))
    const r2 = Result.getOrThrow(Machine.stepObserved(SetOptAndRow, r1.state, {}))
    expect(strictDiff(d2.state, r2.state)).toBeUndefined()
    expect(Result.isSuccess(decodeWritesStrict(r2.writes))).toBe(true)
    const w2 = decodeWrites(JSON.parse(JSON.stringify(r2.writes)))
    expect(Option.isSome(r2.state.optSub) && Object.hasOwn(r2.state.optSub.value, 'a')).toBe(true)
    expect(Object.hasOwn(Keyed.toArray(r2.state.rows)[0]!, 'note')).toBe(true)
    expect(Schema.is(State)(r2.state)).toBe(true)
    expect(strictDiff(r2.state, Machine.applyObserved(r1.state, w2, { plan }))).toBeUndefined()
    expect(
      strictDiff(
        toColdPage(r2.state, plan),
        LoweredObserved.applyObserved(toColdPage(r1.state, plan), w2, { plan }),
        '$',
        false,
      ),
    ).toBeUndefined()
  })

  it('H12 #3: required UndefinedOr and array undefined agree with Transition.step and round-trip losslessly across JSON', () => {
    const ReqState = Schema.Struct({
      sub: Schema.Struct({ a: Schema.UndefinedOr(Schema.Number), b: Schema.Number }),
    })
    const WriteReq = Transition.opaque({
      name: 'write-req-undef',
      state: ReqState,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.sub],
      writes: ({ state }) => [state.sub],
      run: () => ({ sub: { a: undefined, b: 2 } }),
    })
    const sReq0 = { sub: { a: 1, b: 1 } }
    const dReq = Result.getOrThrow(Transition.step(WriteReq, sReq0, {}))
    const resReq = Result.getOrThrow(Machine.stepObserved(WriteReq, sReq0, {}))
    expect(strictDiff(dReq.state, resReq.state)).toBeUndefined()
    expect(Result.isSuccess(decodeWritesStrict(resReq.writes))).toBe(true)
    const wReq = decodeWrites(JSON.parse(JSON.stringify(resReq.writes)))
    expect(strictDiff(resReq.state, Machine.applyObserved(sReq0, wReq))).toBeUndefined()
    expect(strictDiff(resReq.state, LoweredObserved.applyObserved(sReq0, wReq))).toBeUndefined()

    const ArrState = Schema.Struct({ xs: Schema.Array(Schema.UndefinedOr(Schema.Number)) })
    const WriteArr = Transition.opaque({
      name: 'write-arr-undef',
      state: ArrState,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.xs],
      writes: ({ state }) => [state.xs],
      run: () => ({ xs: [1, undefined] }),
    })
    const sArr0 = { xs: [1] }
    const dArr = Result.getOrThrow(Transition.step(WriteArr, sArr0, {}))
    const resArr = Result.getOrThrow(Machine.stepObserved(WriteArr, sArr0, {}))
    expect(strictDiff(dArr.state, resArr.state)).toBeUndefined()
    expect(Result.isSuccess(decodeWritesStrict(resArr.writes))).toBe(true)
    const wArr = decodeWrites(JSON.parse(JSON.stringify(resArr.writes)))
    expect(strictDiff(resArr.state, Machine.applyObserved(sArr0, wArr))).toBeUndefined()
    expect(strictDiff(resArr.state, LoweredObserved.applyObserved(sArr0, wArr))).toBeUndefined()
  })
})

describe('H13: lowered/observed deleteAt does not mistake plain user structs shaped { _tag: "Some", value } for an Option', () => {
  it('H13 #1: deleting an optionalKey inside { _tag: "Some", value: { a, b } } succeeds in lowered/observed (with and without plan)', () => {
    const Inner = Schema.Struct({ a: Schema.optionalKey(Schema.Number), b: Schema.Number })
    const Box = Schema.TaggedStruct('Some', { value: Inner })
    const State = Schema.Struct({ box: Box })
    const DeleteA = Transition.opaque({
      name: 'delete-box-value-a',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.box],
      writes: ({ state }) => [state.box.value.a],
      run: (s): typeof State.Type => ({
        box: { _tag: 'Some', value: { b: s.box.value.b } },
      }),
    })

    const plan = observedPlanOf(State)
    expect(plan).toBeUndefined()

    const s0: typeof State.Type = { box: { _tag: 'Some', value: { a: 1, b: 2 } } }
    const stepped = Result.getOrThrow(Machine.stepObserved(DeleteA, s0, {}))
    expect(stepped.writes).toEqual([{ kind: 'delete', path: ['box', 'value', 'a'] }])

    const decoded = decodeWrites(JSON.parse(JSON.stringify(stepped.writes)))
    const replayInterp = Machine.applyObserved(s0, decoded, { schema: State })
    const replayLowered = LoweredObserved.applyObserved(s0, decoded, { plan })

    expect(strictDiff(stepped.state, replayInterp)).toBeUndefined()
    expect(strictDiff(stepped.state, replayLowered)).toBeUndefined()
    expect(Object.hasOwn(replayLowered.box.value, 'a')).toBe(false)
  })

  it('H13 #2: deleting optionalKey directly on user { _tag: "Some" | "None" } succeeds, while deleting on a real Option throws', () => {
    const State = Schema.Struct({
      userSome: Schema.TaggedStruct('Some', { value: Schema.optionalKey(Schema.Number) }),
      userNone: Schema.TaggedStruct('None', { extra: Schema.optionalKey(Schema.String) }),
      realOpt: Schema.Option(Schema.Struct({ x: Schema.Number })),
    })
    const plan = jsonPlan(State)

    const s0 = {
      userSome: { _tag: 'Some' as const, value: 7 },
      userNone: { _tag: 'None' as const },
      realOpt: Option.some({ x: 1 }),
    }
    const page0 = {
      userSome: { _tag: 'Some' as const, value: 7 },
      userNone: { _tag: 'None' as const },
      realOpt: { _tag: 'Some' as const, value: { x: 1 } },
    }

    const delUserSome: ReadonlyArray<Machine.ObservedWrite> = [
      { kind: 'delete', path: ['userSome', 'value'] },
    ]
    const afterUserSomeInterp = Machine.applyObserved(s0, delUserSome, { plan })
    const afterUserSomeCold = LoweredObserved.applyObserved(page0, delUserSome, { plan })
    expect(Object.hasOwn(afterUserSomeInterp.userSome, 'value')).toBe(false)
    expect(Object.hasOwn(afterUserSomeCold.userSome, 'value')).toBe(false)

    // Already-absent optionalKey on `{ _tag: 'None' }` user struct is an identity no-op
    const delUserNone: ReadonlyArray<Machine.ObservedWrite> = [
      { kind: 'delete', path: ['userNone', 'extra'] },
    ]
    expect(Machine.applyObserved(s0, delUserNone, { plan })).toBe(s0)
    expect(LoweredObserved.applyObserved(page0, delUserNone, { plan })).toBe(page0)

    // Deleting on or inside a real Option (declared in plan, or live/JSON Effect Option) throws in both folds
    const delOpt: ReadonlyArray<Machine.ObservedWrite> = [
      { kind: 'delete', path: ['realOpt', 'x'] },
    ]
    const delOptVal: ReadonlyArray<Machine.ObservedWrite> = [
      { kind: 'delete', path: ['realOpt', 'value', 'x'] },
    ]
    expect(() => Machine.applyObserved(s0, delOpt, { plan })).toThrow()
    expect(() => Machine.applyObserved(s0, delOptVal, { plan })).toThrow()
    expect(() => LoweredObserved.applyObserved(page0, delOpt, { plan })).toThrow()
    expect(() => LoweredObserved.applyObserved(page0, delOptVal, { plan })).toThrow()
    // Even without a plan, JSON-serialized Effect Option `{ _id: 'Option', ... }` throws
    const jsonOptPage = { realOpt: { _id: 'Option', _tag: 'Some', value: { x: 1 } } }
    expect(() => LoweredObserved.applyObserved(jsonOptPage, delOpt)).toThrow()
  })
})
