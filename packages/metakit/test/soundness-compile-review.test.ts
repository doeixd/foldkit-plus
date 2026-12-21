/**
 * Soundness & outside-reader parity tests for the `/compile` review findings
 * (H1–H11, M1–M5), testing both in-process `Compile.*` and printed `Compile.source`
 * modules against `Transition.step`, `Machine.dispatch`, and `evalNode`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Absent } from '../src/absent.js'
import { checkOf } from '../src/checkOf.js'
import * as Compile from '../src/compile.js'
import { effectOptions } from '../src/effectOptions.js'
import { Arr, Eq, Expr, Num, Path, Rec, Transition } from '../src/index.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import { literal } from '../src/loadableWrite.js'
import * as Lowered from '../src/lowered.js'
import { copyChecked, copyGuide } from '../src/loweredCopy.js'
import { putOwned } from '../src/loweredPlaces.js'
import { keepsTag, variant } from '../src/loweredStep.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import { evalNode } from '../src/ops/eval.js'
import { LowerUnsupportedError } from '../src/passes/error.js'
import * as Pass from '../src/passes/pass.js'
import * as Pipeline from '../src/passes/pipeline.js'
import { copying } from '../src/stateCopy.js'
import { portableCheck } from '../src/valueCheck.js'

const folder = join(import.meta.dirname, `.soundness-compile-review-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let nextFile = 0
const printed = async <F extends (...args: never) => unknown>(
  compiled: F,
): Promise<{ readonly fn: F; readonly source: string }> => {
  const source = Compile.source(compiled)
  const file = join(folder, `mod${nextFile++}.mjs`)
  writeFileSync(file, source)
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return { fn: mod.default, source }
}

const fmtSegment = (seg: {
  readonly _tag: string
  readonly name?: unknown
  readonly index?: unknown
  readonly key?: unknown
}) => {
  switch (seg._tag) {
    case 'Field':
      return String(seg.name)
    case 'Index':
      return `[${String(seg.index)}]`
    case 'Key':
      return `{${String(seg.key)}}`
    default:
      return seg._tag
  }
}

const fmtPath = (at: ReadonlyArray<{ readonly _tag: string }>) => at.map(fmtSegment).join('.')

const fmtOrigin = (origin: {
  readonly _tag: string
  readonly target?: ReadonlyArray<string>
  readonly place?: ReadonlyArray<{ readonly _tag: string }>
}) =>
  origin._tag === 'Write'
    ? `Write(${(origin.target ?? []).join('.')})`
    : `Selection(${fmtPath(origin.place ?? [])})`

const normalizeWhy = (why: unknown): unknown => {
  const w = why as Record<string, unknown>
  switch (w['_tag']) {
    case 'Invalid':
      return {
        _tag: 'Invalid',
        origin: fmtOrigin(w['origin'] as never),
        at: fmtPath(w['at'] as never),
      }
    case 'State':
      return { _tag: 'State', at: fmtPath(w['at'] as never) }
    case 'Unreadable':
      return {
        _tag: 'Unreadable',
        stage: w['stage'],
        at: fmtPath(w['at'] as never),
        kind: w['kind'],
      }
    case 'Unwritable':
      return {
        _tag: 'Unwritable',
        target: (w['target'] as ReadonlyArray<string>).join('.'),
        detail: w['detail'],
      }
    case 'Evaluation': {
      const ref = w['refusal'] as {
        readonly reason: string
        readonly at: string
        readonly detail: string
      }
      return { _tag: 'Evaluation', reason: ref.reason, at: ref.at, detail: ref.detail }
    }
    default:
      return { _tag: w['_tag'] }
  }
}

const plain = (value: unknown): unknown => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' }),
      onSome: inner => ({ _tag: 'Some', value: plain(inner) }),
    })
  }
  if (Lowered.isTable(value)) return value.toArray().map(plain)
  if (Array.isArray(value)) return value.map(plain)
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      Object.defineProperty(out, key, {
        value: plain((value as Record<string, unknown>)[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      })
    }
    return out
  }
  return value
}

describe('Outside reader & soundness review fixes (Compile)', () => {
  describe('H1: hostLowered Effect Option parity in hold / holdKeyed / optionSet', () => {
    const Box = Schema.Struct({ opt: Schema.Option(Schema.Int) })
    const State = Schema.Struct({
      opt: Schema.Option(Schema.Int),
      box: Box,
      optKey: Schema.optionalKey(Schema.Option(Schema.Int)),
    })

    it('preserves Effect Option no-op identity, writes, and avoids double-wrapping Effect Option inputs', () => {
      const SetOpt = Transition.make({
        state: State,
        input: Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
        apply: ({ state, input }) => [Transition.set(state.opt, input.v)],
      })
      const SetBox = Transition.make({
        state: State,
        input: Schema.Struct({ box: Box }),
        apply: ({ state, input }) => [Transition.set(state.box, input.box)],
      })
      const SetOptKey = Transition.make({
        state: State,
        input: Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
        apply: ({ state, input }) => [Transition.set(state.optKey, input.v)],
      })
      const SetBoxRec = Transition.make({
        state: State,
        input: Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
        apply: ({ state, input }) => [Transition.set(state.box, Rec.make(Box, { opt: input.v }))],
      })

      const cOpt = Compile.transition(SetOpt)
      const cBox = Compile.transition(SetBox)
      const cOptKey = Compile.transition(SetOptKey)
      const cBoxRec = Compile.transition(SetBoxRec)

      // 1. No-op writing 1 onto Option.some(1)
      const s1 = { opt: Option.some(1), box: { opt: Option.none() } }
      const rNoop = cOpt(s1 as never, { v: 1 })
      const refNoop = Result.getOrThrow(Transition.step(SetOpt, s1, { v: 1 }))
      expect(rNoop.ok).toBe(true)
      if (rNoop.ok) {
        expect(rNoop.state === s1).toBe(true)
        expect(rNoop.writes).toEqual([])
        expect(Option.isOption(rNoop.state.opt)).toBe(true)
        expect(refNoop.state === s1).toBe(true)
      }

      // 2. Writing Effect Option inside input.box does not double-wrap
      const rBox = cBox(s1 as never, { box: { opt: Option.some(2) } } as never)
      const refBox = Result.getOrThrow(
        Transition.step(SetBox, s1, { box: { opt: Option.some(2) } }),
      )
      expect(rBox.ok).toBe(true)
      if (rBox.ok) {
        expect(Option.isOption(rBox.state.box.opt)).toBe(true)
        expect(Option.getOrNull(rBox.state.box.opt as never)).toBe(2)
        expect(plain(rBox.state)).toEqual(plain(refBox.state))
      }

      // 3. No-op writing null onto Option.none() in optionalKey(Option(Int))
      const s2 = { opt: Option.some(1), box: { opt: Option.none() }, optKey: Option.none() }
      const rNullNone = cOptKey(s2 as never, { v: null })
      const refNullNone = Result.getOrThrow(Transition.step(SetOptKey, s2, { v: null }))
      expect(rNullNone.ok).toBe(true)
      if (rNullNone.ok) {
        expect(rNullNone.state === s2).toBe(true)
        expect(rNullNone.writes).toEqual([])
        expect(Option.isOption(rNullNone.state.optKey)).toBe(true)
        expect(refNullNone.state === s2).toBe(true)
      }

      // 4. Non-no-op writes keep Effect Option rather than converting to plain { _tag }
      const rChange = cOpt(s1 as never, { v: 9 })
      expect(rChange.ok).toBe(true)
      if (rChange.ok) {
        expect(Option.isOption(rChange.state.opt)).toBe(true)
        expect(Option.getOrNull(rChange.state.opt as never)).toBe(9)
      }
      const rClear = cOpt(s1 as never, { v: null })
      expect(rClear.ok).toBe(true)
      if (rClear.ok) {
        expect(Option.isOption(rClear.state.opt)).toBe(true)
        expect(Option.isNone(rClear.state.opt as never)).toBe(true)
      }

      // 5. Writing Rec.make over existing Effect Option preserves Effect Option
      const s3 = { opt: Option.some(1), box: { opt: Option.some(5) } }
      const rRec = cBoxRec(s3 as never, { v: 7 })
      expect(rRec.ok).toBe(true)
      if (rRec.ok) {
        expect(Option.isOption(rRec.state.box.opt)).toBe(true)
        expect(Option.getOrNull(rRec.state.box.opt as never)).toBe(7)
      }
    })

    it('preserves Effect Option in holdKeyed for keyed list rows in host mode', () => {
      const Row = Schema.Struct({ id: Schema.String, note: Schema.Option(Schema.String) })
      const Rows = Arr.keyed(Row, r => r.id)
      const ListState = Schema.Struct({ rows: Rows })
      const SetRows = Transition.make({
        state: ListState,
        input: Schema.Struct({ rows: Schema.Array(Row) }),
        apply: ({ state, input }) => [Transition.set(state.rows, input.rows)],
      })
      const compiled = Compile.transition(SetRows)
      const s0 = { rows: Keyed.make(Rows, [{ id: 'a', note: Option.some('hi') }]) }
      const next = compiled(s0 as never, { rows: [{ id: 'a', note: Option.some('bye') }] } as never)
      expect(next.ok).toBe(true)
      if (next.ok) {
        const row = next.state.rows.toArray()[0]!
        expect(Option.isOption(row.note)).toBe(true)
        expect(Option.getOrNull(row.note as never)).toBe('bye')
      }
    })
  })

  describe('H2: keptRow in hostStages accepts Effect Option row fields in Machine.each', () => {
    it('agrees with Machine.dispatch in-process (Effect Option) and printed (plain Option)', async () => {
      // Child row Schema is narrower (n: Int.check(isGreaterThan(0))) than parent list row Schema (n: Int)
      // so `Machine.each` attaches `keepingRows`.
      const ChildRow = Schema.Struct({
        id: Schema.String,
        n: Schema.Int.check(Schema.isGreaterThan(0)),
        note: Schema.Option(Schema.String),
      })
      const ParentRow = Schema.Struct({
        id: Schema.String,
        n: Schema.Int,
        note: Schema.Option(Schema.String),
      })
      const ParentRows = Arr.keyed(ParentRow, r => r.id)
      const ParentState = Schema.Struct({ rows: ParentRows })

      const ChildMachine = Machine.make({
        state: ChildRow,
        transitions: {
          Bump: Transition.make({
            state: ChildRow,
            input: Schema.Struct({ d: Schema.Int, note: Schema.NullOr(Schema.String) }),
            apply: ({ state, input }) => [
              Transition.set(state.n, Num.add(state.n, input.d)),
              Transition.set(state.note, input.note),
            ],
          }),
        },
      })
      const ParentMachine = Machine.make({
        state: ParentState,
        transitions: {
          ...Machine.each(Path.from(ParentState).rows, ChildMachine).transitions,
        },
      })

      const compiled = Compile.machine(ParentMachine)
      const { fn: lowered } = await printed(compiled)

      // Host mode with Effect Option row field updated during step (fresh Effect Option checked by keptRow)
      const hostState = {
        rows: Keyed.make(ParentRows, [{ id: 'a', n: 1, note: Option.some('hi') }]),
      }
      const msgOk = { _tag: 'Bump' as const, input: { id: 'a', d: 1, note: 'updated' } }
      const refOk = Machine.dispatch(ParentMachine, hostState, msgOk)
      const inProcOk = compiled(hostState as never, msgOk)
      expect(Result.isSuccess(refOk)).toBe(true)
      expect(inProcOk.ok).toBe(true)
      if (inProcOk.ok && Result.isSuccess(refOk)) {
        expect(plain(inProcOk.state)).toEqual(plain(refOk.success.state))
        expect(Option.isOption(inProcOk.state.rows.toArray()[0]!.note)).toBe(true)
        expect(Option.getOrNull(inProcOk.state.rows.toArray()[0]!.note as never)).toBe('updated')
      }

      // Invalid row still refused at rows.{a}.n
      const msgBad = { _tag: 'Bump' as const, input: { id: 'a', d: -5, note: 'updated' } }
      const refBad = Machine.dispatch(ParentMachine, hostState, msgBad)
      const inProcBad = compiled(hostState as never, msgBad)
      expect(Result.isFailure(refBad)).toBe(true)
      expect(inProcBad.ok).toBe(false)
      if (!inProcBad.ok && Result.isFailure(refBad)) {
        expect(normalizeWhy(inProcBad.why)).toEqual(normalizeWhy(refBad.failure.why))
      }

      // Page mode (printed) with plain Option
      const wireState = {
        rows: Lowered.keyed('id', [
          { id: 'a', n: 1, note: { _tag: 'Some' as const, value: 'hi' } },
        ]),
      }
      const prOk = lowered(wireState, msgOk)
      expect(prOk.ok).toBe(true)
      if (prOk.ok) {
        expect(prOk.state.rows.toArray()[0]).toEqual({
          id: 'a',
          n: 2,
          note: { _tag: 'Some', value: 'updated' },
        })
      }
    })
  })

  describe('H3: rows.patch hold plan uses compileHoldPlan (matching ops/folds.ts)', () => {
    it('reports exact Invalid origin/at and succeeds in Compile.expr on null written to Int field', async () => {
      const Row = Schema.Struct({ id: Schema.String, qty: Schema.Int })
      const State = Schema.Struct({ lines: Schema.Array(Row) })
      const Patch = Transition.make({
        state: State,
        input: Schema.Struct({ qty: Schema.NullOr(Schema.Int) }),
        apply: ({ state, input }) => [
          Transition.patchWhere(
            state.lines,
            row => Eq.is(row.id, 'a'),
            () => ({ qty: input.qty as never }),
          ),
        ],
      })

      const compiled = Compile.transition(Patch)
      const { fn: lowered } = await printed(compiled)
      const s0 = { lines: [{ id: 'a', qty: 1 }] }
      const inp = { qty: null }

      const ref = Transition.step(Patch, s0, inp)
      const inProc = compiled(s0, inp)
      const pr = lowered(s0, inp)
      expect(Result.isFailure(ref)).toBe(true)
      expect(inProc.ok).toBe(false)
      expect(pr.ok).toBe(false)
      if (Result.isFailure(ref) && !inProc.ok && !pr.ok) {
        expect(normalizeWhy(inProc.why)).toEqual(normalizeWhy(ref.failure.why))
        expect(normalizeWhy(pr.why)).toEqual(normalizeWhy(ref.failure.why))
      }

      // Same rows.patch node in Compile.expr succeeds with [{ id: 'a', qty: null }]
      const patchExpr = Expr.fromNode<
        { readonly state: typeof State.Type; readonly input: { readonly qty: number | null } },
        unknown
      >(Patch.writes[0]!.value.node)
      const compiledExpr = Compile.expr(patchExpr)
      const { fn: loweredExpr } = await printed(compiledExpr)
      const env = { state: s0, input: inp }
      const refVal = evalNode(patchExpr.node, env)
      expect(refVal).toEqual([{ id: 'a', qty: null }])
      expect(compiledExpr(env)).toEqual({ ok: true, value: refVal })
      expect(loweredExpr(env)).toEqual({ ok: true, value: refVal })
    })

    it('leaves absent optionalKey(Option) absent when patched with null', async () => {
      const Row = Schema.Struct({
        id: Schema.String,
        note: Schema.optionalKey(Schema.Option(Schema.String)),
      })
      const State = Schema.Struct({ lines: Schema.Array(Row) })
      const Patch = Transition.make({
        state: State,
        input: Schema.Struct({ note: Schema.NullOr(Schema.String) }),
        apply: ({ state, input }) => [
          Transition.patchWhere(
            state.lines,
            row => Eq.is(row.id, 'a'),
            () => ({ note: input.note }),
          ),
        ],
      })
      const compiled = Compile.transition(Patch)
      const { fn: lowered } = await printed(compiled)

      const sAbsent = { lines: [{ id: 'a' }] }
      const refAbsent = Result.getOrThrow(Transition.step(Patch, sAbsent, { note: null }))
      const inAbsent = compiled(sAbsent, { note: null })
      const prAbsent = lowered(sAbsent, { note: null })
      expect(inAbsent.ok && inAbsent.state).toEqual(refAbsent.state)
      expect(prAbsent.ok && prAbsent.state).toEqual(refAbsent.state)
      expect(inAbsent.ok && Object.hasOwn(inAbsent.state.lines[0]!, 'note')).toBe(false)
      expect(prAbsent.ok && Object.hasOwn(prAbsent.state.lines[0]!, 'note')).toBe(false)
    })
  })

  describe('H4: rows.patch defines own __proto__ without mutating prototype', () => {
    it('defines own __proto__ property on patched row in-process and printed', async () => {
      const Meta = Schema.Struct({ a: Schema.Int })
      const Row = Schema.Struct({
        id: Schema.String,
        ['__proto__']: Schema.optionalKey(Meta),
      })
      const State = Schema.Struct({ lines: Schema.Array(Row) })
      const PatchProto = Transition.make({
        state: State,
        input: Schema.Struct({ m: Meta }),
        apply: ({ state, input }) => [
          Transition.patchWhere(
            state.lines,
            row => Eq.is(row.id, 'a'),
            () => ({
              ['__proto__']: input.m,
            }),
          ),
        ],
      })

      const compiled = Compile.transition(PatchProto)
      const { fn: lowered } = await printed(compiled)
      const s0 = { lines: [{ id: 'a' }] }
      const inp = { m: { a: 9 } }

      const ref = Result.getOrThrow(Transition.step(PatchProto, s0, inp))
      const inProc = compiled(s0, inp)
      const pr = lowered(s0, inp)
      expect(inProc.ok).toBe(true)
      expect(pr.ok).toBe(true)
      for (const row of [
        ref.state.lines[0]!,
        inProc.ok ? inProc.state.lines[0]! : null,
        pr.ok ? pr.state.lines[0]! : null,
      ]) {
        expect(Object.hasOwn(row as object, '__proto__')).toBe(true)
        expect(Object.getPrototypeOf(row)).toBe(Object.prototype)
        expect(Object.getOwnPropertyDescriptor(row, '__proto__')?.value).toEqual({ a: 9 })
      }
    })
  })

  describe('H5: normalizeCanonical preserves own __proto__ keys inside Sets', () => {
    it('compares Sets holding records with own __proto__ keys identically to Transition.step', async () => {
      const State = Schema.Struct({ eq: Schema.Boolean })
      const Compare = Transition.make({
        state: State,
        input: Schema.Struct({ left: Schema.Unknown, right: Schema.Unknown }),
        apply: ({ state, input }) => [Transition.set(state.eq, Eq.is(input.left, input.right))],
      })
      const compiled = Compile.transition(Compare)
      const { fn: lowered } = await printed(compiled)

      const rNull = Object.defineProperty({}, '__proto__', {
        value: null,
        writable: true,
        enumerable: true,
        configurable: true,
      })
      const rPlain = {}
      const rObj1 = Object.defineProperty({}, '__proto__', {
        value: { a: 1 },
        writable: true,
        enumerable: true,
        configurable: true,
      })
      const rObj2 = Object.defineProperty({}, '__proto__', {
        value: { a: 1 },
        writable: true,
        enumerable: true,
        configurable: true,
      })

      for (const [left, right, expected] of [
        [new Set([rNull]), new Set([rPlain]), false],
        [new Set([rObj1]), new Set([rObj2]), true],
      ] as const) {
        const s0 = { eq: !expected }
        const ref = Result.getOrThrow(Transition.step(Compare, s0, { left, right }))
        const inProc = compiled(s0, { left, right })
        const pr = lowered(s0, { left, right })
        expect(ref.state.eq).toBe(expected)
        expect(inProc.ok && inProc.state.eq).toBe(expected)
        expect(pr.ok && pr.state.eq).toBe(expected)
      }
    })
  })

  describe('H6: arr.with (Transition.setAt) on Key.by lists uses writePlanOf', () => {
    const Row = Schema.Struct({
      a: Schema.Int,
      b: Schema.Int,
      opt: Schema.optionalKey(Schema.Int),
    })
    const KeyAB = Arr.keyed(
      Row,
      Key.by(r => [r.a, r.b]),
    )
    const State = Schema.Struct({ lines: KeyAB })
    const SetAt = Transition.make({
      state: State,
      input: Schema.Struct({ row: Schema.Unknown }),
      apply: ({ state, input }) => [Transition.setAt(state.lines, 0, input.row as never)],
    })

    it('omits optionalKey on null, strips undeclared extra keys, and matches null row refusal', async () => {
      const compiled = Compile.transition(SetAt)
      const { fn: lowered } = await printed(compiled)
      const s0 = { lines: Keyed.make(KeyAB, [{ a: 1, b: 2, opt: 5 }]) }

      // 1. optionalKey set to null is omitted
      const inpOptNull = { row: { a: 1, b: 2, opt: null } }
      const refOpt = Result.getOrThrow(Transition.step(SetAt, s0, inpOptNull))
      const inOpt = compiled(s0, inpOptNull)
      const prOpt = lowered(s0, inpOptNull)
      expect(inOpt.ok).toBe(true)
      expect(prOpt.ok).toBe(true)
      if (inOpt.ok && prOpt.ok) {
        expect(plain(inOpt.state)).toEqual(plain(refOpt.state))
        expect(plain(prOpt.state)).toEqual(plain(refOpt.state))
        expect(Object.hasOwn(inOpt.state.lines.toArray()[0]!, 'opt')).toBe(false)
        expect(Object.hasOwn(prOpt.state.lines.toArray()[0]!, 'opt')).toBe(false)
      }

      // 2. undeclared extra key is stripped
      const inpExtra = { row: { a: 1, b: 2, extra: 99 } }
      const refExtra = Result.getOrThrow(Transition.step(SetAt, s0, inpExtra))
      const inExtra = compiled(s0, inpExtra)
      const prExtra = lowered(s0, inpExtra)
      expect(inExtra.ok).toBe(true)
      expect(prExtra.ok).toBe(true)
      if (inExtra.ok && prExtra.ok) {
        expect(plain(inExtra.state)).toEqual(plain(refExtra.state))
        expect(plain(prExtra.state)).toEqual(plain(refExtra.state))
        expect(Object.hasOwn(inExtra.state.lines.toArray()[0]!, 'extra')).toBe(false)
        expect(Object.hasOwn(prExtra.state.lines.toArray()[0]!, 'extra')).toBe(false)
      }

      // 3. null row refuses with Evaluation(ill-typed, at: 'write', 'null written where the Schema holds no absence')
      const inpNull = { row: null }
      const refNull = Transition.step(SetAt, s0, inpNull)
      const inNull = compiled(s0, inpNull)
      const prNull = lowered(s0, inpNull)
      expect(Result.isFailure(refNull)).toBe(true)
      expect(inNull.ok).toBe(false)
      expect(prNull.ok).toBe(false)
      if (Result.isFailure(refNull) && !inNull.ok && !prNull.ok) {
        expect(normalizeWhy(inNull.why)).toEqual(normalizeWhy(refNull.failure.why))
        expect(normalizeWhy(prNull.why)).toEqual(normalizeWhy(refNull.failure.why))
      }
    })
  })

  describe('H7: arr.move on Key.by lists validates index before null source and screens key', () => {
    const Row = Schema.Struct({ a: Schema.Int, b: Schema.Int })
    const KeyAB = Arr.keyed(
      Row,
      Key.by(r => [r.a, r.b]),
    )
    const State = Schema.Struct({ lines: Schema.NullOr(KeyAB) })
    const Move = Transition.make({
      state: State,
      input: Schema.Struct({ key: Schema.Unknown, idx: Schema.Unknown }),
      apply: ({ state, input }) => [
        Transition.move(state.lines as never, input.key as never, input.idx as never),
      ],
    })

    it('refuses non-number index on null list and Map/cyclic key on empty table', async () => {
      const compiled = Compile.transition(Move)
      const { fn: lowered } = await printed(compiled)

      // 1. source=null, index='bad' -> ill-typed
      const sNull = { lines: null }
      const iBadIdx = { key: [1, 2], idx: 'bad' }
      const ref1 = Transition.step(Move, sNull, iBadIdx)
      const in1 = compiled(sNull, iBadIdx)
      const pr1 = lowered(sNull, iBadIdx)
      expect(Result.isFailure(ref1)).toBe(true)
      expect(in1.ok).toBe(false)
      expect(pr1.ok).toBe(false)
      if (Result.isFailure(ref1) && !in1.ok && !pr1.ok) {
        expect(normalizeWhy(in1.why)).toEqual(normalizeWhy(ref1.failure.why))
        expect(normalizeWhy(pr1.why)).toEqual(normalizeWhy(ref1.failure.why))
      }

      // 2. empty table, key=new Map() -> unsupported
      const sEmpty = { lines: Keyed.make(KeyAB, []) }
      const iMapKey = { key: new Map(), idx: 0 }
      const ref2 = Transition.step(Move, sEmpty, iMapKey)
      const in2 = compiled(sEmpty, iMapKey)
      const pr2 = lowered(sEmpty, iMapKey)
      expect(Result.isFailure(ref2)).toBe(true)
      expect(in2.ok).toBe(false)
      expect(pr2.ok).toBe(false)
      if (Result.isFailure(ref2) && !in2.ok && !pr2.ok) {
        expect(normalizeWhy(in2.why)).toEqual(normalizeWhy(ref2.failure.why))
        expect(normalizeWhy(pr2.why)).toEqual(normalizeWhy(ref2.failure.why))
      }

      // 3. empty table, cyclic key -> unsupported (tested via Compile.expr since Input copy blocks cycles)
      const moveExpr = Expr.fromNode<
        {
          readonly state: typeof State.Type
          readonly input: { readonly key: unknown; readonly idx: unknown }
        },
        unknown
      >(Move.writes[0]!.value.node)
      const cExpr = Compile.expr(moveExpr)
      const { fn: pExpr } = await printed(cExpr)
      const cyclic: Record<string, unknown> = {}
      cyclic['self'] = cyclic
      const env = { state: sEmpty, input: { key: cyclic, idx: 0 } }
      const ref3 = evalNode(moveExpr.node, env)
      const in3 = cExpr(env)
      const pr3 = pExpr(env)
      expect(Node.isRefusal(ref3)).toBe(true)
      expect(in3.ok).toBe(false)
      expect(pr3.ok).toBe(false)
      if (Node.isRefusal(ref3) && !in3.ok && !pr3.ok) {
        expect(in3.refusal.reason).toBe(ref3.reason)
        expect(pr3.refusal.reason).toBe(ref3.reason)
      }
    })
  })

  describe('H8: arr.append checks list === null before running row/field hold', () => {
    const Sub = Schema.Struct({ k: Schema.String })
    const Row = Schema.Struct({ id: Schema.String, sub: Arr.keyed(Sub, s => s.k) })
    const State = Schema.Struct({ lines: Schema.NullOr(Schema.Array(Row)) })

    it('returns null on both single-arg and multi-arg arr.append(null, duplicate-key row)', async () => {
      const badSub = [{ k: 'dup' }, { k: 'dup' }]
      // Single-arg arr.append
      const Single = Transition.make({
        state: State,
        input: Schema.Struct({ row: Schema.Unknown }),
        apply: ({ state, input }) => [
          Transition.set(
            state.lines,
            Expr.fromNode(
              Node.Call({
                op: Arr.appendOp,
                args: [state.lines.node, input.row.node],
              }),
            ) as never,
          ),
        ],
      })
      // Multi-arg arr.append (via Transition.append)
      const Multi = Transition.make({
        state: State,
        input: Schema.Struct({ sub: Schema.Unknown }),
        apply: ({ state, input }) => [
          Transition.append(state.lines as never, { id: 'a', sub: input.sub as never }),
        ],
      })

      const cSingle = Compile.transition(Single)
      const { fn: pSingle } = await printed(cSingle)
      const cMulti = Compile.transition(Multi)
      const { fn: pMulti } = await printed(cMulti)

      const sNull = { lines: null }
      const refS = Result.getOrThrow(
        Transition.step(Single, sNull, { row: { id: 'a', sub: badSub } }),
      )
      const inS = cSingle(sNull, { row: { id: 'a', sub: badSub } })
      const prS = pSingle(sNull, { row: { id: 'a', sub: badSub } })
      expect(inS.ok && inS.state).toEqual(refS.state)
      expect(prS.ok && prS.state).toEqual(refS.state)

      const refM = Result.getOrThrow(Transition.step(Multi, sNull, { sub: badSub }))
      const inM = cMulti(sNull, { sub: badSub })
      const prM = pMulti(sNull, { sub: badSub })
      expect(inM.ok && inM.state).toEqual(refM.state)
      expect(prM.ok && prM.state).toEqual(refM.state)
    })
  })

  describe('H9: shown catches TypeError on null-prototype BigInt object in Match unmatched', () => {
    it('returns Refused(Evaluation(unmatched)) instead of throwing TypeError', async () => {
      const State = Schema.Struct({ out: Schema.String })
      const Unmatched = Transition.make({
        state: State,
        input: Schema.Struct({ x: Schema.Unknown }),
        apply: ({ state, input }) => [
          Transition.set(state.out, Expr.match(input.x as never, { a: 'A' })),
        ],
      })
      const compiled = Compile.transition(Unmatched)
      const { fn: lowered } = await printed(compiled)

      const unprintable = Object.assign(Object.create(null) as Record<string, unknown>, { n: 1n })
      const ref = Transition.step(Unmatched, { out: '' }, { x: unprintable })
      const inProc = compiled({ out: '' }, { x: unprintable })
      const pr = lowered({ out: '' }, { x: unprintable })

      expect(Result.isFailure(ref)).toBe(true)
      expect(inProc.ok).toBe(false)
      expect(pr.ok).toBe(false)
      if (Result.isFailure(ref) && !inProc.ok && !pr.ok) {
        expect(normalizeWhy(inProc.why)).toEqual(normalizeWhy(ref.failure.why))
        expect(normalizeWhy(pr.why)).toEqual(normalizeWhy(ref.failure.why))
      }
    })
  })

  describe('H10: Lit -0/undefined normalization and loweredOps undefined checks', () => {
    const identityFront = Pipeline.start(
      Pass.sync<Node.Node, Node.Node>({
        id: 'test.identityFront',
        version: 1,
        kind: 'rewrite',
        run: node => Result.succeed(node),
      }),
    )

    it('normalizes Node.Lit(-0) and Node.Lit(undefined) even with custom identity front', async () => {
      const State = Schema.Struct({ n: Schema.Number, opt: Schema.Option(Schema.Int) })
      const NegZero = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(state.n, Expr.fromNode(Node.Lit({ value: -0 })) as never),
        ],
        emits: () => [
          Transition.emit('Zero', { z: Expr.fromNode(Node.Lit({ value: -0 })) as never }),
        ],
      })
      const cNeg = Compile.transition(NegZero, { front: identityFront })
      const { fn: pNeg } = await printed(cNeg)
      const s0 = { n: 0, opt: { _tag: 'None' as const } }
      const rIn = cNeg(s0, {})
      const rPr = pNeg(s0, {})
      expect(rIn.ok && rIn.writes).toEqual([])
      expect(rPr.ok && rPr.writes).toEqual([])
      expect(rIn.ok && Object.is(rIn.state.n, 0)).toBe(true)
      expect(rPr.ok && Object.is(rPr.state.n, 0)).toBe(true)
      expect(rIn.ok && Object.is((rIn.emitted[0] as { z: number }).z, 0)).toBe(true)
      expect(rPr.ok && Object.is((rPr.emitted[0] as { z: number }).z, 0)).toBe(true)

      const undefNode = Node.Lit({ value: undefined })
      const eqExpr = Expr.fromNode<unknown, boolean>(
        Node.Call({ op: Eq.isOp, args: [undefNode, Node.Lit({ value: null })] }),
      )
      const addExpr = Expr.fromNode<unknown, number | null>(
        Node.Call({ op: Num.addOp, args: [undefNode, Node.Lit({ value: 1 })] }),
      )
      const cEq = Compile.expr(eqExpr, { front: identityFront })
      const { fn: pEq } = await printed(cEq)
      expect(cEq({})).toEqual({ ok: true, value: true })
      expect(pEq({})).toEqual({ ok: true, value: true })

      const cAdd = Compile.expr(addExpr, { front: identityFront })
      const { fn: pAdd } = await printed(cAdd)
      expect(cAdd({})).toEqual({ ok: true, value: null })
      expect(pAdd({})).toEqual({ ok: true, value: null })

      const WriteUndef = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.opt, Expr.fromNode(undefNode) as never)],
      })
      const cUndef = Compile.transition(WriteUndef, { front: identityFront })
      const { fn: pUndef } = await printed(cUndef)
      const sWithSome = { n: 0, opt: { _tag: 'Some' as const, value: 3 } }
      const uIn = cUndef(sWithSome, {})
      const uPr = pUndef(sWithSome, {})
      expect(uIn.ok && uIn.state.opt).toEqual({ _tag: 'None' })
      expect(uPr.ok && uPr.state.opt).toEqual({ _tag: 'None' })
    })

    it('refuses direct undefined operands in Lowered.add and Lowered.len as ill-typed', () => {
      let addErr: unknown
      try {
        Lowered.add(undefined, 1)
      } catch (e) {
        addErr = e
      }
      expect(addErr).toBeInstanceOf(Lowered.Refusal)
      expect((addErr as Lowered.Refusal).reason).toBe('ill-typed')
      expect((addErr as Lowered.Refusal).detail).toMatch(/expected a number, got undefined/)

      let lenErr: unknown
      try {
        Lowered.len(undefined)
      } catch (e) {
        lenErr = e
      }
      expect(lenErr).toBeInstanceOf(Lowered.Refusal)
      expect((lenErr as Lowered.Refusal).reason).toBe('ill-typed')
      expect((lenErr as Lowered.Refusal).detail).toMatch(/expected a string, got undefined/)
    })
  })

  describe('H11: lowerPath handles HeldRead storage by unwrapping Effect Option', () => {
    it('unwraps Effect Option without touching plain records or sibling getters', async () => {
      const pathA = Expr.fromNode<unknown, unknown>(
        Node.Path({ segments: ['a'], ast: Option.some(Schema.Unknown.ast) }),
      )
      const cA = Compile.expr(pathA)
      const { fn: pA } = await printed(cA)

      const envSome = { a: Option.some(5) }
      expect(cA(envSome)).toEqual({ ok: true, value: evalNode(pathA.node, envSome) })
      expect(pA(envSome)).toEqual({ ok: true, value: 5 })

      const envNone = { a: Option.none() }
      expect(cA(envNone)).toEqual({ ok: true, value: evalNode(pathA.node, envNone) })
      expect(pA(envNone)).toEqual({ ok: true, value: null })

      // Plain record with _tag: 'Some' is NOT unwrapped under storage form
      const envPlain = { a: { _tag: 'Some', value: 5 } }
      expect(cA(envPlain)).toEqual({ ok: true, value: evalNode(pathA.node, envPlain) })
      expect(pA(envPlain)).toEqual({ ok: true, value: { _tag: 'Some', value: 5 } })

      // Sibling getter on root plain record is NOT invoked when reading pathA
      const envGetter = {
        a: Option.some(7),
        get bad() {
          throw new Error('sibling-getter-ran')
        },
      }
      expect(cA(envGetter)).toEqual({ ok: true, value: 7 })
      expect(pA(envGetter)).toEqual({ ok: true, value: 7 })
    })
  })

  describe('M1: throwing getOwnPropertyDescriptor proxy parity on empty plain object', () => {
    it('refuses State, Input, and Supplied identically to Transition.step (not Unreadable)', async () => {
      const State = Schema.Struct({ n: Schema.Int })
      const Step = Transition.make({
        state: State,
        input: Schema.Struct({ x: Schema.Int }),
        supplied: { s: Schema.Int },
        apply: ({ state, input, supplied }) => [
          Transition.set(state.n, Num.add(Num.add(state.n, input.x), supplied.s)),
        ],
      })
      const compiled = Compile.transition(Step)
      const { fn: lowered } = await printed(compiled)

      const throwingProxy = new Proxy(
        {},
        {
          getOwnPropertyDescriptor() {
            throw new Error('trap-boom')
          },
        },
      )

      const cases = [
        ['state', { n: throwingProxy }, { x: 1 }, { s: 1 }],
        ['input', { n: 1 }, throwingProxy, { s: 1 }],
        ['supplied', { n: 1 }, { x: 1 }, throwingProxy],
      ] as const

      for (const [label, st, inp, sup] of cases) {
        const ref = Transition.step(Step, st as never, inp as never, sup as never)
        const inProc = compiled(st as never, inp as never, sup as never)
        const pr = lowered(st as never, inp as never, sup as never)
        expect(Result.isFailure(ref), label).toBe(true)
        expect(inProc.ok, label).toBe(false)
        expect(pr.ok, label).toBe(false)
        if (Result.isFailure(ref) && !inProc.ok && !pr.ok) {
          expect(normalizeWhy(inProc.why), label).toEqual(normalizeWhy(ref.failure.why))
          expect(normalizeWhy(pr.why), label).toEqual(normalizeWhy(ref.failure.why))
        }
      }
    })
  })

  describe('M2: whole-state Absent write refuses as Unwritable', () => {
    it('matches Transition.step Unwritable(target=[]) in-process and printed', async () => {
      const State = Schema.Struct({ n: Schema.Int })
      const DeleteWhole = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(state, Expr.fromNode(Node.Lit({ value: Absent })) as never),
        ],
      })
      const compiled = Compile.transition(DeleteWhole)
      const { fn: lowered } = await printed(compiled)
      const ref = Transition.step(DeleteWhole, { n: 1 }, {})
      const inProc = compiled({ n: 1 }, {})
      const pr = lowered({ n: 1 }, {})

      expect(Result.isFailure(ref)).toBe(true)
      expect(inProc.ok).toBe(false)
      expect(pr.ok).toBe(false)
      if (Result.isFailure(ref) && !inProc.ok && !pr.ok) {
        expect(normalizeWhy(inProc.why)).toEqual(normalizeWhy(ref.failure.why))
        expect(normalizeWhy(pr.why)).toEqual(normalizeWhy(ref.failure.why))
      }
    })
  })

  describe('M3: sparse arrays and non-JSON literal errors in loadableWrite & Compile.source', () => {
    it('prints sparse arrays preserving length and hole positions', async () => {
      expect(literal(new Array(1))).toBe('[,]')
      expect(literal(new Array(2))).toBe('[,,]')
      expect(literal([1, ,])).toBe('[1,,]')
      expect(literal([, 1])).toBe('[,1]')
      expect(literal([1, , 2])).toBe('[1,,2]')

      const sparseExpr = Expr.fromNode<unknown, ReadonlyArray<unknown>>(
        Node.Lit({ value: new Array(2) }),
      )
      const compiled = Compile.expr(sparseExpr)
      const { fn: lowered } = await printed(compiled)
      const inRes = compiled({})
      const prRes = lowered({})
      expect(inRes.ok && inRes.value?.length).toBe(2)
      expect(prRes.ok && prRes.value?.length).toBe(2)
      expect(prRes.ok && Object.hasOwn(prRes.value!, 0)).toBe(false)
      expect(prRes.ok && Object.hasOwn(prRes.value!, 1)).toBe(false)
    })

    it('throws LowerUnsupportedError from Compile.source on non-JSON literal objects', () => {
      for (const bad of [new Date(0), new Map(), Symbol('x')]) {
        const expr = Expr.fromNode<unknown, unknown>(Node.Lit({ value: bad }))
        const compiled = Compile.expr(expr)
        expect(() => Compile.source(compiled)).toThrow(LowerUnsupportedError)
      }
    })
  })

  describe('M4: Rec.make with optionalKey (omitNull: true)', () => {
    it('lowers and matches Transition.step & evalNode in-process and printed', async () => {
      const Sub = Schema.Struct({ inner: Schema.Option(Schema.Int) })
      const Box = Schema.Struct({
        a: Schema.Int,
        opt: Schema.optionalKey(Schema.Int),
        optOpt: Schema.optionalKey(Schema.Option(Schema.Int)),
        optSub: Schema.optionalKey(Sub),
      })
      const State = Schema.Struct({ box: Box })
      const MakeBox = Transition.make({
        state: State,
        input: Schema.Struct({
          a: Schema.Int,
          opt: Schema.NullOr(Schema.Int),
          optOpt: Schema.NullOr(Schema.Int),
          optSub: Schema.NullOr(Schema.Struct({ inner: Schema.NullOr(Schema.Int) })),
        }),
        apply: ({ state, input }) => [
          Transition.set(
            state.box,
            Rec.make(Box, {
              a: input.a,
              opt: input.opt,
              optOpt: input.optOpt,
              optSub: input.optSub as never,
            }),
          ),
        ],
      })

      const compiled = Compile.transition(MakeBox)
      const { fn: lowered } = await printed(compiled)
      const s0 = { box: { a: 0 } }

      for (const inp of [
        { a: 1, opt: null, optOpt: null, optSub: null },
        { a: 2, opt: 10, optOpt: 20, optSub: { inner: 30 } },
        { a: 3, opt: null, optOpt: 5, optSub: { inner: null } },
      ]) {
        const ref = Result.getOrThrow(Transition.step(MakeBox, s0, inp))
        const inProc = compiled(s0, inp)
        const pr = lowered(s0, inp)
        expect(inProc.ok).toBe(true)
        expect(pr.ok).toBe(true)
        if (inProc.ok && pr.ok) {
          expect(plain(inProc.state)).toEqual(plain(ref.state))
          expect(plain(pr.state)).toEqual(plain(ref.state))
          expect(Object.keys(inProc.state.box).sort()).toEqual(Object.keys(ref.state.box).sort())
          expect(Object.keys(pr.state.box).sort()).toEqual(Object.keys(ref.state.box).sort())
        }
      }
    })
  })

  describe('M5: putOwned unwraps Option ancestors & heldTag traverses KeyedTable', () => {
    it('putOwned unwraps plain Option and Effect Option ancestors while keeping Option form', () => {
      const plainState = { wrap: { _tag: 'Some', value: { n: 1 } } }
      const plainNext = putOwned(['wrap', 'n'], plainState, 2)
      expect(plainNext).toEqual({ wrap: { _tag: 'Some', value: { n: 2 } } })

      const noneState = { wrap: { _tag: 'None' } }
      expect(putOwned(['wrap', 'n'], noneState, 2)).toBe(noneState)

      // Effect Option rebuilt by copyChecked (so copiedOption recognizes it via `ours`)
      const WrapSchema = Schema.Struct({
        wrap: Schema.Option(Schema.Struct({ n: Schema.Int })),
      })
      const check = Option.getOrThrow(portableCheck(checkOf(WrapSchema)))
      const hostCopy = copyChecked(
        check,
        { wrap: Option.some({ n: 1 }) },
        undefined,
        copying(),
        copyGuide(effectOptions),
      ) as { readonly wrap: unknown }
      const hostNext = putOwned(['wrap', 'n'], hostCopy, 2) as { readonly wrap: unknown }
      expect(Option.isOption(hostNext.wrap)).toBe(true)
      expect(Option.getOrNull(hostNext.wrap as never)).toEqual({ n: 2 })
    })

    it('heldTag in keepsTag and variant traverses KeyedTable rows by index segment', () => {
      const rows = Lowered.keyed('id', [
        { id: 'r1', _tag: 'Open', v: 1 },
        { id: 'r2', _tag: 'Closed', reason: 'done' },
      ])
      const state = { items: rows }

      // Changing tag of row 0 from 'Open' to 'Closed' must throw Blocked
      let tagErr: unknown
      try {
        keepsTag(state, ['items', '0', '_tag'], 'Closed', ['items', '0'], '_tag')
      } catch (e) {
        tagErr = e
      }
      expect(tagErr).toBeInstanceOf(Lowered.Blocked)
      expect((tagErr as Lowered.Blocked).detail).toMatch(/changes the variant/)
      // Keeping same tag does not throw
      expect(() =>
        keepsTag(state, ['items', '0', '_tag'], 'Open', ['items', '0'], '_tag'),
      ).not.toThrow()

      // Writing a field only allowed on 'Open' to row 1 ('Closed') must throw Blocked
      let varErr: unknown
      try {
        variant(state, ['items', '1', 'v'], ['items', '1'], '_tag', ['Open'])
      } catch (e) {
        varErr = e
      }
      expect(varErr).toBeInstanceOf(Lowered.Blocked)
      expect((varErr as Lowered.Blocked).detail).toMatch(/holds the variant "Closed"/)
      // Allowed variant passes
      expect(() =>
        variant(state, ['items', '0', 'v'], ['items', '0'], '_tag', ['Open']),
      ).not.toThrow()
    })
  })
})
