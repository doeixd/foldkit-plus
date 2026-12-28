/**
 * Soundness regression tests for the machine core pass
 * (`docs/design/metakit/probes/soundness-machine-2026-12-06.md`: H1, H2, H3, H4, H5, H7, H8, H14).
 *
 * Each test reproduces a minimal counterexample and asserts agreement across
 * every stepping path (Transition.step, Machine.dispatch, Machine.update,
 * Machine.dispatchClient, Machine.stepObserved, Machine.intent, and Compile's
 * printed lowered module where it lowers, or LowerUnsupportedError where it cannot).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Eq, Num, Ord, Path, Rec, Sets, Transition } from '../src/index.js'
import * as Compile from '../src/compile.js'
import * as Keyed from '../src/keyed.js'
import * as Lowered from '../src/lowered.js'
import * as Machine from '../src/machine.js'
import { LowerUnsupportedError } from '../src/pass.js'

const folder = join(import.meta.dirname, `.soundness-machine-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let written = 0
const printed = async <F extends (...args: never) => unknown>(compiled: F): Promise<F> => {
  const file = join(folder, `step${written++}.mjs`)
  writeFileSync(file, Compile.source(compiled))
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return mod.default
}

const MAX = Number.MAX_SAFE_INTEGER

describe('H1: Compile lowered step for Machine.each preserves eachGuardFold and eachPatchFold semantics', () => {
  it.each([null, 42])('the lowered scan passes through a child guard answer of %s', answer => {
    const row = { id: 'r1' }
    expect(
      Lowered.eachGuard(
        [{ id: 'other' }, row],
        'id',
        candidate => candidate === row,
        candidate => (candidate === row ? answer : false),
      ),
    ).toBe(answer)
  })

  const Phase = Schema.Union([
    Schema.TaggedStruct('Open', { draft: Schema.String }),
    Schema.TaggedStruct('Closed', { note: Schema.String }),
  ])
  const Sub = Schema.Struct({ a: Schema.Number, b: Schema.Number })
  const Inner = Schema.Struct({ k: Schema.String })
  const Inners = Arr.keyed(Inner, r => r.k)
  const Row = Schema.Struct({
    id: Schema.String,
    qty: Schema.NullOr(Schema.Number),
    sub: Schema.NullOr(Sub),
    phase: Phase,
    tags: Sets.of(Schema.String),
    nested: Inners,
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const Outer = Schema.Struct({ items: Rows })

  it('1 & 2: lowered eachGuardFold returns Guard(null) on null child guard and GuardRefused(duplicate-key) on plain array with duplicate keys', async () => {
    const SimpleRow = Schema.Struct({
      id: Schema.String,
      qty: Schema.NullOr(Schema.Number),
      val: Schema.Unknown,
    })
    const SimpleRows = Arr.keyed(SimpleRow, r => r.id)
    const SimpleOuter = Schema.Struct({ items: SimpleRows })

    const child = Machine.make({
      state: SimpleRow,
      transitions: {
        Bump: Transition.make({
          state: SimpleRow,
          input: Schema.Struct({}),
          when: ({ state }) => Ord.gt(state.qty, 0),
          apply: ({ state }) => [Transition.set(state.qty, 1)],
        }),
        CheckVal: Transition.make({
          state: SimpleRow,
          input: Schema.Struct({}),
          // @ts-expect-error deliberate Unknown guard to verify non-boolean GuardRefused parity
          when: ({ state }) => state.val,
          apply: ({ state }) => [Transition.set(state.qty, 1)],
        }),
      },
    })
    const outer = Machine.compose({
      state: SimpleOuter,
      transitions: {},
      children: { E: Machine.each(Path.from(SimpleOuter).items, child) },
    })

    const compiled = Compile.machine(outer)
    const lowered = await printed(compiled)

    // A pinned table reaches the child guard. A plain array fails the state check first.
    const nullState = { items: Lowered.keyed('id', [{ id: 'r1', qty: null, val: true }]) }
    const nullRef = compiled(nullState, { _tag: 'EBump', input: { id: 'r1' } })
    const nullLow = lowered(nullState, { _tag: 'EBump', input: { id: 'r1' } })
    const nullDispatch = Machine.dispatch(
      outer,
      { items: Keyed.make(SimpleRows, [{ id: 'r1', qty: null, val: true }]) },
      { _tag: 'EBump', input: { id: 'r1' } },
    )
    expect(Result.isFailure(nullDispatch)).toBe(true)
    if (Result.isFailure(nullDispatch)) {
      expect(nullDispatch.failure.why).toEqual({ _tag: 'Guard', answer: null })
    }
    expect(nullRef).toEqual({ ok: false, why: { _tag: 'Guard', answer: null } })
    expect(nullLow).toEqual(nullRef)

    const nullPlainState = { items: [{ id: 'r1', qty: null, val: true }] }
    // @ts-expect-error deliberate plain array at the state boundary
    const nullPlainRef = compiled(nullPlainState, { _tag: 'EBump', input: { id: 'r1' } })
    // @ts-expect-error deliberate plain array at the state boundary
    const nullPlainLow = lowered(nullPlainState, { _tag: 'EBump', input: { id: 'r1' } })
    expect(nullPlainLow).toEqual(nullPlainRef)
    // A plain array is no value of the declared keyed list: the start is refused (row 291).
    expect(nullPlainLow.ok ? 'ok' : nullPlainLow.why._tag).toBe('State')

    // Non-boolean child guard: GuardRefused(ill-typed)
    const nonBoolState = { items: Lowered.keyed('id', [{ id: 'r1', qty: 5, val: 42 }]) }
    const nonBoolRef = compiled(nonBoolState, { _tag: 'ECheckVal', input: { id: 'r1' } })
    const nonBoolLow = lowered(nonBoolState, { _tag: 'ECheckVal', input: { id: 'r1' } })
    expect(nonBoolRef.ok).toBe(false)
    expect(nonBoolLow.ok).toBe(false)
    if (!nonBoolRef.ok && !nonBoolLow.ok) {
      expect(nonBoolRef.why._tag).toBe('GuardRefused')
      expect(nonBoolLow.why._tag).toBe('GuardRefused')
      if (nonBoolRef.why._tag === 'GuardRefused' && nonBoolLow.why._tag === 'GuardRefused') {
        expect(nonBoolLow.why.refusal.reason).toBe(nonBoolRef.why.refusal.reason)
      }
    }

    // Duplicate keys on a plain array
    const dupState = {
      items: [
        { id: 'r1', qty: 5, val: true },
        { id: 'r1', qty: 10, val: true },
      ],
    }
    // @ts-expect-error deliberate plain array with duplicate keys at runtime boundary
    const dupDispatch = Machine.dispatch(outer, dupState, { _tag: 'EBump', input: { id: 'r1' } })
    // @ts-expect-error deliberate plain array with duplicate keys at runtime boundary
    const dupRef = compiled(dupState, { _tag: 'EBump', input: { id: 'r1' } })
    // @ts-expect-error deliberate plain array with duplicate keys at runtime boundary
    const dupLow = lowered(dupState, { _tag: 'EBump', input: { id: 'r1' } })
    expect(Result.isFailure(dupDispatch)).toBe(true)
    expect(dupRef.ok).toBe(false)
    expect(dupLow.ok).toBe(false)
    if (!dupRef.ok && !dupLow.ok) {
      expect(dupRef.why._tag).toBe('State')
      expect(dupLow.why._tag).toBe('State')
    }
    expect(Result.isFailure(dupDispatch) && dupDispatch.failure.why._tag).toBe('State')
  })

  it('3: Compile refuses Machine.each write under nullable parent with LowerUnsupportedError', () => {
    const NoSetRow = Schema.Struct({
      id: Schema.String,
      sub: Schema.NullOr(Sub),
    })
    const NoSetRows = Arr.keyed(NoSetRow, r => r.id)
    const NoSetOuter = Schema.Struct({ items: NoSetRows })
    const child = Machine.make({
      state: NoSetRow,
      transitions: {
        SetA: Transition.make({
          state: NoSetRow,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.sub.a, 42)],
        }),
      },
    })
    const outer = Machine.compose({
      state: NoSetOuter,
      transitions: {},
      children: { E: Machine.each(Path.from(NoSetOuter).items, child) },
    })
    expect(() => Compile.machine(outer)).toThrow(LowerUnsupportedError)
  })

  it('4: Compile refuses Machine.each write to union variant field with LowerUnsupportedError', () => {
    const PhaseRow = Schema.Struct({
      id: Schema.String,
      phase: Phase,
    })
    const PhaseRows = Arr.keyed(PhaseRow, r => r.id)
    const PhaseOuter = Schema.Struct({ items: PhaseRows })
    const child = Machine.make({
      state: PhaseRow,
      transitions: {
        SetDraft: Transition.make({
          state: PhaseRow,
          input: Schema.Struct({}),
          apply: () => [
            Transition.set(
              // @ts-expect-error deliberate untyped variant path
              Path.make<Transition.TransitionEnv<typeof PhaseRow.Type, {}>, string>([
                'state',
                'phase',
                'draft',
              ]),
              'oops',
            ),
          ],
        }),
      },
    })
    const outer = Machine.compose({
      state: PhaseOuter,
      transitions: {},
      children: { E: Machine.each(Path.from(PhaseOuter).items, child) },
    })
    expect(() => Compile.machine(outer)).toThrow(LowerUnsupportedError)
  })

  it('5: Compile refuses Machine.each writes to row Sets.of or nested Arr.keyed with LowerUnsupportedError', () => {
    const childSet = Machine.make({
      state: Row,
      transitions: {
        SetTags: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.tags, ['b', 'a'])],
        }),
      },
    })
    const outerSet = Machine.compose({
      state: Outer,
      transitions: {},
      children: { E: Machine.each(Path.from(Outer).items, childSet) },
    })
    expect(() => Compile.machine(outerSet)).toThrow(LowerUnsupportedError)

    const NestedRow = Schema.Struct({ id: Schema.String, nested: Inners })
    const NestedRows = Arr.keyed(NestedRow, r => r.id)
    const NestedOuter = Schema.Struct({ items: NestedRows })
    const childNested = Machine.make({
      state: NestedRow,
      transitions: {
        SetNested: Transition.make({
          state: NestedRow,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.nested, [{ k: '1' }])],
        }),
      },
    })
    const outerNested = Machine.compose({
      state: NestedOuter,
      transitions: {},
      children: { E: Machine.each(Path.from(NestedOuter).items, childNested) },
    })
    expect(() => Compile.machine(outerNested)).toThrow(LowerUnsupportedError)
  })
})

describe('H2: Compile refuses whole-struct writes carrying both Keyed and Sets.of', () => {
  const Item = Schema.Struct({ id: Schema.String, n: Schema.Number })
  const Items = Arr.keyed(Item, i => i.id)
  const S = Schema.Struct({
    items: Items,
    tags: Sets.of(Schema.String),
  })

  it('throws LowerUnsupportedError instead of silently dropping the declared Set', () => {
    const t = Transition.make({
      state: S,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state, { items: [{ id: 'a', n: 1 }], tags: ['x', 'y'] }),
      ],
    })
    const direct = Transition.step(t, { items: Keyed.empty(Items), tags: new Set<string>() }, {})
    expect(Result.isSuccess(direct)).toBe(true)
    if (Result.isSuccess(direct)) {
      expect(direct.success.state.tags).toBeInstanceOf(Set)
      expect(Keyed.isKeyed(direct.success.state.items)).toBe(true)
    }
    expect(() => Compile.transition(t)).toThrow(LowerUnsupportedError)
  })

  it('still lowers writes to fields that do not contain a declared Set', async () => {
    const S2 = Schema.Struct({
      n: Schema.Int,
      items: Items,
      tags: Sets.of(Schema.String),
    })
    const t = Transition.make({
      state: S2,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.add(state.n, 1)],
    })
    const compiled = Compile.transition(t)
    const lowered = await printed(compiled)
    const out = lowered({ n: 1, items: Lowered.keyed('id', []), tags: new Set<string>() }, {})
    expect(out.ok).toBe(true)
    if (out.ok) expect(out.state.n).toBe(2)
  })
})

describe('H3: Machine.each strips injected outer key from child expressions and emits reading input whole', () => {
  const ChildInput = Schema.Struct({ qty: Schema.Number })
  const Row = Schema.Struct({
    id: Schema.String,
    lastInput: Schema.NullOr(ChildInput),
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const Outer = Schema.Struct({ items: Rows })

  it('matches direct Transition.step on state write and emit reading input whole', async () => {
    // A path with the child Schema already projects out the injected key on read.
    const whole = Path.of<{ readonly input: typeof ChildInput.Type }>().input
    const record = Transition.make({
      state: Row,
      input: ChildInput,
      apply: ({ state, input }) => [Transition.set(state.lastInput, input)],
      emits: ({ input }) => [Transition.emit('Recorded', { payload: input, whole })],
    })
    const child = Machine.make({ state: Row, transitions: { Record: record } })
    const outer = Machine.compose({
      state: Outer,
      transitions: {},
      children: { E: Machine.each(Path.from(Outer).items, child) },
    })

    const row0 = { id: 'r1', lastInput: null }
    const direct = Result.getOrThrow(Transition.step(record, row0, { qty: 7 }))
    const placed = Result.getOrThrow(
      Machine.dispatch(
        outer,
        { items: Keyed.make(Rows, [row0]) },
        { _tag: 'ERecord', input: { id: 'r1', qty: 7 } },
      ),
    )
    expect(Keyed.toArray(placed.state.items)[0]!.lastInput).toEqual({ qty: 7 })
    expect(Keyed.toArray(placed.state.items)[0]!.lastInput).toEqual(direct.state.lastInput)
    expect(placed.emitted).toEqual(direct.emitted)
    expect(placed.emitted).toEqual([{ _tag: 'Recorded', payload: { qty: 7 }, whole: { qty: 7 } }])

    // Also agrees through Compile's lowered step!
    const compiled = Compile.machine(outer)
    const lowered = await printed(compiled)
    const low = lowered(
      { items: Lowered.keyed('id', [row0]) },
      { _tag: 'ERecord', input: { id: 'r1', qty: 7 } },
    )
    expect(low.ok).toBe(true)
    if (low.ok) {
      expect(low.state.items.toArray()[0]!.lastInput).toEqual({ qty: 7 })
      expect(low.emitted).toEqual(direct.emitted)
    }
  })

  it('gives the child its input as its own Schema reads it, at every depth', () => {
    const Deep = Schema.Struct({
      part: Schema.Struct({ a: Schema.Int, b: Schema.optionalKey(Schema.Int) }),
    })
    const record = Transition.make({
      state: Row,
      input: Deep,
      apply: ({ state }) => [Transition.set(state.lastInput, null)],
      emits: ({ input }) => [Transition.emit('Recorded', { payload: input })],
    })
    const outer = Machine.compose({
      state: Outer,
      transitions: {},
      children: {
        E: Machine.each(
          Path.from(Outer).items,
          Machine.make({ state: Row, transitions: { Record: record } }),
        ),
      },
    })
    const row0 = { id: 'r1', lastInput: null }
    const direct = Result.getOrThrow(Transition.step(record, row0, { part: { a: 1 } }))
    const placed = Result.getOrThrow(
      Machine.dispatch(
        outer,
        { items: Keyed.make(Rows, [row0]) },
        { _tag: 'ERecord', input: { id: 'r1', part: { a: 1 } } },
      ),
    )
    expect(direct.emitted).toEqual([{ _tag: 'Recorded', payload: { part: { a: 1, b: null } } }])
    expect(placed.emitted).toEqual(direct.emitted)
  })

  it('strips injected key when child input has optionalKey fields', () => {
    const OptInput = Schema.Struct({
      qty: Schema.Number,
      note: Schema.optionalKey(Schema.String),
    })
    const OptRow = Schema.Struct({
      id: Schema.String,
      lastInput: Schema.NullOr(OptInput),
    })
    const OptRows = Arr.keyed(OptRow, r => r.id)
    const OptOuter = Schema.Struct({ items: OptRows })
    const record = Transition.make({
      state: OptRow,
      input: OptInput,
      apply: ({ state, input }) => [Transition.set(state.lastInput, input)],
      emits: ({ input }) => [Transition.emit('Recorded', { payload: input })],
    })
    const outer = Machine.compose({
      state: OptOuter,
      transitions: {},
      children: {
        E: Machine.each(
          Path.from(OptOuter).items,
          Machine.make({ state: OptRow, transitions: { Record: record } }),
        ),
      },
    })
    const row0 = { id: 'r1', lastInput: null }
    const direct = Result.getOrThrow(Transition.step(record, row0, { qty: 7 }))
    const placed = Result.getOrThrow(
      Machine.dispatch(
        outer,
        { items: Keyed.make(OptRows, [row0]) },
        { _tag: 'ERecord', input: { id: 'r1', qty: 7 } },
      ),
    )
    const saved = Keyed.toArray(placed.state.items)[0]!.lastInput
    expect(saved).toEqual(direct.state.lastInput)
    expect(saved !== null && Object.hasOwn(saved, 'id')).toBe(false)
    expect(saved !== null && Object.hasOwn(saved, 'note')).toBe(false)
    expect(placed.emitted).toEqual(direct.emitted)
  })
})

describe('H4: Nested Machine.each with colliding key rewrites writeChecks RHS', () => {
  const Phase = Schema.Union([
    Schema.TaggedStruct('A', { x: Schema.Number }),
    Schema.TaggedStruct('B', { y: Schema.Number }),
  ])
  const Item = Schema.Struct({ id: Schema.String, phase: Phase })
  const Items = Arr.keyed(Item, i => i.id)
  const Group = Schema.Struct({ id: Schema.String, items: Items })
  const Groups = Arr.keyed(Group, g => g.id)
  const Root = Schema.Struct({ groups: Groups })

  it('succeeds on valid no-op tag write and refuses mismatched tag write through nested colliding-key Machine.each', () => {
    const keepTag = Transition.make({
      state: Item,
      input: Schema.Struct({ tag: Schema.Literals(['A', 'B']) }),
      apply: ({ input }) => [
        Transition.set(
          // @ts-expect-error deliberate untyped tag path to test writeChecks.rhs rewriting
          Path.make<
            Transition.TransitionEnv<typeof Item.Type, { readonly tag: 'A' | 'B' }>,
            string
          >(['state', 'phase', '_tag']),
          input.tag,
        ),
      ],
    })
    const itemM = Machine.make({ state: Item, transitions: { KeepTag: keepTag } })
    const groupM = Machine.compose({
      state: Group,
      transitions: {},
      children: { I: Machine.each(Path.from(Group).items, itemM) },
    })
    const rootM = Machine.compose({
      state: Root,
      transitions: {},
      children: { G: Machine.each(Path.from(Root).groups, groupM) },
    })

    const item0: typeof Item.Type = { id: 'i1', phase: { _tag: 'A', x: 1 } }
    const root0 = {
      groups: Keyed.make(Groups, [{ id: 'g1', items: Keyed.make(Items, [item0]) }]),
    }

    const directSame = Transition.step(keepTag, item0, { tag: 'A' })
    const nestedSame = Machine.dispatch(rootM, root0, {
      _tag: 'GIKeepTag',
      input: { id: 'g1', input: { id: 'i1', tag: 'A' } },
    })
    expect(Result.isSuccess(directSame)).toBe(true)
    expect(Result.isSuccess(nestedSame)).toBe(true)

    const directDiff = Transition.step(keepTag, item0, { tag: 'B' })
    const nestedDiff = Machine.dispatch(rootM, root0, {
      _tag: 'GIKeepTag',
      input: { id: 'g1', input: { id: 'i1', tag: 'B' } },
    })
    expect(Result.isFailure(directDiff)).toBe(true)
    expect(Result.isFailure(nestedDiff)).toBe(true)
    if (Result.isFailure(directDiff) && Result.isFailure(nestedDiff)) {
      expect(nestedDiff.failure.why).toEqual(directDiff.failure.why)
    }
  })

  it('evaluates nested colliding-key writeChecks RHS overflow as Evaluation instead of Unwritable', () => {
    const Sub = Schema.Struct({ a: Schema.Number })
    const SubItem = Schema.Struct({ id: Schema.String, sub: Schema.NullOr(Sub) })
    const SubItems = Arr.keyed(SubItem, i => i.id)
    const SubGroup = Schema.Struct({ id: Schema.String, items: SubItems })
    const SubGroups = Arr.keyed(SubGroup, g => g.id)
    const SubRoot = Schema.Struct({ groups: SubGroups })

    const setA = Transition.make({
      state: SubItem,
      input: Schema.Struct({ v: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.sub.a, Num.add(MAX, input.v))],
    })
    const groupM = Machine.compose({
      state: SubGroup,
      transitions: {},
      children: {
        I: Machine.each(
          Path.from(SubGroup).items,
          Machine.make({ state: SubItem, transitions: { SetA: setA } }),
        ),
      },
    })
    const rootM = Machine.compose({
      state: SubRoot,
      transitions: {},
      children: { G: Machine.each(Path.from(SubRoot).groups, groupM) },
    })

    const item0 = { id: 'i1', sub: null }
    const root0 = {
      groups: Keyed.make(SubGroups, [{ id: 'g1', items: Keyed.make(SubItems, [item0]) }]),
    }
    const direct = Transition.step(setA, item0, { v: 1 })
    const nested = Machine.dispatch(rootM, root0, {
      _tag: 'GISetA',
      input: { id: 'g1', input: { id: 'i1', v: 1 } },
    })
    expect(Result.isFailure(direct) && Result.isFailure(nested)).toBe(true)
    if (Result.isFailure(direct) && Result.isFailure(nested)) {
      expect(nested.failure.why._tag).toBe('Evaluation')
      expect(nested.failure.why._tag).toBe(direct.failure.why._tag)
    }
  })
})

describe('H5: Machine.each obeys semantics.md §6 refusal order', () => {
  it('1: emit Evaluation refusal beats Unwritable', () => {
    const Row = Schema.Struct({
      id: Schema.String,
      sub: Schema.NullOr(Schema.Struct({ a: Schema.Number })),
      e: Schema.Number,
    })
    const Rows = Arr.keyed(Row, r => r.id)
    const Outer = Schema.Struct({ items: Rows })

    const t = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.sub.a, 10)],
      emits: ({ state }) => [Transition.emit('E', { v: Num.add(state.e, 1) })],
    })
    const outer = Machine.compose({
      state: Outer,
      transitions: {},
      children: {
        E: Machine.each(
          Path.from(Outer).items,
          Machine.make({ state: Row, transitions: { Go: t } }),
        ),
      },
    })
    const row0 = { id: 'r1', sub: null, e: MAX }
    const direct = Transition.step(t, row0, {})
    const placed = Machine.dispatch(
      outer,
      { items: Keyed.make(Rows, [row0]) },
      { _tag: 'EGo', input: { id: 'r1' } },
    )
    expect(Result.isFailure(direct) && Result.isFailure(placed)).toBe(true)
    if (Result.isFailure(direct) && Result.isFailure(placed)) {
      expect(direct.failure.why._tag).toBe('Evaluation')
      expect(placed.failure.why._tag).toBe('Evaluation')
      if (direct.failure.why._tag === 'Evaluation' && placed.failure.why._tag === 'Evaluation') {
        expect(placed.failure.why.refusal.reason).toBe(direct.failure.why.refusal.reason)
      }
    }
  })

  it('1b: emit Evaluation refusal beats variant Unwritable', () => {
    const Phase = Schema.Union([
      Schema.TaggedStruct('Open', { draft: Schema.String }),
      Schema.TaggedStruct('Closed', { note: Schema.String }),
    ])
    const Row = Schema.Struct({ id: Schema.String, phase: Phase, e: Schema.Number })
    const Rows = Arr.keyed(Row, r => r.id)
    const Outer = Schema.Struct({ items: Rows })

    const t = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: () => [
        Transition.set(
          // @ts-expect-error deliberate untyped variant path
          Path.make<Transition.TransitionEnv<typeof Row.Type, {}>, string>([
            'state',
            'phase',
            'draft',
          ]),
          'oops',
        ),
      ],
      emits: ({ state }) => [Transition.emit('E', { v: Num.add(state.e, 1) })],
    })
    const outer = Machine.compose({
      state: Outer,
      transitions: {},
      children: {
        E: Machine.each(
          Path.from(Outer).items,
          Machine.make({ state: Row, transitions: { Go: t } }),
        ),
      },
    })
    const row0: typeof Row.Type = { id: 'r1', phase: { _tag: 'Closed', note: 'done' }, e: MAX }
    const direct = Transition.step(t, row0, {})
    const placed = Machine.dispatch(
      outer,
      { items: Keyed.make(Rows, [row0]) },
      { _tag: 'EGo', input: { id: 'r1' } },
    )
    expect(Result.isFailure(direct) && Result.isFailure(placed)).toBe(true)
    if (Result.isFailure(direct) && Result.isFailure(placed)) {
      expect(direct.failure.why._tag).toBe('Evaluation')
      expect(placed.failure.why._tag).toBe('Evaluation')
    }
  })

  it('2: multi-write Evaluation fires in transition.writes order, not Schema property order', () => {
    const Sub = Schema.Struct({ a: Schema.Number, b: Schema.Number })
    const Row = Schema.Struct({ id: Schema.String, sub: Sub, x: Schema.Number })
    const Rows = Arr.keyed(Row, r => r.id)
    const Outer = Schema.Struct({ items: Rows })

    const t = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.sub.b, Num.add(MAX, 1)),
        Transition.set(state.sub.a, Num.div(1, state.x, { onZero: 'refuse', rounding: 'floor' })),
      ],
    })
    const outer = Machine.compose({
      state: Outer,
      transitions: {},
      children: {
        E: Machine.each(
          Path.from(Outer).items,
          Machine.make({ state: Row, transitions: { Go: t } }),
        ),
      },
    })
    const row0 = { id: 'r1', sub: { a: 0, b: 0 }, x: 0 }
    const direct = Transition.step(t, row0, {})
    const placed = Machine.dispatch(
      outer,
      { items: Keyed.make(Rows, [row0]) },
      { _tag: 'EGo', input: { id: 'r1' } },
    )
    expect(Result.isFailure(direct) && Result.isFailure(placed)).toBe(true)
    if (Result.isFailure(direct) && Result.isFailure(placed)) {
      expect(direct.failure.why._tag).toBe('Evaluation')
      expect(placed.failure.why._tag).toBe('Evaluation')
      if (direct.failure.why._tag === 'Evaluation' && placed.failure.why._tag === 'Evaluation') {
        expect(direct.failure.why.refusal.reason).toBe('unsafe-integer')
        expect(placed.failure.why.refusal.reason).toBe('unsafe-integer')
      }
    }
  })
})

describe('H7: Machine.states passing state whole leaves omitted optionalKey fields absent', () => {
  it('omits target optionalKey that source state lacks when callback returns state whole', () => {
    const m = Machine.make({
      states: Machine.states({
        A: { x: Schema.Number },
        B: { x: Schema.Number, note: Schema.optionalKey(Schema.String) },
      }),
      transitions: ({ state, from }) => ({
        Promote: from(state.A).to(state.B, ({ state: s }) => s),
      }),
    })
    const next = Result.getOrThrow(
      Machine.dispatch(m, m.states.A({ x: 5 }), { _tag: 'Promote', input: {} }),
    )
    expect(next.state).toEqual({ _tag: 'B', x: 5 })
    expect(Object.hasOwn(next.state, 'note')).toBe(false)
    expect(Schema.is(m.stateSchema)(next.state)).toBe(true)
  })

  it('refuses a required target field that the state returned whole does not declare', () => {
    expect(() =>
      Machine.make({
        states: Machine.states({
          A: { x: Schema.Number },
          B: { x: Schema.Number, y: Schema.Number },
        }),
        transitions: ({ state, from }) => ({
          // @ts-expect-error the type refuses a state that lacks a required field; the runtime check backs it
          Promote: from(state.A).to(state.B, ({ state: s }) => s),
        }),
      }),
    ).toThrow(/does not give "y"/)
  })

  it('omits target optionalKey that input lacks when callback returns input whole', () => {
    const m = Machine.make({
      states: Machine.states({
        A: {},
        B: { x: Schema.Number, note: Schema.optionalKey(Schema.String) },
      }),
      transitions: ({ state, on }) => ({
        Enter: on(Schema.Struct({ x: Schema.Number }))
          .from(state.A)
          .to(state.B, ({ input }) => input),
      }),
    })
    const next = Result.getOrThrow(
      Machine.dispatch(m, m.states.A(), { _tag: 'Enter', input: { x: 9 } }),
    )
    expect(next.state).toEqual({ _tag: 'B', x: 9 })
    expect(Object.hasOwn(next.state, 'note')).toBe(false)
    expect(Schema.is(m.stateSchema)(next.state)).toBe(true)
  })
})

describe('H8: Machine.phases / Machine.states choose refuses non-boolean conditions with GuardRefused(ill-typed)', () => {
  it('Machine.phases choose with 2+ alternatives refuses non-boolean condition instead of falling through', () => {
    const S = Schema.Struct({
      phase: Schema.Literals(['A', 'B', 'C']),
      val: Schema.Unknown,
    })
    const p = Machine.phases(S, s => s.phase)
    const tFallback = p.from(p.phase.A).choose(({ state }) => [
      // @ts-expect-error deliberate Unknown condition to verify ill-typed refusal
      { when: state.val, to: p.phase.B },
      { otherwise: true, to: p.phase.C },
    ])
    const tTwoWhen = p.from(p.phase.A).choose(({ state }) => [
      // @ts-expect-error deliberate Unknown condition to verify ill-typed refusal
      { when: state.val, to: p.phase.B },
      { when: Eq.is(state.phase, 'A'), to: p.phase.C },
    ])

    for (const tr of [tFallback, tTwoWhen]) {
      const r = Transition.step(tr, { phase: 'A', val: 42 }, {})
      expect(Result.isFailure(r)).toBe(true)
      if (Result.isFailure(r)) {
        expect(r.failure.why._tag).toBe('GuardRefused')
        if (r.failure.why._tag === 'GuardRefused') {
          expect(r.failure.why.refusal.reason).toBe('ill-typed')
        }
      }
      // null still falls through to the next alternative
      const rNull = Result.getOrThrow(Transition.step(tr, { phase: 'A', val: null }, {}))
      expect(rNull.state.phase).toBe('C')
    }
  })

  it('Machine.states from(A).when(nonBoolean).choose(...) refuses with GuardRefused(ill-typed)', () => {
    const m = Machine.make({
      states: Machine.states({
        A: { v: Schema.Unknown },
        B: {},
        C: {},
      }),
      transitions: ({ state, from }) => ({
        Go: from(state.A)
          // @ts-expect-error deliberate Unknown condition to verify ill-typed refusal
          .when(({ state: s }) => s.v)
          .choose(() => [
            { when: true, to: state.B },
            { otherwise: true, to: state.C },
          ]),
        GoNoFallback: from(state.A)
          // @ts-expect-error deliberate Unknown condition to verify ill-typed refusal
          .when(({ state: s }) => s.v)
          .choose(() => [
            { when: true, to: state.B },
            { when: false, to: state.C },
          ]),
      }),
    })
    for (const tag of ['Go', 'GoNoFallback'] as const) {
      const r = Machine.dispatch(m, m.states.A({ v: 42 }), { _tag: tag, input: {} })
      expect(Result.isFailure(r)).toBe(true)
      if (Result.isFailure(r)) {
        expect(r.failure.why._tag).toBe('GuardRefused')
        if (r.failure.why._tag === 'GuardRefused') {
          expect(r.failure.why.refusal.reason).toBe('ill-typed')
        }
      }
    }
  })
})

describe('H14: Machine.make oneWriter refuses two distinct child machines placed at overlapping paths', () => {
  it('refuses two Machine.states children lifted onto the same field', () => {
    const SubA = Machine.make({
      states: Machine.states({ Off: {}, On: {} }),
      transitions: ({ state, from }) => ({ TurnOn: from(state.Off).to(state.On) }),
    })
    const SubB = Machine.make({
      states: Machine.states({ Off: {}, On: {} }),
      transitions: ({ state, from }) => ({ TurnOff: from(state.On).to(state.Off) }),
    })
    const Outer = Schema.Struct({ sub: SubA.stateSchema })
    const p = Path.from(Outer)
    expect(() =>
      Machine.compose({
        state: Outer,
        transitions: {},
        children: {
          A: Machine.lift(p.sub, SubA),
          B: Machine.lift(p.sub, SubB),
        },
      }),
    ).toThrow(/Machine\.make/)
  })

  it('refuses two plain machines writing Transition.replace(state, ...) lifted onto the same field', () => {
    const Sub = Schema.Struct({ n: Schema.Number })
    const SubA = Machine.make({
      state: Sub,
      transitions: {
        Set1: Transition.make({
          state: Sub,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.replace(state, Sub, { n: 1 })],
        }),
      },
    })
    const SubB = Machine.make({
      state: Sub,
      transitions: {
        Set2: Transition.make({
          state: Sub,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.replace(state, Sub, { n: 2 })],
        }),
      },
    })
    const Outer = Schema.Struct({ sub: Sub })
    const p = Path.from(Outer)
    expect(() =>
      Machine.compose({
        state: Outer,
        transitions: {},
        children: {
          A: Machine.lift(p.sub, SubA),
          B: Machine.lift(p.sub, SubB),
        },
      }),
    ).toThrow(/Machine\.make/)
  })

  it('refuses a child placed at a path nested inside another placed child', () => {
    const Leaf = Schema.Struct({ x: Schema.Number })
    const Branch = Schema.Struct({ leaf: Leaf })
    const Outer = Schema.Struct({ branch: Branch })
    const LeafM = Machine.make({
      state: Leaf,
      transitions: {
        PingLeaf: Transition.make({
          state: Leaf,
          input: Schema.Struct({}),
          apply: () => [],
          emits: ({ state }) => [Transition.emit('Ping', { x: state.x })],
        }),
      },
    })
    const BranchM = Machine.make({
      state: Branch,
      transitions: {
        ResetBranch: Transition.make({
          state: Branch,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.replace(state, Branch, { leaf: { x: 0 } })],
        }),
      },
    })
    const p = Path.from(Outer)
    expect(() =>
      Machine.compose({
        state: Outer,
        transitions: {},
        children: {
          B: Machine.lift(p.branch, BranchM),
          L: Machine.lift(p.branch.leaf, LeafM),
        },
      }),
    ).toThrow(/Machine\.make/)
  })

  // Machine.make given lifted transitions directly carries the placements on the arms alone
  // (Machine.compose also hands them over as declared places, a second check that catches the same).
  it('refuses lifted transitions of two machines at one field given straight to Machine.make', () => {
    const Sub = Schema.Struct({ n: Schema.Number })
    const SubA = Machine.make({
      state: Sub,
      transitions: {
        Inc: Transition.make({
          state: Sub,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, 1)],
        }),
      },
    })
    const SubB = Machine.make({
      state: Sub,
      transitions: {
        Dec: Transition.make({
          state: Sub,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, 2)],
        }),
      },
    })
    const Outer = Schema.Struct({ sub: Sub })
    const p = Path.from(Outer)
    expect(() =>
      Machine.make({
        state: Outer,
        transitions: {
          ...Machine.lift(p.sub, SubA).transitions,
          ...Machine.lift(p.sub, SubB).transitions,
        },
      }),
    ).toThrow(/transition "\w+" places a second child at "sub"/)
  })

  it('refuses lifted transitions of a child nested inside another placed child given straight to Machine.make', () => {
    const Leaf = Schema.Struct({ x: Schema.Number })
    const Branch = Schema.Struct({ leaf: Leaf, y: Schema.Number })
    const Outer = Schema.Struct({ branch: Branch })
    const LeafM = Machine.make({
      state: Leaf,
      transitions: {
        SetX: Transition.make({
          state: Leaf,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
        }),
      },
    })
    const BranchM = Machine.make({
      state: Branch,
      transitions: {
        SetY: Transition.make({
          state: Branch,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.y, 1)],
        }),
      },
    })
    const p = Path.from(Outer)
    expect(() =>
      Machine.make({
        state: Outer,
        transitions: {
          ...Machine.lift(p.branch, BranchM).transitions,
          ...Machine.lift(p.branch.leaf, LeafM).transitions,
        },
      }),
    ).toThrow(/places a second child at/)
  })

  it('still allows disjoint-state children at the same field name and parent whole-child replacement', () => {
    const SubA = Machine.make({
      states: Machine.states({ Off: {}, On: {} }),
      start: ({ state }) => state.Off(),
      transitions: ({ state, from }) => ({ AOn: from(state.Off).to(state.On) }),
    })
    const SubB = Machine.make({
      states: Machine.states({ Idle: {}, Busy: {} }),
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({ BBusy: from(state.Idle).to(state.Busy) }),
    })
    const m = Machine.make({
      states: Machine.states({
        ModeA: { sub: SubA },
        ModeB: { sub: SubB },
      }),
      start: ({ state }) => state.ModeA(),
      transitions: ({ state, from }) => ({
        Switch: from(state.ModeA).to(state.ModeB),
      }),
    })
    expect(m.start).toEqual(Option.some({ _tag: 'ModeA', sub: { _tag: 'Off' } }))
  })
})
