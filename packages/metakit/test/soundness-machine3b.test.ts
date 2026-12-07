/**
 * Regression tests and widened replay property for H3, H4, H5, H8, H9, H10, and H11
 * of the third fresh machine-core soundness pass (`soundness-machine3-2026-12-06.md`).
 * `pnpm mutate packages/metakit/test/soundness-machine3b.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as LoweredStructured from '@doeixd/metakit/lowered/structured'
import * as Machine from '@doeixd/metakit/machine'
import { observedPlanOf } from '../src/transitionObserve.js'

const decodeObserved = Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))

/** Evaluate a `Compile.source` module string in memory against the live lowered runtimes. */
const evalSource = (src: string): ((...args: Array<unknown>) => unknown) => {
  const loweredImports: Array<string> = []
  const structuredImports: Array<string> = []
  const body = src
    .replace(
      /import\s*\{([^}]*)\}\s*from\s*['"]@doeixd\/metakit\/lowered['"];?\s*/g,
      (_, names: string) => {
        loweredImports.push(names)
        return ''
      },
    )
    .replace(
      /import\s*\{([^}]*)\}\s*from\s*['"]@doeixd\/metakit\/lowered\/structured['"];?\s*/g,
      (_, names: string) => {
        structuredImports.push(names)
        return ''
      },
    )
    .replace(/export\s+default\s+/, 'return ')
  const bind = (list: ReadonlyArray<string>, varName: string) =>
    list
      .flatMap(s => s.split(','))
      .map(s => s.trim())
      .filter(Boolean)
      .map(spec => {
        const alias = /^(\w+)\s+as\s+(\w+)$/.exec(spec)
        return alias
          ? `const ${alias[2]} = ${varName}.${alias[1]};`
          : `const ${spec} = ${varName}.${spec};`
      })
      .join('\n')
  const fn = new Function(
    '__L',
    '__S',
    `${bind(loweredImports, '__L')}\n${bind(structuredImports, '__S')}\n${body}`,
  ) as (l: typeof Lowered, s: typeof LoweredStructured) => (...args: Array<unknown>) => unknown
  return fn(Lowered, LoweredStructured)
}

const jsonRoundTrip = <T>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T

const jsonPlan = (schema: Schema.Top): LoweredObserved.ObservedPlan | undefined => {
  const raw = observedPlanOf(schema)
  return raw === undefined ? undefined : jsonRoundTrip<LoweredObserved.ObservedPlan>(raw)
}

/** Convert an interpreter state into a cold-page state (Options as `{ _tag }`, Keyed as KeyedTable/Keyed, Sets kept). */
const toColdPage = (value: unknown, plan: LoweredObserved.ObservedPlan | undefined): unknown => {
  const convert = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v
    if (Option.isOption(v)) {
      return Option.match(v, {
        onNone: () => ({ _tag: 'None' }),
        onSome: inner => ({ _tag: 'Some', value: convert(inner) }),
      })
    }
    if (Keyed.isKeyed(v)) return v.toArray().map(convert)
    if (v instanceof Set) return [...v].map(convert)
    if (Array.isArray(v)) return v.map(convert)
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(v)) {
      out[key] = convert((v as Readonly<Record<string, unknown>>)[key])
    }
    return out
  }
  const plain = convert(value)
  return plan === undefined ? plain : LoweredObserved.hold(plain, plan)
}

/** Strict structural diff distinguishing Option, Keyed/KeyedTable, Set, Array, and plain objects. */
const strictDiff = (left: unknown, right: unknown, at = '$'): string | undefined => {
  if (Object.is(left, right)) return undefined
  if (Option.isOption(left) || Option.isOption(right)) {
    if (!Option.isOption(left) || !Option.isOption(right)) {
      return `${at}: Option mismatch (${String(Option.isOption(left))} vs ${String(Option.isOption(right))})`
    }
    if (Option.isNone(left) && Option.isNone(right)) return undefined
    if (Option.isSome(left) && Option.isSome(right)) {
      return strictDiff(left.value, right.value, `${at}.Some`)
    }
    return `${at}: None vs Some`
  }
  if (left instanceof Set || right instanceof Set) {
    if (!(left instanceof Set) || !(right instanceof Set)) {
      return `${at}: Set mismatch`
    }
    return strictDiff([...left], [...right], `${at}.Set`)
  }
  if (Keyed.isKeyed(left) || Keyed.isKeyed(right)) {
    if (!Keyed.isKeyed(left) || !Keyed.isKeyed(right)) {
      return `${at}: Keyed mismatch`
    }
    if (left.keyField !== right.keyField) return `${at}: keyField mismatch`
    return strictDiff(left.toArray(), right.toArray(), `${at}.Keyed`)
  }
  if (Lowered.isTable(left) || Lowered.isTable(right)) {
    if (!Lowered.isTable(left) || !Lowered.isTable(right)) {
      return `${at}: KeyedTable mismatch`
    }
    if (left.keyField !== right.keyField) return `${at}: keyField mismatch`
    return strictDiff(left.toArray(), right.toArray(), `${at}.Table`)
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return `${at}: Array mismatch`
    if (left.length !== right.length) return `${at}: length ${left.length} vs ${right.length}`
    for (let i = 0; i < left.length; i++) {
      const d = strictDiff(left[i], right[i], `${at}[${i}]`)
      if (d !== undefined) return d
    }
    return undefined
  }
  if (typeof left === 'object' && left !== null && typeof right === 'object' && right !== null) {
    const lk = Object.keys(left).sort()
    const rk = Object.keys(right).sort()
    if (lk.length !== rk.length || lk.some((k, i) => k !== rk[i])) {
      return `${at}: keys [${lk.join(',')}] vs [${rk.join(',')}]`
    }
    for (const k of lk) {
      const d = strictDiff(
        (left as Readonly<Record<string, unknown>>)[k],
        (right as Readonly<Record<string, unknown>>)[k],
        `${at}.${k}`,
      )
      if (d !== undefined) return d
    }
    return undefined
  }
  return `${at}: ${String(left)} vs ${String(right)}`
}

/** Compare an interpreter state against a cold-page state (Option <-> plain `{ _tag }`, Keyed <-> KeyedTable). */
const coldMatchesInterp = (
  interp: unknown,
  cold: unknown,
  plan: LoweredObserved.ObservedPlan | undefined,
): string | undefined => strictDiff(toColdPage(interp, plan), cold)

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

describe('H3 (regression, closed by 7c28d1e2b): Compile agrees with Transition.step on tagged union sharing a non-discriminant literal', () => {
  it('handles shared literal field regardless of variant order', () => {
    const VarA = Schema.Struct({
      ver: Schema.Literal(1),
      kind: Schema.Literal('a'),
      note: Schema.String,
    })
    const VarB = Schema.Struct({
      ver: Schema.Literal(1),
      kind: Schema.Literal('b'),
      note: Schema.Option(Schema.String),
    })
    const State = Schema.Struct({ u: Schema.Union([VarA, VarB]) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.u.note, 'hi'),
      apply: ({ state }) => [Transition.set(state.u.note as never, 'bye')],
    })

    const compiled = Compile.transition(t)
    const fromSrc = evalSource(Compile.source(compiled))

    const s0BInterp = { u: { ver: 1 as const, kind: 'b' as const, note: Option.some('hi') } }
    const s0BHeld = {
      u: { ver: 1 as const, kind: 'b' as const, note: { _tag: 'Some' as const, value: 'hi' } },
    }
    const refB = Result.getOrThrow(Transition.step(t, s0BInterp, {}))
    const inProcB = compiled(s0BHeld, {})
    const srcB = fromSrc(s0BHeld, {}) as typeof inProcB

    expect(refB.state.u.note).toEqual(Option.some('bye'))
    expect(inProcB.ok).toBe(true)
    expect(srcB.ok).toBe(true)
    if (inProcB.ok && srcB.ok) {
      expect(inProcB.state).toEqual({
        u: { ver: 1, kind: 'b', note: { _tag: 'Some', value: 'bye' } },
      })
      expect(srcB.state).toEqual(inProcB.state)
    }

    const s0A = { u: { ver: 1 as const, kind: 'a' as const, note: 'hi' } }
    const refA = Result.getOrThrow(Transition.step(t, s0A, {}))
    const inProcA = compiled(s0A, {})
    const srcA = fromSrc(s0A, {}) as typeof inProcA
    expect(refA.state).toEqual({ u: { ver: 1, kind: 'a', note: 'bye' } })
    expect(inProcA.ok).toBe(true)
    expect(srcA.ok).toBe(true)
    if (inProcA.ok && srcA.ok) {
      expect(inProcA.state).toEqual({ u: { ver: 1, kind: 'a', note: 'bye' } })
      expect(srcA.state).toEqual(inProcA.state)
    }
  })
})

describe('H4: Compile holds scalar keyed writes on plain-array inputs and refuses duplicate keys', () => {
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Number })
  const Rows = Arr.keyed(Row, r => r.id)
  const State = Schema.Struct({ rows: Rows })

  const tPatch = Transition.make({
    state: State,
    input: Schema.Struct({ id: Schema.String }),
    apply: ({ state, input }) => [
      Transition.patch(state.rows, input.id, r => ({ n: Num.add(r.n, 1) })),
    ],
  })
  const tAppend = Transition.make({
    state: State,
    input: Schema.Struct({ id: Schema.String, n: Schema.Number }),
    apply: ({ state, input }) => [Transition.append(state.rows, { id: input.id, n: input.n })],
  })
  const tRemove = Transition.make({
    state: State,
    input: Schema.Struct({ id: Schema.String }),
    apply: ({ state, input }) => [Transition.remove(state.rows, input.id)],
  })

  it('refuses duplicate keys on plain-array inputs for patch, append, and remove in both in-process Compile and Compile.source', () => {
    const cPatch = Compile.transition(tPatch)
    const sPatch = evalSource(Compile.source(cPatch))
    const cAppend = Compile.transition(tAppend)
    const sAppend = evalSource(Compile.source(cAppend))
    const cRemove = Compile.transition(tRemove)
    const sRemove = evalSource(Compile.source(cRemove))

    const dupPlain = {
      rows: [
        { id: 'a', n: 1 },
        { id: 'a', n: 2 },
      ],
    } as unknown as typeof State.Type
    const stepPatch = Transition.step(tPatch, dupPlain, { id: 'a' })
    expect(Result.isFailure(stepPatch)).toBe(true)
    const inPatch = cPatch(dupPlain as never, { id: 'a' })
    const srcPatch = sPatch(dupPlain, { id: 'a' }) as typeof inPatch
    expect(inPatch.ok).toBe(false)
    expect(srcPatch.ok).toBe(false)
    if (!inPatch.ok && !srcPatch.ok) {
      expect(inPatch.why._tag).toBe('Evaluation')
      expect(srcPatch.why._tag).toBe('Evaluation')
      if (inPatch.why._tag === 'Evaluation' && srcPatch.why._tag === 'Evaluation') {
        expect(inPatch.why.refusal.reason).toBe('duplicate-key')
        expect(srcPatch.why.refusal.reason).toBe('duplicate-key')
      }
    }

    const uniqPlain = { rows: [{ id: 'a', n: 1 }] } as unknown as typeof State.Type
    const stepAppend = Transition.step(tAppend, uniqPlain, { id: 'a', n: 1 })
    expect(Result.isFailure(stepAppend)).toBe(true)
    const inAppend = cAppend(uniqPlain as never, { id: 'a', n: 1 })
    const srcAppend = sAppend(uniqPlain, { id: 'a', n: 1 }) as typeof inAppend
    expect(inAppend.ok).toBe(false)
    expect(srcAppend.ok).toBe(false)
    if (!inAppend.ok && !srcAppend.ok) {
      expect(inAppend.why._tag).toBe('Evaluation')
      expect(srcAppend.why._tag).toBe('Evaluation')
      if (inAppend.why._tag === 'Evaluation' && srcAppend.why._tag === 'Evaluation') {
        expect(inAppend.why.refusal.reason).toBe('duplicate-key')
        expect(srcAppend.why.refusal.reason).toBe('duplicate-key')
      }
    }

    const dupKeep = {
      rows: [
        { id: 'a', n: 1 },
        { id: 'a', n: 2 },
        { id: 'b', n: 3 },
      ],
    } as unknown as typeof State.Type
    const stepRemove = Transition.step(tRemove, dupKeep, { id: 'b' })
    expect(Result.isFailure(stepRemove)).toBe(true)
    const inRemove = cRemove(dupKeep as never, { id: 'b' })
    const srcRemove = sRemove(dupKeep, { id: 'b' }) as typeof inRemove
    expect(inRemove.ok).toBe(false)
    expect(srcRemove.ok).toBe(false)
  })

  it('returns a KeyedTable (not a plain Array) on unique plain-array inputs for patch, append, remove, and Machine.each', () => {
    const cPatch = Compile.transition(tPatch)
    const sPatch = evalSource(Compile.source(cPatch))
    const cAppend = Compile.transition(tAppend)
    const sAppend = evalSource(Compile.source(cAppend))
    const cRemove = Compile.transition(tRemove)
    const sRemove = evalSource(Compile.source(cRemove))

    const uniqPlain = {
      rows: [
        { id: 'a', n: 1 },
        { id: 'b', n: 2 },
      ],
    } as unknown as typeof State.Type

    const rPatchIn = cPatch(uniqPlain as never, { id: 'a' })
    const rPatchSrc = sPatch(uniqPlain, { id: 'a' }) as typeof rPatchIn
    expect(rPatchIn.ok).toBe(true)
    expect(rPatchSrc.ok).toBe(true)
    if (rPatchIn.ok && rPatchSrc.ok) {
      expect(Lowered.isTable(rPatchIn.state.rows)).toBe(true)
      expect(Lowered.isTable(rPatchSrc.state.rows)).toBe(true)
      expect(rPatchSrc.state.rows.toArray()).toEqual([
        { id: 'a', n: 2 },
        { id: 'b', n: 2 },
      ])
    }

    const rAppendIn = cAppend(uniqPlain as never, { id: 'c', n: 3 })
    const rAppendSrc = sAppend(uniqPlain, { id: 'c', n: 3 }) as typeof rAppendIn
    expect(rAppendIn.ok).toBe(true)
    expect(rAppendSrc.ok).toBe(true)
    if (rAppendIn.ok && rAppendSrc.ok) {
      expect(Lowered.isTable(rAppendIn.state.rows)).toBe(true)
      expect(Lowered.isTable(rAppendSrc.state.rows)).toBe(true)
      expect(rAppendSrc.state.rows.toArray()).toEqual([
        { id: 'a', n: 1 },
        { id: 'b', n: 2 },
        { id: 'c', n: 3 },
      ])
    }

    const rRemoveIn = cRemove(uniqPlain as never, { id: 'b' })
    const rRemoveSrc = sRemove(uniqPlain, { id: 'b' }) as typeof rRemoveIn
    expect(rRemoveIn.ok).toBe(true)
    expect(rRemoveSrc.ok).toBe(true)
    if (rRemoveIn.ok && rRemoveSrc.ok) {
      expect(Lowered.isTable(rRemoveIn.state.rows)).toBe(true)
      expect(Lowered.isTable(rRemoveSrc.state.rows)).toBe(true)
      expect(rRemoveSrc.state.rows.toArray()).toEqual([{ id: 'a', n: 1 }])
    }

    const child = Machine.make({
      state: Row,
      transitions: {
        Bump: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 10))],
        }),
      },
    })
    const parent = Machine.compose({
      state: State,
      transitions: {},
      children: { R: Machine.each(Path.from(State).rows, child) },
    })
    const cMachine = Compile.machine(parent)
    const sMachine = evalSource(Compile.source(cMachine))

    const rEachIn = cMachine(uniqPlain as never, { _tag: 'RBump', input: { id: 'a' } })
    const rEachSrc = sMachine(uniqPlain, { _tag: 'RBump', input: { id: 'a' } }) as typeof rEachIn
    expect(rEachIn.ok).toBe(true)
    expect(rEachSrc.ok).toBe(true)
    if (rEachIn.ok && rEachSrc.ok) {
      expect(Lowered.isTable(rEachIn.state.rows)).toBe(true)
      expect(Lowered.isTable(rEachSrc.state.rows)).toBe(true)
      expect(rEachSrc.state.rows.toArray()).toEqual([
        { id: 'a', n: 11 },
        { id: 'b', n: 2 },
      ])
    }

    const dupPlain = {
      rows: [
        { id: 'a', n: 1 },
        { id: 'a', n: 2 },
      ],
    } as unknown as typeof State.Type
    const rEachDupIn = cMachine(dupPlain as never, { _tag: 'RBump', input: { id: 'a' } })
    const rEachDupSrc = sMachine(dupPlain, {
      _tag: 'RBump',
      input: { id: 'a' },
    }) as typeof rEachDupIn
    expect(rEachDupIn.ok).toBe(false)
    expect(rEachDupSrc.ok).toBe(false)
  })

  it('still lowers and runs structured Key.by patch, append, remove, and setAt', () => {
    const SRow = Schema.Struct({ a: Schema.Int, b: Schema.Boolean, n: Schema.Number })
    const SRows = Arr.keyed(
      SRow,
      Key.by(r => [r.a, r.b] as const),
    )
    const SState = Schema.Struct({ rows: SRows })
    const tSAppend = Transition.make({
      state: SState,
      input: Schema.Struct({ a: Schema.Int, b: Schema.Boolean, n: Schema.Number }),
      apply: ({ state, input }) => [
        Transition.append(state.rows, { a: input.a, b: input.b, n: input.n }),
      ],
    })
    const compiled = Compile.transition(tSAppend)
    const fromSrc = evalSource(Compile.source(compiled))
    const s0 = { rows: Keyed.make(SRows, [{ a: 1, b: true, n: 10 }]) }
    const res = fromSrc(s0, { a: 2, b: false, n: 20 }) as ReturnType<typeof compiled>
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.state.rows.toArray()).toEqual([
        { a: 1, b: true, n: 10 },
        { a: 2, b: false, n: 20 },
      ])
    }
  })
})

describe('H5 (regression, closed by 7c28d1e2b): Compile setAt holds row-level Option and nested Keyed on structured keyed lists', () => {
  it('wraps row Option and nested Keyed in both in-process Compile and Compile.source', () => {
    const Tag = Schema.Struct({ k: Schema.String })
    const Tags = Arr.keyed(Tag, r => r.k)
    const Row = Schema.Struct({
      a: Schema.Int,
      b: Schema.Boolean,
      note: Schema.Option(Schema.String),
      tags: Tags,
    })
    const Rows = Arr.keyed(
      Row,
      Key.by(r => [r.a, r.b] as const),
    )
    const State = Schema.Struct({ rows: Rows })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.setAt(
          state.rows,
          0,
          Expr.lit({
            a: 1,
            b: true,
            note: 'new',
            tags: [{ k: 't1' }],
          }) as unknown as typeof Row.Type,
        ),
      ],
    })
    const compiled = Compile.transition(t)
    const fromSrc = evalSource(Compile.source(compiled))

    const s0Interp = {
      rows: Keyed.make(Rows, [
        { a: 1, b: true, note: Option.some('old'), tags: Keyed.empty(Tags) },
      ]),
    }
    const ref = Result.getOrThrow(Transition.step(t, s0Interp, {}))
    const refRow = ref.state.rows.toArray()[0]!
    expect(refRow.note).toEqual(Option.some('new'))
    expect(Keyed.isKeyed(refRow.tags)).toBe(true)

    const s0Held = {
      rows: Keyed.make(Rows, [
        {
          a: 1,
          b: true,
          note: { _tag: 'Some', value: 'old' } as unknown as Option.Option<string>,
          tags: Lowered.keyed('k', []) as unknown as typeof Tags.Type,
        },
      ]),
    }
    const inProc = compiled(s0Held as never, {})
    const srcRes = fromSrc(s0Held, {}) as typeof inProc
    expect(inProc.ok).toBe(true)
    expect(srcRes.ok).toBe(true)
    if (inProc.ok && srcRes.ok) {
      const inRow = inProc.state.rows.toArray()[0]!
      const srcRow = srcRes.state.rows.toArray()[0]!
      expect(inRow.note).toEqual({ _tag: 'Some', value: 'new' })
      expect(srcRow.note).toEqual({ _tag: 'Some', value: 'new' })
      expect(Lowered.isTable(inRow.tags)).toBe(true)
      expect(Lowered.isTable(srcRow.tags)).toBe(true)
      expect(srcRow.tags.toArray()).toEqual([{ k: 't1' }])
    }
  })
})

describe('H8: observed replay preserves plain user records shaped like Option', () => {
  it('preserves { _id: "Option", _tag: "None" } and { _id: "Option", _tag: "Some", value } before and after JSON, with and without plan', () => {
    const DocNone = Schema.Struct({ _id: Schema.String, _tag: Schema.String })
    const DocSome = Schema.Struct({
      _id: Schema.String,
      _tag: Schema.String,
      value: Schema.Number,
    })
    const State = Schema.Struct({
      docNone: DocNone,
      docSome: DocSome,
      realOpt: Schema.Option(Schema.String),
      optHoldingDoc: Schema.Option(DocNone),
    })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.docNone, { _id: 'Option', _tag: 'None' }),
        Transition.set(state.docSome, { _id: 'Option', _tag: 'Some', value: 42 }),
        Transition.set(state.realOpt, 'hello'),
        Transition.set(state.optHoldingDoc, { _id: 'Option', _tag: 'None' }),
      ],
    })
    const s0: typeof State.Type = {
      docNone: { _id: 'other', _tag: 'Init' },
      docSome: { _id: 'other', _tag: 'Init', value: 0 },
      realOpt: Option.none(),
      optHoldingDoc: Option.none(),
    }
    const obs = Result.getOrThrow(Machine.stepObserved(t, s0, {}))
    const plan = jsonPlan(State)
    const cold0 = toColdPage(s0, plan)
    const directWrites = decodeObserved(obs.writes)
    const jsonWrites = decodeObserved(jsonRoundTrip(obs.writes))

    for (const writes of [directWrites, jsonWrites]) {
      const rNoPlan = Machine.applyObserved(s0, writes)
      const rSchema = Machine.applyObserved(s0, writes, { schema: State })
      const rPlan = Machine.applyObserved(s0, writes, { plan })
      const lNoPlan = LoweredObserved.applyObserved(cold0, writes)
      const lPlan = LoweredObserved.applyObserved(cold0, writes, { plan })

      expect(strictDiff(obs.state, rNoPlan)).toBeUndefined()
      expect(strictDiff(obs.state, rSchema)).toBeUndefined()
      expect(strictDiff(obs.state, rPlan)).toBeUndefined()
      expect(coldMatchesInterp(obs.state, lNoPlan, plan)).toBeUndefined()
      expect(coldMatchesInterp(obs.state, lPlan, plan)).toBeUndefined()
    }
  })

  it('follows the plan (never value shape) even on unescaped synthetic writes and delete', () => {
    const Doc = Schema.Struct({
      _id: Schema.String,
      _tag: Schema.String,
      value: Schema.optionalKey(Schema.Number),
    })
    const State = Schema.Struct({ doc: Doc })
    const s0: typeof State.Type = { doc: { _id: 'init', _tag: 'Other' } }
    const plan = jsonPlan(State)
    expect(plan).toBeUndefined()

    const unescapedNone = decodeObserved([
      { kind: 'path', path: ['doc'], value: { _id: 'Option', _tag: 'None' } },
    ])
    const rNoneInterp = Machine.applyObserved(s0, unescapedNone, { schema: State })
    const rNonePlan = Machine.applyObserved(s0, unescapedNone, { plan })
    const rNoneCold = LoweredObserved.applyObserved(s0, unescapedNone, { plan })
    expect(Option.isOption(rNoneInterp.doc)).toBe(false)
    expect(rNoneInterp.doc).toEqual({ _id: 'Option', _tag: 'None' })
    expect(rNonePlan.doc).toEqual({ _id: 'Option', _tag: 'None' })
    expect(rNoneCold.doc).toEqual({ _id: 'Option', _tag: 'None' })

    const unescapedSome = decodeObserved([
      { kind: 'path', path: ['doc'], value: { _id: 'Option', _tag: 'Some', value: 7 } },
    ])
    const rSomeInterp = Machine.applyObserved(s0, unescapedSome, { schema: State })
    const rSomeCold = LoweredObserved.applyObserved(s0, unescapedSome, { plan })
    expect(Option.isOption(rSomeInterp.doc)).toBe(false)
    expect(rSomeInterp.doc).toEqual({ _id: 'Option', _tag: 'Some', value: 7 })
    expect(rSomeCold.doc).toEqual({ _id: 'Option', _tag: 'Some', value: 7 })

    // Deleting an optionalKey field from a plain user record shaped like Option works when plan says it is not Option
    const delValue = decodeObserved([{ kind: 'delete', path: ['doc', 'value'] }])
    const afterDelInterp = Machine.applyObserved(rSomeInterp, delValue, { schema: State })
    const afterDelCold = LoweredObserved.applyObserved(rSomeCold, delValue, { plan })
    expect(afterDelInterp.doc).toEqual({ _id: 'Option', _tag: 'Some' })
    expect(afterDelCold.doc).toEqual({ _id: 'Option', _tag: 'Some' })
  })
})

describe('H9: lowered/observed replays keyed writes over plain arrays whose key field is Schema.Option', () => {
  const Row = Schema.Struct({
    id: Schema.Option(Schema.String),
    count: Schema.Number,
    note: Schema.optionalKey(Schema.String),
  })
  const State = Schema.Struct({ rows: Schema.Array(Row) })

  it('replays keyed-field, keyed-field-delete, keyed-remove, and keyed-insert over plain arrays with Option key fields', () => {
    const tPatch = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, 'a', r => ({ count: Num.add(r.count, 1) })),
      ],
    })
    const s0: typeof State.Type = {
      rows: [
        { id: Option.none(), count: 0 },
        { id: Option.some('a'), count: 1, note: 'hi' },
      ],
    }
    const plan = jsonPlan(State)
    const cold0 = toColdPage(s0, plan)

    const obs = Result.getOrThrow(Machine.stepObserved(tPatch, s0, {}))
    expect(obs.writes.map(w => w.kind)).toEqual(['keyed-field'])
    const jsonWrites = decodeObserved(jsonRoundTrip(obs.writes))

    const rInterp = Machine.applyObserved(s0, jsonWrites, { schema: State })
    const rColdPlan = LoweredObserved.applyObserved(cold0, jsonWrites, { plan })
    const rColdNoPlan = LoweredObserved.applyObserved(cold0, jsonWrites)

    expect(strictDiff(obs.state, rInterp)).toBeUndefined()
    expect(coldMatchesInterp(obs.state, rColdPlan, plan)).toBeUndefined()
    expect(coldMatchesInterp(obs.state, rColdNoPlan, plan)).toBeUndefined()

    // keyed-field-delete, keyed-remove, keyed-insert on plain array with Option key field
    const extraWrites = decodeObserved([
      {
        kind: 'keyed-field-delete',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        field: 'note',
      },
      { kind: 'keyed-remove', path: ['rows'], key: { field: 'id', value: 'a' } },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'id', value: 'b' },
        index: 1,
        value: { id: { _id: 'Option', _tag: 'Some', value: 'b' }, count: 9 },
      },
    ])
    const afterInterp = Machine.applyObserved(rInterp, extraWrites, { schema: State })
    const afterColdPlan = LoweredObserved.applyObserved(rColdPlan, extraWrites, { plan })
    const afterColdNoPlan = LoweredObserved.applyObserved(rColdNoPlan, extraWrites)

    expect(coldMatchesInterp(afterInterp, afterColdPlan, plan)).toBeUndefined()
    expect(coldMatchesInterp(afterInterp, afterColdNoPlan, plan)).toBeUndefined()
  })
})

describe('H10: observedPlanOf preserves held forms in untagged struct unions and multi-discriminant tagged unions', () => {
  it('hydrates Keyed, Set, and Option in untagged struct unions (including inline schemas)', () => {
    const Item = Schema.Struct({ id: Schema.String, n: Schema.Number })
    const Items = Arr.keyed(Item, r => r.id)
    const A = Schema.Struct({
      a: Schema.Number,
      items: Items,
      tags: Sets.of(Schema.String),
      note: Schema.Option(Schema.String),
    })
    const B = Schema.Struct({
      b: Schema.String,
      items: Items,
      tags: Sets.of(Schema.String),
      note: Schema.Option(Schema.String),
    })
    const State = Schema.Struct({ u: Schema.NullOr(Schema.Union([A, B])) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.u,
          Expr.lit({ a: 1, items: [{ id: 'x', n: 10 }], tags: ['t1'], note: 'hi' }) as never,
        ),
      ],
    })
    const s0: typeof State.Type = { u: null }
    const obs = Result.getOrThrow(Machine.stepObserved(t, s0, {}))
    const writes = decodeObserved(jsonRoundTrip(obs.writes))
    const plan = jsonPlan(State)

    expect(plan).toBeDefined()
    const replayed = Machine.applyObserved(s0, writes, { schema: State })
    const lowered = LoweredObserved.applyObserved(s0, writes, { plan })

    expect(strictDiff(obs.state, replayed)).toBeUndefined()
    expect(coldMatchesInterp(obs.state, lowered, plan)).toBeUndefined()
    expect(Keyed.isKeyed((replayed.u as { items: unknown }).items)).toBe(true)
    expect((replayed.u as { tags: unknown }).tags instanceof Set).toBe(true)
    expect(Option.isOption((replayed.u as { note: unknown }).note)).toBe(true)
    expect(Lowered.isTable((lowered.u as { items: unknown }).items)).toBe(true)
    expect((lowered.u as { tags: unknown }).tags instanceof Set).toBe(true)
  })

  it('hydrates Keyed, Set, and Option in non-string tagged unions with multiple literal discriminants', () => {
    const Item = Schema.Struct({ id: Schema.String })
    const Items = Arr.keyed(Item, r => r.id)
    const V1 = Schema.Struct({
      kind: Schema.Literal(1),
      active: Schema.Literal(true),
      items: Items,
      tags: Sets.of(Schema.String),
      note: Schema.Option(Schema.String),
    })
    const V2 = Schema.Struct({
      kind: Schema.Literal(2),
      active: Schema.Literal(false),
      label: Schema.String,
    })
    const State = Schema.Struct({ u: Schema.Union([V1, V2]) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.u,
          Expr.lit({
            kind: 1,
            active: true,
            items: [{ id: 'a' }],
            tags: ['s'],
            note: 'n',
          }) as never,
        ),
      ],
    })
    const s0: typeof State.Type = { u: { kind: 2, active: false, label: 'init' } }
    const obs = Result.getOrThrow(Machine.stepObserved(t, s0, {}))
    const writes = decodeObserved(jsonRoundTrip(obs.writes))
    const plan = jsonPlan(State)

    expect(plan).toBeDefined()
    const replayed = Machine.applyObserved(s0, writes, { schema: State })
    const lowered = LoweredObserved.applyObserved(s0, writes, { plan })

    expect(strictDiff(obs.state, replayed)).toBeUndefined()
    expect(coldMatchesInterp(obs.state, lowered, plan)).toBeUndefined()
    expect(Keyed.isKeyed((replayed.u as { items: unknown }).items)).toBe(true)
    expect(Lowered.isTable((lowered.u as { items: unknown }).items)).toBe(true)
  })
})

describe('H11 (regression, unified via HoldPlan): observedPlanOf does not emit bare Keyed for Union([Keyed, plain Array])', () => {
  it('replays plain-array writes in Union([Arr.keyed, Schema.Array(Schema.Number)]) without throwing', () => {
    const Item = Schema.Struct({ id: Schema.String })
    const Items = Arr.keyed(Item, r => r.id)
    const State = Schema.Struct({
      data: Schema.Union([Items, Schema.Array(Schema.Number)]),
    })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.data, [1, 2, 3] as never)],
    })
    const s0: typeof State.Type = { data: [0] }
    const obs = Result.getOrThrow(Machine.stepObserved(t, s0, {}))
    const writes = decodeObserved(jsonRoundTrip(obs.writes))
    const plan = jsonPlan(State)

    expect(plan).toBeUndefined()
    expect(Machine.applyObserved(s0, writes, { schema: State })).toEqual({ data: [1, 2, 3] })
    expect(LoweredObserved.applyObserved(s0, writes, { plan })).toEqual({ data: [1, 2, 3] })
  })

  it('handles Union([Arr.keyed, Schema.Unknown]) for both plain number arrays and keyed records', () => {
    const Item = Schema.Struct({ id: Schema.String })
    const Items = Arr.keyed(Item, r => r.id)
    const State = Schema.Struct({
      data: Schema.Union([Items, Schema.Unknown]),
    })
    const tNums = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.data, [1, 2, 3] as never)],
    })
    const tRows = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.data, Expr.lit([{ id: 'x' }]) as never)],
    })
    const s0: typeof State.Type = { data: [0] }
    const plan = jsonPlan(State)

    const obsNums = Result.getOrThrow(Machine.stepObserved(tNums, s0, {}))
    const wNums = decodeObserved(jsonRoundTrip(obsNums.writes))
    expect(Machine.applyObserved(s0, wNums, { schema: State })).toEqual({ data: [1, 2, 3] })
    expect(LoweredObserved.applyObserved(s0, wNums, { plan })).toEqual({ data: [1, 2, 3] })

    const obsRows = Result.getOrThrow(Machine.stepObserved(tRows, s0, {}))
    const wRows = decodeObserved(jsonRoundTrip(obsRows.writes))
    const rInterp = Machine.applyObserved(s0, wRows, { schema: State })
    const rCold = LoweredObserved.applyObserved(s0, wRows, { plan })
    expect(strictDiff(obsRows.state, rInterp)).toBeUndefined()
    expect(coldMatchesInterp(obsRows.state, rCold, plan)).toBeUndefined()
  })
})

describe('widened replay property: Option-shaped plain records, Option-typed key fields, and Keyed | Array unions', () => {
  const Item = Schema.Struct({ id: Schema.String, n: Schema.Number })
  const Items = Arr.keyed(Item, r => r.id)
  const Doc = Schema.Struct({
    _id: Schema.String,
    _tag: Schema.String,
    value: Schema.optionalKey(Schema.Number),
  })
  const OptKeyRow = Schema.Struct({
    id: Schema.Option(Schema.String),
    count: Schema.Number,
  })
  const UntaggedA = Schema.Struct({
    a: Schema.Number,
    items: Items,
    tags: Sets.of(Schema.String),
  })
  const UntaggedB = Schema.Struct({
    b: Schema.String,
    items: Items,
    tags: Sets.of(Schema.String),
  })
  const MultiDisc1 = Schema.Struct({
    kind: Schema.Literal(1),
    active: Schema.Literal(true),
    items: Items,
  })
  const MultiDisc2 = Schema.Struct({
    kind: Schema.Literal(2),
    active: Schema.Literal(false),
    label: Schema.String,
  })
  const WideState = Schema.Struct({
    doc: Doc,
    realOpt: Schema.Option(Schema.String),
    optKeyRows: Schema.Array(OptKeyRow),
    mixedList: Schema.Union([Items, Schema.Array(Schema.Number)]),
    untagged: Schema.NullOr(Schema.Union([UntaggedA, UntaggedB])),
    multi: Schema.Union([MultiDisc1, MultiDisc2]),
  })
  type Wide = typeof WideState.Type

  const machine = Machine.make({
    state: WideState,
    transitions: {
      SetDoc: Transition.make({
        state: WideState,
        input: Schema.Struct({
          _id: Schema.String,
          _tag: Schema.String,
          value: Schema.optionalKey(Schema.Number),
        }),
        apply: ({ state, input }) => [Transition.set(state.doc, input)],
      }),
      SetRealOpt: Transition.make({
        state: WideState,
        input: Schema.Struct({ v: Schema.NullOr(Schema.String) }),
        apply: ({ state, input }) => [Transition.set(state.realOpt, input.v)],
      }),
      BumpOptKeyRow: Transition.make({
        state: WideState,
        input: Schema.Struct({ id: Schema.String, by: Schema.Number }),
        apply: ({ state, input }) => [
          Transition.patch(state.optKeyRows, input.id, r => ({
            count: Num.add(r.count, input.by),
          })),
        ],
      }),
      SetMixedNums: Transition.make({
        state: WideState,
        input: Schema.Struct({ nums: Schema.Array(Schema.Number) }),
        apply: ({ state, input }) => [Transition.set(state.mixedList, input.nums as never)],
      }),
      SetMixedKeyed: Transition.make({
        state: WideState,
        input: Schema.Struct({ id: Schema.String, n: Schema.Number }),
        apply: ({ state, input }) => [
          Transition.set(state.mixedList, Expr.lit([{ id: 'k0', n: 0 }]) as never),
          Transition.set(state.realOpt, input.id),
        ],
      }),
      SetUntaggedA: Transition.make({
        state: WideState,
        input: Schema.Struct({ a: Schema.Number }),
        apply: ({ state, input }) => [
          Transition.set(
            state.untagged,
            Expr.lit({ a: 1, items: [{ id: 'u1', n: 5 }], tags: ['t1'] }) as never,
          ),
          Transition.set(state.realOpt, 'a'),
        ],
      }),
      ClearUntagged: Transition.make({
        state: WideState,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.untagged, null)],
      }),
      SetMulti1: Transition.make({
        state: WideState,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(
            state.multi,
            Expr.lit({ kind: 1, active: true, items: [{ id: 'm1', n: 1 }] }) as never,
          ),
        ],
      }),
      SetMulti2: Transition.make({
        state: WideState,
        input: Schema.Struct({ label: Schema.String }),
        apply: ({ state, input }) => [
          Transition.set(
            state.multi,
            Rec.make(MultiDisc2, { kind: 2, active: false, label: input.label }),
          ),
        ],
      }),
    },
  })

  it.each([1, 2, 3, 4])(
    'agrees across stepObserved, JSON round-trip, Machine.applyObserved, and LoweredObserved (seed %i)',
    seed => {
      const rand = seeded(seed * 97)
      const plan = jsonPlan(WideState)
      let state: Wide = {
        doc: { _id: 'init', _tag: 'Init' },
        realOpt: Option.none(),
        optKeyRows: [
          { id: Option.none(), count: 0 },
          { id: Option.some('a'), count: 1 },
          { id: Option.some('b'), count: 2 },
        ],
        mixedList: [1, 2],
        untagged: null,
        multi: { kind: 2, active: false, label: 'start' },
      }
      let cold = toColdPage(state, plan)

      for (let step = 0; step < 50; step++) {
        const roll = rand()
        let msg: Parameters<typeof Machine.stepObserved>[0]
        let input: unknown
        if (roll < 0.2) {
          msg = machine.transitions.SetDoc as never
          const variant = Math.floor(rand() * 3)
          input =
            variant === 0
              ? { _id: 'Option', _tag: 'None' }
              : variant === 1
                ? { _id: 'Option', _tag: 'Some', value: step }
                : { _id: 'other', _tag: 'Plain', value: step }
        } else if (roll < 0.35) {
          msg = machine.transitions.SetRealOpt as never
          input = { v: rand() < 0.5 ? null : `s${step}` }
        } else if (roll < 0.55) {
          msg = machine.transitions.BumpOptKeyRow as never
          input = { id: rand() < 0.5 ? 'a' : 'b', by: 1 }
        } else if (roll < 0.7) {
          msg = machine.transitions.SetMixedNums as never
          input = { nums: [step, step + 1] }
        } else if (roll < 0.8) {
          msg = machine.transitions.SetUntaggedA as never
          input = { a: step }
        } else if (roll < 0.86) {
          msg = machine.transitions.ClearUntagged as never
          input = {}
        } else if (roll < 0.93) {
          msg = machine.transitions.SetMulti1 as never
          input = {}
        } else {
          msg = machine.transitions.SetMulti2 as never
          input = { label: `l${step}` }
        }

        const stepped = Result.getOrThrow(Machine.stepObserved(msg, state, input as never))
        const jsonWrites = decodeObserved(jsonRoundTrip(stepped.writes))
        const nextInterp = Machine.applyObserved(state, jsonWrites, { schema: WideState })
        const nextCold = LoweredObserved.applyObserved(cold, jsonWrites, { plan })

        expect(strictDiff(stepped.state, nextInterp), `seed ${seed} step ${step}`).toBeUndefined()
        expect(
          coldMatchesInterp(stepped.state, nextCold, plan),
          `seed ${seed} step ${step}`,
        ).toBeUndefined()

        state = stepped.state as Wide
        cold = nextCold
      }
    },
  )
})
