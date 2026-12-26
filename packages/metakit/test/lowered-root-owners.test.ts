/**
 * Verifies flat (`copiedRoot`/`writtenRoot`) and multi-owner (`copied`/`written`)
 * lowered paths agree with each other and with the reference step (`Transition.step`
 * / `Machine.dispatch`) across flat structs, optional/Option fields, keyed lists,
 * one-level lifts, two-level lifts, and two lifts into different owners.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, expectTypeOf, it } from 'vitest'
import { Arr, Bool, Eq, Num, Ord, Path, Rec, Str, Transition } from '../src/index.js'
import * as Compile from '../src/compile.js'
import * as Keyed from '../src/keyed.js'
import * as Lowered from '../src/lowered.js'
import type { Owners } from '../src/loweredPlaces.js'
import * as Machine from '../src/machine.js'
import type { Why as StepWhy } from '../src/transitionStep.js'
import { portableCheck, type PortableCheck } from '../src/valueCheck.js'

const folder = join(import.meta.dirname, `.lowered-root-owners-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let emittedCount = 0
const loadPrinted = async <F extends (...args: never) => unknown>(compiled: F): Promise<F> => {
  const file = join(folder, `step-${emittedCount++}.mjs`)
  writeFileSync(file, Compile.source(compiled))
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return mod.default
}

const loweredImportsOf = (source: string): ReadonlyArray<string> => {
  const match = /import\s*\{([^}]*)\}\s*from\s*["']@doeixd\/metakit\/lowered["']/.exec(source)
  if (match === null) return []
  return match[1]!
    .split(',')
    .map(name => name.trim())
    .filter(Boolean)
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const normalizeValue = (value: unknown): unknown => {
  if (Option.isOption(value)) {
    return Option.isSome(value)
      ? { _opt: 'Some', value: normalizeValue(value.value) }
      : { _opt: 'None' }
  }
  if (Keyed.isKeyed(value)) {
    return {
      _keyed: value.keyField,
      rows: value.toArray().map(row => normalizeValue(row)),
    }
  }
  if (Lowered.isTable(value)) {
    return {
      _keyed: value.keyField,
      rows: value.toArray().map(row => normalizeValue(row)),
    }
  }
  if (Array.isArray(value)) return value.map(normalizeValue)
  if (isRecord(value)) {
    const keys = Object.keys(value)
    if (keys.length === 1 && keys[0] === '_tag' && value['_tag'] === 'None') {
      return { _opt: 'None' }
    }
    if (keys.length === 2 && value['_tag'] === 'Some' && Object.hasOwn(value, 'value')) {
      return { _opt: 'Some', value: normalizeValue(value['value']) }
    }
    const out: Record<string, unknown> = {}
    for (const key of keys) {
      Object.defineProperty(out, key, {
        value: normalizeValue(value[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return out
  }
  return value
}

const normalizeSegment = (segment: Lowered.Segment): unknown => {
  switch (segment._tag) {
    case 'Field':
      return { _tag: 'Field', name: segment.name }
    case 'Index':
      return { _tag: 'Index', index: segment.index }
    case 'Key':
      return { _tag: 'Key', key: segment.key }
  }
}

const normalizeOrigin = (origin: Lowered.Origin): unknown => {
  switch (origin._tag) {
    case 'Write':
      return { _tag: 'Write', target: [...origin.target] }
    case 'Selection':
      return { _tag: 'Selection', place: origin.place.map(normalizeSegment) }
  }
}

type NormalizedWhy = { readonly _tag: string } & Readonly<Record<string, unknown>>

const normalizeWhy = (why: Lowered.Why | StepWhy): NormalizedWhy => {
  switch (why._tag) {
    case 'Input':
    case 'Supplied':
      return { _tag: why._tag }
    case 'UnknownMessage':
      return { _tag: 'UnknownMessage', tag: why.tag }
    case 'Guard':
      return { _tag: 'Guard', answer: why.answer }
    case 'GuardRefused':
      return { _tag: 'GuardRefused', reason: why.refusal.reason, at: why.refusal.at }
    case 'Evaluation':
      return { _tag: 'Evaluation', reason: why.refusal.reason, at: why.refusal.at }
    case 'Unwritable':
      return { _tag: 'Unwritable', target: [...why.target], detail: why.detail }
    case 'Invalid':
      return {
        _tag: 'Invalid',
        origin: normalizeOrigin(why.origin),
        at: why.at.map(normalizeSegment),
      }
    case 'State':
      return { _tag: 'State', at: why.at.map(normalizeSegment) }
    case 'Unreadable':
      return {
        _tag: 'Unreadable',
        stage: why.stage,
        at: why.at.map(normalizeSegment),
        kind: why.kind,
      }
    case 'Unavailable':
      return { _tag: 'Unavailable', stage: why.stage, at: why.at.map(normalizeSegment) }
    case 'Unobservable':
      return { _tag: 'Unobservable', at: why.at.map(normalizeSegment) }
  }
}

type NormalizedOutcome =
  | { readonly ok: true; readonly state: unknown }
  | { readonly ok: false; readonly why: NormalizedWhy }

const normalizeRefOutcome = (
  outcome: Result.Result<{ readonly state: unknown }, { readonly why: StepWhy }>,
): NormalizedOutcome =>
  Result.isSuccess(outcome)
    ? { ok: true, state: normalizeValue(outcome.success.state) }
    : { ok: false, why: normalizeWhy(outcome.failure.why) }

const normalizeLoweredOutcome = (outcome: Lowered.Outcome<unknown, unknown>): NormalizedOutcome =>
  outcome.ok
    ? { ok: true, state: normalizeValue(outcome.state) }
    : { ok: false, why: normalizeWhy(outcome.why) }

const assertTag = (
  outcome: NormalizedOutcome,
  expected: 'ok' | 'Guard' | 'Invalid' | 'State' | 'Input',
  name: string,
): void => {
  if (expected === 'ok') expect(outcome.ok, name).toBe(true)
  else expect(!outcome.ok && outcome.why._tag, name).toBe(expected)
}

const rootPortableOf = (transition: {
  readonly keeps: {
    readonly owners: ReadonlyArray<{
      readonly check: Parameters<typeof portableCheck>[0]
      readonly at: ReadonlyArray<string>
    }>
  }
}): PortableCheck => {
  expect(transition.keeps.owners).toHaveLength(1)
  expect(transition.keeps.owners[0]!.at).toEqual([])
  return Option.getOrThrow(portableCheck(transition.keeps.owners[0]!.check))
}

const ownersPortableOf = (transition: {
  readonly keeps: {
    readonly owners: ReadonlyArray<{
      readonly check: Parameters<typeof portableCheck>[0]
      readonly at: ReadonlyArray<string>
    }>
  }
}): Owners =>
  transition.keeps.owners.map(
    ({ check, at }) => [Option.getOrThrow(portableCheck(check)), at] as const,
  )

// --- 1. Flat struct ---
const FlatState = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  note: Schema.String.check(Schema.isMinLength(1)),
})
const FlatInput = Schema.Struct({ by: Schema.Int, note: Schema.String })
const FlatStep = Transition.make({
  state: FlatState,
  input: FlatInput,
  when: ({ state, input }) => Ord.lte(Num.add(state.count, input.by), 10),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, input.by)),
    Transition.set(state.note, input.note),
  ],
})

// --- 2. Flat struct with optional key and Option field ---
const OptState = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  label: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  tag: Schema.Option(Schema.String.check(Schema.isMinLength(1))),
})
const OptInput = Schema.Struct({
  by: Schema.Int,
  label: Schema.NullOr(Schema.String),
  tag: Schema.NullOr(Schema.String),
})
const OptStep = Transition.make({
  state: OptState,
  input: OptInput,
  when: ({ state, input }) => Ord.lte(Num.add(state.count, input.by), 20),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, input.by)),
    Transition.set(state.label, input.label),
    Transition.set(state.tag, input.tag),
  ],
})

// --- 3. Keyed list ---
const LineSchema = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  qty: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const LinesSchema = Arr.keyed(LineSchema, row => row.id)
const KeyedState = Schema.Struct({ lines: LinesSchema })
const KeyedInput = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const KeyedStep = Transition.make({
  state: KeyedState,
  input: KeyedInput,
  when: ({ input }) => Ord.lte(input.qty, 100),
  apply: ({ state, input }) => [
    Transition.append(state.lines, Rec.make(LineSchema, { id: input.id, qty: input.qty })),
  ],
})

// --- 4. Lift one level deep ---
// Outer admits any Int/String so only the carried child owner enforces count >= 0 and tag length >= 1.
const Child1 = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  tag: Schema.String.check(Schema.isMinLength(1)),
})
const Outer1 = Schema.Struct({
  child: Schema.Struct({ count: Schema.Int, tag: Schema.String }),
  sibling: Schema.Int,
})
const Child1Step = Transition.make({
  state: Child1,
  input: Schema.Struct({ by: Schema.Int, tag: Schema.String }),
  when: ({ state, input }) => Ord.lte(Num.add(state.count, input.by), 10),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, input.by)),
    Transition.set(state.tag, input.tag),
  ],
})
const LiftOneStep = Transition.lift(Path.from(Outer1).child, Child1Step)

// --- 5. Lift two levels deep ---
// Top admits any Int; Mid enforces score <= 50; Leaf enforces score >= 0.
const Leaf2 = Schema.Struct({
  score: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const Mid2 = Schema.Struct({
  leaf: Schema.Struct({ score: Schema.Int.check(Schema.isLessThanOrEqualTo(50)) }),
})
const Top2 = Schema.Struct({
  mid: Schema.Struct({ leaf: Schema.Struct({ score: Schema.Int }) }),
  label: Schema.String,
})
const Leaf2Step = Transition.make({
  state: Leaf2,
  input: Schema.Struct({ delta: Schema.Int }),
  when: ({ input }) => Bool.not(Eq.is(input.delta, 0)),
  apply: ({ state, input }) => [Transition.set(state.score, Num.add(state.score, input.delta))],
})
const LiftMidStep = Transition.lift(Path.from(Mid2).leaf, Leaf2Step)
const LiftTwoStep = Transition.lift(Path.from(Top2).mid, LiftMidStep)

// --- 6. Two lifts into different owners ---
const LeftOwner = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
const RightOwner = Schema.Struct({ s: Schema.String.check(Schema.isMinLength(2)) })
const TwoOwnersState = Schema.Struct({
  left: Schema.Struct({ n: Schema.Int }),
  right: Schema.Struct({ s: Schema.String }),
})
const LeftChild = Transition.make({
  state: LeftOwner,
  input: Schema.Struct({ by: Schema.Int }),
  when: ({ state, input }) => Ord.lte(Num.add(state.n, input.by), 10),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
})
const RightChild = Transition.make({
  state: RightOwner,
  input: Schema.Struct({ s: Schema.String.check(Schema.isMinLength(1)) }),
  when: ({ input }) => Ord.lte(Str.len(input.s), 10),
  apply: ({ state, input }) => [Transition.set(state.s, input.s)],
})
const TwoOwnersMachine = Machine.make({
  state: TwoOwnersState,
  transitions: {
    Left: Transition.lift(Path.from(TwoOwnersState).left, LeftChild),
    Right: Transition.lift(Path.from(TwoOwnersState).right, RightChild),
  },
})

describe('root-only and multi-owner lowered paths', () => {
  it('chooses copiedRoot/writtenRoot statically for flat steps and copied/written for lifted steps', () => {
    for (const flat of [
      Compile.source(Compile.transition(FlatStep)),
      Compile.source(Compile.transition(OptStep)),
      Compile.source(Compile.transition(KeyedStep)),
    ]) {
      const imports = loweredImportsOf(flat)
      expect(imports).toContain('copiedRoot')
      expect(imports).toContain('writtenRoot')
      expect(imports).not.toContain('copied')
      expect(imports).not.toContain('written')
    }

    for (const lifted of [
      Compile.source(Compile.transition(LiftOneStep)),
      Compile.source(Compile.transition(LiftTwoStep)),
      Compile.source(Compile.machine(TwoOwnersMachine)),
    ]) {
      const imports = loweredImportsOf(lifted)
      expect(imports).toContain('copied')
      expect(imports).toContain('written')
      expect(imports).not.toContain('copiedRoot')
      expect(imports).not.toContain('writtenRoot')
    }
  })

  it('rejects pairing an Owners array with copiedRoot/writtenRoot at the type level', () => {
    expectTypeOf<Owners>().not.toMatchTypeOf<Parameters<typeof Lowered.copiedRoot>[0]>()
    expectTypeOf<Owners>().not.toMatchTypeOf<Parameters<typeof Lowered.writtenRoot>[0]>()
    expectTypeOf<PortableCheck>().not.toMatchTypeOf<Parameters<typeof Lowered.copied>[0]>()
    expectTypeOf<PortableCheck>().not.toMatchTypeOf<Parameters<typeof Lowered.written>[0]>()
  })

  it('agrees across reference, compiled, printed, and direct root vs multi-owner paths on flat struct', async () => {
    const compiled = Compile.transition(FlatStep)
    const page = await loadPrinted(compiled)
    const check = rootPortableOf(FlatStep)
    const owners: Owners = [[check, []]]

    const cases: ReadonlyArray<{
      readonly name: string
      readonly state: { readonly count: number; readonly note: string }
      readonly input: { readonly by: number; readonly note: string }
      readonly expectTag: 'ok' | 'Guard' | 'Invalid' | 'State' | 'Input'
    }> = [
      {
        name: 'admitted',
        state: { count: 2, note: 'hi' },
        input: { by: 3, note: 'ok' },
        expectTag: 'ok',
      },
      {
        name: 'no-op',
        state: { count: 2, note: 'hi' },
        input: { by: 0, note: 'hi' },
        expectTag: 'ok',
      },
      {
        name: 'guard refused',
        state: { count: 8, note: 'hi' },
        input: { by: 5, note: 'ok' },
        expectTag: 'Guard',
      },
      {
        name: 'schema refused count',
        state: { count: 2, note: 'hi' },
        input: { by: -5, note: 'ok' },
        expectTag: 'Invalid',
      },
      {
        name: 'schema refused note',
        state: { count: 2, note: 'hi' },
        input: { by: 1, note: '' },
        expectTag: 'Invalid',
      },
      {
        name: 'start state refused',
        state: { count: -1, note: 'hi' },
        input: { by: 1, note: 'ok' },
        expectTag: 'State',
      },
      {
        name: 'wrong input non-integer',
        state: { count: 2, note: 'hi' },
        input: { by: 1.5, note: 'ok' },
        expectTag: 'Input',
      },
    ]

    for (const c of cases) {
      const ref = normalizeRefOutcome(Transition.step(FlatStep, c.state, c.input))
      const host = normalizeLoweredOutcome(compiled(c.state, c.input))
      const printed = normalizeLoweredOutcome(page(c.state, c.input))
      expect(host, c.name).toEqual(ref)
      expect(printed, c.name).toEqual(ref)
      assertTag(ref, c.expectTag, c.name)
    }

    // Direct parity between copiedRoot/writtenRoot and copied/written on the same states.
    const startGood = { count: 2, note: 'hi' }
    const startBad = { count: -1, note: 'hi' }
    const startGetter = Object.defineProperty({ count: 2 }, 'note', {
      enumerable: true,
      get: () => 'hi',
    })
    for (const sample of [startGood, startBad, startGetter]) {
      const rootCopied = Lowered.copiedRoot(check, sample)
      const genCopied = Lowered.copied(owners, sample)
      expect(rootCopied.ok).toBe(genCopied.ok)
      if (rootCopied.ok && genCopied.ok) expect(rootCopied.state).toEqual(genCopied.state)
      else if (!rootCopied.ok && !genCopied.ok) expect(rootCopied.why).toEqual(genCopied.why)
    }
    const cRoot = Lowered.copiedRoot(check, startGood)
    const cGen = Lowered.copied(owners, startGood)
    expect(cRoot.ok && cGen.ok).toBe(true)
    if (cRoot.ok && cGen.ok) {
      for (const candidate of [
        cRoot.state,
        { count: 5, note: 'ok' },
        { count: -2, note: 'ok' },
        { count: 2, note: '' },
      ]) {
        const wRoot = Lowered.writtenRoot(
          check,
          cRoot.state,
          candidate,
          [['count'], ['note']],
          startGood,
          cRoot.copies,
        )
        const wGen = Lowered.written(
          owners,
          cGen.state,
          candidate,
          [['count'], ['note']],
          startGood,
          cGen.copies,
        )
        expect(wRoot).toEqual(wGen)
      }
    }
  })

  it('agrees across paths on flat struct with optional key and Option field', async () => {
    const compiled = Compile.transition(OptStep)
    const page = await loadPrinted(compiled)
    const check = rootPortableOf(OptStep)
    const owners: Owners = [[check, []]]

    type OptRefState = Schema.Schema.Type<typeof OptState>
    type OptPageState = {
      readonly count: number
      readonly label?: string
      readonly tag: { readonly _tag: 'None' } | { readonly _tag: 'Some'; readonly value: string }
    }
    const toOptPage = (s: OptRefState): OptPageState => ({
      count: s.count,
      ...(s.label !== undefined ? { label: s.label } : {}),
      tag: Option.isSome(s.tag) ? { _tag: 'Some', value: s.tag.value } : { _tag: 'None' },
    })

    const cases: ReadonlyArray<{
      readonly name: string
      readonly state: OptRefState
      readonly input: {
        readonly by: number
        readonly label: string | null
        readonly tag: string | null
      }
      readonly expectTag: 'ok' | 'Guard' | 'Invalid' | 'State' | 'Input'
    }> = [
      {
        name: 'admitted setting optional and Some',
        state: { count: 1, tag: Option.none() },
        input: { by: 2, label: 'a', tag: 't' },
        expectTag: 'ok',
      },
      {
        name: 'admitted clearing optional and Option to absent/None',
        state: { count: 1, label: 'a', tag: Option.some('t') },
        input: { by: 0, label: null, tag: null },
        expectTag: 'ok',
      },
      {
        name: 'guard refused',
        state: { count: 15, tag: Option.none() },
        input: { by: 10, label: 'a', tag: 't' },
        expectTag: 'Guard',
      },
      {
        name: 'schema refused optional label empty',
        state: { count: 1, tag: Option.none() },
        input: { by: 1, label: '', tag: 't' },
        expectTag: 'Invalid',
      },
      {
        name: 'schema refused Option tag empty',
        state: { count: 1, tag: Option.none() },
        input: { by: 1, label: 'ok', tag: '' },
        expectTag: 'Invalid',
      },
      {
        name: 'start state refused bad Option',
        state: { count: 1, tag: Option.some('') },
        input: { by: 1, label: 'ok', tag: 'ok' },
        expectTag: 'State',
      },
      {
        name: 'wrong input non-integer',
        state: { count: 1, tag: Option.none() },
        input: { by: 0.5, label: null, tag: null },
        expectTag: 'Input',
      },
    ]

    for (const c of cases) {
      const ref = normalizeRefOutcome(Transition.step(OptStep, c.state, c.input))
      const pageState = toOptPage(c.state)
      const host = normalizeLoweredOutcome(compiled(pageState, c.input))
      const printed = normalizeLoweredOutcome(page(pageState, c.input))
      expect(host, c.name).toEqual(ref)
      expect(printed, c.name).toEqual(ref)
      assertTag(ref, c.expectTag, c.name)
    }

    const pageStart = { count: 1, tag: { _tag: 'None' } }
    const wRoot = Lowered.writtenRoot(
      check,
      pageStart,
      { count: 2, tag: { _tag: 'Some', value: '' } },
      [['count'], ['tag']],
    )
    const wGen = Lowered.written(
      owners,
      pageStart,
      { count: 2, tag: { _tag: 'Some', value: '' } },
      [['count'], ['tag']],
    )
    expect(wRoot).toEqual(wGen)
    expect(wRoot.ok).toBe(false)
  })

  it('agrees across paths on keyed list', async () => {
    const compiled = Compile.transition(KeyedStep)
    const page = await loadPrinted(compiled)
    const check = rootPortableOf(KeyedStep)
    const owners: Owners = [[check, []]]

    const emptyRows: ReadonlyArray<{ readonly id: string; readonly qty: number }> = []
    const oneRow: ReadonlyArray<{ readonly id: string; readonly qty: number }> = [
      { id: 'a', qty: 2 },
    ]
    const badStart = Lowered.keyed('id', [{ id: 'bad', qty: -1 }])

    const cases: ReadonlyArray<{
      readonly name: string
      readonly rows: ReadonlyArray<{ readonly id: string; readonly qty: number }>
      readonly input: { readonly id: string; readonly qty: number }
      readonly expectTag: 'ok' | 'Guard' | 'Invalid' | 'Input'
    }> = [
      { name: 'admitted append', rows: emptyRows, input: { id: 'a', qty: 3 }, expectTag: 'ok' },
      { name: 'guard refused', rows: oneRow, input: { id: 'b', qty: 101 }, expectTag: 'Guard' },
      {
        name: 'schema refused negative qty',
        rows: oneRow,
        input: { id: 'b', qty: -1 },
        expectTag: 'Invalid',
      },
      {
        name: 'wrong input non-integer qty',
        rows: emptyRows,
        input: { id: 'a', qty: 1.5 },
        expectTag: 'Input',
      },
    ]

    for (const c of cases) {
      const refState = { lines: Keyed.make(LinesSchema, c.rows) }
      const pageState = { lines: Lowered.keyed('id', c.rows) }
      const ref = normalizeRefOutcome(Transition.step(KeyedStep, refState, c.input))
      const host = normalizeLoweredOutcome(compiled(pageState, c.input))
      const printed = normalizeLoweredOutcome(page(pageState, c.input))
      expect(host, c.name).toEqual(ref)
      expect(printed, c.name).toEqual(ref)
      assertTag(ref, c.expectTag, c.name)
    }

    // State refusal at keyed row place agrees between copiedRoot and copied.
    const rootBad = Lowered.copiedRoot(check, { lines: badStart })
    const genBad = Lowered.copied(owners, { lines: badStart })
    expect(rootBad).toEqual(genBad)
    expect(rootBad).toEqual({
      ok: false,
      why: {
        _tag: 'State',
        at: [
          { _tag: 'Field', name: 'lines' },
          { _tag: 'Key', key: 'bad' },
          { _tag: 'Field', name: 'qty' },
        ],
      },
    })
  })

  it('agrees across reference, compiled, and printed paths on lift one level deep', async () => {
    const compiled = Compile.transition(LiftOneStep)
    const page = await loadPrinted(compiled)

    const cases: ReadonlyArray<{
      readonly name: string
      readonly state: {
        readonly child: { readonly count: number; readonly tag: string }
        readonly sibling: number
      }
      readonly input: { readonly by: number; readonly tag: string }
      readonly expectTag: 'ok' | 'Guard' | 'Invalid' | 'State' | 'Input'
    }> = [
      {
        name: 'admitted',
        state: { child: { count: 2, tag: 'ok' }, sibling: 7 },
        input: { by: 3, tag: 'next' },
        expectTag: 'ok',
      },
      {
        name: 'guard refused',
        state: { child: { count: 8, tag: 'ok' }, sibling: 7 },
        input: { by: 5, tag: 'next' },
        expectTag: 'Guard',
      },
      {
        name: 'carried child schema refused at written count',
        state: { child: { count: 1, tag: 'ok' }, sibling: 7 },
        input: { by: -5, tag: 'next' },
        expectTag: 'Invalid',
      },
      {
        name: 'carried child schema refused at written tag',
        state: { child: { count: 1, tag: 'ok' }, sibling: 7 },
        input: { by: 1, tag: '' },
        expectTag: 'Invalid',
      },
      {
        name: 'carried child schema refused at start state',
        state: { child: { count: -1, tag: 'ok' }, sibling: 7 },
        input: { by: 2, tag: 'next' },
        expectTag: 'State',
      },
      {
        name: 'wrong input non-integer',
        state: { child: { count: 1, tag: 'ok' }, sibling: 7 },
        input: { by: 2.5, tag: 'next' },
        expectTag: 'Input',
      },
    ]

    for (const c of cases) {
      const ref = normalizeRefOutcome(Transition.step(LiftOneStep, c.state, c.input))
      const host = normalizeLoweredOutcome(compiled(c.state, c.input))
      const printed = normalizeLoweredOutcome(page(c.state, c.input))
      expect(host, c.name).toEqual(ref)
      expect(printed, c.name).toEqual(ref)
      assertTag(ref, c.expectTag, c.name)
    }
  })

  it('agrees across reference, compiled, and printed paths on lift two levels deep', async () => {
    const compiled = Compile.transition(LiftTwoStep)
    const page = await loadPrinted(compiled)

    const cases: ReadonlyArray<{
      readonly name: string
      readonly state: {
        readonly mid: { readonly leaf: { readonly score: number } }
        readonly label: string
      }
      readonly input: { readonly delta: number }
      readonly expectTag: 'ok' | 'Guard' | 'Invalid' | 'State' | 'Input'
    }> = [
      {
        name: 'admitted',
        state: { mid: { leaf: { score: 10 } }, label: 'x' },
        input: { delta: 5 },
        expectTag: 'ok',
      },
      {
        name: 'guard refused',
        state: { mid: { leaf: { score: 10 } }, label: 'x' },
        input: { delta: 0 },
        expectTag: 'Guard',
      },
      {
        name: 'leaf owner schema refused below 0',
        state: { mid: { leaf: { score: 2 } }, label: 'x' },
        input: { delta: -5 },
        expectTag: 'Invalid',
      },
      {
        name: 'mid owner schema refused above 50',
        state: { mid: { leaf: { score: 45 } }, label: 'x' },
        input: { delta: 10 },
        expectTag: 'Invalid',
      },
      {
        name: 'start state refused by leaf owner',
        state: { mid: { leaf: { score: -1 } }, label: 'x' },
        input: { delta: 5 },
        expectTag: 'State',
      },
      {
        name: 'start state refused by mid owner',
        state: { mid: { leaf: { score: 60 } }, label: 'x' },
        input: { delta: -5 },
        expectTag: 'State',
      },
      {
        name: 'wrong input non-integer',
        state: { mid: { leaf: { score: 10 } }, label: 'x' },
        input: { delta: 1.5 },
        expectTag: 'Input',
      },
    ]

    for (const c of cases) {
      const ref = normalizeRefOutcome(Transition.step(LiftTwoStep, c.state, c.input))
      const host = normalizeLoweredOutcome(compiled(c.state, c.input))
      const printed = normalizeLoweredOutcome(page(c.state, c.input))
      expect(host, c.name).toEqual(ref)
      expect(printed, c.name).toEqual(ref)
      assertTag(ref, c.expectTag, c.name)
    }
  })

  it('agrees across reference, compiled, and printed paths on two lifts into different owners', async () => {
    const compiled = Compile.machine(TwoOwnersMachine)
    const page = await loadPrinted(compiled)

    type TwoState = {
      readonly left: { readonly n: number }
      readonly right: { readonly s: string }
    }
    type TwoMsg =
      | { readonly _tag: 'Left'; readonly input: { readonly by: number } }
      | { readonly _tag: 'Right'; readonly input: { readonly s: string } }

    const cases: ReadonlyArray<{
      readonly name: string
      readonly state: TwoState
      readonly message: TwoMsg
      readonly expectTag: 'ok' | 'Guard' | 'Invalid' | 'State' | 'Input'
    }> = [
      {
        name: 'left admitted',
        state: { left: { n: 2 }, right: { s: 'ab' } },
        message: { _tag: 'Left', input: { by: 3 } },
        expectTag: 'ok',
      },
      {
        name: 'right admitted',
        state: { left: { n: 2 }, right: { s: 'ab' } },
        message: { _tag: 'Right', input: { s: 'hello' } },
        expectTag: 'ok',
      },
      {
        name: 'left guard refused',
        state: { left: { n: 9 }, right: { s: 'ab' } },
        message: { _tag: 'Left', input: { by: 5 } },
        expectTag: 'Guard',
      },
      {
        name: 'right guard refused',
        state: { left: { n: 2 }, right: { s: 'ab' } },
        message: { _tag: 'Right', input: { s: '01234567890' } },
        expectTag: 'Guard',
      },
      {
        name: 'left schema refused',
        state: { left: { n: 1 }, right: { s: 'ab' } },
        message: { _tag: 'Left', input: { by: -5 } },
        expectTag: 'Invalid',
      },
      {
        name: 'right schema refused',
        state: { left: { n: 1 }, right: { s: 'ab' } },
        message: { _tag: 'Right', input: { s: 'x' } },
        expectTag: 'Invalid',
      },
      {
        name: 'left start state refused',
        state: { left: { n: -1 }, right: { s: 'ab' } },
        message: { _tag: 'Left', input: { by: 2 } },
        expectTag: 'State',
      },
      {
        name: 'right start state refused',
        state: { left: { n: 1 }, right: { s: 'x' } },
        message: { _tag: 'Right', input: { s: 'ok' } },
        expectTag: 'State',
      },
      {
        name: 'left wrong input non-integer',
        state: { left: { n: 1 }, right: { s: 'ab' } },
        message: { _tag: 'Left', input: { by: 1.5 } },
        expectTag: 'Input',
      },
      {
        name: 'right wrong input empty string',
        state: { left: { n: 1 }, right: { s: 'ab' } },
        message: { _tag: 'Right', input: { s: '' } },
        expectTag: 'Input',
      },
    ]

    for (const c of cases) {
      const ref = normalizeRefOutcome(
        c.message._tag === 'Left'
          ? Transition.step(TwoOwnersMachine.transitions.Left, c.state, c.message.input)
          : Transition.step(TwoOwnersMachine.transitions.Right, c.state, c.message.input),
      )
      const host = normalizeLoweredOutcome(compiled(c.state, c.message))
      const printed = normalizeLoweredOutcome(page(c.state, c.message))
      expect(host, c.name).toEqual(ref)
      expect(printed, c.name).toEqual(ref)
      assertTag(ref, c.expectTag, c.name)
    }

    // Direct multi-owner check holding both carried owners simultaneously enforces each.
    const leftOwners = ownersPortableOf(TwoOwnersMachine.transitions.Left)
    const rightOwners = ownersPortableOf(TwoOwnersMachine.transitions.Right)
    const combined: Owners = [leftOwners[0]!, leftOwners[1]!, rightOwners[1]!]
    const good = { left: { n: 1 }, right: { s: 'ok' } }
    expect(
      Lowered.written(combined, good, { left: { n: -1 }, right: { s: 'ok' } }, [['left', 'n']]),
    ).toEqual({
      ok: false,
      why: {
        _tag: 'Invalid',
        origin: { _tag: 'Write', target: ['left', 'n'] },
        at: [
          { _tag: 'Field', name: 'left' },
          { _tag: 'Field', name: 'n' },
        ],
      },
    })
    expect(
      Lowered.written(combined, good, { left: { n: 1 }, right: { s: 'x' } }, [['right', 's']]),
    ).toEqual({
      ok: false,
      why: {
        _tag: 'Invalid',
        origin: { _tag: 'Write', target: ['right', 's'] },
        at: [
          { _tag: 'Field', name: 'right' },
          { _tag: 'Field', name: 's' },
        ],
      },
    })
  })
})
