/**
 * Soundness regression tests and seeded properties for H1–H5 of the fifth
 * footprint soundness pass (`docs/design/metakit/probes/soundness-footprints5-2026-12-06.md`).
 *
 * `pnpm mutate packages/metakit/test/soundness-footprints5.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as LoweredStructured from '@doeixd/metakit/lowered/structured'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { isHeldList } from '../src/pathStore.js'
import { evaluateStep } from '../src/transitionRun.js'
import { observedPlanOf } from '../src/transitionObservePlan.js'
import { structuredIndex } from './support/observedIndex.js'
import { refusedInvalid } from './support/refusedInvalid.js'
import { unchecked } from './support/unchecked.js'

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const pick = <A>(random: () => number, items: ReadonlyArray<A>): A =>
  items[Math.floor(random() * items.length)]!

const decodeWrites = Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const evalCompiledSource = (src: string): ((...args: Array<unknown>) => unknown) => {
  const body = src
    .replace(/import\s+\{([^}]+)\}\s+from\s+['"]@doeixd\/metakit\/lowered['"];?/g, (_, names) => {
      const cleaned = names.replace(/\s+as\s+/g, ': ')
      return `const {${cleaned}} = __lowered;`
    })
    .replace(
      /import\s+\{([^}]+)\}\s+from\s+['"]@doeixd\/metakit\/lowered\/structured['"];?/g,
      (_, names) => {
        const cleaned = names.replace(/\s+as\s+/g, ': ')
        return `const {${cleaned}} = __structured;`
      },
    )
    .replace(/export\s+default\s+/, 'return ')
  const fn = new Function('__lowered', '__structured', body)
  return fn(Lowered, LoweredStructured) as (...args: Array<unknown>) => unknown
}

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

/** Convert an interpreter value into the cold-page shape (plain Options, KeyedTables, Sets kept). */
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

/** Convert an interpreter value into the `Compile` page shape (plain Options, KeyedTables). */
const toCompilePage = (value: unknown): unknown => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' }),
      onSome: inner => ({ _tag: 'Some', value: toCompilePage(inner) }),
    })
  }
  if (isHeldList(value)) {
    const rows = value.toArray().map(toCompilePage)
    if (value.structured !== undefined) {
      const rebuilt = value.rebuild(rows)
      if (Lowered.isTable(rebuilt)) return rebuilt
      throw rebuilt
    }
    return (Lowered.keyed as (field: string, rows: ReadonlyArray<unknown>) => Lowered.KeyedTable)(
      value.keyField,
      rows,
    )
  }
  if (Array.isArray(value)) return value.map(toCompilePage)
  if (isRecord(value)) {
    return Object.fromEntries(Object.keys(value).map(k => [k, toCompilePage(value[k])]))
  }
  return value
}

/**
 * Normalize a compiled outcome (`Lowered.Outcome`) for comparison across all three runners. An
 * Effect `Option`, which a step run in this process builds, is written as the plain one a page holds.
 */
const normOutcome = (out: Lowered.Outcome<unknown, unknown>): unknown => {
  const normVal = (v: unknown): unknown => {
    if (Option.isOption(v)) {
      return Option.match(v, {
        onNone: () => ({ _tag: 'None' }),
        onSome: inner => ({ _tag: 'Some', value: normVal(inner) }),
      })
    }
    if (Lowered.isTable(v)) {
      return {
        __table: v.keyField,
        structured: structuredIndex(v),
        rows: v.toArray().map(normVal),
      }
    }
    if (Array.isArray(v)) return v.map(normVal)
    if (isRecord(v)) {
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map(k => [k, normVal(v[k])]),
      )
    }
    return Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : v
  }
  if (!out.ok) {
    const why = out.why
    return {
      ok: false,
      whyTag: why._tag,
      ...('refusal' in why ? { reason: why.refusal.reason } : {}),
      ...('answer' in why ? { answer: why.answer } : {}),
      ...('target' in why ? { target: why.target } : {}),
      ...('tag' in why ? { tag: why.tag } : {}),
    }
  }
  return {
    ok: true,
    state: normVal(out.state),
    emitted: normVal(out.emitted),
    writes: out.writes,
  }
}

const stepAsOutcome = <S, I, E, Sup>(
  transition: Transition.Transition<S, I, E, Sup>,
  state: S,
  input: I,
  supplied?: Sup,
): Lowered.Outcome<unknown, unknown> => {
  const writes: Array<ReadonlyArray<string>> = []
  const res = evaluateStep(transition, state, input, [supplied] as never, write => {
    writes.push(write.target)
  })
  return Result.match(res, {
    onFailure: refused => {
      const w = refused.why
      switch (w._tag) {
        case 'Input':
        case 'Supplied':
          return { ok: false, why: { _tag: w._tag } }
        case 'UnknownMessage':
          return { ok: false, why: { _tag: 'UnknownMessage', tag: w.tag } }
        case 'Guard':
          return { ok: false, why: { _tag: 'Guard', answer: w.answer } }
        case 'GuardRefused':
          return {
            ok: false,
            why: {
              _tag: 'GuardRefused',
              refusal: new Lowered.Refusal(w.refusal.reason, w.refusal.at, w.refusal.detail),
            },
          }
        case 'Evaluation':
          return {
            ok: false,
            why: {
              _tag: 'Evaluation',
              refusal: new Lowered.Refusal(w.refusal.reason, w.refusal.at, w.refusal.detail),
            },
          }
        case 'Unwritable':
          return { ok: false, why: { _tag: 'Unwritable', target: w.target, detail: w.detail } }
        case 'State':
          return { ok: false, why: { _tag: 'State', at: w.at } }
        case 'Invalid':
          return { ok: false, why: { _tag: 'Invalid', origin: w.origin, at: w.at } }
        case 'Unreadable':
          return { ok: false, why: { _tag: 'Unreadable', stage: w.stage, at: w.at, kind: w.kind } }
        case 'Unavailable':
          return { ok: false, why: { _tag: 'Unavailable', stage: w.stage, at: w.at } }
        case 'Unobservable':
          throw new Error('Transition.step observes nothing, so it refuses nothing as unobservable')
      }
    },
    onSuccess: ({ state: next, emitted }) => ({
      ok: true,
      state: toCompilePage(next),
      emitted: toCompilePage(emitted) as ReadonlyArray<unknown>,
      writes,
    }),
  })
}

const jsonPlan = (schema: Schema.Top): LoweredObserved.ObservedPlan | undefined => {
  const plan = observedPlanOf(schema)
  return plan === undefined ? undefined : JSON.parse(JSON.stringify(plan))
}

// =============================================================================
// H1: replay must follow the plan's declared kind, never corrupt plain Arrays
// =============================================================================
describe('H1: observed replay follows the plan and never corrupts plain Arrays into Sets', () => {
  const SetBox = Schema.Struct({ kind: Schema.Literal('set'), data: Sets.of(Schema.Int) })
  const ArrBox = Schema.Struct({ kind: Schema.Literal('arr'), data: Schema.Array(Schema.Int) })

  it('H1 witness 1: kind-discriminated union switching Sets.of to Schema.Array stays an Array with duplicates', () => {
    const State = Schema.Struct({ box: Schema.Union([SetBox, ArrBox]) })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.box, { kind: 'arr' as const, data: [2, 2] })],
    })
    const s0: typeof State.Type = { box: { kind: 'set', data: new Set([1]) } }
    const expected = Result.getOrThrow(Transition.step(T, s0, {})).state
    const obs = Result.getOrThrow(Machine.stepObserved(T, s0, {}))
    const plan = jsonPlan(State)
    const wire = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

    for (const writes of [obs.writes, wire]) {
      const bySchema = Machine.applyObserved(s0, writes, { schema: State })
      const byPlan = Machine.applyObserved(s0, writes, { plan })
      const byLowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })

      expect(strictDiff(expected, bySchema)).toBeUndefined()
      expect(strictDiff(expected, byPlan)).toBeUndefined()
      expect(strictDiff(toColdPage(expected, plan), byLowered, '$', false)).toBeUndefined()
      expect(Array.isArray(bySchema.box.data)).toBe(true)
      expect(bySchema.box.data).toEqual([2, 2])
      expect(Schema.is(State)(bySchema)).toBe(true)
      expect(Array.isArray((byLowered as typeof State.Type).box.data)).toBe(true)
    }
  })

  it('H1 witness 2: TupleWithRest mixing Sets.of and Schema.Array preserves plain Arrays across append', () => {
    const StateT = Schema.Struct({
      tup: Schema.TupleWithRest(Schema.Tuple([Sets.of(Schema.Int)]), [Schema.Array(Schema.Int)]),
    })
    const TT = Transition.make({
      state: StateT,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.append(state.tup, [4, 4])],
    })
    const s0: typeof StateT.Type = { tup: [new Set([1]), [2, 2]] }
    const expected = Result.getOrThrow(Transition.step(TT, s0, {})).state
    const obs = Result.getOrThrow(Machine.stepObserved(TT, s0, {}))
    const plan = jsonPlan(StateT)
    const wire = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

    for (const writes of [obs.writes, wire]) {
      const bySchema = Machine.applyObserved(s0, writes, { schema: StateT })
      const byPlan = Machine.applyObserved(s0, writes, { plan })
      const byLowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })

      expect(strictDiff(expected, bySchema)).toBeUndefined()
      expect(strictDiff(expected, byPlan)).toBeUndefined()
      expect(strictDiff(toColdPage(expected, plan), byLowered, '$', false)).toBeUndefined()
      expect(bySchema.tup[0]).toEqual(new Set([1]))
      expect(bySchema.tup[1]).toEqual([2, 2])
      expect(bySchema.tup[2]).toEqual([4, 4])
      expect(Array.isArray(bySchema.tup[1])).toBe(true)
      expect(Array.isArray(bySchema.tup[2])).toBe(true)
      expect(Schema.is(StateT)(bySchema)).toBe(true)
    }

    // Even without a schema/plan, a heterogeneous array [Set, Array] must not broadcast Set onto plain arrays.
    const noPlanInterp = Machine.applyObserved(s0, wire)
    expect(Array.isArray(noPlanInterp.tup[1])).toBe(true)
    expect(Array.isArray(noPlanInterp.tup[2])).toBe(true)
    const noPlanLowered = LoweredObserved.applyObserved(s0, wire)
    expect(Array.isArray(noPlanLowered.tup[1])).toBe(true)
    expect(Array.isArray(noPlanLowered.tup[2])).toBe(true)
  })

  it('H1 witness 3: Array of kind-discriminated union preserves plain Arrays across append', () => {
    const StateU = Schema.Struct({ items: Schema.Array(Schema.Union([SetBox, ArrBox])) })
    const TU = Transition.make({
      state: StateU,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.append(state.items, { kind: 'arr' as const, data: [3, 3] }),
      ],
    })
    const s0: typeof StateU.Type = {
      items: [
        { kind: 'set', data: new Set([1]) },
        { kind: 'arr', data: [2, 2] },
      ],
    }
    const expected = Result.getOrThrow(Transition.step(TU, s0, {})).state
    const obs = Result.getOrThrow(Machine.stepObserved(TU, s0, {}))
    const plan = jsonPlan(StateU)
    const wire = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

    for (const writes of [obs.writes, wire]) {
      const bySchema = Machine.applyObserved(s0, writes, { schema: StateU })
      const byPlan = Machine.applyObserved(s0, writes, { plan })
      const byLowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })

      expect(strictDiff(expected, bySchema)).toBeUndefined()
      expect(strictDiff(expected, byPlan)).toBeUndefined()
      expect(strictDiff(toColdPage(expected, plan), byLowered, '$', false)).toBeUndefined()
      expect(Schema.is(StateU)(bySchema)).toBe(true)
    }
  })

  it('H1 extra: keyed-field patch and untagged Union(Sets.of, Array) respect plan without converting plain Arrays', () => {
    const BoxRow = Schema.Struct({ id: Text.wellFormed, box: Schema.Union([SetBox, ArrBox]) })
    const BoxRows = Arr.keyed(BoxRow, r => r.id)
    const StateRows = Schema.Struct({ rows: BoxRows })
    const TPatch = Transition.make({
      state: StateRows,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, 'r1', () => ({ box: { kind: 'arr' as const, data: [5, 5] } })),
      ],
    })
    const s0: typeof StateRows.Type = {
      rows: Keyed.make(BoxRows, [{ id: 'r1', box: { kind: 'set', data: new Set([1]) } }]),
    }
    const expected = Result.getOrThrow(Transition.step(TPatch, s0, {})).state
    const obs = Result.getOrThrow(Machine.stepObserved(TPatch, s0, {}))
    const plan = jsonPlan(StateRows)
    const wire = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
    for (const writes of [obs.writes, wire]) {
      const bySchema = Machine.applyObserved(s0, writes, { schema: StateRows })
      const byLowered = LoweredObserved.applyObserved(toColdPage(s0, plan), writes, { plan })
      expect(strictDiff(expected, bySchema)).toBeUndefined()
      expect(strictDiff(toColdPage(expected, plan), byLowered, '$', false)).toBeUndefined()
      expect(Schema.is(StateRows)(bySchema)).toBe(true)
    }

    // Untagged union mixing Sets.of and Schema.Array must not coerce plain arrays into Sets.
    const Mixed = Schema.Struct({
      v: Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.Int)]),
    })
    const mixedPlan = observedPlanOf(Mixed)
    expect(mixedPlan).toBeUndefined()
  })

  it('H1 widened replay property: plain arrays beside sets across 240 generated steps', () => {
    const Row = Schema.Struct({
      id: Text.wellFormed,
      tags: Sets.of(Schema.Int),
      nums: Schema.Array(Schema.Int),
      box: Schema.Union([SetBox, ArrBox]),
    })
    const Rows = Arr.keyed(Row, r => r.id)
    const State = Schema.Struct({
      box: Schema.Union([SetBox, ArrBox]),
      tup: Schema.TupleWithRest(Schema.Tuple([Sets.of(Schema.Int)]), [Schema.Array(Schema.Int)]),
      items: Schema.Array(Schema.Union([SetBox, ArrBox])),
      plainArr: Schema.Array(Schema.Int),
      plainSet: Sets.of(Schema.Int),
      rows: Rows,
    })
    const plan = jsonPlan(State)

    const SetBoxT = Transition.make({
      state: State,
      input: Schema.Struct({ toArr: Schema.Boolean, nums: Schema.Array(Schema.Int) }),
      apply: ({ state, input }) => [
        Transition.set(
          state.box,
          Expr.when(input.toArr, {
            then: { kind: 'arr' as const, data: [2, 2] },
            else: { kind: 'set' as const, data: [1, 3] },
          }) as never,
        ),
        Transition.set(state.plainArr, input.nums),
      ],
    })
    const AppendTupT = Transition.make({
      state: State,
      input: Schema.Struct({ x: Schema.Int, pair: Schema.Array(Schema.Int) }),
      apply: ({ state, input }) => [
        Transition.append(state.tup, input.pair),
        Transition.include(state.plainSet, input.x),
      ],
    })
    const AppendItemT = Transition.make({
      state: State,
      input: Schema.Struct({ asArr: Schema.Boolean }),
      apply: ({ state, input }) => [
        Transition.append(
          state.items,
          Expr.when(input.asArr, {
            then: { kind: 'arr' as const, data: [7, 7] },
            else: { kind: 'set' as const, data: [8, 9] },
          }) as never,
        ),
      ],
    })
    const PatchRowT = Transition.make({
      state: State,
      input: Schema.Struct({ id: Text.wellFormed, toArr: Schema.Boolean }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, input.id, () => ({
          nums: [4, 4],
          box: Expr.when(input.toArr, {
            then: { kind: 'arr' as const, data: [6, 6] },
            else: { kind: 'set' as const, data: [1, 2] },
          }) as never,
        })),
      ],
    })

    const random = seeded(2026120755)
    let checks = 0
    for (let trial = 0; trial < 60; trial++) {
      const boxVal =
        random() < 0.5
          ? { kind: 'set' as const, data: new Set([1, 2]) }
          : { kind: 'arr' as const, data: [1, 1] }
      const s0: typeof State.Type = {
        box: boxVal,
        tup: [new Set([1]), [2, 2]],
        items: [
          { kind: 'set', data: new Set([1]) },
          { kind: 'arr', data: [2, 2] },
        ],
        plainArr: [1, 1, 2],
        plainSet: new Set([1, 2]),
        rows: Keyed.make(Rows, [
          {
            id: 'r1',
            tags: new Set([1]),
            nums: [2, 2],
            box:
              random() < 0.5 ? { kind: 'set', data: new Set([3]) } : { kind: 'arr', data: [3, 3] },
          },
        ]),
      }

      const steps = [
        () => Machine.stepObserved(SetBoxT, s0, { toArr: random() < 0.5, nums: [3, 3, 4] }),
        () => {
          const x = pick(random, [1, 2, 5])
          return Machine.stepObserved(AppendTupT, s0, { x, pair: [x, x] })
        },
        () => Machine.stepObserved(AppendItemT, s0, { asArr: random() < 0.5 }),
        () => Machine.stepObserved(PatchRowT, s0, { id: 'r1', toArr: random() < 0.5 }),
      ]
      for (const run of steps) {
        checks++
        const obs = Result.getOrThrow(run())
        const wire = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
        const bySchema = Machine.applyObserved(s0, wire, { schema: State })
        const byPlan = Machine.applyObserved(s0, wire, { plan })
        const byLowered = LoweredObserved.applyObserved(toColdPage(s0, plan), wire, { plan })
        expect(strictDiff(obs.state, bySchema), `trial ${trial} bySchema`).toBeUndefined()
        expect(strictDiff(obs.state, byPlan), `trial ${trial} byPlan`).toBeUndefined()
        expect(
          strictDiff(toColdPage(obs.state, plan), byLowered, '$', false),
          `trial ${trial} byLowered`,
        ).toBeUndefined()
        expect(Schema.is(State)(bySchema)).toBe(true)
      }
    }
    expect(checks).toBe(240)
  })
})

// =============================================================================
// H2: Pairs.idempotent on patchWhere writing unscreened Path into a read field
// =============================================================================
describe('H2: Pairs.idempotent refuses unscreened paths written into selection-read fields', () => {
  it('H2 witness 1: Schema.String (admitting NUL) written into Text.wellFormed selection field is Unknown', () => {
    const Row = Schema.Struct({ id: Text.wellFormed, tag: Text.wellFormed })
    const State = Schema.Struct({ rows: Schema.Array(Row) })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ bad: Schema.String }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.tag, 'a'),
          () => ({ tag: input.bad }),
        ),
      ],
    })
    expect(Verdict.isUnknown(Pairs.idempotent(T))).toBe(true)

    // Concrete witness: run 1 succeeds, run 2 refuses on NUL. The step checks the state it
    // leaves (W12 item 66) and refuses run 1; the reader does not lean on that check, so
    // the witness runs without it.
    const s0 = { rows: [{ id: '1', tag: 'a' }] }
    expect(refusedInvalid(Transition.step(T, s0, { bad: 'x\0y' }))).toBe(true)
    const r1 = Transition.step(unchecked(T), s0, { bad: 'x\0y' })
    expect(Result.isSuccess(r1)).toBe(true)
    if (Result.isSuccess(r1)) {
      const r2 = Transition.step(unchecked(T), r1.success.state, { bad: 'x\0y' })
      expect(Result.isFailure(r2)).toBe(true)
    }
  })

  it('H2 witness 2: Schema.Number (admitting NaN) written into Schema.Int selection field is Unknown', () => {
    const Row = Schema.Struct({ id: Text.wellFormed, qty: Schema.Int })
    const State = Schema.Struct({ rows: Schema.Array(Row) })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ bad: Schema.Number }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.qty, 0),
          () => ({ qty: input.bad }),
        ),
      ],
    })
    expect(Verdict.isUnknown(Pairs.idempotent(T))).toBe(true)

    // The step refuses run 1 now (W12 item 66); the witness runs without the whole check.
    const s0 = { rows: [{ id: '1', qty: 0 }] }
    expect(refusedInvalid(Transition.step(T, s0, { bad: Number.NaN }))).toBe(true)
    const r1 = Transition.step(unchecked(T), s0, { bad: Number.NaN })
    expect(Result.isSuccess(r1)).toBe(true)
    if (Result.isSuccess(r1)) {
      const r2 = Transition.step(unchecked(T), r1.success.state, { bad: Number.NaN })
      expect(Result.isFailure(r2)).toBe(true)
    }
  })

  it('H2 extra: wider Schema.Int written into bounded field read by Num.add in selection is Unknown', () => {
    const Row = Schema.Struct({
      id: Text.wellFormed,
      qty: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
    })
    const State = Schema.Struct({ rows: Schema.Array(Row) })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ wide: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          r => Ord.gt(Num.add(r.qty, 1), 0),
          () => ({ qty: input.wide }),
        ),
      ],
    })
    expect(Verdict.isUnknown(Pairs.idempotent(T))).toBe(true)

    // The step refuses run 1 now (W12 item 66); the witness runs without the whole check.
    const s0 = { rows: [{ id: '1', qty: 5 }] }
    expect(refusedInvalid(Transition.step(T, s0, { wide: Number.MAX_SAFE_INTEGER }))).toBe(true)
    const r1 = Transition.step(unchecked(T), s0, { wide: Number.MAX_SAFE_INTEGER })
    expect(Result.isSuccess(r1)).toBe(true)
    if (Result.isSuccess(r1)) {
      const r2 = Transition.step(unchecked(T), r1.success.state, {
        wide: Number.MAX_SAFE_INTEGER,
      })
      expect(Result.isFailure(r2)).toBe(true)
    }
  })

  it('H2 positive control: screened Text.wellFormed / bounded Int path written into selection field stays True', () => {
    const Row = Schema.Struct({
      id: Text.wellFormed,
      tag: Text.wellFormed,
      qty: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
    })
    const State = Schema.Struct({ rows: Schema.Array(Row) })
    const TSafeText = Transition.make({
      state: State,
      input: Schema.Struct({ good: Text.wellFormed }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.tag, 'a'),
          () => ({ tag: input.good }),
        ),
      ],
    })
    const TSafeInt = Transition.make({
      state: State,
      input: Schema.Struct({
        small: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
      }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          r => Ord.gt(Num.add(r.qty, 1), 0),
          () => ({ qty: input.small }),
        ),
      ],
    })
    expect(Verdict.isTrue(Pairs.idempotent(TSafeText))).toBe(true)
    expect(Verdict.isTrue(Pairs.idempotent(TSafeInt))).toBe(true)
  })
})

// =============================================================================
// H3, H4, H5: Unified Compile lowering & agreement with Transition.step
// =============================================================================
describe('H3, H4, H5: unified Compile lowering agrees with Compile.source and Transition.step', () => {
  const Item = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })
  const Items = Arr.keyed(Item, i => i.id)

  it('H3 witness 1: Arr.keyed inside Schema.Tuple agrees across Transition.step, Compile, and Compile.source', () => {
    const StateTup = Schema.Struct({ tup: Schema.Tuple([Items]) })
    const TTup = Transition.make({
      state: StateTup,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.tup[0], '1', r => ({ v: Num.add(r.v, 1) }))],
    })
    const compiled = Compile.transition(TTup)
    const lowered = evalCompiledSource(Compile.source(compiled))

    const interpState: typeof StateTup.Type = { tup: [Keyed.make(Items, [{ id: '1', v: 10 }])] }
    const pageState = toCompilePage(interpState) as Compile.Held<typeof StateTup.Type>

    const refOut = stepAsOutcome(TTup, interpState, {})
    const inProcOut = compiled(pageState, {})
    const lowOut = lowered(pageState, {}) as Lowered.Outcome<unknown, unknown>

    expect(refOut.ok).toBe(true)
    expect(normOutcome(inProcOut)).toEqual(normOutcome(refOut))
    expect(normOutcome(lowOut)).toEqual(normOutcome(refOut))
  })

  it('H3 witness 2: Arr.keyed inside Schema.Array agrees across all three; inside Schema.Record Compile declines', () => {
    const StateRec = Schema.Struct({ dict: Schema.Record(Schema.String, Items) })
    const TRec = Transition.make({
      state: StateRec,
      input: Schema.Struct({}),
      when: ({ state }) => Arr.any((state.dict as any).a, (r: any) => Eq.is(r.id, '1')),
      apply: ({ state }) => [
        Transition.patch((state.dict as any).a, '1' as any, (r: any) => ({ v: Num.add(r.v, 1) })),
      ],
    })
    const sRecInterp: typeof StateRec.Type = {
      dict: { a: Keyed.make(Items, [{ id: '1', v: 10 }]) },
    }
    expect(stepAsOutcome(TRec, sRecInterp, {}).ok).toBe(true)
    // The step checks the state it leaves (W12 item 66); a record's check has no plain form a
    // lowered step can run, so Compile declines it by name (row 226 D).
    expect(() => Compile.transition(TRec)).toThrow(
      /a state Schema whose whole check has no plain form/,
    )

    const Group = Schema.Struct({ gid: Text.wellFormed, items: Items })
    const StateArr = Schema.Struct({ arr: Schema.Array(Group) })
    const TArr = Transition.make({
      state: StateArr,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch((state.arr as any)[0].items, '1' as any, (r: any) => ({
          v: Num.add(r.v, 1),
        })),
      ],
    })
    const cArr = Compile.transition(TArr)
    const lArr = evalCompiledSource(Compile.source(cArr))
    const sArrInterp: typeof StateArr.Type = {
      arr: [{ gid: 'g1', items: Keyed.make(Items, [{ id: '1', v: 10 }]) }],
    }
    const sArrPage = toCompilePage(sArrInterp) as Compile.Held<typeof StateArr.Type>
    const refArr = stepAsOutcome(TArr, sArrInterp, {})
    expect(refArr.ok).toBe(true)
    expect(normOutcome(cArr(sArrPage, {}))).toEqual(normOutcome(refArr))
    expect(normOutcome(lArr(sArrPage, {}) as Lowered.Outcome<unknown, unknown>)).toEqual(
      normOutcome(refArr),
    )

    // Structured keyed list inside Record(String, StructuredItems)
    const SItem = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, v: Schema.Int })
    const SItems = Arr.keyed(
      SItem,
      Key.by(r => [r.org, r.seq]),
    )
    const StateSRec = Schema.Struct({ dict: Schema.Record(Schema.String, SItems) })
    const TSRec = Transition.make({
      state: StateSRec,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch((state.dict as any).a, ['o1', 1] as any, (r: any) => ({
          v: Num.add(r.v, 1),
        })),
      ],
    })
    const sSRecInterp: typeof StateSRec.Type = {
      dict: { a: Keyed.make(SItems, [{ org: 'o1', seq: 1, v: 10 }]) },
    }
    expect(stepAsOutcome(TSRec, sSRecInterp, {}).ok).toBe(true)
    expect(() => Compile.transition(TSRec)).toThrow(
      /a state Schema whose whole check has no plain form/,
    )
  })

  it('H3 extra: unlowerable constructs over keyed lists in Record are refused by Compile', () => {
    const StateRec = Schema.Struct({ dict: Schema.Record(Schema.String, Items) })
    const TCompare = Transition.make({
      state: StateRec,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.equals((state.dict as any).a, []),
      apply: () => [],
    })
    expect(() => Compile.transition(TCompare)).toThrow(LowerUnsupportedError)

    const TInside = Transition.make({
      state: StateRec,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set((state.dict as any).a[0].v, 9)],
    })
    expect(() => Compile.transition(TInside)).toThrow(LowerUnsupportedError)
  })

  it('H4 witness: Compile.expr over KeyedTable agrees with Compile.source and Expr.evaluate', () => {
    const State = Schema.Struct({ items: Items, tup: Schema.Tuple([Items]) })
    const p = Path.from(State)
    const anyExpr = Arr.any(p.items, r => Eq.is(r.id, '1'))
    const tupCountExpr = Arr.count(p.tup[0], r => Ord.gt(r.v, 5))
    const findExpr = Arr.byKey(p.items, '1')

    const interpEnv: typeof State.Type = {
      items: Keyed.make(Items, [
        { id: '1', v: 10 },
        { id: '2', v: 3 },
      ]),
      tup: [
        Keyed.make(Items, [
          { id: '1', v: 10 },
          { id: '2', v: 3 },
        ]),
      ],
    }
    const pageEnv = toCompilePage(interpEnv) as Compile.Held<typeof State.Type>

    for (const expression of [anyExpr, tupCountExpr, findExpr] as const) {
      const compiled = Compile.expr(expression as never)
      const lowered = evalCompiledSource(Compile.source(compiled))
      const expected = Expr.evaluate(expression as never, interpEnv as never)
      const inProc = compiled(pageEnv as never)
      const fromSrc = lowered(pageEnv as never) as Lowered.Answer<unknown>
      expect(inProc).toEqual({ ok: true, value: expected })
      expect(fromSrc).toEqual(inProc)
    }
  })

  it('H5: a structured setAt term holds the row before any destination can re-hold it', () => {
    const note = { _tag: 'Some', value: 'same' } as const
    const table = LoweredObserved.keyedStructured({ tuple: ['org', 'seq'] }, [
      { org: 'a', seq: 1, note },
    ])
    const next = LoweredStructured.setAt(
      table,
      table.keyField,
      0,
      { org: 'b', seq: 2, note: 'same' },
      (raw, previous) =>
        Lowered.hold(raw, { _tag: 'Fields', fields: [['note', { _tag: 'Option' }]] }, previous),
    )
    if (!Lowered.isTable(next)) throw Error('expected the new row to be indexed')
    expect(Object.getOwnPropertyDescriptor(next.toArray()[0], 'note')?.value).toBe(note)
  })

  it('H5 witness: structured Transition.setAt applies row HoldPlan for Option and nested KeyedTable', () => {
    const Sub = Schema.Struct({ sid: Text.wellFormed, n: Schema.Int })
    const Subs = Arr.keyed(Sub, s => s.sid)
    const Row = Schema.Struct({
      org: Text.wellFormed,
      seq: Schema.Int,
      note: Schema.Option(Text.wellFormed),
      subs: Subs,
    })
    const Rows = Arr.keyed(
      Row,
      Key.by(r => [r.org, r.seq]),
    )
    const State = Schema.Struct({ rows: Rows })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({
        idx: Schema.Int,
        row: Schema.Struct({
          org: Text.wellFormed,
          seq: Schema.Int,
          note: Schema.NullOr(Text.wellFormed),
          subs: Schema.Array(Sub),
        }),
      }),
      apply: ({ state, input }) => [Transition.setAt(state.rows, input.idx, input.row as never)],
    })

    const compiled = Compile.transition(T)
    const lowered = evalCompiledSource(Compile.source(compiled))
    const sInterp: typeof State.Type = {
      rows: Keyed.make(Rows, [
        {
          org: 'a',
          seq: 1,
          note: Option.some('hi'),
          subs: Keyed.make(Subs, [{ sid: 's1', n: 1 }]),
        },
      ]),
    }
    const sPage = toCompilePage(sInterp) as Compile.Held<typeof State.Type>

    const cases = [
      { idx: 0, row: { org: 'b', seq: 2, note: 'yo', subs: [{ sid: 's2', n: 2 }] } },
      { idx: 0, row: { org: 'b', seq: 2, note: null, subs: [{ sid: 's2', n: 2 }] } },
      // Duplicate nested keyed rows must refuse consistently.
      {
        idx: 0,
        row: {
          org: 'b',
          seq: 2,
          note: 'dup',
          subs: [
            { sid: 's2', n: 1 },
            { sid: 's2', n: 2 },
          ],
        },
      },
      // Out-of-bounds index refuses with ill-typed BEFORE holding duplicate nested rows.
      {
        idx: 5,
        row: {
          org: 'b',
          seq: 2,
          note: 'oob',
          subs: [
            { sid: 's2', n: 1 },
            { sid: 's2', n: 2 },
          ],
        },
      },
    ]

    for (const inp of cases) {
      const refOut = stepAsOutcome(T, sInterp, inp)
      const inProc = compiled(sPage, inp)
      const lowOut = lowered(sPage, inp) as Lowered.Outcome<unknown, unknown>
      expect(normOutcome(inProc)).toEqual(normOutcome(refOut))
      expect(normOutcome(lowOut)).toEqual(normOutcome(refOut))
      if (inProc.ok && lowOut.ok) {
        const row0 = (lowOut.state as typeof sPage).rows.toArray()[0]!
        expect(Lowered.isTable(row0.subs)).toBe(true)
        expect(row0.note).toEqual(
          inp.row.note === null ? { _tag: 'None' } : { _tag: 'Some', value: inp.row.note },
        )
      }
    }

    // Structured setAt whose row holds Sets.of is unlowerable.
    const SetRow = Schema.Struct({
      org: Text.wellFormed,
      seq: Schema.Int,
      tags: Sets.of(Schema.String),
    })
    const SetRows = Arr.keyed(
      SetRow,
      Key.by(r => [r.org, r.seq]),
    )
    const SetState = Schema.Struct({ rows: SetRows })
    const TSetRow = Transition.make({
      state: SetState,
      input: Schema.Struct({
        row: Schema.Struct({
          org: Text.wellFormed,
          seq: Schema.Int,
          tags: Schema.Array(Schema.String),
        }),
      }),
      apply: ({ state, input }) => [Transition.setAt(state.rows, 0, input.row as never)],
    })
    expect(() => Compile.transition(TSetRow)).toThrow(LowerUnsupportedError)
  })

  it('seeded property: in-process Compile, Compile.source, and Transition.step agree across keyed lists in Tuple, Array, an optional field, Option, and nested rows', () => {
    const Sub = Schema.Struct({ sid: Text.wellFormed, n: Schema.Int })
    const Subs = Arr.keyed(Sub, s => s.sid)
    const NestedRow = Schema.Struct({
      id: Text.wellFormed,
      v: Schema.Int,
      note: Schema.Option(Text.wellFormed),
      subs: Subs,
    })
    const NestedRows = Arr.keyed(NestedRow, r => r.id)
    const StructRow = Schema.Struct({
      org: Text.wellFormed,
      seq: Schema.Int,
      note: Schema.Option(Text.wellFormed),
      subs: Subs,
    })
    const StructRows = Arr.keyed(
      StructRow,
      Key.by(r => [r.org, r.seq]),
    )
    const Group = Schema.Struct({ gid: Text.wellFormed, items: Items })
    const State = Schema.Struct({
      tup: Schema.Tuple([Items]),
      arr: Schema.Array(Group),
      // An optional field, not a record: Compile declines a record's whole check (W12 item 66,
      // row 226 D; H3 witness 2 holds that), and this keeps a keyed list that may be absent.
      dict: Schema.Struct({ a: Schema.optionalKey(Items) }),
      opt: Schema.Option(Items),
      nested: NestedRows,
      srows: StructRows,
    })

    const transitions: ReadonlyArray<{
      readonly name: string
      readonly t: Transition.Transition<typeof State.Type, any, any, any>
      readonly inp: (r: () => number) => any
    }> = [
      {
        name: 'patchTuple',
        t: Transition.make({
          state: State,
          input: Schema.Struct({ k: Text.wellFormed, d: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.patch(state.tup[0], input.k, r => ({ v: Num.add(r.v, input.d) })),
          ],
        }),
        inp: r => ({
          k: pick(r, ['1', '2', 'missing']),
          d: pick(r, [-1, 0, 1, Number.MAX_SAFE_INTEGER]),
        }),
      },
      {
        name: 'appendTuple',
        t: Transition.make({
          state: State,
          input: Schema.Struct({ id: Text.wellFormed, v: Schema.Int }),
          apply: ({ state, input }) => [Transition.append(state.tup[0], input)],
        }),
        inp: r => ({ id: pick(r, ['1', '3']), v: pick(r, [0, 5]) }),
      },
      {
        name: 'patchArrayGroup',
        t: Transition.make({
          state: State,
          input: Schema.Struct({ k: Text.wellFormed, d: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.patch((state.arr as any)[0].items, input.k as any, (row: any) => ({
              v: Num.add(row.v, input.d),
            })),
          ],
        }),
        inp: r => ({ k: pick(r, ['1', 'missing']), d: pick(r, [0, 1, 2]) }),
      },
      {
        name: 'patchRecord',
        t: Transition.make({
          state: State,
          input: Schema.Struct({ k: Text.wellFormed, d: Schema.Int }),
          when: ({ state }) => Arr.any((state.dict as any).a, (row: any) => Ord.gte(row.v, 0)),
          apply: ({ state, input }) => [
            Transition.patch((state.dict as any).a, input.k as any, (row: any) => ({
              v: Num.add(row.v, input.d),
            })),
          ],
        }),
        inp: r => ({ k: pick(r, ['1', '2', 'missing']), d: pick(r, [-1, 0, 1]) }),
      },
      {
        name: 'removeRecord',
        t: Transition.make({
          state: State,
          input: Schema.Struct({ k: Text.wellFormed }),
          apply: ({ state, input }) => [Transition.remove((state.dict as any).a, input.k as any)],
        }),
        inp: r => ({ k: pick(r, ['1', '2', 'missing']) }),
      },
      {
        name: 'patchOption',
        t: Transition.make({
          state: State,
          input: Schema.Struct({ k: Text.wellFormed, d: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.patch(state.opt as any, input.k as any, (r: any) => ({
              v: Num.add(r.v, input.d),
            })),
          ],
        }),
        inp: r => ({ k: pick(r, ['1', 'missing']), d: pick(r, [0, 1]) }),
      },
      {
        name: 'guardAndPatchNestedRow',
        t: Transition.make({
          state: State,
          input: Schema.Struct({
            id: Text.wellFormed,
            note: Schema.NullOr(Text.wellFormed),
            subs: Schema.Array(Sub),
          }),
          when: ({ state }) =>
            Arr.any(state.nested, row => Arr.any(row.subs, sub => Ord.gte(sub.n, 0))),
          apply: ({ state, input }) => [
            Transition.patch(state.nested, input.id, () => ({
              note: input.note as never,
              subs: input.subs as never,
            })),
          ],
          emits: ({ input }) => [Transition.emit('Patched', { id: input.id })],
        }),
        inp: r => ({
          id: pick(r, ['r1', 'missing']),
          note: pick(r, [null, 'ok']),
          subs: pick(r, [
            [],
            [{ sid: 's1', n: 2 }],
            [
              { sid: 's1', n: 1 },
              { sid: 's1', n: 2 },
            ],
          ]),
        }),
      },
      {
        name: 'setAtStructuredNested',
        t: Transition.make({
          state: State,
          input: Schema.Struct({
            i: Schema.Int,
            row: Schema.Struct({
              org: Text.wellFormed,
              seq: Schema.Int,
              note: Schema.NullOr(Text.wellFormed),
              subs: Schema.Array(Sub),
            }),
          }),
          apply: ({ state, input }) => [Transition.setAt(state.srows, input.i, input.row as never)],
        }),
        inp: r => ({
          i: pick(r, [-1, 0, 1]),
          row: {
            org: pick(r, ['a', 'b', 'c']),
            seq: pick(r, [1, 2]),
            note: pick(r, [null, 'hi']),
            subs: pick(r, [
              [{ sid: 's1', n: 1 }],
              [
                { sid: 's1', n: 1 },
                { sid: 's1', n: 2 },
              ],
            ]),
          },
        }),
      },
      {
        name: 'setWholeRecordAndTuple',
        t: Transition.make({
          state: State,
          input: Schema.Struct({
            tup: Schema.Tuple([Schema.Array(Item)]),
            dict: Schema.Struct({ a: Schema.Array(Item) }),
          }),
          apply: ({ state, input }) => [
            Transition.set(state.tup, input.tup as never),
            Transition.set(state.dict, input.dict as never),
          ],
        }),
        inp: r => {
          const items = pick(r, [
            [],
            [{ id: '1', v: 5 }],
            [
              { id: '1', v: 1 },
              { id: '1', v: 2 },
            ],
          ])
          return { tup: [items] as const, dict: { a: items } }
        },
      },
    ]

    const compiledAll = transitions.map(entry => {
      const fn = Compile.transition(entry.t)
      const low = evalCompiledSource(Compile.source(fn))
      return { ...entry, fn, low }
    })

    const random = seeded(2026120756)
    const mkItems = (r: () => number) =>
      Keyed.make(
        Items,
        pick(r, [
          [],
          [{ id: '1', v: pick(r, [-1, 0, 10, Number.MAX_SAFE_INTEGER]) }],
          [
            { id: '1', v: 10 },
            { id: '2', v: 20 },
          ],
        ]),
      )

    let cases = 0
    for (let trial = 0; trial < 80; trial++) {
      const sInterp: typeof State.Type = {
        tup: [mkItems(random)],
        arr: random() < 0.2 ? [] : [{ gid: 'g1', items: mkItems(random) }],
        dict: random() < 0.2 ? {} : { a: mkItems(random) },
        opt: random() < 0.4 ? Option.none() : Option.some(mkItems(random)),
        nested: Keyed.make(
          NestedRows,
          random() < 0.2
            ? []
            : [
                {
                  id: 'r1',
                  v: 1,
                  note: random() < 0.5 ? Option.none() : Option.some('hi'),
                  subs: Keyed.make(
                    Subs,
                    random() < 0.3 ? [] : [{ sid: 's1', n: pick(random, [-1, 0, 2]) }],
                  ),
                },
              ],
        ),
        srows: Keyed.make(
          StructRows,
          pick(random, [
            [],
            [
              {
                org: 'a',
                seq: 1,
                note: Option.some('hi'),
                subs: Keyed.make(Subs, [{ sid: 's1', n: 1 }]),
              },
            ],
            [
              {
                org: 'a',
                seq: 1,
                note: Option.none(),
                subs: Keyed.make(Subs, []),
              },
              {
                org: 'b',
                seq: 2,
                note: Option.some('yo'),
                subs: Keyed.make(Subs, [{ sid: 's2', n: 2 }]),
              },
            ],
          ]),
        ),
      }
      const sPage = toCompilePage(sInterp) as Compile.Held<typeof State.Type>

      for (const entry of compiledAll) {
        cases++
        const inp = entry.inp(random)
        const refOut = stepAsOutcome(entry.t, sInterp, inp)
        const inProc = (entry.fn as (s: unknown, i: unknown) => Lowered.Outcome<unknown, unknown>)(
          sPage,
          inp,
        )
        const lowOut = entry.low(sPage, inp) as Lowered.Outcome<unknown, unknown>
        expect(normOutcome(inProc), `${entry.name} trial ${trial} inProc vs step`).toEqual(
          normOutcome(refOut),
        )
        expect(normOutcome(lowOut), `${entry.name} trial ${trial} low vs inProc`).toEqual(
          normOutcome(inProc),
        )
      }
    }
    expect(cases).toBe(720)
  })
})
