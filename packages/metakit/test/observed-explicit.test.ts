/**
 * Explicit deletion in `ObservedWrite` + its Effect `Schema`, H7 replay fixes
 * (`Option`-wrapped lists, `Transition.opaque` `optionalKey` deletion, plain
 * array duplicate keys with unchanged earlier row), and seeded JSON round-trip
 * properties for both `Machine.applyObserved` and `@doeixd/metakit/lowered/observed`.
 *
 * `pnpm mutate packages/metakit/test/observed-explicit.mutations.ts`.
 */
import { Match, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Path, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import { isHeldList } from '../src/pathStore.js'
import { observedPlanOf } from '../src/transitionObservePlan.js'
import { reviveAgainst } from '../src/transitionObserveSchema.js'

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const pick = <A>(random: () => number, items: ReadonlyArray<A>): A =>
  items[Math.floor(random() * items.length)]!

const decodeWrites = Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))
const decodeWriteStrict = Schema.decodeUnknownResult(Machine.ObservedWrite)

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Strict structural equality distinguishing `Option`, `HeldList`/`KeyedTable`, arrays, and own keys (`hasOwn`). */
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

type Observed = typeof Machine.ObservedWrite.Type

/**
 * A child's step over what the `Option` at `field` of `state` holds, as the outer state
 * observes it: its writes moved under `field`, its state put back in the `Option`. A lift into
 * that place is refused (the child's Schema declares no `Option` there, rule 30), so these are
 * the writes a step inside an `Option` is replayed from.
 */
const steppedUnder = <S extends object, Inner>(
  state: S,
  field: keyof S & string,
  stepped: Result.Result<
    { readonly state: Inner; readonly writes: ReadonlyArray<Observed> },
    unknown
  >,
): { readonly state: S; readonly writes: ReadonlyArray<Observed> } => {
  const { state: inner, writes } = Result.getOrThrow(stepped)
  return {
    state: { ...state, [field]: Option.some(inner) },
    writes: writes.map(write => ({ ...write, path: [field, ...write.path] })),
  }
}

const Row = Schema.Struct({
  id: Text.wellFormed,
  qty: Schema.Int,
  note: Schema.Option(Schema.String),
})
const Rows = Arr.keyed(Row, e => e.id)

const GridRow = Schema.Struct({
  tenant: Text.wellFormed,
  sku: Text.wellFormed,
  qty: Schema.Int,
  note: Schema.optionalKey(Schema.String),
})
const Grid = Arr.keyed(
  GridRow,
  Key.by(e => [e.tenant, e.sku]),
)
const gridSelector: LoweredObserved.KeySelectorShape = { tuple: ['tenant', 'sku'] }

describe('machine core review H7 probes', () => {
  it('replays keyed-field patch on Option(Keyed), Option(Array) and Option(StructuredKeyed) across JSON round-trip (H7 #1)', () => {
    const OptListState = Schema.Struct({
      optKeyed: Schema.Option(Rows),
      optArr: Schema.Option(Schema.Array(Row)),
      optGrid: Schema.Option(Grid),
    })
    type OptState = typeof OptListState.Type

    const InnerKeyedPatch = Transition.make({
      state: Rows,
      input: Schema.Struct({
        id: Schema.String,
        qty: Schema.Int,
        note: Schema.NullOr(Schema.String),
      }),
      apply: ({ state, input }) => [
        Transition.patch(state, input.id, () => ({ qty: input.qty, note: input.note })),
      ],
    })
    const InnerArrPatch = Transition.make({
      state: Schema.Array(Row),
      input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
      apply: ({ state, input }) => [Transition.patch(state, input.id, () => ({ qty: input.qty }))],
    })
    const InnerGridRename = Transition.make({
      state: Grid,
      input: Schema.Struct({ sku: Text.wellFormed }),
      apply: ({ state, input }) => [
        Transition.patch(state, ['t1', 's1'], () => ({ sku: input.sku, qty: 42 })),
      ],
    })
    const initial: OptState = {
      optKeyed: Option.some(Keyed.make(Rows, [{ id: 'a', qty: 1, note: Option.none() }])),
      optArr: Option.some([{ id: 'a', qty: 1, note: Option.none() }]),
      optGrid: Option.some(Keyed.make(Grid, [{ tenant: 't1', sku: 's1', qty: 5 }])),
    }
    const optPlan: LoweredObserved.ObservedPlan = {
      _tag: 'Fields',
      fields: [
        [
          'optKeyed',
          {
            _tag: 'Option',
            inner: {
              _tag: 'Keyed',
              field: 'id',
              row: { _tag: 'Fields', fields: [['note', { _tag: 'Option' }]] },
            },
          },
        ],
        [
          'optArr',
          {
            _tag: 'Option',
            inner: {
              _tag: 'Array',
              element: { _tag: 'Fields', fields: [['note', { _tag: 'Option' }]] },
            },
          },
        ],
        ['optGrid', { _tag: 'Option', inner: { _tag: 'KeyedStructured', selector: gridSelector } }],
      ],
    }
    const page0 = {
      optKeyed: {
        _tag: 'Some' as const,
        value: Lowered.keyed('id', [{ id: 'a', qty: 1, note: { _tag: 'None' as const } }]),
      },
      optArr: {
        _tag: 'Some' as const,
        value: [{ id: 'a', qty: 1, note: { _tag: 'None' as const } }],
      },
      optGrid: {
        _tag: 'Some' as const,
        value: LoweredObserved.keyedStructured(gridSelector, [{ tenant: 't1', sku: 's1', qty: 5 }]),
      },
    }

    // A child lifted into a place that holds an Option its Schema does not declare is refused
    // (rule 30, 1e0399f07): the writes replayed below are the child's own, moved under the place.
    const lifted = Machine.stepObserved(
      Transition.lift(Path.make<OptState, typeof Rows.Type>(['optKeyed']), InnerKeyedPatch),
      initial,
      { id: 'a', qty: 99, note: 'hi' },
    )
    expect(Result.isFailure(lifted) ? lifted.failure.message : 'stepped').toContain(
      'an Effect Option where its Schema declares none',
    )

    // 1a: Option(Keyed)
    const r1a = steppedUnder(
      initial,
      'optKeyed',
      Machine.stepObserved(InnerKeyedPatch, Option.getOrThrow(initial.optKeyed), {
        id: 'a',
        qty: 99,
        note: 'hi',
      }),
    )
    const w1a = decodeWrites(JSON.parse(JSON.stringify(r1a.writes)))
    expect(strictDiff(r1a.state, Machine.applyObserved(initial, r1a.writes))).toBeUndefined()
    expect(strictDiff(r1a.state, Machine.applyObserved(initial, w1a))).toBeUndefined()
    const page1a = LoweredObserved.applyObserved(page0, w1a, { plan: optPlan })
    expect(Lowered.isTable(page1a.optKeyed.value)).toBe(true)
    expect(page1a.optKeyed.value.toArray()).toEqual([
      { id: 'a', qty: 99, note: { _tag: 'Some', value: 'hi' } },
    ])

    // 1b: Option(Array)
    const r1b = steppedUnder(
      initial,
      'optArr',
      Machine.stepObserved(InnerArrPatch, Option.getOrThrow(initial.optArr), { id: 'a', qty: 99 }),
    )
    const w1b = decodeWrites(JSON.parse(JSON.stringify(r1b.writes)))
    expect(strictDiff(r1b.state, Machine.applyObserved(initial, r1b.writes))).toBeUndefined()
    expect(strictDiff(r1b.state, Machine.applyObserved(initial, w1b))).toBeUndefined()
    const page1b = LoweredObserved.applyObserved(page0, w1b, { plan: optPlan })
    expect(page1b.optArr.value).toEqual([{ id: 'a', qty: 99, note: { _tag: 'None' } }])

    // 1c: Option(StructuredKeyed) rename (keyed-remove + keyed-insert inside Option)
    const r1c = steppedUnder(
      initial,
      'optGrid',
      Machine.stepObserved(InnerGridRename, Option.getOrThrow(initial.optGrid), { sku: 's9' }),
    )
    expect(r1c.writes.map(w => w.kind)).toEqual(['keyed-remove', 'keyed-insert'])
    const w1c = decodeWrites(JSON.parse(JSON.stringify(r1c.writes)))
    expect(strictDiff(r1c.state, Machine.applyObserved(initial, r1c.writes))).toBeUndefined()
    expect(strictDiff(r1c.state, Machine.applyObserved(initial, w1c))).toBeUndefined()
    const page1c = LoweredObserved.applyObserved(page0, w1c, { plan: optPlan })
    expect(Lowered.isTable(page1c.optGrid.value)).toBe(true)
    expect(page1c.optGrid.value.toArray()).toEqual([{ tenant: 't1', sku: 's9', qty: 42 }])

    // JSON-parsed Option(Keyed) state hydrated via ObservedPlan { _tag: 'Option' }
    const hydratedOpt = LoweredObserved.applyObserved(
      {
        optKeyed: {
          _tag: 'Some' as const,
          value: [{ id: 'a', qty: 1, note: { _tag: 'None' as const } }],
        },
        optArr: { _tag: 'None' as const },
        optGrid: { _tag: 'Some' as const, value: [{ tenant: 't1', sku: 's1', qty: 5 }] },
      },
      w1a,
      { plan: optPlan },
    )
    expect(Lowered.isTable(hydratedOpt.optKeyed.value)).toBe(true)
    expect(Lowered.isTable(hydratedOpt.optGrid.value)).toBe(true)

    // keyed-field-delete inside Option(Keyed) across JSON round-trip
    const optDelWrites = decodeWrites(
      JSON.parse(
        JSON.stringify([
          {
            kind: 'keyed-field-delete',
            path: ['optGrid'],
            key: { field: JSON.stringify(gridSelector), value: ['t1', 's1'] },
            field: 'note',
          },
        ]),
      ),
    )
    const gridWithNote = {
      optGrid: Option.some(Keyed.make(Grid, [{ tenant: 't1', sku: 's1', qty: 5, note: 'hi' }])),
    }
    const afterOptDel = Machine.applyObserved(gridWithNote, optDelWrites)
    expect(Option.isSome(afterOptDel.optGrid)).toBe(true)
    if (Option.isSome(afterOptDel.optGrid)) {
      expect(Object.hasOwn(Keyed.toArray(afterOptDel.optGrid.value)[0]!, 'note')).toBe(false)
    }
    const pageGridWithNote = {
      optGrid: {
        _tag: 'Some' as const,
        value: LoweredObserved.keyedStructured(gridSelector, [
          { tenant: 't1', sku: 's1', qty: 5, note: 'hi' },
        ]),
      },
    }
    const afterPageOptDel = LoweredObserved.applyObserved(pageGridWithNote, optDelWrites, {
      plan: optPlan,
    })
    expect(Object.hasOwn(afterPageOptDel.optGrid.value.toArray()[0]!, 'note')).toBe(false)

    // Option.none / { _tag: 'None' } refuses keyed writes in both interpreters
    const noneState: OptState = {
      optKeyed: Option.none(),
      optArr: Option.none(),
      optGrid: Option.none(),
    }
    const nonePage = {
      optKeyed: { _tag: 'None' as const },
      optArr: { _tag: 'None' as const },
      optGrid: { _tag: 'None' as const },
    }
    expect(() => Machine.applyObserved(noneState, w1a)).toThrow()
    expect(() => LoweredObserved.applyObserved(nonePage, w1a, { plan: optPlan })).toThrow()
    expect(() => Machine.applyObserved(noneState, w1c)).toThrow()
    expect(() => LoweredObserved.applyObserved(nonePage, w1c, { plan: optPlan })).toThrow()
  })

  it('emits explicit delete for Transition.opaque optionalKey removal (top-level and nested) and removes own property across JSON (H7 #2)', () => {
    const DelState = Schema.Struct({
      a: Schema.Int,
      b: Schema.optionalKey(Schema.Int),
      meta: Schema.Struct({
        keep: Schema.String,
        extra: Schema.optionalKey(Schema.String),
      }),
    })
    const OpDel = Transition.opaque({
      name: 'delOptional',
      state: DelState,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.b, state.meta.extra],
      writes: ({ state }) => [state.b, state.meta.extra],
      run: s => {
        const { b: _b, ...rest } = s
        const { extra: _extra, ...meta } = rest.meta
        return { ...rest, meta }
      },
    })
    const del0: typeof DelState.Type = { a: 1, b: 2, meta: { keep: 'ok', extra: 'bye' } }
    const stepped = Result.getOrThrow(Machine.stepObserved(OpDel, del0, {}))
    expect(stepped.writes).toEqual([
      { kind: 'delete', path: ['b'] },
      { kind: 'delete', path: ['meta', 'extra'] },
    ])
    const decoded = decodeWrites(JSON.parse(JSON.stringify(stepped.writes)))
    expect(decoded).toEqual(stepped.writes)

    for (const writes of [stepped.writes, decoded]) {
      const rep = Machine.applyObserved(del0, writes)
      expect(Object.hasOwn(rep, 'b')).toBe(false)
      expect(Object.hasOwn(rep.meta, 'extra')).toBe(false)
      expect(Schema.is(DelState)(rep)).toBe(true)
      expect(strictDiff(stepped.state, rep)).toBeUndefined()

      const repLowered = LoweredObserved.applyObserved(del0, writes)
      expect(Object.hasOwn(repLowered, 'b')).toBe(false)
      expect(Object.hasOwn(repLowered.meta, 'extra')).toBe(false)
      expect(strictDiff(stepped.state, repLowered)).toBeUndefined()
    }

    // Deleting an already-absent own key is an identity no-op
    const alreadyGone: typeof DelState.Type = { a: 1, meta: { keep: 'ok' } }
    expect(Machine.applyObserved(alreadyGone, stepped.writes)).toBe(alreadyGone)
    expect(LoweredObserved.applyObserved(alreadyGone, stepped.writes)).toBe(alreadyGone)

    // Deleting an optional key inside a KeyedTable row via indexed path
    const indexedInterp = {
      rows: Keyed.make(Grid, [{ tenant: 't1', sku: 's1', qty: 1, note: 'x' }]),
    }
    const indexedPage = {
      rows: LoweredObserved.keyedStructured(gridSelector, [
        { tenant: 't1', sku: 's1', qty: 1, note: 'x' },
      ]),
    }
    const idxDel: ReadonlyArray<Machine.ObservedWrite> = [
      { kind: 'delete', path: ['rows', '0', 'note'] },
    ]
    const afterIdxInterp = Machine.applyObserved(indexedInterp, idxDel)
    const afterIdxPage = LoweredObserved.applyObserved(indexedPage, idxDel)
    expect(Object.hasOwn(Keyed.toArray(afterIdxInterp.rows)[0]!, 'note')).toBe(false)
    expect(Object.hasOwn(afterIdxPage.rows.toArray()[0]!, 'note')).toBe(false)
  })

  it('falls back to whole path when a plain array has duplicate keys (exact, -0/0, lone surrogate) and row 0 is a no-op (H7 #3)', () => {
    const DupArrState = Schema.Struct({
      rows: Schema.Array(Schema.Struct({ id: Schema.String, qty: Schema.Int })),
      numRows: Schema.Array(Schema.Struct({ id: Schema.Number, qty: Schema.Int })),
    })
    const PatchDupStr = Transition.make({
      state: DupArrState,
      input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, input.id, () => ({ qty: input.qty })),
      ],
    })
    const PatchDupNum = Transition.make({
      state: DupArrState,
      input: Schema.Struct({ id: Schema.Number, qty: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.numRows, input.id, () => ({ qty: input.qty })),
      ],
    })

    // Exact duplicate key where row 0 is unchanged and row 1 changes
    const dup0 = {
      rows: [
        { id: 'a', qty: 10 },
        { id: 'a', qty: 2 },
      ],
      numRows: [
        { id: 0, qty: 10 },
        { id: -0, qty: 2 },
      ],
    }
    const rStr = Result.getOrThrow(Machine.stepObserved(PatchDupStr, dup0, { id: 'a', qty: 10 }))
    expect(rStr.writes.map(w => w.kind)).toEqual(['path'])
    const wStr = decodeWrites(JSON.parse(JSON.stringify(rStr.writes)))
    expect(strictDiff(rStr.state, Machine.applyObserved(dup0, rStr.writes))).toBeUndefined()
    expect(strictDiff(rStr.state, Machine.applyObserved(dup0, wStr))).toBeUndefined()
    expect(strictDiff(rStr.state, LoweredObserved.applyObserved(dup0, wStr))).toBeUndefined()

    // Duplicate where row 0 changes and row 1 is unchanged also falls back to path
    const dupReverse = {
      rows: [
        { id: 'a', qty: 2 },
        { id: 'a', qty: 10 },
      ],
      numRows: dup0.numRows,
    }
    const rRev = Result.getOrThrow(
      Machine.stepObserved(PatchDupStr, dupReverse, { id: 'a', qty: 10 }),
    )
    expect(rRev.writes.map(w => w.kind)).toEqual(['path'])
    expect(strictDiff(rRev.state, Machine.applyObserved(dupReverse, rRev.writes))).toBeUndefined()

    // Duplicate under -0 vs 0 normalization where row 0 is unchanged and row 1 changes
    const rNum = Result.getOrThrow(Machine.stepObserved(PatchDupNum, dup0, { id: 0, qty: 10 }))
    expect(rNum.writes.map(w => w.kind)).toEqual(['path'])
    expect(strictDiff(rNum.state, Machine.applyObserved(dup0, rNum.writes))).toBeUndefined()
    expect(strictDiff(rNum.state, LoweredObserved.applyObserved(dup0, rNum.writes))).toBeUndefined()

    // Duplicate under lone surrogate \uD800 vs \uFFFD where row 0 is unchanged and row 1 changes
    const dupSurrogate = {
      rows: [
        { id: '\uD800', qty: 10 },
        { id: '\uFFFD', qty: 2 },
      ],
      numRows: [],
    }
    const rSurr = Result.getOrThrow(
      Machine.stepObserved(PatchDupStr, dupSurrogate, { id: '\uFFFD', qty: 10 }),
    )
    expect(rSurr.writes.map(w => w.kind)).toEqual(['path'])
    expect(
      strictDiff(rSurr.state, Machine.applyObserved(dupSurrogate, rSurr.writes)),
    ).toBeUndefined()
    expect(
      strictDiff(rSurr.state, LoweredObserved.applyObserved(dupSurrogate, rSurr.writes)),
    ).toBeUndefined()
  })
})

describe('ObservedWrite Schema, explicit delete refusal, and row 168 journal redaction replay', () => {
  it('decodes every valid write kind and rejects undefined, empty delete path, bad indices, and -0 keys', () => {
    const valid: ReadonlyArray<Machine.ObservedWrite> = [
      { kind: 'path', path: ['count'], value: 5 },
      { kind: 'path', path: ['nullable'], value: null },
      { kind: 'delete', path: ['b'] },
      { kind: 'membership', path: ['rows'], value: [{ id: 'a', qty: 1 }] },
      {
        kind: 'keyed-field',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        field: 'qty',
        value: 2,
      },
      {
        kind: 'keyed-field-delete',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        field: 'note',
      },
      { kind: 'keyed-remove', path: ['grid'], key: { field: 'k', value: ['t1', 's1'] } },
      {
        kind: 'keyed-insert',
        path: ['grid'],
        key: { field: 'k', value: { tenant: 't1', sku: 's1' } },
        index: 0,
        value: { tenant: 't1', sku: 's1', qty: 1 },
      },
    ]
    for (const write of valid) {
      const roundTripped: unknown = JSON.parse(JSON.stringify(write))
      const decoded = decodeWriteStrict(roundTripped, { onExcessProperty: 'error' })
      expect(Result.isSuccess(decoded), `valid write ${write.kind}`).toBe(true)
      if (Result.isSuccess(decoded)) expect(decoded.success).toEqual(write)
    }

    const invalid: ReadonlyArray<unknown> = [
      { kind: 'path', path: ['b'], value: undefined },
      { kind: 'path', path: ['b'] },
      { kind: 'path', path: ['b'], value: { nested: undefined } },
      { kind: 'path', path: ['b'], value: [1, undefined] },
      { kind: 'path', path: ['b'], value: Option.some(undefined) },
      { kind: 'path', path: ['b'], value: new Set([undefined]) },
      { kind: 'membership', path: ['rows'], value: undefined },
      {
        kind: 'keyed-field',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        field: 'note',
        value: undefined,
      },
      { kind: 'keyed-field', path: ['rows'], key: { field: 'id', value: 'a' }, field: 'note' },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        index: 0,
        value: undefined,
      },
      { kind: 'delete', path: [] },
      { kind: 'delete', path: ['b'], value: 1 },
      {
        kind: 'keyed-field-delete',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        field: 'note',
        value: 1,
      },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        index: -1,
        value: { id: 'a' },
      },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        index: 0.5,
        value: { id: 'a' },
      },
      { kind: 'keyed-remove', path: ['rows'], key: { field: 'id', value: -0 } },
      { kind: 'keyed-remove', path: ['rows'], key: { field: 'id', value: Number.NaN } },
      { kind: 'unknown-kind', path: ['a'] },
    ]
    for (const bad of invalid) {
      const decoded = decodeWriteStrict(bad, { onExcessProperty: 'error' })
      expect(Result.isFailure(decoded), `invalid write ${JSON.stringify(bad)}`).toBe(true)
    }
  })

  it('refuses undefined values and invalid delete targets in both Machine.applyObserved and lowered/observed', () => {
    const state = {
      a: 1,
      rows: [{ id: 'a', qty: 1, note: 'x' }],
      opt: Option.some({ x: 1 }),
      tags: new Set(['t1']),
    }
    const page = {
      a: 1,
      rows: [{ id: 'a', qty: 1, note: 'x' }],
      opt: { _tag: 'Some' as const, value: { x: 1 } },
      tags: new Set(['t1']),
    }
    const badWrites: ReadonlyArray<ReadonlyArray<Machine.ObservedWrite>> = [
      [{ kind: 'path', path: ['a'], value: undefined }],
      [{ kind: 'membership', path: ['rows'], value: undefined }],
      [
        {
          kind: 'keyed-field',
          path: ['rows'],
          key: { field: 'id', value: 'a' },
          field: 'note',
          value: undefined,
        },
      ],
      [
        {
          kind: 'keyed-insert',
          path: ['rows'],
          key: { field: 'id', value: 'b' },
          index: 0,
          value: undefined,
        },
      ],
      [{ kind: 'delete', path: [] }],
      [{ kind: 'delete', path: ['missing', 'x'] }],
      [{ kind: 'delete', path: ['a', 'x'] }],
      [{ kind: 'delete', path: ['rows', '0'] }],
      [{ kind: 'delete', path: ['rows', '99', 'note'] }],
      [{ kind: 'delete', path: ['opt', 'x'] }],
      [{ kind: 'delete', path: ['tags', 't1'] }],
    ]
    const badPlan: LoweredObserved.ObservedPlan = {
      _tag: 'Fields',
      fields: [['opt', { _tag: 'Option' }]],
    }
    for (const writes of badWrites) {
      expect(() => Machine.applyObserved(state, writes)).toThrow()
      expect(() => LoweredObserved.applyObserved(page, writes, { plan: badPlan })).toThrow()
    }
  })

  it('replays journal-redacted Option(Redacted), NullOr(Redacted), and optionalKey(Redacted) writes into Schema-valid states (rows 167 & 168)', () => {
    const SecretState = Schema.Struct({
      user: Schema.String,
      token: Schema.Option(Schema.Redacted(Schema.String)),
      pin: Schema.NullOr(Schema.Redacted(Schema.String)),
      note: Schema.optionalKey(Schema.Redacted(Schema.String)),
    })
    const before: typeof SecretState.Type = {
      user: 'ada',
      token: Option.some(Redacted.make('s3cr3t')),
      pin: Redacted.make('1234'),
      note: Redacted.make('private'),
    }
    const journalWrites: ReadonlyArray<Machine.ObservedWrite> = decodeWrites(
      JSON.parse(
        JSON.stringify([
          { kind: 'path', path: ['token'], value: { _tag: 'None' } },
          { kind: 'path', path: ['pin'], value: null },
          { kind: 'delete', path: ['note'] },
        ]),
      ),
    )
    const replayed = Machine.applyObserved(before, journalWrites)
    expect(Option.isOption(replayed.token) && Option.isNone(replayed.token)).toBe(true)
    expect(replayed.pin).toBeNull()
    expect(Object.hasOwn(replayed, 'note')).toBe(false)
    expect(Schema.is(SecretState)(replayed)).toBe(true)

    const pageBefore = {
      user: 'ada',
      token: { _tag: 'Some' as const, value: 's3cr3t' },
      pin: '1234',
      note: 'private',
    }
    const pageReplayed = LoweredObserved.applyObserved(pageBefore, journalWrites)
    expect(pageReplayed).toEqual({ user: 'ada', token: { _tag: 'None' }, pin: null })
    expect(Object.hasOwn(pageReplayed, 'note')).toBe(false)
  })

  it('round-trips Sets.of, nested struct HeldList/Set writes, and row-level HeldList writes through JSON in both interpreters', () => {
    const SubRow = Schema.Struct({ sid: Text.wellFormed, v: Schema.Int })
    const SubRows = Arr.keyed(SubRow, e => e.sid)
    const NestedRow = Schema.Struct({
      id: Text.wellFormed,
      subs: SubRows,
      tags: Sets.of(Schema.String),
    })
    const NestedRows = Arr.keyed(NestedRow, e => e.id)
    const BoxState = Schema.Struct({
      tags: Sets.of(Schema.String),
      box: Schema.Struct({ rows: SubRows, tags: Sets.of(Schema.String) }),
      nested: NestedRows,
    })
    type BoxStateType = typeof BoxState.Type

    const AddTag = Transition.make({
      state: BoxState,
      input: Schema.Struct({ tag: Schema.String }),
      apply: ({ state, input }) => [Transition.include(state.tags, input.tag)],
    })
    const ReplaceBox = Transition.opaque({
      name: 'replaceBox',
      state: BoxState,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.box],
      writes: ({ state }) => [state.box],
      run: s => ({
        ...s,
        box: {
          rows: Keyed.make(SubRows, [{ sid: 's2', v: 9 }]),
          tags: new Set(['p', 'q']),
        },
      }),
    })

    const box0: BoxStateType = {
      tags: new Set(['a']),
      box: {
        rows: Keyed.make(SubRows, [{ sid: 's1', v: 1 }]),
        tags: new Set(['p']),
      },
      nested: Keyed.make(NestedRows, [
        { id: 'r1', subs: Keyed.make(SubRows, [{ sid: 's1', v: 1 }]), tags: new Set(['k']) },
      ]),
    }
    const pageBox0 = {
      tags: new Set(['a']),
      box: {
        rows: Lowered.keyed('sid', [{ sid: 's1', v: 1 }]),
        tags: new Set(['p']),
      },
      nested: Lowered.keyed('id', [
        { id: 'r1', subs: Lowered.keyed('sid', [{ sid: 's1', v: 1 }]), tags: new Set(['k']) },
      ]),
    }

    // 1. Sets.of include -> JSON round-trip -> Set preserved in both interpreters
    const rTag = Result.getOrThrow(Machine.stepObserved(AddTag, box0, { tag: 'b' }))
    const wTag = decodeWrites(JSON.parse(JSON.stringify(rTag.writes)))
    expect(strictDiff(rTag.state, Machine.applyObserved(box0, rTag.writes))).toBeUndefined()
    expect(strictDiff(rTag.state, Machine.applyObserved(box0, wTag))).toBeUndefined()
    expect(Schema.is(BoxState)(Machine.applyObserved(box0, wTag))).toBe(true)
    const pTag = LoweredObserved.applyObserved(pageBox0, wTag)
    expect(pTag.tags).toEqual(new Set(['a', 'b']))

    // 2. Nested struct write containing HeldList + Set -> JSON round-trip -> both rebuilt
    const rBox = Result.getOrThrow(Machine.stepObserved(ReplaceBox, box0, {}))
    const wBox = decodeWrites(JSON.parse(JSON.stringify(rBox.writes)))
    const repBox = Machine.applyObserved(box0, wBox)
    expect(strictDiff(rBox.state, repBox)).toBeUndefined()
    expect(Schema.is(BoxState)(repBox)).toBe(true)
    const pBox = LoweredObserved.applyObserved(pageBox0, wBox)
    expect(Lowered.isTable(pBox.box.rows)).toBe(true)
    expect(pBox.box.rows.toArray()).toEqual([{ sid: 's2', v: 9 }])
    expect(pBox.box.tags).toEqual(new Set(['p', 'q']))

    // 3. Keyed row writes updating row-level HeldList + Set across JSON round-trip -> both rebuilt
    const expectedNested = {
      ...box0,
      nested: Keyed.make(NestedRows, [
        { id: 'r1', subs: Keyed.make(SubRows, [{ sid: 's9', v: 7 }]), tags: new Set(['k', 'm']) },
      ]),
    }
    const wNest = decodeWrites(
      JSON.parse(
        JSON.stringify([
          {
            kind: 'keyed-field',
            path: ['nested'],
            key: { field: 'id', value: 'r1' },
            field: 'subs',
            value: Keyed.make(SubRows, [{ sid: 's9', v: 7 }]),
          },
          {
            kind: 'keyed-field',
            path: ['nested'],
            key: { field: 'id', value: 'r1' },
            field: 'tags',
            value: ['k', 'm'],
          },
        ]),
      ),
    )
    const repNest = Machine.applyObserved(box0, wNest)
    expect(strictDiff(expectedNested, repNest)).toBeUndefined()
    expect(Schema.is(BoxState)(repNest)).toBe(true)
    const pNest = LoweredObserved.applyObserved(pageBox0, wNest)
    const pRow = pNest.nested.toArray()[0]!
    expect(Lowered.isTable(pRow.subs)).toBe(true)
    expect(pRow.subs.toArray()).toEqual([{ sid: 's9', v: 7 }])
    expect(pRow.tags).toEqual(new Set(['k', 'm']))
  })
})

describe('seeded property: stepObserved -> JSON -> ObservedWrite decode -> applyObserved & lowered/observed', () => {
  const PageRow = Schema.Struct({
    id: Text.wellFormed,
    qty: Schema.Int,
    note: Schema.Option(Schema.String),
  })
  const PageRows = Arr.keyed(PageRow, e => e.id)

  const CompiledState = Schema.Struct({
    count: Schema.Int,
    title: Schema.String,
    note: Schema.Option(Schema.String),
    tag: Schema.NullOr(Schema.String),
    rows: PageRows,
    nums: Schema.Array(Schema.Int),
    phase: Schema.Union([
      Schema.TaggedStruct('Open', { budget: Schema.Int }),
      Schema.TaggedStruct('Locked', { reason: Schema.String }),
    ]),
  })
  type CompiledStateType = typeof CompiledState.Type

  const pagePlan: LoweredObserved.ObservedPlan = {
    _tag: 'Fields',
    fields: [
      ['note', { _tag: 'Option' }],
      [
        'rows',
        {
          _tag: 'Keyed',
          field: 'id',
          row: { _tag: 'Fields', fields: [['note', { _tag: 'Option' }]] },
        },
      ],
    ],
  }

  const toCompiledPage = (s: CompiledStateType): Compile.Held<CompiledStateType> => ({
    count: s.count,
    title: s.title,
    note: Option.match(s.note, {
      onNone: () => ({ _tag: 'None' as const }),
      onSome: value => ({ _tag: 'Some' as const, value }),
    }),
    tag: s.tag,
    rows: Lowered.keyed(
      'id',
      Keyed.toArray(s.rows).map(r => ({
        id: r.id,
        qty: r.qty,
        note: Option.match(r.note, {
          onNone: () => ({ _tag: 'None' as const }),
          onSome: value => ({ _tag: 'Some' as const, value }),
        }),
      })),
    ),
    nums: [...s.nums],
    phase: s.phase,
  })

  /** A compiled step's state as a page holds it: run in this process, a step builds Effect `Option`s. */
  const asOnPage = (s: Compile.Held<CompiledStateType>): Compile.Held<CompiledStateType> => {
    const plain = (note: Compile.PlainOption<string>): Compile.PlainOption<string> =>
      Match.valueTags(note, {
        None: () => ({ _tag: 'None' as const }),
        Some: ({ value }) => ({ _tag: 'Some' as const, value }),
      })
    return {
      ...s,
      note: plain(s.note),
      rows: Lowered.keyed(
        'id',
        s.rows.toArray().map(row => ({ ...row, note: plain(row.note) })),
      ),
    }
  }

  const makeCompiledMachine = (minBudget: number, stepDelta: number) =>
    Machine.make({
      state: CompiledState,
      transitions: {
        AddCount: Transition.make({
          state: CompiledState,
          input: Schema.Struct({ delta: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(state.count, Num.add(state.count, Num.add(input.delta, stepDelta))),
          ],
        }),
        SetNote: Transition.make({
          state: CompiledState,
          input: Schema.Struct({ note: Schema.NullOr(Schema.String) }),
          apply: ({ state, input }) => [Transition.set(state.note, input.note)],
        }),
        SetTag: Transition.make({
          state: CompiledState,
          input: Schema.Struct({ tag: Schema.NullOr(Schema.String) }),
          apply: ({ state, input }) => [Transition.set(state.tag, input.tag)],
        }),
        PatchRow: Transition.make({
          state: CompiledState,
          input: Schema.Struct({
            id: Text.wellFormed,
            qty: Schema.Int,
            note: Schema.NullOr(Schema.String),
          }),
          apply: ({ state, input }) => [
            Transition.patch(state.rows, input.id, () => ({ qty: input.qty, note: input.note })),
          ],
        }),
        InsertRow: Transition.make({
          state: CompiledState,
          input: Schema.Struct({
            id: Text.wellFormed,
            qty: Schema.Int,
            note: Schema.NullOr(Schema.String),
          }),
          apply: ({ state, input }) => [
            Transition.insert(state.rows, { id: input.id, qty: input.qty, note: input.note }),
          ],
        }),
        RemoveRow: Transition.make({
          state: CompiledState,
          input: Schema.Struct({ id: Text.wellFormed }),
          apply: ({ state, input }) => [Transition.remove(state.rows, input.id)],
        }),
        AppendRow: Transition.make({
          state: CompiledState,
          input: Schema.Struct({
            id: Text.wellFormed,
            qty: Schema.Int,
            note: Schema.NullOr(Schema.String),
          }),
          apply: ({ state, input }) => [
            Transition.append(state.rows, { id: input.id, qty: input.qty, note: input.note }),
          ],
        }),
        BumpLowRows: Transition.make({
          state: CompiledState,
          input: Schema.Struct({ limit: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.patchWhere(
              state.rows,
              each => Eq.is(each.qty, input.limit),
              each => ({ qty: Num.add(each.qty, 1) }),
            ),
          ],
        }),
        Lock: Transition.make({
          state: CompiledState,
          input: Schema.Struct({ reason: Schema.String }),
          when: ({ state }) => Eq.is(state.phase._tag, 'Open'),
          apply: ({ state, input }) => [
            Transition.replace(state.phase, CompiledState.fields.phase.members[1], {
              reason: input.reason,
            }),
          ],
        }),
        Reopen: Transition.make({
          state: CompiledState,
          input: Schema.Struct({ budget: Schema.Int }),
          when: ({ state }) => Eq.is(state.phase._tag, 'Locked'),
          apply: ({ state, input }) => [
            Transition.replace(state.phase, CompiledState.fields.phase.members[0], {
              budget: Num.add(input.budget, minBudget),
            }),
          ],
        }),
      },
    })

  it('replays generated compiled machines and Messages identically before/after JSON + Schema decode on interpreter and compiled page', () => {
    const configs = [
      { seed: 101, minBudget: 10, stepDelta: 1, keyPool: ['a', 'b', 'c', 'd'] },
      { seed: 202, minBudget: 25, stepDelta: 0, keyPool: ['x', 'y', 'z'] },
      { seed: 303, minBudget: 5, stepDelta: 2, keyPool: ['k1', 'k2', 'k3', 'k4', 'k5'] },
      { seed: 404, minBudget: 0, stepDelta: -1, keyPool: ['m', 'n', 'p'] },
    ]
    const notes = [null, 'hello', 'updated', ''] as const
    const tags = [null, 'v1', 'v2'] as const

    let totalAdmitted = 0
    let totalWrites = 0

    for (const cfg of configs) {
      const random = seeded(cfg.seed)
      const machine = makeCompiledMachine(cfg.minBudget, cfg.stepDelta)
      const compiled = Compile.machine(machine)

      let state: CompiledStateType = {
        count: 0,
        title: `m-${cfg.seed}`,
        note: random() < 0.5 ? Option.none() : Option.some('init'),
        tag: pick(random, tags),
        rows: Keyed.make(PageRows, [
          { id: cfg.keyPool[0]!, qty: 1, note: Option.none() },
          { id: cfg.keyPool[1]!, qty: 2, note: Option.some('start') },
        ]),
        nums: [10, 20, 30],
        phase: { _tag: 'Open', budget: cfg.minBudget },
      }
      let pageState = LoweredObserved.applyObserved(toCompiledPage(state), [], {
        plan: pagePlan,
      })
      expect(Lowered.isTable(pageState.rows)).toBe(true)

      for (let step = 0; step < 90; step++) {
        const roll = random()
        const id = pick(random, cfg.keyPool)
        const qty = Math.floor(random() * 10)
        const note = pick(random, notes)
        const tag = pick(random, tags)

        const stepped = (() => {
          if (roll < 0.14) {
            const input = { delta: Math.floor(random() * 5) - 2 }
            return {
              obs: Machine.stepObserved(machine.transitions.AddCount, state, input),
              page: compiled(pageState, { _tag: 'AddCount', input }),
              label: 'AddCount',
            }
          }
          if (roll < 0.25) {
            const input = { note }
            return {
              obs: Machine.stepObserved(machine.transitions.SetNote, state, input),
              page: compiled(pageState, { _tag: 'SetNote', input }),
              label: 'SetNote',
            }
          }
          if (roll < 0.34) {
            const input = { tag }
            return {
              obs: Machine.stepObserved(machine.transitions.SetTag, state, input),
              page: compiled(pageState, { _tag: 'SetTag', input }),
              label: 'SetTag',
            }
          }
          if (roll < 0.54) {
            const input = { id, qty, note }
            return {
              obs: Machine.stepObserved(machine.transitions.PatchRow, state, input),
              page: compiled(pageState, { _tag: 'PatchRow', input }),
              label: 'PatchRow',
            }
          }
          if (roll < 0.66) {
            const input = { id, qty, note }
            return {
              obs: Machine.stepObserved(machine.transitions.InsertRow, state, input),
              page: compiled(pageState, { _tag: 'InsertRow', input }),
              label: 'InsertRow',
            }
          }
          if (roll < 0.76) {
            const input = { id }
            return {
              obs: Machine.stepObserved(machine.transitions.RemoveRow, state, input),
              page: compiled(pageState, { _tag: 'RemoveRow', input }),
              label: 'RemoveRow',
            }
          }
          if (roll < 0.84) {
            const input = { id, qty, note }
            return {
              obs: Machine.stepObserved(machine.transitions.AppendRow, state, input),
              page: compiled(pageState, { _tag: 'AppendRow', input }),
              label: 'AppendRow',
            }
          }
          if (roll < 0.92) {
            const input = { limit: Math.floor(random() * 5) }
            return {
              obs: Machine.stepObserved(machine.transitions.BumpLowRows, state, input),
              page: compiled(pageState, { _tag: 'BumpLowRows', input }),
              label: 'BumpLowRows',
            }
          }
          if (state.phase._tag === 'Open') {
            const input = { reason: `r-${step}` }
            return {
              obs: Machine.stepObserved(machine.transitions.Lock, state, input),
              page: compiled(pageState, { _tag: 'Lock', input }),
              label: 'Lock',
            }
          }
          const input = { budget: Math.floor(random() * 50) }
          return {
            obs: Machine.stepObserved(machine.transitions.Reopen, state, input),
            page: compiled(pageState, { _tag: 'Reopen', input }),
            label: 'Reopen',
          }
        })()

        if (Result.isFailure(stepped.obs)) {
          expect(stepped.page.ok, `seed ${cfg.seed} step ${step} (${stepped.label})`).toBe(false)
          continue
        }
        expect(stepped.page.ok, `seed ${cfg.seed} step ${step} (${stepped.label})`).toBe(true)
        if (!stepped.page.ok) continue

        totalAdmitted++
        const { state: nextState, writes } = stepped.obs.success
        totalWrites += writes.length

        // 1. In-memory writes decode cleanly under ObservedWrite Schema (no undefined anywhere)
        expect(() => decodeWrites(writes)).not.toThrow()

        // 2. Direct replay equals stepped state strictly
        const directReplayed = Machine.applyObserved(state, writes)
        expect(
          strictDiff(nextState, directReplayed),
          `direct seed ${cfg.seed} step ${step} (${stepped.label})`,
        ).toBeUndefined()
        if (writes.length === 0) expect(directReplayed).toBe(state)

        // 3. JSON round-trip + ObservedWrite Schema decode -> Machine.applyObserved equals stepped state strictly
        const wire: unknown = JSON.parse(JSON.stringify(writes))
        const decoded = decodeWrites(wire)
        const jsonReplayed = Machine.applyObserved(state, decoded, { schema: CompiledState })
        expect(
          strictDiff(nextState, jsonReplayed),
          `json seed ${cfg.seed} step ${step} (${stepped.label})`,
        ).toBeUndefined()
        expect(Schema.is(CompiledState)(jsonReplayed)).toBe(true)

        // 4. Lowered fold on compiled page state equals compiled step strictly (both in-memory and JSON-decoded writes)
        const compiledPage = asOnPage(stepped.page.state)
        const pageFromDecoded = LoweredObserved.applyObserved(pageState, decoded, {
          plan: pagePlan,
        })
        const pageFromDirect = LoweredObserved.applyObserved(pageState, writes, {
          plan: pagePlan,
        })
        expect(
          strictDiff(compiledPage, pageFromDecoded, '$', false),
          `page decoded seed ${cfg.seed} step ${step} (${stepped.label})`,
        ).toBeUndefined()
        expect(
          strictDiff(compiledPage, pageFromDirect, '$', false),
          `page direct seed ${cfg.seed} step ${step} (${stepped.label})`,
        ).toBeUndefined()
        if (writes.length === 0) expect(pageFromDecoded).toBe(pageState)

        state = nextState
        pageState = compiledPage
      }
    }

    expect(totalAdmitted).toBeGreaterThanOrEqual(300)
    expect(totalWrites).toBeGreaterThan(200)
  })

  it('replays generated machines with optionalKey deletion, Option(Keyed), structured Key.by, and duplicate plain arrays across JSON round-trip', () => {
    const RichState = Schema.Struct({
      a: Schema.Int,
      optKey: Schema.optionalKey(Schema.Int),
      optKeyed: Schema.Option(PageRows),
      grid: Grid,
      tags: Sets.of(Schema.String),
      plainRows: Schema.Array(Schema.Struct({ id: Schema.String, qty: Schema.Int })),
    })
    type RichStateType = typeof RichState.Type

    const richPlan: LoweredObserved.ObservedPlan = {
      _tag: 'Fields',
      fields: [
        [
          'optKeyed',
          {
            _tag: 'Option',
            inner: {
              _tag: 'Keyed',
              field: 'id',
              row: { _tag: 'Fields', fields: [['note', { _tag: 'Option' }]] },
            },
          },
        ],
        ['grid', { _tag: 'KeyedStructured', selector: gridSelector }],
        ['tags', { _tag: 'Set' }],
      ],
    }

    const InnerOptPatch = Transition.make({
      state: PageRows,
      input: Schema.Struct({
        id: Text.wellFormed,
        qty: Schema.Int,
        note: Schema.NullOr(Schema.String),
      }),
      apply: ({ state, input }) => [
        Transition.patch(state, input.id, () => ({ qty: input.qty, note: input.note })),
      ],
    })

    const richMachine = Machine.make({
      state: RichState,
      transitions: {
        SetOptKey: Transition.opaque({
          name: 'setOptKey',
          state: RichState,
          input: Schema.Struct({ value: Schema.Int }),
          reads: ({ state }) => [state.optKey],
          writes: ({ state }) => [state.optKey],
          run: (s, input) => ({ ...s, optKey: input.value }),
        }),
        DeleteOptKey: Transition.opaque({
          name: 'deleteOptKey',
          state: RichState,
          input: Schema.Struct({}),
          reads: ({ state }) => [state.optKey],
          writes: ({ state }) => [state.optKey],
          run: s => {
            const { optKey: _removed, ...rest } = s
            return rest
          },
        }),
        PatchGridQty: Transition.make({
          state: RichState,
          input: Schema.Struct({
            key: Schema.Tuple([Text.wellFormed, Text.wellFormed]),
            qty: Schema.Int,
          }),
          apply: ({ state, input }) => [
            Transition.patch(state.grid, input.key, () => ({ qty: input.qty })),
          ],
        }),
        RenameGridSku: Transition.make({
          state: RichState,
          input: Schema.Struct({
            key: Schema.Tuple([Text.wellFormed, Text.wellFormed]),
            nextSku: Text.wellFormed,
          }),
          apply: ({ state, input }) => [
            Transition.patch(state.grid, input.key, () => ({ sku: input.nextSku })),
          ],
        }),
        MoveGrid: Transition.make({
          state: RichState,
          input: Schema.Struct({
            key: Schema.Tuple([Text.wellFormed, Text.wellFormed]),
            toIndex: Schema.Int,
          }),
          apply: ({ state, input }) => [Transition.move(state.grid, input.key, input.toIndex)],
        }),
        PatchPlainDup: Transition.make({
          state: RichState,
          input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.patch(state.plainRows, input.id, () => ({ qty: input.qty })),
          ],
        }),
        IncludeTag: Transition.make({
          state: RichState,
          input: Schema.Struct({ tag: Schema.String }),
          apply: ({ state, input }) => [Transition.include(state.tags, input.tag)],
        }),
        ExcludeTag: Transition.make({
          state: RichState,
          input: Schema.Struct({ tag: Schema.String }),
          apply: ({ state, input }) => [Transition.exclude(state.tags, input.tag)],
        }),
      },
    })

    const toRichPage = (s: RichStateType) => ({
      a: s.a,
      ...(Object.hasOwn(s, 'optKey') ? { optKey: s.optKey } : {}),
      optKeyed: Option.match(s.optKeyed, {
        onNone: () => ({ _tag: 'None' as const }),
        onSome: list => ({
          _tag: 'Some' as const,
          value: Lowered.keyed(
            'id',
            Keyed.toArray(list).map(r => ({
              id: r.id,
              qty: r.qty,
              note: Option.match(r.note, {
                onNone: () => ({ _tag: 'None' as const }),
                onSome: value => ({ _tag: 'Some' as const, value }),
              }),
            })),
          ),
        }),
      }),
      grid: LoweredObserved.keyedStructured(gridSelector, Keyed.toArray(s.grid)),
      tags: new Set(s.tags),
      plainRows: s.plainRows.map(r => ({ ...r })),
    })

    const ids = ['a', 'b'] as const
    const skus = ['s1', 's2', 's3', 's4'] as const
    const tagPool = ['t1', 't2', 't3'] as const
    let admitted = 0
    let deletesSeen = 0
    let renamesSeen = 0

    for (const seed of [11, 22, 33]) {
      const random = seeded(seed)
      let state: RichStateType = {
        a: seed,
        optKey: 1,
        optKeyed: Option.some(
          Keyed.make(PageRows, [
            { id: 'a', qty: 1, note: Option.none() },
            { id: 'b', qty: 2, note: Option.some('n') },
          ]),
        ),
        grid: Keyed.make(Grid, [
          { tenant: 't1', sku: 's1', qty: 1 },
          { tenant: 't1', sku: 's2', qty: 2 },
        ]),
        tags: new Set(['t1']),
        plainRows: [
          { id: 'a', qty: 5 },
          { id: 'a', qty: 1 },
          { id: 'b', qty: 3 },
        ],
      }
      let page = toRichPage(state)

      for (let step = 0; step < 60; step++) {
        const roll = random()
        const obs = ((): Result.Result<
          { readonly state: RichStateType; readonly writes: ReadonlyArray<Observed> },
          unknown
        > => {
          if (roll < 0.14) {
            return Machine.stepObserved(richMachine.transitions.SetOptKey, state, {
              value: Math.floor(random() * 50),
            })
          }
          if (roll < 0.28) {
            return Machine.stepObserved(richMachine.transitions.DeleteOptKey, state, {})
          }
          if (roll < 0.44) {
            // A patch inside the Option(Keyed), stepped by the child (see `steppedUnder`).
            const input = {
              id: pick(random, ids),
              qty: Math.floor(random() * 20),
              note: random() < 0.5 ? null : `n${step}`,
            }
            return Option.match(state.optKeyed, {
              onNone: () => Result.fail('no list'),
              onSome: list => {
                const inner = Machine.stepObserved(InnerOptPatch, list, input)
                return Result.isFailure(inner)
                  ? Result.fail(inner.failure)
                  : Result.succeed(steppedUnder(state, 'optKeyed', inner))
              },
            })
          }
          if (roll < 0.56) {
            return Machine.stepObserved(richMachine.transitions.PatchGridQty, state, {
              key: ['t1', pick(random, skus)],
              qty: Math.floor(random() * 20),
            })
          }
          if (roll < 0.68) {
            return Machine.stepObserved(richMachine.transitions.RenameGridSku, state, {
              key: ['t1', pick(random, skus)],
              nextSku: pick(random, skus),
            })
          }
          if (roll < 0.76) {
            return Machine.stepObserved(richMachine.transitions.MoveGrid, state, {
              key: ['t1', pick(random, skus)],
              toIndex: Math.floor(random() * 3),
            })
          }
          if (roll < 0.84) {
            return Machine.stepObserved(richMachine.transitions.IncludeTag, state, {
              tag: pick(random, tagPool),
            })
          }
          if (roll < 0.92) {
            return Machine.stepObserved(richMachine.transitions.ExcludeTag, state, {
              tag: pick(random, tagPool),
            })
          }
          return Machine.stepObserved(richMachine.transitions.PatchPlainDup, state, {
            id: pick(random, ids),
            qty: pick(random, [1, 5, 9]),
          })
        })()

        if (Result.isFailure(obs)) continue
        admitted++
        const { state: nextState, writes } = obs.success
        for (const w of writes) {
          if (w.kind === 'delete') deletesSeen++
          if (w.kind === 'keyed-remove') renamesSeen++
        }

        const decoded = decodeWrites(JSON.parse(JSON.stringify(writes)))
        expect(strictDiff(nextState, Machine.applyObserved(state, writes))).toBeUndefined()
        expect(strictDiff(nextState, Machine.applyObserved(state, decoded))).toBeUndefined()
        expect(Schema.is(RichState)(Machine.applyObserved(state, decoded))).toBe(true)

        const nextPage = LoweredObserved.applyObserved(page, decoded, { plan: richPlan })
        expect(strictDiff(toRichPage(nextState), nextPage)).toBeUndefined()

        state = nextState
        page = toRichPage(nextState)
      }
    }

    expect(admitted).toBeGreaterThanOrEqual(150)
    expect(deletesSeen).toBeGreaterThan(0)
    expect(renamesSeen).toBeGreaterThan(0)
  })

  it('replays generated transitions where prior lacks held values (Sets, Keyed, KeyedStructured, Option), writes optional undefined, and deletes inside { _tag: "Some", value }', () => {
    const SetRow = Schema.Struct({
      id: Text.wellFormed,
      tags: Sets.of(Schema.String),
      note: Schema.optional(Schema.String),
    })
    const SetRows = Arr.keyed(SetRow, r => r.id)
    const Sub = Schema.Struct({ a: Schema.optional(Schema.Int), b: Schema.Int })
    const UserSome = Schema.TaggedStruct('Some', {
      value: Schema.Struct({ a: Schema.optionalKey(Schema.Int), b: Schema.Int }),
    })
    const IdleVariant = Schema.TaggedStruct('Idle', {})
    const ActiveVariant = Schema.TaggedStruct('Active', {
      items: PageRows,
      tags: Sets.of(Schema.String),
      grid: Grid,
    })
    const WideState = Schema.Struct({
      phase: Schema.Union([IdleVariant, ActiveVariant]),
      optTags: Schema.Option(Sets.of(Schema.String)),
      nullTags: Schema.NullOr(Sets.of(Schema.String)),
      maybeTags: Schema.optionalKey(Sets.of(Schema.String)),
      optRows: Schema.Option(PageRows),
      optGrid: Schema.Option(Grid),
      setRows: SetRows,
      sub: Sub,
      box: UserSome,
      tagList: Schema.Array(Schema.Struct({ tags: Sets.of(Schema.String) })),
    })
    type WideStateType = typeof WideState.Type

    const rawPlan = observedPlanOf(WideState)
    expect(rawPlan).toBeDefined()
    const widePlan: LoweredObserved.ObservedPlan = JSON.parse(JSON.stringify(rawPlan))

    const toWidePage = (value: unknown): unknown => {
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
      return LoweredObserved.hold(convert(value), widePlan)
    }

    const wideMachine = Machine.make({
      state: WideState,
      transitions: {
        EnterActive: Transition.opaque({
          name: 'enterActive',
          state: WideState,
          input: Schema.Struct({ tag: Schema.String, qty: Schema.Int }),
          reads: ({ state }) => [state.phase],
          writes: ({ state }) => [state.phase],
          run: (s, input): WideStateType => ({
            ...s,
            phase: {
              _tag: 'Active',
              items: Keyed.make(PageRows, [{ id: 'a', qty: input.qty, note: Option.none() }]),
              tags: new Set([input.tag, 'base']),
              grid: Keyed.make(Grid, [{ tenant: 't1', sku: 's1', qty: input.qty }]),
            },
          }),
        }),
        LeaveActive: Transition.opaque({
          name: 'leaveActive',
          state: WideState,
          input: Schema.Struct({}),
          reads: ({ state }) => [state.phase],
          writes: ({ state }) => [state.phase],
          run: (s): WideStateType => ({ ...s, phase: { _tag: 'Idle' } }),
        }),
        ToggleOptTags: Transition.opaque({
          name: 'toggleOptTags',
          state: WideState,
          input: Schema.Struct({ fill: Schema.Boolean, tag: Schema.String }),
          reads: ({ state }) => [state.optTags],
          writes: ({ state }) => [state.optTags],
          run: (s, input) => ({
            ...s,
            optTags: input.fill ? Option.some(new Set([input.tag])) : Option.none(),
          }),
        }),
        ToggleNullTags: Transition.opaque({
          name: 'toggleNullTags',
          state: WideState,
          input: Schema.Struct({ fill: Schema.Boolean, tag: Schema.String }),
          reads: ({ state }) => [state.nullTags],
          writes: ({ state }) => [state.nullTags],
          run: (s, input) => ({
            ...s,
            nullTags: input.fill ? new Set([input.tag]) : null,
          }),
        }),
        SetMaybeTags: Transition.opaque({
          name: 'setMaybeTags',
          state: WideState,
          input: Schema.Struct({ tag: Schema.String }),
          reads: ({ state }) => [state.maybeTags],
          writes: ({ state }) => [state.maybeTags],
          run: (s, input) => ({ ...s, maybeTags: new Set([input.tag]) }),
        }),
        DeleteMaybeTags: Transition.opaque({
          name: 'deleteMaybeTags',
          state: WideState,
          input: Schema.Struct({}),
          reads: ({ state }) => [state.maybeTags],
          writes: ({ state }) => [state.maybeTags],
          run: s => {
            const { maybeTags: _removed, ...rest } = s
            return rest
          },
        }),
        ToggleOptRows: Transition.opaque({
          name: 'toggleOptRows',
          state: WideState,
          input: Schema.Struct({ fill: Schema.Boolean, qty: Schema.Int }),
          reads: ({ state }) => [state.optRows],
          writes: ({ state }) => [state.optRows],
          run: (s, input) => ({
            ...s,
            optRows: input.fill
              ? Option.some(
                  Keyed.make(PageRows, [{ id: 'r1', qty: input.qty, note: Option.some('ok') }]),
                )
              : Option.none(),
          }),
        }),
        ToggleOptGrid: Transition.opaque({
          name: 'toggleOptGrid',
          state: WideState,
          input: Schema.Struct({ fill: Schema.Boolean, qty: Schema.Int }),
          reads: ({ state }) => [state.optGrid],
          writes: ({ state }) => [state.optGrid],
          run: (s, input) => ({
            ...s,
            optGrid: input.fill
              ? Option.some(Keyed.make(Grid, [{ tenant: 't1', sku: 's1', qty: input.qty }]))
              : Option.none(),
          }),
        }),
        UpsertSetRow: Transition.opaque({
          name: 'upsertSetRow',
          state: WideState,
          input: Schema.Struct({
            id: Text.wellFormed,
            tag: Schema.String,
            undefNote: Schema.Boolean,
          }),
          reads: ({ state }) => [state.setRows],
          writes: ({ state }) => [state.setRows],
          run: (s, input) => {
            const existing = Keyed.toArray(s.setRows).filter(r => r.id !== input.id)
            const nextRow: typeof SetRow.Type = input.undefNote
              ? { id: input.id, tags: new Set([input.tag]), note: undefined }
              : { id: input.id, tags: new Set([input.tag]), note: input.tag }
            return { ...s, setRows: Keyed.make(SetRows, [...existing, nextRow]) }
          },
        }),
        WriteSub: Transition.opaque({
          name: 'writeSub',
          state: WideState,
          input: Schema.Struct({ mode: Schema.Literals(['set', 'undef', 'omit']), b: Schema.Int }),
          reads: ({ state }) => [state.sub],
          writes: ({ state }) => [state.sub],
          run: (s, input) => ({
            ...s,
            sub:
              input.mode === 'set'
                ? { a: input.b, b: input.b }
                : input.mode === 'undef'
                  ? { a: undefined, b: input.b }
                  : { b: input.b },
          }),
        }),
        SetBoxA: Transition.opaque({
          name: 'setBoxA',
          state: WideState,
          input: Schema.Struct({ a: Schema.Int }),
          reads: ({ state }) => [state.box],
          writes: ({ state }) => [state.box.value.a],
          run: (s, input): WideStateType => ({
            ...s,
            box: { _tag: 'Some', value: { ...s.box.value, a: input.a } },
          }),
        }),
        DeleteBoxA: Transition.opaque({
          name: 'deleteBoxA',
          state: WideState,
          input: Schema.Struct({}),
          reads: ({ state }) => [state.box],
          writes: ({ state }) => [state.box.value.a],
          run: (s): WideStateType => ({
            ...s,
            box: { _tag: 'Some', value: { b: s.box.value.b } },
          }),
        }),
        PushTagList: Transition.opaque({
          name: 'pushTagList',
          state: WideState,
          input: Schema.Struct({ tag: Schema.String }),
          reads: ({ state }) => [state.tagList],
          writes: ({ state }) => [state.tagList],
          run: (s, input) => ({
            ...s,
            tagList:
              s.tagList.length >= 3
                ? [{ tags: new Set([input.tag]) }]
                : [...s.tagList, { tags: new Set([input.tag]) }],
          }),
        }),
      },
    })

    const tagPool = ['x', 'y', 'z'] as const
    const rowIds = ['k1', 'k2', 'k3'] as const
    let cases = 0
    let enteredActive = 0
    let filledOptSet = 0
    let filledOptKeyed = 0
    let subUndefs = 0
    let deletedUserSome = 0

    for (const seed of [101, 202, 303, 404, 505]) {
      const random = seeded(seed)
      let state: WideStateType = {
        phase: { _tag: 'Idle' },
        optTags: Option.none(),
        nullTags: null,
        optRows: Option.none(),
        optGrid: Option.none(),
        setRows: Keyed.make(SetRows, [{ id: 'k1', tags: new Set(['init']) }]),
        sub: { a: 1, b: 0 },
        box: { _tag: 'Some', value: { a: 1, b: 2 } },
        tagList: [],
      }
      let page = toWidePage(state)

      for (let step = 0; step < 80; step++) {
        const roll = random()
        const tag = pick(random, tagPool)
        const qty = Math.floor(random() * 20)
        const obs = (() => {
          if (roll < 0.14) {
            if (state.phase._tag === 'Idle') {
              enteredActive++
              return Machine.stepObserved(wideMachine.transitions.EnterActive, state, { tag, qty })
            }
            return Machine.stepObserved(wideMachine.transitions.LeaveActive, state, {})
          }
          if (roll < 0.24) {
            const fill = Option.isNone(state.optTags)
            if (fill) filledOptSet++
            return Machine.stepObserved(wideMachine.transitions.ToggleOptTags, state, { fill, tag })
          }
          if (roll < 0.34) {
            const fill = state.nullTags === null
            return Machine.stepObserved(wideMachine.transitions.ToggleNullTags, state, {
              fill,
              tag,
            })
          }
          if (roll < 0.44) {
            return Object.hasOwn(state, 'maybeTags')
              ? Machine.stepObserved(wideMachine.transitions.DeleteMaybeTags, state, {})
              : Machine.stepObserved(wideMachine.transitions.SetMaybeTags, state, { tag })
          }
          if (roll < 0.54) {
            const fill = Option.isNone(state.optRows)
            if (fill) filledOptKeyed++
            return Machine.stepObserved(wideMachine.transitions.ToggleOptRows, state, { fill, qty })
          }
          if (roll < 0.64) {
            const fill = Option.isNone(state.optGrid)
            return Machine.stepObserved(wideMachine.transitions.ToggleOptGrid, state, { fill, qty })
          }
          if (roll < 0.76) {
            return Machine.stepObserved(wideMachine.transitions.UpsertSetRow, state, {
              id: pick(random, rowIds),
              tag,
              undefNote: random() < 0.5,
            })
          }
          if (roll < 0.86) {
            const mode = pick(random, ['set', 'undef', 'omit'] as const)
            if (mode === 'undef') subUndefs++
            return Machine.stepObserved(wideMachine.transitions.WriteSub, state, {
              mode,
              b: step,
            })
          }
          if (roll < 0.94) {
            if (Object.hasOwn(state.box.value, 'a')) {
              deletedUserSome++
              return Machine.stepObserved(wideMachine.transitions.DeleteBoxA, state, {})
            }
            return Machine.stepObserved(wideMachine.transitions.SetBoxA, state, { a: step })
          }
          return Machine.stepObserved(wideMachine.transitions.PushTagList, state, { tag })
        })()

        if (Result.isFailure(obs)) continue
        cases++
        const { state: nextState, writes } = obs.success

        // 1. ObservedWrite Schema decode before and after JSON round-trip
        expect(() => decodeWrites(writes)).not.toThrow()
        const decoded = decodeWrites(JSON.parse(JSON.stringify(writes)))

        // 2. Machine.applyObserved with { plan } and { schema } matches stepped state strictly
        for (const ws of [writes, decoded]) {
          const repPlan = Machine.applyObserved(state, ws, { plan: widePlan })
          expect(strictDiff(nextState, repPlan), `wide seed ${seed} step ${step}`).toBeUndefined()
          expect(Schema.is(WideState)(repPlan)).toBe(true)
        }
        const repSchema = Machine.applyObserved(state, decoded, { schema: WideState })
        expect(strictDiff(nextState, repSchema), `schema seed ${seed} step ${step}`).toBeUndefined()

        // 3. LoweredObserved.applyObserved with { plan } matches cold-page shape strictly
        const expectedPage = toWidePage(nextState)
        for (const ws of [writes, decoded]) {
          const repPage = LoweredObserved.applyObserved(page, ws, { plan: widePlan })
          expect(
            strictDiff(expectedPage, repPage, '$', false),
            `page seed ${seed} step ${step}`,
          ).toBeUndefined()
        }

        state = nextState
        page = expectedPage
      }
    }

    expect(cases).toBe(400)
    expect(enteredActive).toBeGreaterThan(0)
    expect(filledOptSet).toBeGreaterThan(0)
    expect(filledOptKeyed).toBeGreaterThan(0)
    expect(subUndefs).toBeGreaterThan(0)
    expect(deletedUserSome).toBeGreaterThan(0)
  })

  it('replays generated transitions over Schema.Record, untagged unions, undefined, and non-finite numbers while matching Transition.step (second pass H6, H7, H8, H9)', () => {
    const RecRow = Schema.Struct({ id: Text.wellFormed, n: Schema.Int })
    const RecRows = Arr.keyed(RecRow, r => r.id)
    const ErrStruct = Schema.Struct({ error: Schema.String })
    const State = Schema.Struct({
      buckets: Schema.Record(Schema.String, RecRows),
      tagMap: Schema.Record(Schema.String, Sets.of(Schema.String)),
      keyedUnion: Schema.Union([RecRows, ErrStruct]),
      setUnion: Schema.Union([Sets.of(Schema.String), ErrStruct]),
      opt: Schema.optional(Schema.String),
      metric: Schema.Number,
    })
    type S = typeof State.Type
    const rawPlan = observedPlanOf(State)
    expect(rawPlan).toBeDefined()
    const plan: LoweredObserved.ObservedPlan = JSON.parse(JSON.stringify(rawPlan))

    const toPage = (value: unknown): unknown => {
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
      return LoweredObserved.hold(convert(value), plan)
    }

    const m = Machine.make({
      state: State,
      transitions: {
        SetBucket: Transition.make({
          state: State,
          input: Schema.Struct({ rows: Schema.Array(RecRow) }),
          apply: ({ state, input }) => [
            Transition.set(
              Path.compose(
                state.buckets,
                Path.make<(typeof State.Type)['buckets'], ReadonlyArray<typeof RecRow.Type>>(['a']),
              ),
              input.rows,
            ),
          ],
        }),
        SetRecordWhole: Transition.make({
          state: State,
          input: Schema.Struct({
            buckets: Schema.Record(Schema.String, Schema.Array(RecRow)),
            tagMap: Schema.Record(Schema.String, Schema.Array(Schema.String)),
          }),
          apply: ({ state, input }) => [
            Transition.set(state.buckets, input.buckets),
            Transition.set(state.tagMap, input.tagMap),
          ],
        }),
        ToggleKeyedUnion: Transition.make({
          state: State,
          input: Schema.Struct({ toList: Schema.Boolean, rows: Schema.Array(RecRow) }),
          apply: ({ state, input }) => [
            Transition.set(
              state.keyedUnion,
              Expr.when(input.toList, {
                then: input.rows,
                else: { error: 'err' },
              }),
            ),
          ],
        }),
        ToggleSetUnion: Transition.make({
          state: State,
          input: Schema.Struct({ toSet: Schema.Boolean, tags: Schema.Array(Schema.String) }),
          apply: ({ state, input }) => [
            Transition.set(
              state.setUnion,
              Expr.when(input.toSet, {
                then: input.tags,
                else: { error: 'err' },
              }),
            ),
          ],
        }),
        WriteOptUndef: Transition.opaque({
          name: 'WriteOptUndef',
          state: State,
          input: Schema.Struct({ mode: Schema.Literals(['set', 'undef', 'omit']) }),
          reads: ({ state }) => [state],
          writes: ({ state }) => [state],
          run: (s, input): S => {
            const { opt: _o, ...rest } = s
            return input.mode === 'omit'
              ? rest
              : { ...rest, opt: input.mode === 'undef' ? undefined : 'ok' }
          },
        }),
        SetMetric: Transition.make({
          state: State,
          input: Schema.Struct({ x: Schema.Number }),
          apply: ({ state, input }) => [Transition.set(state.metric, input.x)],
        }),
      },
    })

    const metrics = [
      0,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const
    const tags = ['x', 'y', 'z'] as const
    let cases = 0
    for (const seed of [11, 22, 33, 44, 55]) {
      const random = seeded(seed)
      let state: S = {
        buckets: {},
        tagMap: {},
        keyedUnion: { error: 'init' },
        setUnion: { error: 'init' },
        metric: 0,
      }
      let page = toPage(state)
      for (let step = 0; step < 60; step++) {
        const roll = random()
        const n = Math.floor(random() * 10)
        const tag = pick(random, tags)
        const [direct, obs] = (() => {
          if (roll < 0.18) {
            const inp = { rows: [{ id: 'r1', n }] }
            return [
              Transition.step(m.transitions.SetBucket, state, inp),
              Machine.stepObserved(m.transitions.SetBucket, state, inp),
            ] as const
          }
          if (roll < 0.34) {
            const inp = { buckets: { a: [{ id: 'r1', n }] }, tagMap: { k: [tag] } }
            return [
              Transition.step(m.transitions.SetRecordWhole, state, inp),
              Machine.stepObserved(m.transitions.SetRecordWhole, state, inp),
            ] as const
          }
          if (roll < 0.52) {
            const inp = { toList: random() < 0.5, rows: [{ id: 'u1', n }] }
            return [
              Transition.step(m.transitions.ToggleKeyedUnion, state, inp),
              Machine.stepObserved(m.transitions.ToggleKeyedUnion, state, inp),
            ] as const
          }
          if (roll < 0.68) {
            const inp = { toSet: random() < 0.5, tags: [tag] }
            return [
              Transition.step(m.transitions.ToggleSetUnion, state, inp),
              Machine.stepObserved(m.transitions.ToggleSetUnion, state, inp),
            ] as const
          }
          if (roll < 0.84) {
            const mode = pick(random, ['set', 'undef', 'omit'] as const)
            return [
              Transition.step(m.transitions.WriteOptUndef, state, { mode }),
              Machine.stepObserved(m.transitions.WriteOptUndef, state, { mode }),
            ] as const
          }
          const x = pick(random, metrics)
          return [
            Transition.step(m.transitions.SetMetric, state, { x }),
            Machine.stepObserved(m.transitions.SetMetric, state, { x }),
          ] as const
        })()

        expect(Result.isSuccess(obs), `seed ${seed} step ${step}`).toBe(Result.isSuccess(direct))
        if (Result.isFailure(direct) || Result.isFailure(obs)) continue
        expect(
          strictDiff(direct.success.state, obs.success.state),
          `step vs obs ${seed}:${step}`,
        ).toBeUndefined()

        const { state: nextState, writes } = obs.success
        expect(() => decodeWrites(writes)).not.toThrow()
        const decoded = decodeWrites(JSON.parse(JSON.stringify(writes)))
        for (const ws of [writes, decoded]) {
          expect(
            strictDiff(nextState, Machine.applyObserved(state, ws, { plan })),
            `plan ${seed}:${step}`,
          ).toBeUndefined()
          expect(
            strictDiff(nextState, Machine.applyObserved(state, ws, { schema: State })),
            `schema ${seed}:${step}`,
          ).toBeUndefined()
          expect(
            strictDiff(
              toPage(nextState),
              LoweredObserved.applyObserved(page, ws, { plan }),
              '$',
              false,
            ),
            `page ${seed}:${step}`,
          ).toBeUndefined()
        }
        state = nextState
        page = toPage(nextState)
        cases++
      }
    }
    expect(cases).toBe(300)
  })
})

// #903: an observed write is revived to an Option by the one recogniser of a plain Option, so a
// record is an Option only where its own keys, symbols included, are the form's.
describe('a plain Option in an observed write is read by plainOption', () => {
  const marked = Symbol('marked')
  it.each([
    ['a None', { _tag: 'None' }, Option.none()],
    ['a Some', { _tag: 'Some', value: 1 }, Option.some(1)],
    ['a JSON None', { _id: 'Option', _tag: 'None' }, Option.none()],
    ['a JSON Some', { _id: 'Option', _tag: 'Some', value: 1 }, Option.some(1)],
  ])('revives %s against an Option', (_name, wire, expected) => {
    expect(reviveAgainst(Option.some(0), wire)).toEqual(expected)
  })
  // With no plan nothing says the place is an Option, so the write's own form decides.
  it.each([
    ['a JSON None', { _id: 'Option', _tag: 'None' }, { _tag: 'None' }],
    ['a JSON Some', { _id: 'Option', _tag: 'Some', value: 1 }, { _tag: 'Some', value: 1 }],
  ])('writes %s as a page holds an Option, where it was given no plan', (_name, wire, held) => {
    const write = { kind: 'path', path: ['a'], value: wire } as const
    expect(LoweredObserved.applyObserved({ a: null }, [write])).toStrictEqual({ a: held })
  })
  it.each([
    ['a None with a symbol key', { _tag: 'None', [marked]: 1 }],
    ['a Some with a symbol key', { _tag: 'Some', value: 1, [marked]: 1 }],
  ])('leaves %s a record', (_name, wire) => {
    expect(Option.isOption(reviveAgainst(Option.some(0), wire))).toBe(false)
  })
})
