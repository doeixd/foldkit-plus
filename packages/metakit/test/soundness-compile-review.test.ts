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
import * as J from '../src/compileJs.js'
import { jsTarget, jsTransitionPipeline, printModulePass } from '../src/compileJsPipeline.js'
import { effectOptions } from '../src/effectOptions.js'
import { Arr, Eq, Expr, Num, Path, Rec, Str, Transition } from '../src/index.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import { ordOf, tableReader } from '../src/keyedTable.js'
import { literal, UnprintableLiteralError } from '../src/loadableWrite.js'
import * as Lowered from '../src/lowered.js'
import { copyChecked, copyGuide } from '../src/loweredCopy.js'
import { hostHold } from '../src/loweredHold.js'
import { plainLiteral } from '../src/compileHeld.js'
import * as Observed from '../src/loweredObserved.js'
import { ownedAt, putOwned } from '../src/loweredPlaces.js'
import { keepsTag, variant } from '../src/loweredStep.js'
import { readerOf } from '../src/loweredTable.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Node from '../src/node.js'
import { evalNode } from '../src/ops/eval.js'
import { LowerUnsupportedError } from '../src/passes/error.js'
import * as Front from '../src/passes/front.js'
import * as Normalize from '../src/passes/normalize.js'
import * as Pass from '../src/passes/pass.js'
import * as Pipeline from '../src/passes/pipeline.js'
import { copying } from '../src/stateCopy.js'
import { portableCheck } from '../src/valueCheck.js'

/** What making a term of plain data that cannot be read once throws. */
const NOT_COPIED = 'must be data that can be read once and copied'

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

  describe('H3: rows.patch holds a field by patchPlanOf (matching ops/folds.ts)', () => {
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

    it('returns null on both single-arg and multi-arg arr.append(null, row with a forbidden null)', async () => {
      const badSub = null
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

      // Term holds may now return plain rows. Count actual row holds even when
      // running one unnecessarily would leave the null answer unchanged.
      const program = Result.getOrThrow(Pipeline.runSync(jsTransitionPipeline, Single))
      let held = 0
      const countHold = (...args: Parameters<typeof Lowered.holdKeyed>) => {
        if (args[5] === 'term') held++
        return Lowered.holdKeyed(...args)
      }
      const run = J.executeModule(
        program,
        { ...Lowered, holdKeyed: countHold, holdFieldKeyed: countHold },
        {},
      )
      if (typeof run !== 'function') throw new Error('expected a compiled transition')
      const input = { row: { id: 'a', sub: [{ k: 'b' }] } }
      expect(run({ lines: null }, input)).toMatchObject({ ok: true, state: { lines: null } })
      expect(held).toBe(0)
      expect(run({ lines: [] }, input)).toMatchObject({ ok: true })
      expect(held).toBe(1)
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

    it('ends a front of its own with Normalize for a migration, and after a rewrite that folds to -0', () => {
      const N = Schema.Struct({ n: Schema.Number })
      const toZero = Migration.make({
        from: N,
        to: N,
        transform: () =>
          Rec.make(N, { n: Expr.fromNode<unknown, number>(Node.Lit({ value: -0 })) }),
      })
      expect(Compile.migration(toZero, { front: identityFront })({ n: 1 })).toStrictEqual({
        ok: true,
        value: { n: 0 },
      })

      const folding = Front.standard.pipe(
        Pipeline.after(
          Normalize.pass,
          Pass.rewrite({
            id: 'test.foldToNegativeZero',
            version: 1,
            rewrite: Front.bottomUp(node =>
              Node.$is('Call')(node) ? Node.Lit({ value: -0 }) : node,
            ),
          }),
        ),
      )
      const product = Expr.fromNode<unknown, number>(
        Node.Call({ op: Num.mulOp, args: [Node.Lit({ value: 0 }), Node.Lit({ value: -1 })] }),
      )
      expect(Compile.expr(product, { front: folding })({})).toStrictEqual({ ok: true, value: 0 })
    })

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
      expect(uIn.ok).toBe(true)
      if (uIn.ok) {
        expect(Option.isOption(uIn.state.opt)).toBe(true)
        expect(Option.isNone(uIn.state.opt as never)).toBe(true)
      }
      expect(uPr.ok && uPr.state.opt).toEqual({ _tag: 'None' })
      if (uPr.ok) expect(Option.isOption(uPr.state.opt)).toBe(false)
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
    it('prints sparse arrays preserving length and hole positions', () => {
      expect(literal(new Array(1))).toBe('[,]')
      expect(literal(new Array(2))).toBe('[,,]')
      expect(literal([1, ,])).toBe('[1,,]')
      expect(literal([, 1])).toBe('[,1]')
      expect(literal([1, , 2])).toBe('[1,,2]')

      // No term holds one: a hole is no value a reader could give.
      expect(() => Expr.fromNode(Node.Lit({ value: new Array(2) }))).toThrow(NOT_COPIED)
    })

    it('throws LowerUnsupportedError at lowering ingress and printModulePass on non-JSON literals', () => {
      for (const bad of [new Date(0), new Map(), Symbol('x')]) {
        const expr = Expr.fromNode<unknown, unknown>(Node.Lit({ value: bad }))
        expect(() => Compile.expr(expr)).toThrow(LowerUnsupportedError)
        const mod: J.Module = {
          runtime: '@doeixd/metakit/lowered',
          imports: [],
          constants: [['k0', J.value(bad)]],
          exported: J.arrow([], [J.returns(J.name('k0'))]),
        }
        const printedRes = printModulePass.run(mod)
        expect(Result.isFailure(printedRes)).toBe(true)
        if (Result.isFailure(printedRes)) {
          expect(printedRes.failure).toBeInstanceOf(LowerUnsupportedError)
        }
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

  describe('F1: evaluation precedes holding in rows.patch, rec.make, and arr.append', () => {
    const Sub = Schema.Struct({ k: Schema.String })
    const SubKeyed = Arr.keyed(Sub, s => s.k)
    const Row = Schema.Struct({ id: Schema.String, keyed: SubKeyed, n: Schema.Number })
    const dupSub = [{ k: 'dup' }, { k: 'dup' }]

    it('rows.patch reports later expression refusal (non-finite) before earlier field hold (duplicate-key)', async () => {
      const State = Schema.Struct({ lines: Schema.Array(Row) })
      const PatchBoth = Transition.make({
        state: State,
        input: Schema.Struct({ sub: Schema.Unknown, delta: Schema.Number }),
        apply: ({ state, input }) => [
          Transition.patchWhere(
            state.lines,
            row => Eq.is(row.id, 'a'),
            row => ({
              keyed: input.sub as never,
              n: Num.add(row.n, input.delta),
            }),
          ),
        ],
      })
      const compiled = Compile.transition(PatchBoth)
      const { fn: lowered } = await printed(compiled)
      const sHost = { lines: [{ id: 'a', keyed: Keyed.make(SubKeyed, []), n: 1 }] }
      const sPage = { lines: [{ id: 'a', keyed: Lowered.keyed('k', []), n: 1 }] }

      // Expression refusal on field 2 (`non-finite`) MUST beat hold refusal on field 1 (`duplicate-key`).
      const inpInf = { sub: dupSub, delta: Infinity }
      const refInf = Transition.step(PatchBoth, sHost, inpInf)
      const inInf = compiled(sHost as never, inpInf)
      const prInf = lowered(sPage as never, inpInf)
      expect(Result.isFailure(refInf)).toBe(true)
      expect(inInf.ok).toBe(false)
      expect(prInf.ok).toBe(false)
      if (Result.isFailure(refInf) && !inInf.ok && !prInf.ok) {
        expect(normalizeWhy(refInf.failure.why)).toEqual({
          _tag: 'Evaluation',
          reason: 'non-finite',
          at: 'num.add',
          detail: 'an operand is Infinity',
        })
        expect(normalizeWhy(inInf.why)).toEqual(normalizeWhy(refInf.failure.why))
        expect(normalizeWhy(prInf.why)).toEqual(normalizeWhy(refInf.failure.why))
      }

      // When field 2 succeeds, field 1's hold refusal (`duplicate-key`) is reported by all three.
      const inpOk = { sub: dupSub, delta: 1 }
      const refDup = Transition.step(PatchBoth, sHost, inpOk)
      const inDup = compiled(sHost as never, inpOk)
      const prDup = lowered(sPage as never, inpOk)
      expect(Result.isFailure(refDup)).toBe(true)
      expect(inDup.ok).toBe(false)
      expect(prDup.ok).toBe(false)
      if (Result.isFailure(refDup) && !inDup.ok && !prDup.ok) {
        expect(normalizeWhy(inDup.why)).toEqual(normalizeWhy(refDup.failure.why))
        expect(normalizeWhy(prDup.why)).toEqual(normalizeWhy(refDup.failure.why))
      }
    })

    it('rec.make and multi-arg arr.append evaluate all field expressions before running field holds', async () => {
      const Box = Schema.Struct({ keyed: SubKeyed, n: Schema.Number })
      const State = Schema.Struct({
        box: Box,
        lines: Schema.NullOr(Schema.Array(Row)),
      })
      const MakeBox = Transition.make({
        state: State,
        input: Schema.Struct({ sub: Schema.Unknown, delta: Schema.Number }),
        apply: ({ state, input }) => [
          Transition.set(
            state.box,
            Rec.make(Box, { keyed: input.sub as never, n: Num.add(1, input.delta) }),
          ),
        ],
      })
      const AppendRow = Transition.make({
        state: State,
        input: Schema.Struct({ sub: Schema.Unknown, delta: Schema.Number }),
        apply: ({ state, input }) => [
          Transition.append(state.lines as never, {
            id: 'b',
            keyed: input.sub as never,
            n: Num.add(1, input.delta),
          }),
        ],
      })

      const cBox = Compile.transition(MakeBox)
      const { fn: pBox } = await printed(cBox)
      const cApp = Compile.transition(AppendRow)
      const { fn: pApp } = await printed(cApp)
      const appendExpr = Expr.fromNode<
        { readonly state: typeof State.Type; readonly input: { readonly sub: unknown } },
        unknown
      >(AppendRow.writes[0]!.value.node)
      const cAppExpr = Compile.expr(appendExpr)
      const { fn: pAppExpr } = await printed(cAppExpr)

      const sHost = { box: { keyed: Keyed.make(SubKeyed, []), n: 0 }, lines: [] }
      const sPage = { box: { keyed: Lowered.keyed('k', []), n: 0 }, lines: [] }
      const inpInf = { sub: dupSub, delta: Infinity }

      for (const [label, def, comp, pr] of [
        ['rec.make', MakeBox, cBox, pBox],
        ['arr.append', AppendRow, cApp, pApp],
      ] as const) {
        const ref = Transition.step(def, sHost, inpInf)
        const inProc = comp(sHost as never, inpInf)
        const prRes = pr(sPage as never, inpInf)
        expect(Result.isFailure(ref), label).toBe(true)
        expect(inProc.ok, label).toBe(false)
        expect(prRes.ok, label).toBe(false)
        if (Result.isFailure(ref) && !inProc.ok && !prRes.ok) {
          expect(normalizeWhy(inProc.why), label).toEqual(normalizeWhy(ref.failure.why))
          expect(normalizeWhy(prRes.why), label).toEqual(normalizeWhy(ref.failure.why))
          expect((normalizeWhy(inProc.why) as { reason: string }).reason, label).toBe('non-finite')
        }
      }
    })
  })

  describe('F2: explicit host Effect Option vs printed plain Option policy on fresh writes', () => {
    const Nested = Schema.Struct({ label: Schema.Option(Schema.String) })
    const KeyRow = Schema.Struct({
      a: Schema.Int,
      b: Schema.Int,
      note: Schema.Option(Schema.String),
    })
    const KeyAB = Arr.keyed(
      KeyRow,
      Key.by(r => [r.a, r.b]),
    )
    const PatchRow = Schema.Struct({
      id: Schema.String,
      tag: Schema.optionalKey(Schema.Option(Schema.String)),
    })
    const State = Schema.Struct({
      optKey: Schema.optionalKey(Schema.Option(Schema.Int)),
      nested: Schema.optionalKey(Nested),
      rows: Schema.Array(Schema.Struct({ id: Schema.String, note: Schema.Option(Schema.String) })),
      keyed: KeyAB,
      patchRows: Arr.keyed(PatchRow, r => r.id),
    })

    it('constructs authentic Effect Options in host mode and plain Options in printed mode across absent fields, nested records, inserts, replacements, and patches', async () => {
      const WriteAbsent = Transition.make({
        state: State,
        input: Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
        apply: ({ state, input }) => [Transition.set(state.optKey, input.v)],
      })
      const WriteNested = Transition.make({
        state: State,
        input: Schema.Struct({ label: Schema.NullOr(Schema.String) }),
        apply: ({ state, input }) => [
          Transition.set(state.nested, Rec.make(Nested, { label: input.label })),
        ],
      })
      const InsertRow = Transition.make({
        state: State,
        input: Schema.Struct({ note: Schema.NullOr(Schema.String) }),
        apply: ({ state, input }) => [
          Transition.append(state.rows, { id: 'r1', note: input.note }),
        ],
      })
      const ReplaceKeyed = Transition.make({
        state: State,
        input: Schema.Struct({ row: Schema.Unknown }),
        apply: ({ state, input }) => [Transition.setAt(state.keyed, 0, input.row as never)],
      })
      const PatchAbsent = Transition.make({
        state: State,
        input: Schema.Struct({ tag: Schema.NullOr(Schema.String) }),
        apply: ({ state, input }) => [
          Transition.patch(state.patchRows, 'p1', () => ({ tag: input.tag })),
        ],
      })

      const M = Machine.make({
        state: State,
        transitions: {
          WriteAbsent,
          WriteNested,
          InsertRow,
          ReplaceKeyed,
          PatchAbsent,
        },
      })

      const cMachine = Compile.machine(M)
      const { fn: pMachine } = await printed(cMachine)

      const sHost: typeof State.Type = {
        rows: [],
        keyed: Keyed.make(KeyAB, [{ a: 1, b: 2, note: Option.none() }]),
        patchRows: Keyed.make(
          Arr.keyed(PatchRow, r => r.id),
          [{ id: 'p1' }],
        ),
      }
      const sPage = {
        rows: [],
        keyed: Keyed.make(KeyAB, [{ a: 1, b: 2, note: { _tag: 'None' } as never }]),
        patchRows: Lowered.keyed('id', [{ id: 'p1' }]),
      }

      // 1. Fresh write of scalar 5 to absent optionalKey(Option(Int))
      const msg1 = { _tag: 'WriteAbsent' as const, input: { v: 5 } }
      const ref1 = Result.getOrThrow(Machine.dispatch(M, sHost, msg1))
      const in1 = cMachine(sHost as never, msg1)
      const pr1 = pMachine(sPage as never, msg1)
      expect(in1.ok && pr1.ok).toBe(true)
      if (in1.ok && pr1.ok) {
        expect(Option.isOption(in1.state.optKey)).toBe(true)
        expect(Option.getOrNull(in1.state.optKey as never)).toBe(5)
        expect(Option.isOption(pr1.state.optKey)).toBe(false)
        expect(pr1.state.optKey).toEqual({ _tag: 'Some', value: 5 })
        expect(plain(in1.state)).toEqual(plain(ref1.state))
        expect(plain(pr1.state)).toEqual(plain(ref1.state))
      }

      // 2. Fresh nested record via Rec.make (both Some and None)
      for (const label of ['fresh', null] as const) {
        const msg2 = { _tag: 'WriteNested' as const, input: { label } }
        const ref2 = Result.getOrThrow(Machine.dispatch(M, sHost, msg2))
        const in2 = cMachine(sHost as never, msg2)
        const pr2 = pMachine(sPage as never, msg2)
        expect(in2.ok && pr2.ok).toBe(true)
        if (in2.ok && pr2.ok) {
          expect(Option.isOption(in2.state.nested?.label)).toBe(true)
          expect(Option.getOrNull(in2.state.nested?.label as never)).toBe(label)
          expect(Option.isOption(pr2.state.nested?.label)).toBe(false)
          expect(pr2.state.nested?.label).toEqual(
            label === null ? { _tag: 'None' } : { _tag: 'Some', value: label },
          )
          expect(plain(in2.state)).toEqual(plain(ref2.state))
          expect(plain(pr2.state)).toEqual(plain(ref2.state))
        }
      }

      // 3. Fresh inserted row via Transition.append
      const msg3 = { _tag: 'InsertRow' as const, input: { note: 'inserted' } }
      const ref3 = Result.getOrThrow(Machine.dispatch(M, sHost, msg3))
      const in3 = cMachine(sHost as never, msg3)
      const pr3 = pMachine(sPage as never, msg3)
      expect(in3.ok && pr3.ok).toBe(true)
      if (in3.ok && pr3.ok) {
        expect(Option.isOption(in3.state.rows[0]!.note)).toBe(true)
        expect(Option.getOrNull(in3.state.rows[0]!.note as never)).toBe('inserted')
        expect(Option.isOption(pr3.state.rows[0]!.note)).toBe(false)
        expect(pr3.state.rows[0]!.note).toEqual({ _tag: 'Some', value: 'inserted' })
        expect(plain(in3.state)).toEqual(plain(ref3.state))
        expect(plain(pr3.state)).toEqual(plain(ref3.state))
      }

      // 4. Fresh replacement row via Transition.setAt on Key.by
      const msg4 = {
        _tag: 'ReplaceKeyed' as const,
        input: { row: { a: 1, b: 2, note: 'replaced' } },
      }
      const ref4 = Result.getOrThrow(Machine.dispatch(M, sHost, msg4))
      const in4 = cMachine(sHost as never, msg4)
      const pr4 = pMachine(sPage as never, msg4)
      expect(in4.ok && pr4.ok).toBe(true)
      if (in4.ok && pr4.ok) {
        expect(Option.isOption(in4.state.keyed.toArray()[0]!.note)).toBe(true)
        expect(Option.getOrNull(in4.state.keyed.toArray()[0]!.note as never)).toBe('replaced')
        expect(Option.isOption(pr4.state.keyed.toArray()[0]!.note)).toBe(false)
        expect(pr4.state.keyed.toArray()[0]!.note).toEqual({ _tag: 'Some', value: 'replaced' })
        expect(plain(in4.state)).toEqual(plain(ref4.state))
        expect(plain(pr4.state)).toEqual(plain(ref4.state))
      }

      // 5. Fresh patch on absent optionalKey(Option) inside keyed row
      const msg5 = { _tag: 'PatchAbsent' as const, input: { tag: 'patched' } }
      const ref5 = Result.getOrThrow(Machine.dispatch(M, sHost, msg5))
      const in5 = cMachine(sHost as never, msg5)
      const pr5 = pMachine(sPage as never, msg5)
      expect(in5.ok && pr5.ok).toBe(true)
      if (in5.ok && pr5.ok) {
        expect(Option.isOption(in5.state.patchRows.toArray()[0]!.tag)).toBe(true)
        expect(Option.getOrNull(in5.state.patchRows.toArray()[0]!.tag as never)).toBe('patched')
        expect(Option.isOption(pr5.state.patchRows.toArray()[0]!.tag)).toBe(false)
        expect(pr5.state.patchRows.toArray()[0]!.tag).toEqual({ _tag: 'Some', value: 'patched' })
        expect(plain(in5.state)).toEqual(plain(ref5.state))
        expect(plain(pr5.state)).toEqual(plain(ref5.state))
      }

      // 6. Fresh Compile.expr Rec.make and Arr.append (direct `toOption` without outer write hold)
      const makeNestedExpr = Expr.in(
        { input: Schema.Struct({ label: Schema.NullOr(Schema.String) }) },
        ({ input }) => Rec.make(Nested, { label: input.label }),
      )
      const cExpr = Compile.expr(makeNestedExpr)
      const { fn: pExpr } = await printed(cExpr)
      for (const label of ['direct', null] as const) {
        const env = { input: { label } }
        const refVal = evalNode(makeNestedExpr.node, env) as { readonly label: unknown }
        const inVal = cExpr(env)
        const prVal = pExpr(env)
        expect(inVal.ok && prVal.ok).toBe(true)
        if (inVal.ok && prVal.ok) {
          expect(Option.isOption(refVal.label)).toBe(true)
          expect(Option.isOption(inVal.value?.label)).toBe(true)
          expect(Option.getOrNull(inVal.value?.label as never)).toBe(label)
          expect(Option.isOption(prVal.value?.label)).toBe(false)
          expect(prVal.value?.label).toEqual(
            label === null ? { _tag: 'None' } : { _tag: 'Some', value: label },
          )
        }
      }

      const appendRowExpr = Expr.fromNode<
        { readonly state: typeof State.Type; readonly input: { readonly note: string | null } },
        ReadonlyArray<{ readonly id: string; readonly note: unknown }>
      >(InsertRow.writes[0]!.value.node)
      const cAppExpr = Compile.expr(appendRowExpr)
      const { fn: pAppExpr } = await printed(cAppExpr)
      for (const note of ['via-toOption', null] as const) {
        const env = { state: sHost, input: { note } }
        const refRows = evalNode(appendRowExpr.node, env) as ReadonlyArray<{
          readonly note: unknown
        }>
        const inRows = cAppExpr(env as never)
        const prRows = pAppExpr({ state: sPage, input: { note } } as never)
        expect(inRows.ok && prRows.ok).toBe(true)
        if (inRows.ok && prRows.ok) {
          expect(Option.isOption(refRows[0]!.note)).toBe(true)
          expect(Option.isOption(inRows.value![0]!.note)).toBe(true)
          expect(Option.getOrNull(inRows.value![0]!.note as never)).toBe(note)
          expect(Option.isOption(prRows.value![0]!.note)).toBe(false)
          expect(prRows.value![0]!.note).toEqual(
            note === null ? { _tag: 'None' } : { _tag: 'Some', value: note },
          )
        }
      }
    })
  })

  describe('F3: putOwned preserves KeyedTable semantics and read-after-write agreement', () => {
    it('reconstructs KeyedTable on row and nested field writes and agrees with ownedAt and toArray', () => {
      const RowSchema = Schema.Struct({ id: Schema.String, n: Schema.Int })
      const ListSchema = Arr.keyed(RowSchema, r => r.id)
      const RootSchema = Schema.Struct({ items: ListSchema })
      const rootCheck = Option.getOrThrow(portableCheck(checkOf(RootSchema)))
      const rowCheck = Option.getOrThrow(portableCheck(checkOf(RowSchema)))
      const owners = [
        [rootCheck, [] as const],
        [rowCheck, ['items', '0'] as const],
      ] as const

      // 1. Direct row replacement on lowered KeyedTable
      const table = Lowered.keyed('id', [{ id: 'x', n: 1 }])
      const replaced = putOwned(['0'], table, { id: 'x', n: 2 }) as Lowered.KeyedTable<
        { readonly id: string; readonly n: number },
        'id'
      >
      expect(Lowered.isTable(replaced)).toBe(true)
      expect(typeof replaced.toArray).toBe('function')
      expect(replaced.toArray()).toEqual([{ id: 'x', n: 2 }])
      expect(Lowered.rowOf(replaced, 'x')).toEqual({ id: 'x', n: 2 })
      expect(ownedAt([[rowCheck, ['0']]], 0, replaced)).toEqual({ value: { id: 'x', n: 2 } })

      // 2. Nested field write through carried owner pipeline
      const state = { items: table }
      const updated = putOwned(['items', '0', 'n'], state, 7, 0, owners, 1) as {
        readonly items: Lowered.KeyedTable<{ readonly id: string; readonly n: number }, 'id'>
      }
      expect(Lowered.isTable(updated.items)).toBe(true)
      expect(updated.items.toArray()).toEqual([{ id: 'x', n: 7 }])
      expect(ownedAt(owners, 1, updated)).toEqual({ value: { id: 'x', n: 7 } })

      // 3. KeyedTable inside Option ancestor and Option inside KeyedTable row
      const wrapped = { items: { _tag: 'Some' as const, value: table } }
      const wrappedNext = putOwned(['items', '0', 'n'], wrapped, 9) as {
        readonly items: { readonly _tag: 'Some'; readonly value: Lowered.KeyedTable }
      }
      expect(Lowered.isTable(wrappedNext.items.value)).toBe(true)
      expect(wrappedNext.items.value.toArray()).toEqual([{ id: 'x', n: 9 }])

      const optTable = Lowered.keyed('id', [
        { id: 'x', box: { _tag: 'Some' as const, value: { n: 1 } } },
      ])
      const optNext = putOwned(['0', 'box', 'n'], optTable, 4) as Lowered.KeyedTable
      expect(Lowered.isTable(optNext)).toBe(true)
      expect(optNext.toArray()).toEqual([{ id: 'x', box: { _tag: 'Some', value: { n: 4 } } }])

      // 4. Key-changing replacement updates table index
      const rekeyed = putOwned(['0', 'id'], table, 'y') as Lowered.KeyedTable<
        { readonly id: string; readonly n: number },
        'id'
      >
      expect(Lowered.isTable(rekeyed)).toBe(true)
      expect(Lowered.rowOf(rekeyed, 'y')).toEqual({ id: 'y', n: 1 })
      expect(Lowered.rowOf(rekeyed, 'x')).toBeNull()

      // 5. Through Lowered.written with a carried owner inside a KeyedTable
      const writtenRes = Lowered.written(owners, undefined, state, [['items']])
      expect(writtenRes.ok).toBe(true)
      if (writtenRes.ok) {
        const nextState = writtenRes.state as { readonly items: Lowered.KeyedTable }
        expect(Lowered.isTable(nextState.items)).toBe(true)
        expect(nextState.items.toArray()).toEqual([{ id: 'x', n: 1 }])
        expect(ownedAt(owners, 1, nextState)).toEqual({ value: { id: 'x', n: 1 } })
      }
    })
  })

  describe('F4: prototype tampering after initialization does not alter operand or index validation', () => {
    it('resists Array.prototype and Number static tampering across arithmetic, text, move, and setAt', async () => {
      const Row = Schema.Struct({ a: Schema.Int, b: Schema.Int })
      const KeyAB = Arr.keyed(
        Row,
        Key.by(r => [r.a, r.b]),
      )
      const State = Schema.Struct({
        n: Schema.Number,
        len: Schema.Int,
        lines: KeyAB,
      })
      const Add = Transition.make({
        state: State,
        input: Schema.Struct({ x: Schema.Unknown, y: Schema.Unknown }),
        apply: ({ state, input }) => [
          Transition.set(state.n, Num.add(input.x as never, input.y as never)),
        ],
      })
      const TextLen = Transition.make({
        state: State,
        input: Schema.Struct({ s: Schema.Unknown }),
        apply: ({ state, input }) => [Transition.set(state.len, Str.len(input.s as never))],
      })
      const Move = Transition.make({
        state: State,
        input: Schema.Struct({ idx: Schema.Unknown }),
        apply: ({ state, input }) => [
          Transition.move(state.lines, [1, 2] as never, input.idx as never),
        ],
      })
      const SetAt = Transition.make({
        state: State,
        input: Schema.Struct({ idx: Schema.Unknown }),
        apply: ({ state, input }) => [
          Transition.setAt(state.lines, input.idx as never, { a: 1, b: 2 }),
        ],
      })

      const cAdd = Compile.transition(Add)
      const { fn: pAdd } = await printed(cAdd)
      const cLen = Compile.transition(TextLen)
      const { fn: pLen } = await printed(cLen)
      const cMove = Compile.transition(Move)
      const { fn: pMove } = await printed(cMove)
      const cSet = Compile.transition(SetAt)
      const { fn: pSet } = await printed(cSet)

      const s0 = { n: 0, len: 0, lines: Keyed.make(KeyAB, [{ a: 1, b: 2 }]) }

      const origFindIndex = Array.prototype.findIndex
      const origIncludes = Array.prototype.includes
      const origIsFinite = Number.isFinite
      const origIsInteger = Number.isInteger
      const origIsSafeInteger = Number.isSafeInteger

      try {
        Array.prototype.findIndex = () => -1
        Array.prototype.includes = () => false
        Number.isFinite = () => true
        Number.isInteger = () => true
        Number.isSafeInteger = () => true

        // 1. Num.add('x', 2) must refuse ill-typed (not return 'x2')
        const inAddBad = cAdd(s0, { x: 'x', y: 2 })
        const prAddBad = pAdd(s0, { x: 'x', y: 2 })
        expect(inAddBad.ok).toBe(false)
        expect(prAddBad.ok).toBe(false)
        if (!inAddBad.ok && !prAddBad.ok) {
          expect(normalizeWhy(inAddBad.why)).toEqual({
            _tag: 'Evaluation',
            reason: 'ill-typed',
            at: 'num.add',
            detail: 'expected a number, got string',
          })
          expect(normalizeWhy(prAddBad.why)).toEqual(normalizeWhy(inAddBad.why))
        }

        // 2. Num.add(Infinity, 1) -> non-finite; MAX_SAFE_INTEGER + 1 -> unsafe-integer
        const inInf = cAdd(s0, { x: Infinity, y: 1 })
        const prInf = pAdd(s0, { x: Infinity, y: 1 })
        expect(!inInf.ok && (normalizeWhy(inInf.why) as { reason: string }).reason).toBe(
          'non-finite',
        )
        expect(!prInf.ok && normalizeWhy(prInf.why)).toEqual(!inInf.ok && normalizeWhy(inInf.why))

        const inUnsafe = cAdd(s0, { x: Number.MAX_SAFE_INTEGER, y: 1 })
        const prUnsafe = pAdd(s0, { x: Number.MAX_SAFE_INTEGER, y: 1 })
        expect(!inUnsafe.ok && (normalizeWhy(inUnsafe.why) as { reason: string }).reason).toBe(
          'unsafe-integer',
        )
        expect(!prUnsafe.ok && normalizeWhy(prUnsafe.why)).toEqual(
          !inUnsafe.ok && normalizeWhy(inUnsafe.why),
        )

        // 3. Str.len(123) -> ill-typed
        const inLen = cLen(s0, { s: 123 })
        const prLen = pLen(s0, { s: 123 })
        expect(!inLen.ok && (normalizeWhy(inLen.why) as { reason: string }).reason).toBe(
          'ill-typed',
        )
        expect(!prLen.ok && normalizeWhy(prLen.why)).toEqual(!inLen.ok && normalizeWhy(inLen.why))

        // 4. Structured move & setAt index validation resists Number static tampering
        for (const [idx, expectedReason] of [
          [Infinity, 'non-finite'],
          [1.5, 'ill-typed'],
          [Number.MAX_SAFE_INTEGER + 1, 'unsafe-integer'],
        ] as const) {
          const inM = cMove(s0, { idx })
          const prM = pMove(s0, { idx })
          expect(!inM.ok && (normalizeWhy(inM.why) as { reason: string }).reason).toBe(
            expectedReason,
          )
          expect(!prM.ok && normalizeWhy(prM.why)).toEqual(!inM.ok && normalizeWhy(inM.why))

          const inS = cSet(s0, { idx })
          const prS = pSet(s0, { idx })
          expect(!inS.ok && (normalizeWhy(inS.why) as { reason: string }).reason).toBe(
            expectedReason,
          )
          expect(!prS.ok && normalizeWhy(prS.why)).toEqual(!inS.ok && normalizeWhy(inS.why))
        }
      } finally {
        Array.prototype.findIndex = origFindIndex
        Array.prototype.includes = origIncludes
        Number.isFinite = origIsFinite
        Number.isInteger = origIsInteger
        Number.isSafeInteger = origIsSafeInteger
      }
    })
  })

  describe('F5: read-once validated literal snapshot at ingress and cycle/accessor refusal', () => {
    it('snapshots proxy literals once at ingress and insulates both host and printed execution from later mutations', async () => {
      let getCalls = 0
      const descCalls = new Map<PropertyKey, number>()
      const backing = { a: 1, b: [10, 20] }
      const proxy = new Proxy(backing, {
        get(target, prop, receiver) {
          getCalls++
          return Reflect.get(target, prop, receiver)
        },
        getOwnPropertyDescriptor(target, prop) {
          descCalls.set(prop, (descCalls.get(prop) ?? 0) + 1)
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      })

      const litExpr = Expr.fromNode<
        unknown,
        { readonly a: number; readonly b: ReadonlyArray<number> }
      >(Node.Lit({ value: proxy }))
      const compiled = Compile.expr(litExpr)
      const { fn: lowered } = await printed(compiled)

      // Mutate caller backing after lowering: neither host nor printed execution may observe it.
      backing.a = 999
      backing.b[0] = 999

      expect(getCalls).toBe(0)
      expect(descCalls.get('a')).toBe(1)
      expect(descCalls.get('b')).toBe(1)
      expect(compiled({})).toEqual({ ok: true, value: { a: 1, b: [10, 20] } })
      expect(lowered({})).toEqual({ ok: true, value: { a: 1, b: [10, 20] } })
    })

    it('refuses cyclic and accessor-backed literals at lowering ingress and in loadableWrite.literal without invoking getters', () => {
      const cyclicObj: Record<string, unknown> = {}
      cyclicObj['self'] = cyclicObj
      const cyclicArr: Array<unknown> = []
      cyclicArr.push(cyclicArr)

      for (const bad of [cyclicObj, cyclicArr]) {
        expect(() => Expr.fromNode(Node.Lit({ value: bad }))).toThrow('must not contain itself')
        expect(() => literal(bad)).toThrow(UnprintableLiteralError)
      }

      let getterCalls = 0
      const accObj = Object.defineProperty({}, 'x', {
        enumerable: true,
        get() {
          getterCalls++
          return 1
        },
      })
      const accArr = Object.defineProperty([], '0', {
        enumerable: true,
        get() {
          getterCalls++
          return 1
        },
      })
      const accOpt = Object.create(Object.getPrototypeOf(Option.some(0))) as object
      Object.defineProperty(accOpt, 'value', {
        enumerable: true,
        get() {
          getterCalls++
          return 1
        },
      })

      for (const bad of [accObj, accArr])
        expect(() => Expr.fromNode(Node.Lit({ value: bad }))).toThrow(NOT_COPIED)
      expect(() => Compile.expr(Expr.fromNode(Node.Lit({ value: accOpt })))).toThrow(
        LowerUnsupportedError,
      )
      expect(() => literal(accObj)).toThrow(UnprintableLiteralError)
      expect(() => literal(accArr)).toThrow(UnprintableLiteralError)
      expect(getterCalls).toBe(0)
    })
  })

  describe('F6: loweredOps.record narrowing predicate and lowered-structured@4 contract', () => {
    it('declares metakit/lowered-structured@4 on jsTarget and validates record field specs safely', () => {
      expect(jsTarget.runtime).toContainEqual({
        entry: '@doeixd/metakit/lowered/structured',
        contract: 'metakit/lowered-structured@4',
      })

      const built = Lowered.record(
        [
          ['__proto__', false],
          ['opt', false, true],
          ['keep', false, false],
        ],
        { a: 1 },
        null,
        null,
      ) as Record<string, unknown>
      expect(Object.getPrototypeOf(built)).toBe(Object.prototype)
      expect(Object.hasOwn(built, '__proto__')).toBe(true)
      expect(Object.hasOwn(built, 'opt')).toBe(false)
      expect(built['keep']).toBeNull()

      expect(() => Lowered.record([['a', false, 'bad']], 1)).toThrow(Lowered.Refusal)
    })
  })

  describe('R2-1: key-changing KeyedTable reconstruction refuses duplicate/invalid keys without stale index', () => {
    it('throws duplicate-key and invalid-key Refusal from putOwned and tableReader.rebuild without corrupting table', () => {
      const table = Lowered.keyed('id', [{ id: 'x' }, { id: 'y' }])

      // Duplicate key via putOwned must throw Refusal (never silently fall back to obsolete keys)
      let dupErr: unknown
      try {
        putOwned(['0', 'id'], table, 'y')
      } catch (e) {
        dupErr = e
      }
      expect(dupErr).toBeInstanceOf(Lowered.Refusal)
      expect((dupErr as Lowered.Refusal).reason).toBe('duplicate-key')
      expect((dupErr as Lowered.Refusal).at).toBe('keyed')
      // Original table remains intact
      expect(Lowered.rowOf(table, 'x')).toEqual({ id: 'x' })
      expect(Lowered.rowOf(table, 'y')).toEqual({ id: 'y' })

      // Invalid keys (NaN, NUL) via putOwned must also throw Refusal
      let nanErr: unknown
      try {
        putOwned(['0', 'id'], table, Number.NaN)
      } catch (e) {
        nanErr = e
      }
      expect(nanErr).toBeInstanceOf(Lowered.Refusal)
      expect((nanErr as Lowered.Refusal).reason).toBe('non-finite')

      let nulErr: unknown
      try {
        putOwned(['0', 'id'], table, 'a\0b')
      } catch (e) {
        nulErr = e
      }
      expect(nulErr).toBeInstanceOf(Lowered.Refusal)
      expect((nulErr as Lowered.Refusal).reason).toBe('unportable')

      // Direct tableReader.rebuild also validates keys and refuses duplicates
      let rebuildErr: unknown
      try {
        tableReader.rebuild(table, [{ id: 'y' }, { id: 'y' }])
      } catch (e) {
        rebuildErr = e
      }
      expect(rebuildErr).toBeInstanceOf(Lowered.Refusal)
      expect((rebuildErr as Lowered.Refusal).reason).toBe('duplicate-key')

      // Keyed (interpreter subclass) also refuses duplicate key through putOwned
      const RowSchema = Schema.Struct({ id: Schema.String })
      const KeyedSchema = Arr.keyed(RowSchema, r => r.id)
      const heldKeyed = Keyed.make(KeyedSchema, [{ id: 'x' }, { id: 'y' }])
      expect(() => putOwned(['0', 'id'], heldKeyed, 'y')).toThrow()
    })

    it('rebuilds and replaces a row of a table keyed by a selector by that selector, never by the field its key text names', () => {
      const table = Observed.keyedStructured({ tuple: ['a', 'b'] }, [
        { a: 1, b: 1, n: 0 },
        { a: 1, b: 2, n: 0 },
      ])
      const next = [
        { a: 1, b: 1, n: 5 },
        { a: 2, b: 2, n: 5 },
      ]
      const rebuilt = readerOf(table)!.rebuild(table, next)
      expect(rebuilt.toArray()).toEqual(next)
      expect(ordOf(rebuilt, '[2,2]')).toBeDefined()
      expect(ordOf(rebuilt, '[1,2]')).toBeUndefined()
      const replaced = readerOf(rebuilt)!.replace(rebuilt, '[2,2]', { a: 2, b: 2, n: 9 })!
      const again = [
        { a: 3, b: 3, n: 0 },
        { a: 4, b: 4, n: 0 },
      ]
      expect(readerOf(replaced)!.rebuild(replaced, again).toArray()).toEqual(again)
      expect(() => readerOf(replaced)!.rebuild(replaced, [next[0], next[0]])).toThrow(
        Lowered.Refusal,
      )
    })
  })

  describe('R2-2: captured intrinsics resist Array iterator, Object.is, and Array.isArray tampering', () => {
    it('preserves text ops, Option holds, and arr.append guards under prototype/global tampering', async () => {
      const Sub = Schema.Struct({ k: Schema.String })
      const Row = Schema.Struct({ id: Schema.String, sub: Arr.keyed(Sub, s => s.k) })
      const State = Schema.Struct({
        len: Schema.Int,
        joined: Schema.String,
        opt: Schema.Option(Schema.Int),
        lines: Schema.NullOr(Schema.Array(Row)),
      })
      const TextOps = Transition.make({
        state: State,
        input: Schema.Struct({ s: Schema.String }),
        apply: ({ state, input }) => [
          Transition.set(state.len, Str.len(input.s)),
          Transition.set(state.joined, Str.concat(input.s, '!')),
        ],
      })
      const SetOpt = Transition.make({
        state: State,
        input: Schema.Struct({ v: Schema.Int }),
        apply: ({ state, input }) => [Transition.set(state.opt, input.v)],
      })
      const AppendRow = Transition.make({
        state: State,
        input: Schema.Struct({ sub: Schema.Unknown }),
        apply: ({ state, input }) => [
          Transition.append(state.lines as never, { id: 'a', sub: input.sub as never }),
        ],
      })

      const cText = Compile.transition(TextOps)
      const { fn: pText } = await printed(cText)
      const cOpt = Compile.transition(SetOpt)
      const { fn: pOpt } = await printed(cOpt)
      const cApp = Compile.transition(AppendRow)
      const { fn: pApp } = await printed(cApp)
      const appendExpr = Expr.fromNode<
        { readonly state: typeof State.Type; readonly input: { readonly sub: unknown } },
        unknown
      >(AppendRow.writes[0]!.value.node)
      const cAppExpr = Compile.expr(appendExpr)
      const { fn: pAppExpr } = await printed(cAppExpr)

      const sHost = { len: 0, joined: '', opt: Option.some(1), lines: [] }
      const sPage = { len: 0, joined: '', opt: { _tag: 'Some' as const, value: 1 }, lines: [] }
      const dupSub = [{ k: 'dup' }, { k: 'dup' }]

      const origIterator = Array.prototype[Symbol.iterator]
      const origObjectIs = Object.is
      const origIsArray = Array.isArray

      try {
        // 1. Tamper Array.prototype[Symbol.iterator] to yield only 'z'
        Array.prototype[Symbol.iterator] = function* () {
          yield 'z'
        } as unknown as (typeof Array.prototype)[typeof Symbol.iterator]

        const directLen = Lowered.len('abcd')
        const directConcat = Lowered.concat('abcd', '!')
        const directStarts = Lowered.startsWith('abcd', 'ab')
        const directTrim = Lowered.trim(' ab ')
        const prT = pText(sPage as never, { s: 'abcd' })

        // Restore iterator before Vitest assertions & in-process Effect Match runner
        Array.prototype[Symbol.iterator] = origIterator
        expect(directLen).toBe(4)
        expect(directConcat).toBe('abcd!')
        expect(directStarts).toBe(true)
        expect(directTrim).toBe('ab')
        expect(prT.ok && prT.state.len).toBe(4)
        expect(prT.ok && prT.state.joined).toBe('abcd!')
        const inT = cText(sHost as never, { s: 'abcd' })
        expect(inT.ok && inT.state.len).toBe(4)
        expect(inT.ok && inT.state.joined).toBe('abcd!')

        // 2. Tamper Object.is to always return true: hold 2 over Some(1) and rows.patch must NOT discard the write
        Object.is = () => true
        const heldPlain = Lowered.hold(2, { _tag: 'Option' }, { _tag: 'Some', value: 1 })
        const heldHost = hostHold(effectOptions)(2, { _tag: 'Option' }, Option.some(1))
        const patchedRows = Lowered.patch(
          [{ id: 'a', n: 1 }],
          () => true,
          ['n'],
          () => [2],
        )
        Object.is = origObjectIs
        expect(heldPlain).toEqual({ _tag: 'Some', value: 2 })
        expect(Option.isOption(heldHost)).toBe(true)
        expect(Option.getOrNull(heldHost as never)).toBe(2)
        expect(patchedRows).toEqual([{ id: 'a', n: 2 }])

        // Also confirm end-to-end host & printed Option write succeeds with real Object.is
        const inO = cOpt(sHost as never, { v: 2 })
        const prO = pOpt(sPage as never, { v: 2 })
        expect(inO.ok && prO.ok).toBe(true)
        if (inO.ok && prO.ok) {
          expect(Option.isOption(inO.state.opt)).toBe(true)
          expect(Option.getOrNull(inO.state.opt as never)).toBe(2)
          expect(prO.state.opt).toEqual({ _tag: 'Some', value: 2 })
        }

        // 3. Tamper Array.isArray to always return false: arr.append guard MUST still hold & refuse duplicate-key
        Array.isArray = (() => false) as unknown as typeof Array.isArray
        const inA = cApp(sHost as never, { sub: dupSub })
        const prA = pApp(sPage as never, { sub: dupSub })
        const inExprA = cAppExpr({ state: sHost, input: { sub: dupSub } } as never)
        const prExprA = pAppExpr({ state: sPage, input: { sub: dupSub } } as never)
        const inNull = cApp({ ...sHost, lines: null } as never, { sub: dupSub })
        const prNull = pApp({ ...sPage, lines: null } as never, { sub: dupSub })
        Array.isArray = origIsArray
        expect(inA.ok).toBe(false)
        expect(prA.ok).toBe(false)
        for (const result of [inExprA, prExprA])
          expect(result).toMatchObject({ ok: true, value: [{ id: 'a', sub: dupSub }] })
        if (!inA.ok && !prA.ok) {
          expect((normalizeWhy(inA.why) as { reason: string }).reason).toBe('duplicate-key')
          expect(normalizeWhy(prA.why)).toEqual(normalizeWhy(inA.why))
        }
        expect(inNull.ok && inNull.state.lines).toBeNull()
        expect(prNull.ok && prNull.state.lines).toBeNull()
      } finally {
        Array.prototype[Symbol.iterator] = origIterator
        Object.is = origObjectIs
        Array.isArray = origIsArray
      }
    })
  })

  describe('R2-2: the code a lowering writes names no global a caller can replace', () => {
    it('writes an input check, an append, a hold, an emit and a guard by captured functions only', async () => {
      const Row = Schema.Struct({ id: Schema.String, n: Schema.Option(Schema.Int) })
      const State = Schema.Struct({ rows: Schema.Array(Row), n: Schema.Int })
      const Input = Schema.Struct({
        id: Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z]+$/), Schema.isMaxLength(8))),
        n: Schema.Int,
        rate: Schema.Finite,
        tags: Schema.Array(Schema.String),
        toString: Schema.optionalKey(Schema.String),
      })
      const Add = Transition.make({
        state: State,
        input: Input,
        when: ({ input }) => Num.gt(input.n, 0),
        apply: ({ state, input }) => [
          Transition.append(state.rows, { id: input.id, n: input.n }),
          Transition.set(state.n, input.n),
        ],
      })
      const compiled = Compile.transition(Add)
      const { fn, source } = await printed(compiled)
      // Strings are data; a pattern is built at load.
      const code = source.replace(/"(?:[^"\\]|\\.)*"/g, '""').split('\n')
      const globals = /(?<![\w$.])(?:Array|Object|Number|String|Reflect|Math|JSON|Symbol)\b/
      expect(code.filter(line => globals.test(line))).toEqual([])
      const methods = /\.(?:push|includes|test|map|some|every|slice)\(/
      expect(code.filter(line => methods.test(line))).toEqual([])

      const page = { rows: [], n: 0 }
      const good = { id: 'ab', n: 1, rate: 0.5, tags: ['x'] }
      expect(Reflect.apply(fn, undefined, [page, good])).toEqual({
        ok: true,
        state: { rows: [{ id: 'ab', n: { _tag: 'Some', value: 1 } }], n: 1 },
        emitted: [],
        writes: [['rows'], ['n']],
      })
      for (const bad of [
        { ...good, id: 'AB' },
        { ...good, n: 1.5 },
        { ...good, rate: Infinity },
        { ...good, tags: 'x' },
        { ...good, toString: 1 },
      ]) {
        expect(Reflect.apply(fn, undefined, [page, bad])).toMatchObject({ ok: false })
        expect(Reflect.apply(compiled, undefined, [page, bad])).toMatchObject({ ok: false })
      }
    })
  })

  describe('R2-3: literal ingress translates throwing traps, validates field specs once, and memoizes DAGs', () => {
    it('translates throwing Proxy length, descriptor, Option, and fieldSpec traps into named lowering/literal errors', () => {
      const throwingLength = new Proxy([1], {
        get(target, key, receiver) {
          if (key === 'length') throw new Error('length-trap')
          return Reflect.get(target, key, receiver)
        },
      })
      const throwingDesc = new Proxy(
        { x: 1 },
        {
          getOwnPropertyDescriptor() {
            throw new Error('desc-trap')
          },
        },
      )
      const throwingOpt = new Proxy(Option.some(1), {
        getOwnPropertyDescriptor() {
          throw new Error('opt-desc-trap')
        },
      })

      expect(() => Expr.fromNode(Node.Lit({ value: throwingDesc }))).toThrow(NOT_COPIED)
      // An `Option` is held as it is, so a hostile one meets the reader that reads it.
      expect(() => Compile.expr(Expr.fromNode(Node.Lit({ value: throwingOpt })))).toThrow(
        'a literal whose reading throws',
      )
      // Read by its descriptors, once, so the trap of a later read has nothing to say.
      expect(Compile.expr(Expr.fromNode(Node.Lit({ value: throwingLength })))({})).toEqual({
        ok: true,
        value: [1],
      })
      // The readers that ask a literal for an Option or a Set before it is lowered run no trap of it either.
      const throwingHas = new Proxy(
        { id: 'a' },
        {
          has() {
            throw new Error('has-trap')
          },
          getPrototypeOf() {
            throw new Error('prototype-trap')
          },
        },
      )
      // An Option's tag held as an accessor, its own or its prototype's, is refused and never run.
      let tagReads = 0
      const tag = {
        get: () => {
          tagReads++
          return 'Some'
        },
      }
      const refuses = (value: unknown) =>
        expect(() =>
          plainLiteral(value, reason => {
            throw new Error(reason)
          }),
        ).toThrow('an accessor-backed literal')
      refuses(Object.create(Option.some(1), { _tag: tag }))
      refuses(Object.create(Object.create(Option.some(1), { _tag: tag })))
      expect(tagReads).toBe(0)
      expect(() => Expr.fromNode(Node.Lit({ value: throwingHas }))).toThrow(NOT_COPIED)
      expect(() => literal(throwingLength)).toThrow(UnprintableLiteralError)
      expect(() => literal(throwingDesc)).toThrow(UnprintableLiteralError)

      // A hostile fieldSpec of rec.make reaches no reader.
      const throwingSpec = new Proxy([['a', false]], {
        getOwnPropertyDescriptor() {
          throw new Error('spec-trap')
        },
      })
      expect(() => Expr.fromNode(Node.Lit({ value: throwingSpec }))).toThrow(NOT_COPIED)
    })

    it('memoizes shared DAG objects so each object is read once and deep DAGs do not blow up', async () => {
      let descCalls = 0
      const shared = new Proxy(
        { k: 7 },
        {
          getOwnPropertyDescriptor(target, prop) {
            if (prop === 'k') descCalls++
            return Reflect.getOwnPropertyDescriptor(target, prop)
          },
        },
      )
      const dagExpr = Expr.fromNode<unknown, ReadonlyArray<{ readonly k: number }>>(
        Node.Lit({ value: [shared, shared, shared, shared] }),
      )
      const compiled = Compile.expr(dagExpr)
      const { fn: lowered } = await printed(compiled)
      expect(descCalls).toBe(1)
      expect(compiled({})).toEqual({ ok: true, value: [{ k: 7 }, { k: 7 }, { k: 7 }, { k: 7 }] })
      expect(lowered({})).toEqual({ ok: true, value: [{ k: 7 }, { k: 7 }, { k: 7 }, { k: 7 }] })

      // Deep diamond DAG of depth 30 would take 2^30 steps without memoization
      let node: unknown = { leaf: 1 }
      for (let i = 0; i < 30; i++) node = [node, node]
      // cast: the snapshot of a list is a list
      const snap = plainLiteral(node, reason => {
        throw new Error(reason)
      }) as ReadonlyArray<unknown>
      expect(Array.isArray(snap)).toBe(true)
      expect(snap[0]).toBe(snap[1])
    })
  })
})
