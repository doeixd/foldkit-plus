/**
 * Soundness regression tests and seeded properties for H1–H6 of the sixth
 * footprint soundness pass (`docs/design/metakit/probes/soundness-footprints6-2026-12-06.md`).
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
  Str,
  Transition,
} from '../src/index.js'
import * as Compile from '../src/compile.js'
import { Text } from '../src/domain.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import * as Lowered from '../src/lowered.js'
import * as LoweredObserved from '../src/loweredObserved.js'
import type { ObservedPlan } from '../src/loweredObservedTable.js'
import * as LoweredStructured from '../src/loweredStructured.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import * as Pairs from '../src/pairs.js'
import { LowerUnsupportedError } from '../src/pass.js'
import { isHeldList } from '../src/pathStore.js'
import { observedPlanOf } from '../src/transitionObserve.js'
import { evaluateStep } from '../src/transitionRun.js'
import * as Verdict from '../src/verdict.js'
import { receiverOnly, HoldPlan, planOfEvery } from '../src/writeHolds.js'
import { compileHoldPlan } from '../src/writeHoldsOf.js'
import { structuredIndex } from './support/observedIndex.js'

// ---------------------------------------------------------------------------
// Deterministic PRNG & test helpers
// ---------------------------------------------------------------------------

const mulberry32 = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <A>(rng: () => number, items: ReadonlyArray<A>): A =>
  items[Math.floor(rng() * items.length)]!

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Set) && !isHeldList(v)

/** Execute a `Compile.source(...)` ES module directly against `Lowered` and `LoweredStructured`. */
const evalCompiledSource = (src: string): ((...args: ReadonlyArray<unknown>) => unknown) => {
  const loweredImports: Array<string> = []
  const structuredImports: Array<string> = []
  const body = src
    .replace(/import\s*\{([^}]*)\}\s*from\s*"@doeixd\/metakit\/lowered"\s*\n?/g, (_, names) => {
      for (const part of String(names).split(',')) {
        const trimmed = part.trim()
        if (trimmed) loweredImports.push(trimmed)
      }
      return ''
    })
    .replace(
      /import\s*\{([^}]*)\}\s*from\s*"@doeixd\/metakit\/lowered\/structured"\s*\n?/g,
      (_, names) => {
        for (const part of String(names).split(',')) {
          const trimmed = part.trim()
          if (trimmed) structuredImports.push(trimmed)
        }
        return ''
      },
    )
    .replace(/export default /, 'return ')

  const paramNames: Array<string> = []
  const paramValues: Array<unknown> = []
  for (const spec of loweredImports) {
    const [imported, local] = spec.split(/\s+as\s+/).map(s => s.trim())
    paramNames.push(local ?? imported!)
    paramValues.push((Lowered as Readonly<Record<string, unknown>>)[imported!])
  }
  for (const spec of structuredImports) {
    const [imported, local] = spec.split(/\s+as\s+/).map(s => s.trim())
    paramNames.push(local ?? imported!)
    paramValues.push((LoweredStructured as Readonly<Record<string, unknown>>)[imported!])
  }
  const factory = new Function(...paramNames, body) as (
    ...args: ReadonlyArray<unknown>
  ) => (...args: ReadonlyArray<unknown>) => unknown
  return factory(...paramValues)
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
  if (value instanceof Set) return new Set([...value].map(toCompilePage))
  if (Array.isArray(value)) return value.map(toCompilePage)
  if (isRecord(value)) {
    return Object.fromEntries(Object.keys(value).map(k => [k, toCompilePage(value[k])]))
  }
  return value
}

/**
 * Normalize a value for structural comparison across interpreter, in-process Compile, and lowered JS.
 * An Effect `Option` is written under `optionTag`: apart from a plain `{ _tag: 'Some' }` record by
 * default, or as the plain `Option` a page holds.
 */
const normVal = (v: unknown, optionTag: '__opt' | '_tag' = '__opt'): unknown => {
  const norm = (inner: unknown) => normVal(inner, optionTag)
  if (Option.isOption(v)) {
    return Option.match(v, {
      onNone: () => ({ [optionTag]: 'None' }),
      onSome: inner => ({ [optionTag]: 'Some', value: norm(inner) }),
    })
  }
  if (Lowered.isTable(v)) {
    return {
      __keyed: v.keyField,
      structured: structuredIndex(v),
      rows: v.toArray().map(norm),
    }
  }
  if (v instanceof Set) {
    return { __set: [...v].map(norm) }
  }
  if (Array.isArray(v)) return v.map(norm)
  if (isRecord(v)) {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map(k => [k, norm(v[k])]),
    )
  }
  return Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : v
}

/** An outcome to compare: a step run in this process builds Effect `Option`s where a page's builds plain ones. */
const normOutcome = (out: Lowered.Outcome<unknown, unknown>): unknown => {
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
    state: normVal(out.state, '_tag'),
    emitted: normVal(out.emitted, '_tag'),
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

const normAnswer = (ans: Lowered.Answer<unknown>): unknown =>
  ans.ok ? { ok: true, value: normVal(ans.value) } : { ok: false, reason: ans.refusal.reason }

const evalAsAnswer = (expr: Expr.Expr<never, unknown>, env: unknown): Lowered.Answer<unknown> => {
  try {
    const value = Expr.evaluate(expr as never, env as never)
    return { ok: true, value: toCompilePage(value) }
  } catch (error) {
    if (Node.isRefusal(error)) {
      return {
        ok: false,
        refusal: new Lowered.Refusal(error.reason, error.at, error.detail),
      }
    }
    throw error
  }
}

// ---------------------------------------------------------------------------
// H1 & H2: observedPlanOf / fromHoldPlan field preservation & replay
// ---------------------------------------------------------------------------

describe('H1 & H2: observedPlanOf preserves every HoldPlan field (onlyIfOption, Set.element)', () => {
  it('H1 witness: plain { _tag: "Some" | "None" } structs unioned with Option stay plain on replay', () => {
    const PlainSome = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
    const PlainNone = Schema.Struct({ _tag: Schema.Literal('None') })
    const State = Schema.Struct({
      x: Schema.Union([PlainSome, Schema.Option(Schema.String)]),
      z: Schema.Union([PlainNone, Schema.Option(Schema.Int)]),
      y: Schema.Int,
    })
    const ambiguous = /union mixing Option with a struct tagged Some or None/
    expect(() => Path.forSchema(State).x).toThrow(ambiguous)
    expect(() => Path.forSchema(State).z).toThrow(ambiguous)
    const TInc = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.y, Num.add(state.y, 1))],
    })
    // A path put under the state is refused as one of the Schema is.
    const target = Path.of<typeof State.Type>().x
    expect(() => Path.compose(Path.from(State), target)).toThrow(ambiguous)
    // No term says which Some a value there is. An opaque body gives the state whole, as it is held.
    const setXTo = (val: typeof State.Type.x) =>
      Transition.opaque({
        name: 'SetX',
        state: State,
        input: Schema.Struct({}),
        reads: ({ state }) => [state],
        writes: ({ state }) => [state],
        run: state => ({ ...state, x: val }),
      })

    const plan = observedPlanOf(State)
    expect(plan).toBeDefined()
    expect(plan?._tag).toBe('Fields')

    const s0: typeof State.Type = { x: { _tag: 'Some', value: 42 }, z: { _tag: 'None' }, y: 0 }
    const obsInc = Result.getOrThrow(Machine.stepObserved(TInc, s0, {}))
    const repInterp = Machine.applyObserved(s0, obsInc.writes, { schema: State })
    expect(Option.isOption(repInterp.x)).toBe(false)
    expect(Option.isOption(repInterp.z)).toBe(false)
    expect(repInterp.x).toEqual({ _tag: 'Some', value: 42 })
    expect(repInterp.z).toEqual({ _tag: 'None' })
    expect(Expr.evaluate(Path.make(['x', 'value']), repInterp)).toBe(42)

    const repJson = Machine.applyObserved(s0, JSON.parse(JSON.stringify(obsInc.writes)), {
      schema: State,
    })
    expect(Option.isOption(repJson.x)).toBe(false)
    expect(Option.isOption(repJson.z)).toBe(false)

    // Explicit write of plain { _tag: 'Some', value: 99 } stays plain, while Option.some('hi') hydrates.
    const obsPlain = Result.getOrThrow(
      Machine.stepObserved(setXTo({ _tag: 'Some', value: 99 }), s0, {}),
    )
    const repPlain = Machine.applyObserved(s0, JSON.parse(JSON.stringify(obsPlain.writes)), {
      schema: State,
    })
    expect(Option.isOption(repPlain.x)).toBe(false)
    expect(repPlain.x).toEqual({ _tag: 'Some', value: 99 })

    const obsOpt = Result.getOrThrow(Machine.stepObserved(setXTo(Option.some('hi')), s0, {}))
    const jsonOpt = JSON.parse(JSON.stringify(obsOpt.writes))
    const repOpt = Machine.applyObserved(s0, jsonOpt, { schema: State })
    expect(Option.isOption(repOpt.x)).toBe(true)
    expect(repOpt.x).toEqual(Option.some('hi'))

    const repLowOpt = LoweredObserved.applyObserved(s0, jsonOpt, { plan })
    expect(repLowOpt.x).toEqual({ _tag: 'Some', value: 'hi' })

    const obsNone = Result.getOrThrow(Machine.stepObserved(setXTo(Option.none()), s0, {}))
    const jsonNone = JSON.parse(JSON.stringify(obsNone.writes))
    const repNone = Machine.applyObserved(s0, jsonNone, { schema: State })
    expect(Option.isOption(repNone.x)).toBe(true)
    expect(Option.isNone(repNone.x as Option.Option<unknown>)).toBe(true)

    const repLowNone = LoweredObserved.applyObserved(s0, jsonNone, { plan })
    expect(repLowNone.x).toEqual({ _tag: 'None' })
  })

  it('H1 extra: LoweredObserved does not run Option inner plan on PlainSome struct unioned with Option', () => {
    const PlainSome = Schema.Struct({
      _tag: Schema.Literal('Some'),
      value: Schema.Array(Schema.Int),
    })
    const State = Schema.Struct({
      x: Schema.Union([PlainSome, Schema.Option(Sets.of(Schema.Int))]),
      y: Schema.Int,
    })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.y, Num.add(state.y, 1))],
    })
    const s0: typeof State.Type = { x: { _tag: 'Some', value: [1, 2, 3] }, y: 0 }
    const obs = Result.getOrThrow(Machine.stepObserved(T, s0, {}))
    const plan = observedPlanOf(State)
    const repLow = LoweredObserved.applyObserved(s0, JSON.parse(JSON.stringify(obs.writes)), {
      plan,
    })
    expect(Array.isArray((repLow.x as { readonly value: unknown }).value)).toBe(true)
    expect((repLow.x as { readonly value: unknown }).value).toEqual([1, 2, 3])
  })

  it('H2 witness: Sets.of(Schema.Option(...)) and nested held set elements hydrate on JSON replay', () => {
    const State = Schema.Struct({ s: Sets.of(Schema.Option(Schema.Int)) })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ s: Sets.of(Schema.Option(Schema.Int)) }),
      apply: ({ state, input }) => [Transition.set(state.s, input.s)],
    })
    const s0: typeof State.Type = { s: new Set([Option.some(1)]) }
    const obs = Result.getOrThrow(
      Machine.stepObserved(T, s0, { s: new Set([Option.some(2), Option.none()]) }),
    )
    const jsonWrites = JSON.parse(JSON.stringify(obs.writes))

    const repInterp = Machine.applyObserved(s0, jsonWrites, { schema: State })
    expect(Schema.is(State)(repInterp)).toBe(true)
    expect([...repInterp.s].every(Option.isOption)).toBe(true)
    expect(normVal(repInterp.s)).toEqual(normVal(obs.state.s))

    const plan = observedPlanOf(State)
    const repLow = LoweredObserved.applyObserved(
      { s: new Set([{ _tag: 'Some' as const, value: 1 }]) },
      jsonWrites,
      { plan },
    )
    expect(repLow.s).toBeInstanceOf(Set)
    // A set moved whole is stored in the order it was given.
    expect([...repLow.s]).toEqual([{ _tag: 'Some', value: 2 }, { _tag: 'None' }])

    // Also hydrate when initial state carries a Set of JSON-encoded Options directly.
    const fromColdSetInterp = Machine.applyObserved(
      { s: new Set([{ _id: 'Option', _tag: 'Some', value: 7 }]) } as unknown as typeof State.Type,
      [],
      { schema: State },
    )
    expect([...fromColdSetInterp.s]).toEqual([Option.some(7)])
    const fromColdSetLow = LoweredObserved.applyObserved(
      { s: new Set([{ _id: 'Option', _tag: 'Some', value: 7 }]) },
      [],
      { plan },
    )
    expect([...fromColdSetLow.s]).toEqual([{ _tag: 'Some', value: 7 }])
  })

  it('property: every field of HoldPlan survives projection into ObservedPlan across generated Schemas', () => {
    const Item = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })
    const Items = Arr.keyed(Item, i => i.id)
    const ItemOpt = Schema.Struct({ id: Text.wellFormed, note: Schema.Option(Schema.Int) })
    const ItemsOpt = Arr.keyed(ItemOpt, i => i.id)
    const CompRow = Schema.Struct({
      org: Text.wellFormed,
      seq: Schema.Int,
      opt: Schema.Option(Schema.String),
    })
    const CompRows = Arr.keyed(
      CompRow,
      Key.by(r => [r.org, r.seq]),
    )
    const StructKeyRows = Arr.keyed(
      CompRow,
      Key.by(r => ({ a: r.org, b: r.seq })),
    )
    const PlainSome = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
    const PlainNone = Schema.Struct({ _tag: Schema.Literal('None') })

    /** Whether `plan` holds anything an observed plan carries: a keyed list, a set or an Option somewhere. */
    const projects = (plan: HoldPlan): boolean =>
      HoldPlan.$match(plan, {
        Recur: receiverOnly,
        Absence: ({ inner }) => Option.exists(inner, projects),
        Option: () => true,
        Keyed: () => true,
        Set: () => true,
        Array: ({ elements, rest }) =>
          elements.some(each => Option.exists(each, projects)) || Option.exists(rest, projects),
        Fields: ({ fields, rest }) =>
          fields.some(([, inner]) => projects(inner)) ||
          rest.signatures.some(({ plan }) => Option.exists(plan, projects)),
        Variants: ({ members }) => members.some(([, inner]) => projects(inner)),
        ByVariant: () => false,
        Union: ({ members }) => members.some(projects),
      })

    const checkPlanCorrespondence = (
      hold: HoldPlan,
      obs: ObservedPlan | undefined,
      at: string,
    ): void => {
      HoldPlan.$match(hold, {
        Recur: receiverOnly,
        Absence: ({ inner }) => {
          if (Option.isSome(inner) && projects(inner.value))
            checkPlanCorrespondence(inner.value, obs, at)
          else expect(obs, `${at}: an absence step alone observes nothing`).toBeUndefined()
        },
        Option: ({ inner, onlyIfOption }) => {
          expect(obs?._tag, `${at}: Option tag`).toBe('Option')
          if (obs?._tag !== 'Option') return
          expect(obs.onlyIfOption === true, `${at}: Option.onlyIfOption`).toBe(
            onlyIfOption === true,
          )
          if (Option.isSome(inner) && projects(inner.value)) {
            expect(obs.inner, `${at}: Option.inner present`).toBeDefined()
            checkPlanCorrespondence(inner.value, obs.inner, `${at}.inner`)
          } else {
            expect(obs.inner, `${at}: Option.inner absent`).toBeUndefined()
          }
        },
        Set: ({ element }) => {
          expect(obs?._tag, `${at}: Set tag`).toBe('Set')
          if (obs?._tag !== 'Set') return
          if (Option.isSome(element) && projects(element.value)) {
            expect(obs.element, `${at}: Set.element present`).toBeDefined()
            checkPlanCorrespondence(element.value, obs.element, `${at}.element`)
          } else {
            expect(obs.element, `${at}: Set.element absent`).toBeUndefined()
          }
        },
        Keyed: ({ field, structured, row, fallbackOnIllTyped }) => {
          if (structured === true) {
            expect(obs?._tag, `${at}: KeyedStructured tag`).toBe('KeyedStructured')
            if (obs?._tag !== 'KeyedStructured') return
            expect(
              obs.fallbackOnIllTyped === true,
              `${at}: KeyedStructured.fallbackOnIllTyped`,
            ).toBe(fallbackOnIllTyped === true)
            if (Option.isSome(row) && projects(row.value)) {
              expect(obs.row, `${at}: KeyedStructured.row present`).toBeDefined()
              checkPlanCorrespondence(row.value, obs.row, `${at}.row`)
            } else {
              expect(obs.row, `${at}: KeyedStructured.row absent`).toBeUndefined()
            }
          } else {
            expect(obs?._tag, `${at}: Keyed tag`).toBe('Keyed')
            if (obs?._tag !== 'Keyed') return
            expect(obs.field, `${at}: Keyed.field`).toBe(field)
            expect(obs.fallbackOnIllTyped === true, `${at}: Keyed.fallbackOnIllTyped`).toBe(
              fallbackOnIllTyped === true,
            )
            if (Option.isSome(row) && projects(row.value)) {
              expect(obs.row, `${at}: Keyed.row present`).toBeDefined()
              checkPlanCorrespondence(row.value, obs.row, `${at}.row`)
            } else {
              expect(obs.row, `${at}: Keyed.row absent`).toBeUndefined()
            }
          }
        },
        Array: ({ elements, rest }) => {
          if (elements.length === 0) {
            expect(obs?._tag, `${at}: Array tag`).toBe('Array')
            if (obs?._tag !== 'Array') return
            expect(Option.isSome(rest), `${at}: Array.rest`).toBe(true)
            if (Option.isSome(rest)) checkPlanCorrespondence(rest.value, obs.element, `${at}.el`)
          } else {
            expect(obs?._tag, `${at}: Tuple tag`).toBe('Tuple')
            if (obs?._tag !== 'Tuple') return
            const nonEmpty = elements
              .map((el, i) => [i, el] as const)
              .filter((entry): entry is readonly [number, Option.Some<HoldPlan>] =>
                Option.exists(entry[1], projects),
              )
            expect(obs.elements.length, `${at}: Tuple.elements count`).toBe(nonEmpty.length)
            for (let k = 0; k < nonEmpty.length; k++) {
              expect(obs.elements[k]![0], `${at}: Tuple.elements[${k}].index`).toBe(nonEmpty[k]![0])
              checkPlanCorrespondence(
                nonEmpty[k]![1].value,
                obs.elements[k]![1],
                `${at}[${nonEmpty[k]![0]}]`,
              )
            }
            if (Option.isSome(rest) && projects(rest.value)) {
              expect(obs.from, `${at}: Tuple.from`).toBe(elements.length)
              checkPlanCorrespondence(rest.value, obs.rest, `${at}.rest`)
            } else {
              expect(obs.rest, `${at}: Tuple.rest absent`).toBeUndefined()
            }
          }
        },
        Fields: ({ fields: all, rest, known }) => {
          expect(obs?._tag, `${at}: Fields tag`).toBe('Fields')
          if (obs?._tag !== 'Fields') return
          // A field whose plan is only what a null write stores has nothing to observe.
          const fields = all.filter(([, inner]) => projects(inner))
          expect(obs.fields.length, `${at}: Fields.fields count`).toBe(fields.length)
          for (let i = 0; i < fields.length; i++) {
            expect(obs.fields[i]![0], `${at}: Fields.fields[${i}].name`).toBe(fields[i]![0])
            checkPlanCorrespondence(
              fields[i]![1],
              obs.fields[i]![1],
              `${at}.${String(fields[i]![0])}`,
            )
          }
          const every = planOfEvery(rest)
          expect(rest.signatures.length > 0, `${at}: a plan for each signature`).toBe(
            Option.isSome(every),
          )
          if (Option.isSome(every) && projects(every.value)) {
            const observed = obs.rest
            if (observed === undefined || !('_tag' in observed)) {
              throw new Error(`${at}: Fields.rest is not one plan of every key`)
            }
            checkPlanCorrespondence(every.value, observed, `${at}.*`)
            expect([...(obs.known ?? [])].sort(), `${at}: Fields.known`).toEqual(
              [...known.names].sort(),
            )
          } else {
            expect(obs.rest, `${at}: Fields.rest absent`).toBeUndefined()
          }
        },
        Variants: ({ tag, members: all }) => {
          const members = all.filter(([, inner]) => projects(inner))
          expect(obs?._tag, `${at}: Variants tag`).toBe('Variants')
          if (obs?._tag !== 'Variants') return
          expect(obs.tag, `${at}: Variants.tag`).toBe(tag)
          expect(obs.members.length, `${at}: Variants.members count`).toBe(members.length)
          for (let i = 0; i < members.length; i++) {
            expect(obs.members[i]![0], `${at}: Variants.members[${i}].tag`).toBe(members[i]![0])
            checkPlanCorrespondence(
              members[i]![1],
              obs.members[i]![1],
              `${at}<${String(members[i]![0])}>`,
            )
          }
        },
        ByVariant: () => {
          throw new Error('ByVariant should not appear at root target []')
        },
        Union: ({ members: all }) => {
          // A member holding only what a null write stores observes nothing; one left is the union's own.
          const members = all.filter(projects)
          if (members.length === 1) {
            checkPlanCorrespondence(members[0]!, obs, at)
            return
          }
          expect(obs?._tag, `${at}: Union tag`).toBe('Union')
          if (obs?._tag !== 'Union') return
          expect(obs.members.length, `${at}: Union.members count`).toBe(members.length)
          for (let i = 0; i < members.length; i++) {
            checkPlanCorrespondence(members[i]!, obs.members[i], `${at}|${i}`)
          }
        },
      })
    }

    const leaves: ReadonlyArray<Schema.Top> = [
      Schema.Int,
      Schema.String,
      Schema.Option(Schema.Int),
      Schema.Option(Items),
      Schema.Union([PlainSome, Schema.Option(Schema.String)]),
      Schema.Union([PlainNone, Schema.Option(ItemsOpt)]),
      Sets.of(Schema.Int),
      Sets.of(Schema.Option(Schema.Int)),
      Sets.of(Schema.Struct({ tag: Schema.Option(Schema.String) })),
      Items,
      ItemsOpt,
      CompRows,
      StructKeyRows,
      Schema.Union([Items, Schema.Unknown]),
      Schema.Union([CompRows, Schema.Unknown]),
    ]

    const rng = mulberry32(2026120701)
    const genSchema = (depth: number): Schema.Top => {
      if (depth <= 0) return pick(rng, leaves)
      const kind = Math.floor(rng() * 8)
      switch (kind) {
        case 0:
          return Schema.Option(genSchema(depth - 1))
        case 1:
          return Sets.of(genSchema(depth - 1))
        case 2:
          return Schema.Array(genSchema(depth - 1))
        case 3:
          return Schema.Tuple([genSchema(depth - 1), Schema.Int, genSchema(depth - 1)])
        case 4:
          return Schema.Record(Schema.String, genSchema(depth - 1))
        case 5:
          return Schema.Struct({
            a: genSchema(depth - 1),
            b: Schema.Array(Schema.Int),
            c: genSchema(depth - 1),
          })
        case 6:
          return Schema.Union([
            Schema.TaggedStruct('Left', { left: genSchema(depth - 1) }),
            Schema.TaggedStruct('Right', { right: genSchema(depth - 1) }),
          ])
        default:
          return Schema.Union([PlainSome, Schema.Option(genSchema(depth - 1))])
      }
    }

    let checkedPlans = 0
    for (let i = 0; i < 60; i++) {
      const schema = Schema.Struct({
        main: genSchema(2),
        plainArr: Schema.Array(Schema.Int),
        setOfOpt: Sets.of(Schema.Option(Schema.Int)),
      })
      const hold = compileHoldPlan(schema.ast, [])
      const obs = observedPlanOf(schema)
      expect(Option.isSome(hold)).toBe(true)
      if (Option.isSome(hold)) {
        checkPlanCorrespondence(hold.value.plan, obs, `schema#${i}`)
        checkedPlans++
      }
    }
    expect(checkedPlans).toBe(60)
  })

  it('replay property: plain arrays beside Sets.of(Option) and Union([PlainSome, Option]) stay intact', () => {
    const PlainSome = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
    const shape = () =>
      Schema.Struct({
        plainArr: Schema.Array(Schema.Int),
        optSet: Sets.of(Schema.Option(Schema.Int)),
        ambig: Schema.Union([PlainSome, Schema.Option(Schema.String)]),
      })
    const State = shape()
    const Input = shape()
    // No path reaches `ambig`, which has two readings: the opaque body takes the stored value directly.
    const T = Transition.opaque({
      name: 'SetAll',
      state: State,
      input: Input,
      reads: ({ input }) => [input.plainArr, input.optSet, input],
      writes: ({ state }) => [state],
      run: (_state, input) => ({
        plainArr: input.plainArr,
        optSet: input.optSet,
        ambig: input.ambig,
      }),
    })
    const rng = mulberry32(2026120702)
    const plan = observedPlanOf(State)
    const mkSet = (): ReadonlySet<Option.Option<number>> => {
      const items: Array<Option.Option<number>> = []
      if (rng() > 0.3) items.push(Option.none())
      if (rng() > 0.3) items.push(Option.some(Math.floor(rng() * 5)))
      if (rng() > 0.5) items.push(Option.some(Math.floor(rng() * 5) + 5))
      return new Set(items)
    }
    const mkAmbig = (): typeof State.Type.ambig => {
      const r = rng()
      if (r < 0.34) return { _tag: 'Some', value: Math.floor(rng() * 100) }
      if (r < 0.67) return Option.some(`s${Math.floor(rng() * 10)}`)
      return Option.none()
    }
    let state: typeof State.Type = {
      plainArr: [1, 2],
      optSet: new Set([Option.some(1)]),
      ambig: { _tag: 'Some', value: 0 },
    }
    let pageState = toCompilePage(state)
    for (let step = 0; step < 50; step++) {
      const input: typeof Input.Type = {
        plainArr: Array.from({ length: Math.floor(rng() * 4) }, () => Math.floor(rng() * 10)),
        optSet: mkSet(),
        ambig: mkAmbig(),
      }
      const obs = Result.getOrThrow(Machine.stepObserved(T, state, input))
      const jsonWrites = JSON.parse(JSON.stringify(obs.writes))
      const repInterp = Machine.applyObserved(state, jsonWrites, { schema: State })
      const repLow = LoweredObserved.applyObserved(pageState, jsonWrites, { plan })
      expect(Array.isArray(repInterp.plainArr), `step ${step}: interp plainArr`).toBe(true)
      expect(
        Array.isArray((repLow as { readonly plainArr: unknown }).plainArr),
        `step ${step}: low plainArr`,
      ).toBe(true)
      expect(Schema.is(State)(repInterp), `step ${step}: Schema.is`).toBe(true)
      expect(Option.isOption(repInterp.ambig), `step ${step}: ambig Option identity`).toBe(
        Option.isOption(obs.state.ambig),
      )
      expect(normVal(repInterp), `step ${step}: interp`).toEqual(normVal(obs.state))
      expect(normVal(repLow), `step ${step}: low`).toEqual(normVal(toCompilePage(obs.state)))
      state = obs.state
      pageState = repLow
    }
  })
})

// ---------------------------------------------------------------------------
// H3: Compile.expr uses root Schema carried by Path nodes
// ---------------------------------------------------------------------------

describe('H3: Compile.expr follows root Schema for Option ancestors and Record/Array KeyedTables', () => {
  const Item = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })
  const Items = Arr.keyed(Item, i => i.id)
  const CompItem = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, v: Schema.Int })
  const CompItems = Arr.keyed(
    CompItem,
    Key.by(i => [i.org, i.seq]),
  )

  it('a rooted Node.Path without explicit read forms opens a page Option at its ancestor', () => {
    const State = Schema.Struct({ box: Schema.Option(Schema.Struct({ x: Schema.Int })) })
    const read = Expr.fromNode<typeof State.Type, number | null>(
      Node.Path({
        segments: ['box', 'x'],
        root: { at: [], ast: State.ast },
        ast: Option.some(Schema.Int.ast),
      }),
    )
    const compiled = Compile.expr(read)
    const page = { box: { _tag: 'Some' as const, value: { x: 7 } } }
    expect(Expr.evaluate(read, { box: Option.some({ x: 7 }) })).toBe(7)
    expect(compiled(page)).toEqual({ ok: true, value: 7 })
    expect(evalCompiledSource(Compile.source(compiled))(page)).toEqual({ ok: true, value: 7 })
  })

  it('H3 witness 1: Option ancestor unwrapped in Compile.expr and Compile.source', () => {
    const State = Schema.Struct({
      box: Schema.Option(Schema.Struct({ x: Schema.Int, items: Items })),
    })
    const p = Path.from(State)
    const eAdd = Num.add(p.box.x, 1)
    const eAny = Arr.any(p.box.items, r => Eq.is(r.id, '1'))

    for (const [label, expr] of [
      ['add', eAdd],
      ['any', eAny],
    ] as const) {
      const compiled = Compile.expr(expr as never)
      const fromSrc = evalCompiledSource(Compile.source(compiled))
      const envs: ReadonlyArray<typeof State.Type> = [
        { box: Option.some({ x: 10, items: Keyed.make(Items, [{ id: '1', v: 5 }]) }) },
        { box: Option.some({ x: -3, items: Keyed.make(Items, [{ id: '2', v: 9 }]) }) },
        { box: Option.none() },
      ]
      for (const env of envs) {
        const page = toCompilePage(env)
        const expected = evalAsAnswer(expr as never, env)
        expect(compiled(page as never), label).toEqual(expected)
        expect(fromSrc(page), `${label} source`).toEqual(expected)
      }
    }
  })

  it('H3 witness 2 & 3: KeyedTable inside Schema.Record and Schema.Array in Compile.expr', () => {
    const StateRec = Schema.Struct({
      dict: Schema.Record(Schema.String, Items),
      compDict: Schema.Record(Schema.String, CompItems),
    })
    const pRec = Path.from(StateRec)
    const exprRec = Arr.any(pRec.dict.a!, r => Eq.is(r.id, '1'))
    const exprCompRec = Arr.any(pRec.compDict.a!, r => Bool.and(Eq.is(r.org, 'x'), Eq.is(r.seq, 1)))

    const recEnv: typeof StateRec.Type = {
      dict: { a: Keyed.make(Items, [{ id: '1', v: 5 }]) },
      compDict: { a: Keyed.make(CompItems, [{ org: 'x', seq: 1, v: 7 }]) },
    }
    for (const expr of [exprRec, exprCompRec] as const) {
      const compiled = Compile.expr(expr as never)
      const fromSrc = evalCompiledSource(Compile.source(compiled))
      const page = toCompilePage(recEnv)
      const expected = evalAsAnswer(expr as never, recEnv)
      expect(compiled(page as never)).toEqual(expected)
      expect(fromSrc(page)).toEqual(expected)
    }

    const StateArr = Schema.Struct({
      groups: Schema.Array(Schema.Struct({ items: Items })),
    })
    const pArr = Path.from(StateArr)
    const group0Items = Path.compose(
      pArr.groups,
      Path.make<typeof StateArr.Type.groups, ReadonlyArray<typeof Item.Type>>(['0', 'items']),
    )
    const exprArr = Arr.any(group0Items, r => Eq.is(r.id, '1'))
    const arrEnv: typeof StateArr.Type = {
      groups: [{ items: Keyed.make(Items, [{ id: '1', v: 5 }]) }],
    }
    const compArr = Compile.expr(exprArr as never)
    const srcArr = evalCompiledSource(Compile.source(compArr))
    expect(compArr(toCompilePage(arrEnv) as never)).toEqual({ ok: true, value: true })
    expect(srcArr(toCompilePage(arrEnv))).toEqual({ ok: true, value: true })
  })

  it('H3 extra: Path.forEnv / Expr.in preserves Option ancestor and Record/Array KeyedTable, and unschematized paths refuse', () => {
    const State = Schema.Struct({
      box: Schema.Option(Schema.Struct({ x: Schema.Int })),
      dict: Schema.Record(Schema.String, Items),
    })
    const expr = Expr.in({ state: State }, ({ state }) =>
      Bool.and(
        Ord.gt(state.box.x, 0),
        Arr.any(state.dict.k!, r => Eq.is(r.id, '1')),
      ),
    )
    const compiled = Compile.expr(expr as never)
    const fromSrc = evalCompiledSource(Compile.source(compiled))
    const env = {
      state: {
        box: Option.some({ x: 5 }),
        dict: { k: Keyed.make(Items, [{ id: '1', v: 2 }]) },
      },
    }
    expect(compiled(toCompilePage(env) as never)).toEqual({ ok: true, value: true })
    expect(fromSrc(toCompilePage(env))).toEqual({ ok: true, value: true })

    // Unschematized Path.of has no root Schema to determine Option/Keyed positions -> LowerUnsupportedError.
    const unschematized = Num.add(Path.of<{ box: { x: number } }>().box.x, 1)
    expect(() => Compile.expr(unschematized)).toThrow(LowerUnsupportedError)
  })
})

// ---------------------------------------------------------------------------
// H4: Pairs.commutes on composite structured Key.by disjoint key fields
// ---------------------------------------------------------------------------

describe('H4: Pairs.commutes treats writes to any part of a key as writes to the key', () => {
  it('H4 witness: composite tuple Key.by patchWhere on disjoint key fields does not return True', () => {
    const Row = Schema.Struct({
      org: Text.wellFormed,
      seq: Text.wellFormed,
      a: Schema.Int,
      b: Schema.Int,
    })
    const Rows = Arr.keyed(
      Row,
      Key.by(r => [r.org, r.seq]),
    )
    const State = Schema.Struct({ rows: Rows })
    const TA = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.a, 1),
          () => ({ org: 'x' }),
        ),
      ],
    })
    const TB = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.b, 1),
          () => ({ seq: 'y' }),
        ),
      ],
    })
    expect(Verdict.isUnknown(Pairs.commutes(TA, TB))).toBe(true)

    // Confirm the concrete counterexample indeed differs by order (TA then TB refuses, TB then TA succeeds).
    const s0 = {
      rows: Keyed.make(Rows, [
        { org: 'x', seq: 'q', a: 0, b: 0 },
        { org: 'p', seq: 'q', a: 1, b: 1 },
      ]),
    }
    const ab1 = Transition.step(TA, s0, {})
    const ba1 = Transition.step(TB, s0, {})
    const ba2 = Result.isSuccess(ba1) ? Transition.step(TA, ba1.success.state, {}) : ba1
    expect(Result.isFailure(ab1)).toBe(true)
    expect(Result.isSuccess(ba2)).toBe(true)

    // Disjoint non-key fields on the same composite-keyed list still commute.
    const TNonKeyA = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.org, 'x'),
          () => ({ a: 2 }),
        ),
      ],
    })
    const TNonKeyB = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.seq, 'q'),
          () => ({ b: 3 }),
        ),
      ],
    })
    expect(Verdict.isTrue(Pairs.commutes(TNonKeyA, TNonKeyB))).toBe(true)
  })

  it('H4 extra: composite struct Key.by and union keyed lists reject disjoint key-part writes', () => {
    const Row = Schema.Struct({
      org: Text.wellFormed,
      seq: Text.wellFormed,
      a: Schema.Int,
      b: Schema.Int,
    })
    const StructRows = Arr.keyed(
      Row,
      Key.by(r => ({ k1: r.org, k2: r.seq })),
    )
    const State = Schema.Struct({ rows: StructRows })
    const TA = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.a, 1),
          () => ({ org: 'x' }),
        ),
      ],
    })
    const TB = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          r => Eq.is(r.b, 1),
          () => ({ seq: 'y' }),
        ),
      ],
    })
    expect(Verdict.isUnknown(Pairs.commutes(TA, TB))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H5 & H6: Machine.each lifting Transition.replace over optionalKey & Compile Absent
// ---------------------------------------------------------------------------

describe('H5 & H6: Machine.each omitNull on replace and Compile handling of Absent', () => {
  const Row = Schema.Struct({
    id: Text.wellFormed,
    v: Schema.Int,
    opt: Schema.optionalKey(Schema.Int),
    optNull: Schema.optionalKey(Schema.NullOr(Schema.Int)),
    optOpt: Schema.optionalKey(Schema.Option(Schema.Int)),
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const State = Schema.Struct({ rows: Rows })

  it('H5 witness: Machine.each lifts Transition.replace null onto optionalKey as key deletion', () => {
    const childT = Transition.make({
      state: Row,
      input: Schema.Struct({
        opt: Schema.NullOr(Schema.Int),
        optNull: Schema.NullOr(Schema.Int),
      }),
      apply: ({ state, input }) => [
        Transition.replace(state, Row, {
          id: state.id,
          v: Num.add(state.v, 1),
          opt: input.opt as never,
          optNull: input.optNull,
        }),
      ],
    })
    const childM = Machine.make({ state: Row, transitions: { rep: childT } })
    const lifted = Machine.each(Path.from(State).rows, childM).transitions.rep

    const row0: typeof Row.Type = {
      id: '1',
      v: 10,
      opt: 5,
      optNull: 8,
      optOpt: Option.some(3),
    }
    const s0: typeof State.Type = { rows: Keyed.make(Rows, [row0]) }

    // Writing null to optionalKey(Int) deletes it; optionalKey(NullOr(Int)) keeps null; omitted optionalKey(Option(Int)) deletes it.
    const childRes = Result.getOrThrow(Transition.step(childT, row0, { opt: null, optNull: null }))
    const eachRes = Result.getOrThrow(
      Transition.step(lifted, s0, { id: '1', opt: null, optNull: null }),
    )
    const eachRow = eachRes.state.rows.toArray()[0]!
    expect(Schema.is(Row)(childRes.state)).toBe(true)
    expect(Schema.is(Row)(eachRow)).toBe(true)
    expect(Object.hasOwn(eachRow, 'opt')).toBe(false)
    expect(Object.hasOwn(eachRow, 'optOpt')).toBe(false)
    expect(Object.hasOwn(eachRow, 'optNull')).toBe(true)
    expect(eachRow.optNull).toBe(null)
    expect(eachRow).toEqual(childRes.state)

    // Non-null value writes normally.
    const childVal = Result.getOrThrow(Transition.step(childT, row0, { opt: 42, optNull: 9 }))
    const eachVal = Result.getOrThrow(Transition.step(lifted, s0, { id: '1', opt: 42, optNull: 9 }))
    expect(eachVal.state.rows.toArray()[0]).toEqual(childVal.state)

    // In-process Compile, printed Compile.source, and observed replay all agree.
    const comp = Compile.transition(lifted)
    const src = Compile.source(comp)
    const lowered = evalCompiledSource(src)
    for (const inp of [
      { id: '1', opt: null, optNull: null },
      { id: '1', opt: 42, optNull: 9 },
    ] as const) {
      const expected = stepAsOutcome(lifted, s0, inp)
      const sPage = toCompilePage(s0)
      const inProc = comp(sPage as never, inp as never)
      const fromSrc = lowered(sPage, inp) as Lowered.Outcome<unknown, unknown>
      expect(normOutcome(inProc)).toEqual(normOutcome(expected))
      expect(normOutcome(fromSrc)).toEqual(normOutcome(expected))
      if (inProc.ok) {
        const row = (
          inProc.state as { readonly rows: Lowered.KeyedTable }
        ).rows.toArray()[0] as Record<string, unknown>
        expect(Object.hasOwn(row, 'opt')).toBe(inp.opt !== null)
        expect(Object.hasOwn(row, 'optOpt')).toBe(false)
      }
    }
  })

  it('H6 witness: Compile.transition and Compile.source delete omitted optionalKey without leaking Absent symbol', () => {
    const childT = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.replace(state, Row, { id: state.id, v: Num.add(state.v, 1) }),
      ],
    })
    const childM = Machine.make({ state: Row, transitions: { repOmit: childT } })
    const lifted = Machine.each(Path.from(State).rows, childM).transitions.repOmit

    // Node.key succeeds on the lifted write containing Lit(Absent).
    expect(() => Node.key(Path.nodeOf(lifted.writes[0]!.value))).not.toThrow()

    const s0: typeof State.Type = {
      rows: Keyed.make(Rows, [{ id: '1', v: 10, opt: 5, optNull: 8, optOpt: Option.some(3) }]),
    }
    const sPage = toCompilePage(s0)
    const comp = Compile.transition(lifted)
    const src = Compile.source(comp)
    expect(src).toContain('ABSENT')
    const lowered = evalCompiledSource(src)

    const expected = stepAsOutcome(lifted, s0, { id: '1' })
    const inProc = comp(sPage as never, { id: '1' } as never)
    const fromSrc = lowered(sPage, { id: '1' }) as Lowered.Outcome<unknown, unknown>

    expect(normOutcome(inProc)).toEqual(normOutcome(expected))
    expect(normOutcome(fromSrc)).toEqual(normOutcome(expected))
    expect(inProc.ok).toBe(true)
    if (inProc.ok) {
      const row = (
        inProc.state as { readonly rows: Lowered.KeyedTable }
      ).rows.toArray()[0] as Record<string, unknown>
      expect(Object.hasOwn(row, 'opt')).toBe(false)
      expect(Object.hasOwn(row, 'optNull')).toBe(false)
      expect(Object.hasOwn(row, 'optOpt')).toBe(false)
    }

    // Observed replay agrees too (including JSON round-trip).
    const obs = Result.getOrThrow(Machine.stepObserved(lifted, s0, { id: '1' }))
    const jsonWrites = JSON.parse(JSON.stringify(obs.writes))
    const repInterp = Machine.applyObserved(s0, jsonWrites, { schema: State })
    const repLow = LoweredObserved.applyObserved(sPage, jsonWrites, {
      plan: observedPlanOf(State),
    })
    expect(normVal(repInterp)).toEqual(normVal(obs.state))
    expect(normVal(repLow)).toEqual(normVal(toCompilePage(obs.state)))
  })
})

// ---------------------------------------------------------------------------
// Seeded property: Compile.expr / Compile.source / Expr.evaluate &
//                  Compile.transition / Compile.source / Transition.step
// ---------------------------------------------------------------------------

describe('seeded agreement properties (Compile vs Compile.source vs interpreter)', () => {
  const Sub = Schema.Struct({
    sid: Text.wellFormed,
    n: Schema.Int,
    tag: Schema.Option(Text.wellFormed),
  })
  const Subs = Arr.keyed(Sub, s => s.sid)
  const Row = Schema.Struct({
    id: Text.wellFormed,
    v: Schema.Int,
    opt: Schema.optionalKey(Schema.Int),
    box: Schema.Option(Schema.Struct({ score: Schema.Int, subs: Subs })),
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const PropState = Schema.Struct({
    rows: Rows,
    tup: Schema.Tuple([Rows, Schema.Option(Schema.Struct({ k: Schema.Int }))]),
    groups: Schema.Array(Schema.Struct({ items: Subs })),
    dict: Schema.Record(Schema.String, Subs),
    optBox: Schema.Option(Schema.Struct({ n: Schema.Int, items: Subs })),
  })

  const makeState = (rng: () => number): typeof PropState.Type => {
    const mkSub = (sid: string): typeof Sub.Type => ({
      sid,
      n: Math.floor(rng() * 10) - 2,
      tag: rng() > 0.4 ? Option.some(pick(rng, ['a', 'b'])) : Option.none(),
    })
    const mkSubs = () =>
      Keyed.make(Subs, rng() > 0.25 ? [mkSub('s1'), ...(rng() > 0.4 ? [mkSub('s2')] : [])] : [])
    const mkRow = (id: string): typeof Row.Type => ({
      id,
      v: Math.floor(rng() * 20) - 5,
      ...(rng() > 0.4 ? { opt: Math.floor(rng() * 10) } : {}),
      box:
        rng() > 0.35
          ? Option.some({ score: Math.floor(rng() * 10), subs: mkSubs() })
          : Option.none(),
    })
    const mkRows = () => Keyed.make(Rows, [mkRow('r1'), ...(rng() > 0.3 ? [mkRow('r2')] : [])])
    return {
      rows: mkRows(),
      tup: [mkRows(), rng() > 0.4 ? Option.some({ k: Math.floor(rng() * 10) }) : Option.none()],
      groups: rng() > 0.2 ? [{ items: mkSubs() }] : [],
      dict: rng() > 0.2 ? { a: mkSubs(), b: mkSubs() } : {},
      optBox:
        rng() > 0.35 ? Option.some({ n: Math.floor(rng() * 10), items: mkSubs() }) : Option.none(),
    }
  }

  it('Compile.expr agrees with Compile.source and Expr.evaluate across 120 generated cases', () => {
    const p = Path.from(PropState)
    const group0Subs = Path.compose(
      p.groups,
      Path.make<typeof PropState.Type.groups, ReadonlyArray<typeof Sub.Type>>(['0', 'items']),
    )
    const exprs: ReadonlyArray<Expr.Expr<typeof PropState.Type, unknown>> = [
      Num.add(p.optBox.n, 1),
      Num.add(p.tup[1].k, 2),
      Arr.any(p.optBox.items, s => Eq.is(s.sid, 's1')),
      Arr.count(p.dict.a!, s => Ord.gt(s.n, 2)),
      Arr.every(group0Subs, s => Opt.isSome(s.tag)),
      Arr.any(p.rows, r => Ord.gt(r.box.score, 3)),
      Arr.any(p.rows, r => Arr.any(r.box.subs, s => Eq.is(s.tag, 'a'))),
      Arr.count(p.tup[0], r => Bool.and(Ord.gt(r.v, 0), Opt.isSome(r.opt))),
      Opt.getOrElse(p.optBox.n, 0),
      Str.concat(
        Opt.getOrElse(
          Arr.find(
            p.dict.a!,
            s => Eq.is(s.sid, 's1'),
            s => s.tag,
          ),
          'none',
        ),
        '!',
      ),
    ]
    const compiled = exprs.map(e => {
      const fn = Compile.expr(e as never)
      return { expr: e, fn, lowered: evalCompiledSource(Compile.source(fn)) }
    })

    const rng = mulberry32(2026120703)
    let cases = 0
    for (let i = 0; i < 12; i++) {
      const env = makeState(rng)
      const page = toCompilePage(env)
      for (const { expr, fn, lowered } of compiled) {
        const expected = evalAsAnswer(expr as never, env)
        const inProc = fn(page as never)
        const fromSrc = lowered(page) as Lowered.Answer<unknown>
        expect(normAnswer(inProc), `case ${cases}: in-proc vs eval`).toEqual(normAnswer(expected))
        expect(normAnswer(fromSrc), `case ${cases}: source vs in-proc`).toEqual(normAnswer(inProc))
        cases++
      }
    }
    expect(cases).toBe(120)
  })

  it('Compile.transition agrees with Compile.source and Transition.step across 100 generated cases', () => {
    const SimpleRow = Schema.Struct({
      id: Text.wellFormed,
      v: Schema.Int,
      opt: Schema.optionalKey(Schema.Int),
      optOpt: Schema.optionalKey(Schema.Option(Schema.Int)),
    })
    const SimpleRows = Arr.keyed(SimpleRow, r => r.id)
    const TState = Schema.Struct({
      rows: SimpleRows,
      tup: Schema.Tuple([SimpleRows, Schema.Option(Schema.Int)]),
      groups: Schema.Array(Schema.Struct({ items: SimpleRows })),
      // A struct, not a record: Compile declines a record's whole check (W12 item 66, row 226 D).
      dict: Schema.Struct({ a: SimpleRows }),
      optRows: Schema.Option(SimpleRows),
    })

    const childRepNull = Transition.make({
      state: SimpleRow,
      input: Schema.Struct({ opt: Schema.NullOr(Schema.Int) }),
      apply: ({ state, input }) => [
        Transition.replace(state, SimpleRow, {
          id: state.id,
          v: Num.add(state.v, 1),
          opt: input.opt as never,
        }),
      ],
    })
    const childRepOmit = Transition.make({
      state: SimpleRow,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.replace(state, SimpleRow, { id: state.id, v: Num.add(state.v, 2) }),
      ],
    })
    const eachM = Machine.each(
      Path.from(TState).rows,
      Machine.make({
        state: SimpleRow,
        transitions: { repNull: childRepNull, repOmit: childRepOmit },
      }),
    )

    const tPatchTup = Transition.make({
      state: TState,
      input: Schema.Struct({ id: Text.wellFormed, dv: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.tup[0], input.id, r => ({ v: Num.add(r.v, input.dv) })),
      ],
    })
    const tSetDict = Transition.make({
      state: TState,
      input: Schema.Struct({ rows: Schema.Array(SimpleRow) }),
      apply: ({ state, input }) => [Transition.set(state.dict.a!, input.rows as never)],
    })
    const tSetOptRows = Transition.make({
      state: TState,
      input: Schema.Struct({ rows: Schema.NullOr(Schema.Array(SimpleRow)) }),
      apply: ({ state, input }) => [Transition.set(state.optRows, input.rows as never)],
    })

    const transitions = [
      {
        name: 'each.repNull',
        tr: eachM.transitions.repNull,
        mkInput: (rng: () => number) => ({
          id: pick(rng, ['r1', 'r2', 'missing']),
          opt: rng() > 0.5 ? null : Math.floor(rng() * 10),
        }),
      },
      {
        name: 'each.repOmit',
        tr: eachM.transitions.repOmit,
        mkInput: (rng: () => number) => ({ id: pick(rng, ['r1', 'r2', 'missing']) }),
      },
      {
        name: 'patchTup',
        tr: tPatchTup,
        mkInput: (rng: () => number) => ({
          id: pick(rng, ['r1', 'r2', 'missing']),
          dv: Math.floor(rng() * 5) - 2,
        }),
      },
      {
        name: 'setDict',
        tr: tSetDict,
        mkInput: (rng: () => number) => ({
          rows:
            rng() > 0.25
              ? [{ id: 'r1', v: Math.floor(rng() * 10) }]
              : [
                  { id: 'r1', v: 1 },
                  { id: 'r1', v: 2 },
                ],
        }),
      },
      {
        name: 'setOptRows',
        tr: tSetOptRows,
        mkInput: (rng: () => number) => ({
          rows:
            rng() > 0.4 ? [{ id: 'r1', v: Math.floor(rng() * 10), optOpt: Option.some(1) }] : null,
        }),
      },
    ] as const

    const compiled = transitions.map(entry => {
      const fn = Compile.transition(entry.tr as never)
      return { ...entry, fn, lowered: evalCompiledSource(Compile.source(fn)) }
    })

    const rng = mulberry32(2026120704)
    const mkSimpleRows = () =>
      Keyed.make(SimpleRows, [
        {
          id: 'r1',
          v: Math.floor(rng() * 10),
          ...(rng() > 0.4 ? { opt: Math.floor(rng() * 5) } : {}),
          ...(rng() > 0.4 ? { optOpt: Option.some(Math.floor(rng() * 5)) } : {}),
        },
        ...(rng() > 0.3 ? [{ id: 'r2', v: Math.floor(rng() * 10) }] : []),
      ])

    let cases = 0
    for (let i = 0; i < 20; i++) {
      const s0: typeof TState.Type = {
        rows: mkSimpleRows(),
        tup: [mkSimpleRows(), rng() > 0.5 ? Option.some(1) : Option.none()],
        groups: [{ items: mkSimpleRows() }],
        dict: { a: mkSimpleRows() },
        optRows: rng() > 0.4 ? Option.some(mkSimpleRows()) : Option.none(),
      }
      const page = toCompilePage(s0)
      for (const entry of compiled) {
        const input = entry.mkInput(rng)
        const expected = stepAsOutcome(entry.tr as never, s0, input)
        const inProc = entry.fn(page as never, toCompilePage(input) as never)
        const fromSrc = entry.lowered(page, toCompilePage(input)) as Lowered.Outcome<
          unknown,
          unknown
        >
        expect(normOutcome(inProc), `${entry.name}#${i}: in-proc vs step`).toEqual(
          normOutcome(expected),
        )
        expect(normOutcome(fromSrc), `${entry.name}#${i}: source vs in-proc`).toEqual(
          normOutcome(inProc),
        )
        cases++
      }
    }
    expect(cases).toBe(100)
  })
})
