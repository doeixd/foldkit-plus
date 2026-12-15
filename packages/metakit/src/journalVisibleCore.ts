/**
 * Optimistic local state (`VisibleModel`) over a confirmed base state and an
 * ordered queue of pending commands, folded with zero emitted records and
 * maintained incrementally via `Change` plans and `Kept` pipelines.
 */
import { Data, Effect, Match, Option, Result } from 'effect'
import * as Change from './change.js'
import type { Plan, Plans } from './changeShape.js'
import { fallbackObservedWrites } from './historyRecord.js'
import type { AnyMachine, HistoryMode, SentCommand, StateOf } from './historyTypes.js'
import { whyToWire, type WhyWire } from './historyWire.js'
import { deltasFromObserved } from './keptDelta.js'
import {
  fromExpr as keptFromExpr,
  type CollectionPipeline,
  type FoldPipeline,
  type KeptPipeline,
} from './keptMake.js'
import { initPipeline, pipelineOutcome, stepPipeline, type PipelineState } from './keptPipeline.js'
import { entryAt, KeyedTable } from './keyedTable.js'
import { isClientArm } from './machineTypes.js'
import * as Node from './node.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import * as Path from './path.js'
import type { Expr } from './path.js'
import { stepObserved } from './transitionObserve.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import { step as runTransitionStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'

/** A pending command awaiting confirmation (holds no writes). */
export interface PendingIntent<M extends AnyMachine> {
  readonly id: string
  readonly command: SentCommand<M>
}

/** A pending intent dropped during fold or rebase (with redacted-stopped refusal wire). */
export interface RejectedIntent<M extends AnyMachine> {
  readonly id: string
  readonly command: SentCommand<M>
  readonly why: WhyWire
}

/** Error when `Visible.enqueue` receives a duplicate `id`. */
export class DuplicateIntentError extends Data.TaggedError('DuplicateIntentError')<{
  readonly id: string
}> {
  override get message(): string {
    return `[metakit/visible] duplicate pending intent id "${this.id}"`
  }
}

/** Specification of one derived value maintained alongside a `VisibleModel`. */
export interface DerivedSpec<S, A> {
  readonly expr: Expr<S, A>
  readonly kept?: FoldPipeline<any, A> | CollectionPipeline<any, A> | undefined
}

/** Computed derived values record matching `Specs`. */
export type DerivedValues<Specs extends Readonly<Record<string, DerivedSpec<any, any>>>> = {
  readonly [K in keyof Specs]: Specs[K] extends DerivedSpec<any, infer A> ? A : never
}

type SpecsOf<M extends AnyMachine> = Readonly<Record<string, DerivedSpec<StateOf<M>, any>>>
type KeptMap = Readonly<Record<string, PipelineState<any, any> | undefined>>

/** Optimistic visible state folded from `base` and `pending`. */
export interface VisibleModel<
  M extends AnyMachine,
  Specs extends SpecsOf<M> = Record<never, never>,
> {
  readonly machine: M
  readonly mode: HistoryMode
  readonly baseRevision: number
  readonly base: StateOf<M>
  readonly pending: ReadonlyArray<PendingIntent<M>>
  readonly state: StateOf<M>
  readonly derived: DerivedValues<Specs>
  readonly rejected: ReadonlyArray<RejectedIntent<M>>
}

interface KeptBinding {
  readonly sourcePath: ReadonlyArray<string>
  readonly pipeline: KeptPipeline<any, any>
}

interface VisibleInternal<M extends AnyMachine, Specs extends SpecsOf<M>> {
  readonly specs: Specs
  readonly plansByArm: ReadonlyMap<string, Readonly<Record<string, Plan<any>>>>
  readonly keptBindings: Readonly<Record<string, KeptBinding | undefined>>
  readonly baseDerived: DerivedValues<Specs>
  readonly baseKept: KeptMap
  readonly currentKept: KeptMap
}

// state: internal persistent snapshots keyed by VisibleModel instance identity.
const internalMap = new WeakMap<object, VisibleInternal<any, any>>()

const readInternal = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  vis: VisibleModel<M, Specs>,
) => {
  const int = internalMap.get(vis) as VisibleInternal<M, Specs> | undefined
  if (int === undefined)
    throw new Error('[metakit/visible] VisibleModel was not created by Visible.make')
  return int
}

const findRowsSourcePath = (node: Node.Node): ReadonlyArray<string> | undefined =>
  Node.$match(node, {
    Lit: () => undefined,
    Path: () => undefined,
    Opaque: () => undefined,
    Call: ({ args }) =>
      args.reduce<ReadonlyArray<string> | undefined>(
        (h, a) => h ?? findRowsSourcePath(a),
        undefined,
      ),
    If: ({ cond, then, otherwise }) =>
      findRowsSourcePath(cond) ?? findRowsSourcePath(then) ?? findRowsSourcePath(otherwise),
    Match: ({ on, cases, otherwise }) =>
      findRowsSourcePath(on) ??
      cases.reduce<ReadonlyArray<string> | undefined>(
        (h, [, b]) => h ?? findRowsSourcePath(b),
        undefined,
      ) ??
      Option.match(otherwise, { onNone: () => undefined, onSome: findRowsSourcePath }),
    Rows: ({ over }) => {
      const src = Node.rowsSource(over)
      if (src._tag === 'Path' && src.bound === undefined) {
        return src.segments.filter((s): s is string => typeof s === 'string')
      }
      return findRowsSourcePath(src)
    },
  })

const resolveKept = (spec: DerivedSpec<any, any>): KeptBinding | undefined => {
  if (spec.kept !== undefined) {
    let sourcePath: ReadonlyArray<string> | undefined
    try {
      sourcePath = keptFromExpr(spec.expr).sourcePath
    } catch {
      sourcePath = findRowsSourcePath(spec.expr.node)
    }
    return sourcePath === undefined ? undefined : { sourcePath, pipeline: spec.kept }
  }
  try {
    const ext = keptFromExpr(spec.expr)
    return { sourcePath: ext.sourcePath, pipeline: ext.pipeline }
  } catch {
    return undefined
  }
}

const readPath = (state: unknown, segs: ReadonlyArray<string>) =>
  Option.getOrUndefined(Path.get(Path.make<unknown, unknown>(segs), state))

const entriesOf = (col: unknown): ReadonlyArray<readonly [unknown, unknown]> => {
  if (col instanceof KeyedTable) {
    const out: Array<readonly [unknown, unknown]> = []
    for (let i = 0; i < col.size; i++) {
      const e = entryAt(col, i)
      out.push([e[1], e[2]])
    }
    return out
  }
  return Array.isArray(col) ? col.map((row, idx) => [idx, row] as const) : []
}

const initKept = (b: KeptBinding, state: unknown) =>
  initPipeline(b.pipeline, entriesOf(readPath(state, b.sourcePath)), state)

const writesOverlap = (writes: ReadonlyArray<ObservedWrite>, target: ReadonlyArray<string>) =>
  writes.some(w => {
    const len = Math.min(w.path.length, target.length)
    for (let i = 0; i < len; i++) if (w.path[i] !== target[i]) return false
    return true
  })

const evalDerivedAll = <S, Specs extends Readonly<Record<string, DerivedSpec<S, any>>>>(
  specs: Specs,
  state: S,
  keptStates: KeptMap,
  foreign?: ForeignImplementations,
): DerivedValues<Specs> => {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(specs)) {
    const pipe = keptStates[k]
    if (pipe !== undefined) {
      const outcome = pipelineOutcome(pipe)
      if (outcome._tag === 'Value') {
        out[k] = outcome.value
        continue
      }
    }
    out[k] = evalNode(specs[k]!.expr.node, state, foreign)
  }
  return Object.freeze(out) as DerivedValues<Specs>
}

const buildPlansByArm = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  machine: M,
  specs: Specs,
  provided?: Plans<any, any>,
) => {
  const map = new Map<string, Readonly<Record<string, Plan<any>>>>()
  const keys = Object.keys(specs)
  if (keys.length === 0) return map
  const sourcePlans: Plans<any, any> =
    provided ??
    Effect.runSync(
      Change.plans({
        transitions: Object.values(machine.transitions) as ReadonlyArray<any>,
        values: Object.fromEntries(keys.map(k => [k, specs[k]!.expr])) as any,
      }),
    )
  const tagByRef = new Map(Object.entries(machine.transitions).map(([t, a]) => [a, t] as const))
  for (const row of sourcePlans.rows) {
    const tr = row.transition as { readonly name?: unknown } | null
    const tag = tagByRef.get(tr) ?? (typeof tr?.name === 'string' ? tr.name : undefined)
    if (tag === undefined) continue
    const perKey: Record<string, Plan<any>> = {}
    const rp = row.plans as Readonly<Record<string, { readonly plan: Plan<any> }>>
    for (const k of keys) if (Object.hasOwn(rp, k)) perKey[k] = rp[k]!.plan
    map.set(tag, perKey)
  }
  return map
}

type StepOutcome<S> =
  | {
      readonly _tag: 'Admitted'
      readonly nextState: S
      readonly writes: ReadonlyArray<ObservedWrite>
    }
  | { readonly _tag: 'Refused'; readonly why: WhyWire }

const fallbackWhy: WhyWire = { _tag: 'Evaluation', reason: 'failed', at: '' }

const stepObservedRaw = stepObserved as (
  t: unknown,
  s: unknown,
  i: unknown,
  sup: unknown,
  opts: unknown,
) => Result.Result<
  { readonly state: any; readonly writes: ReadonlyArray<ObservedWrite> },
  { readonly why: import('./transitionStep.js').Why }
>

const stepOne = <M extends AnyMachine>(
  machine: M,
  mode: HistoryMode,
  state: StateOf<M>,
  intent: PendingIntent<M>,
  foreign?: ForeignImplementations,
): StepOutcome<StateOf<M>> => {
  const { arm: tag, input, supplied } = intent.command
  if (!Object.hasOwn(machine.transitions, tag)) {
    return { _tag: 'Refused', why: { _tag: 'UnknownMessage' } }
  }
  const tr = machine.transitions[tag] as Transition<StateOf<M>, unknown, unknown, unknown>
  if (mode === 'client' && !isClientArm(tr)) {
    return { _tag: 'Refused', why: { _tag: 'UnknownMessage' } }
  }
  const sup = (supplied ?? {}) as Readonly<Record<string, unknown>>
  const readerOpts = foreign === undefined ? undefined : { foreign }
  const stepped = stepObservedRaw(tr, state, input, sup, readerOpts)
  if (Result.isSuccess(stepped)) {
    return { _tag: 'Admitted', nextState: stepped.success.state, writes: stepped.success.writes }
  }
  const { why } = stepped.failure
  if (why._tag === 'Unobservable') {
    const fb = runTransitionStep(tr, state, input, sup, readerOpts)
    if (Result.isSuccess(fb)) {
      const nextState = fb.success.state
      return { _tag: 'Admitted', nextState, writes: fallbackObservedWrites(tr, state, nextState) }
    }
    const w = whyToWire(fb.failure.why, machine.stateSchema.ast)
    return { _tag: 'Refused', why: Result.isSuccess(w) ? w.success : fallbackWhy }
  }
  const w = whyToWire(why, machine.stateSchema.ast)
  return { _tag: 'Refused', why: Result.isSuccess(w) ? w.success : fallbackWhy }
}

const stepKept = (
  prevPipe: PipelineState<any, any>,
  beforeState: unknown,
  afterState: unknown,
  writes: ReadonlyArray<ObservedWrite>,
  listPath: ReadonlyArray<string>,
) => {
  const beforeCol = readPath(beforeState, listPath)
  const afterCol = readPath(afterState, listPath)
  if (!(beforeCol instanceof KeyedTable) || !(afterCol instanceof KeyedTable)) return Option.none()
  const stepped = stepPipeline(prevPipe, deltasFromObserved(listPath, beforeCol, afterCol, writes))
  return Match.valueTags(pipelineOutcome(stepped.state), {
    Value: ({ value }) => Option.some({ state: stepped.state, value }),
    Incomplete: () => Option.none(),
    Refused: () => Option.none(),
  })
}

const advanceDerived = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  int: VisibleInternal<M, Specs>,
  armTag: string,
  before: StateOf<M>,
  after: StateOf<M>,
  input: unknown,
  supplied: unknown,
  writes: ReadonlyArray<ObservedWrite>,
  prevDerived: DerivedValues<Specs>,
  prevKept: KeptMap,
  foreign?: ForeignImplementations,
) => {
  const keys = Object.keys(int.specs)
  if (keys.length === 0) return { derived: prevDerived, kept: prevKept }

  const armPlans = int.plansByArm.get(armTag)
  const beforeEnv = { state: before, input, supplied }
  const nextDerived: Record<string, unknown> = {}
  const nextKept: Record<string, PipelineState<any, any> | undefined> = {}

  for (const k of keys) {
    const spec = int.specs[k]!
    const plan = armPlans?.[k]
    const b = int.keptBindings[k]
    const prevPipe = prevKept[k]
    let pipeAfter = prevPipe
    let updatedViaRows = false
    let ranEvaluate = false

    const evalFresh = () => {
      ranEvaluate = true
      return evalNode(spec.expr.node, after, foreign)
    }

    nextDerived[k] =
      plan === undefined
        ? evalFresh()
        : Change.next(plan, {
            held: prevDerived[k],
            before: beforeEnv,
            evaluate: evalFresh,
            rows: listPath => {
              if (b === undefined || prevPipe === undefined) return evalFresh()
              const res = stepKept(prevPipe, before, after, writes, listPath)
              if (Option.isNone(res)) return evalFresh()
              pipeAfter = res.value.state
              updatedViaRows = true
              return res.value.value
            },
          })

    if (b !== undefined && !updatedViaRows) {
      const isTerm = plan !== undefined && plan._tag === 'Update' && plan.change._tag === 'Term'
      if (ranEvaluate || (isTerm && writesOverlap(writes, b.sourcePath))) {
        pipeAfter = initKept(b, after)
      }
    }
    nextKept[k] = pipeAfter
  }

  return { derived: Object.freeze(nextDerived) as DerivedValues<Specs>, kept: nextKept }
}

const EMPTY: ReadonlyArray<never> = Object.freeze([])

const wrap = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  data: VisibleModel<M, Specs>,
  int: VisibleInternal<M, Specs>,
): VisibleModel<M, Specs> => {
  const frozen = Object.freeze(data)
  internalMap.set(frozen, int)
  return frozen
}

const foldIntents = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  machine: M,
  mode: HistoryMode,
  base: StateOf<M>,
  baseRevision: number,
  intents: ReadonlyArray<PendingIntent<M>>,
  baseInt: Omit<VisibleInternal<M, Specs>, 'currentKept'>,
  foreign?: ForeignImplementations,
) => {
  let state = base
  let derived = baseInt.baseDerived
  let kept = baseInt.baseKept
  const pending: Array<PendingIntent<M>> = []
  const rejected: Array<RejectedIntent<M>> = []

  for (const intent of intents) {
    const res = stepOne(machine, mode, state, intent, foreign)
    if (res._tag === 'Refused') {
      rejected.push({ id: intent.id, command: intent.command, why: res.why })
      continue
    }
    const next = advanceDerived(
      { ...baseInt, currentKept: kept },
      intent.command.arm,
      state,
      res.nextState,
      intent.command.input,
      intent.command.supplied,
      res.writes,
      derived,
      kept,
      foreign,
    )
    state = res.nextState
    derived = next.derived
    kept = next.kept
    pending.push(intent)
  }

  return wrap(
    {
      machine,
      mode,
      baseRevision,
      base,
      pending: Object.freeze(pending),
      state,
      derived,
      rejected: Object.freeze(rejected),
    },
    { ...baseInt, currentKept: kept },
  )
}

/** Construct a `VisibleModel` from a confirmed `base` state. */
export const make = <M extends AnyMachine, const Specs extends SpecsOf<M> = Record<never, never>>(
  machine: M,
  base: NoInfer<StateOf<M>>,
  options?: {
    readonly baseRevision?: number
    readonly mode?: HistoryMode
    readonly derived?: Specs
    readonly plans?: Plans<any, any>
  },
): VisibleModel<M, Specs> => {
  const specs = (options?.derived ?? {}) as Specs
  const mode = options?.mode ?? 'host'
  const baseRevision = options?.baseRevision ?? 0
  const plansByArm = buildPlansByArm(machine, specs, options?.plans)
  const keptBindings: Record<string, KeptBinding | undefined> = {}
  const baseKept: Record<string, PipelineState<any, any> | undefined> = {}
  for (const k of Object.keys(specs)) {
    const b = resolveKept(specs[k]!)
    keptBindings[k] = b
    baseKept[k] = b === undefined ? undefined : initKept(b, base)
  }
  const baseDerived = evalDerivedAll(specs, base, baseKept)
  const int: VisibleInternal<M, Specs> = {
    specs,
    plansByArm,
    keptBindings,
    baseDerived,
    baseKept,
    currentKept: baseKept,
  }
  return wrap(
    {
      machine,
      mode,
      baseRevision,
      base,
      pending: EMPTY,
      state: base,
      derived: baseDerived,
      rejected: EMPTY,
    },
    int,
  )
}

/** Optimistically enqueue one pending intent with zero emitted records. */
export const enqueue = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  visible: VisibleModel<M, Specs>,
  intent: PendingIntent<M>,
  options?: { readonly foreign?: ForeignImplementations },
): Result.Result<VisibleModel<M, Specs>, DuplicateIntentError> => {
  if (typeof intent.id !== 'string' || intent.id.length === 0) {
    throw new Error('[metakit/visible] pending intent id must be a non-empty string')
  }
  if (visible.pending.some(p => p.id === intent.id)) {
    return Result.fail(new DuplicateIntentError({ id: intent.id }))
  }
  const int = readInternal(visible)
  const res = stepOne(visible.machine, visible.mode, visible.state, intent, options?.foreign)
  if (res._tag === 'Refused') {
    return Result.succeed(
      wrap(
        {
          ...visible,
          rejected: Object.freeze([{ id: intent.id, command: intent.command, why: res.why }]),
        },
        int,
      ),
    )
  }
  const { derived, kept } = advanceDerived(
    int,
    intent.command.arm,
    visible.state,
    res.nextState,
    intent.command.input,
    intent.command.supplied,
    res.writes,
    visible.derived,
    int.currentKept,
    options?.foreign,
  )
  return Result.succeed(
    wrap(
      {
        ...visible,
        pending: Object.freeze([...visible.pending, intent]),
        state: res.nextState,
        derived,
        rejected: EMPTY,
      },
      { ...int, currentKept: kept },
    ),
  )
}

/** Drop a pending intent by `id` and re-fold from base. */
export const drop = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  visible: VisibleModel<M, Specs>,
  intentId: string,
  options?: { readonly foreign?: ForeignImplementations },
): VisibleModel<M, Specs> => {
  const int = readInternal(visible)
  const remaining = visible.pending.filter(p => p.id !== intentId)
  if (remaining.length === visible.pending.length) {
    return wrap({ ...visible, rejected: EMPTY }, int)
  }
  return foldIntents(
    visible.machine,
    visible.mode,
    visible.base,
    visible.baseRevision,
    remaining,
    int,
    options?.foreign,
  )
}

/** Rebase `visible` onto a newly confirmed `nextBase`, dropping `confirmedIds` and re-folding. */
export const rebase = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  visible: VisibleModel<M, Specs>,
  nextBase: NoInfer<StateOf<M>>,
  nextBaseRevision: number,
  options?: {
    readonly confirmedIds?: ReadonlySet<string>
    readonly confirmedWrites?: ReadonlyArray<ObservedWrite>
    readonly foreign?: ForeignImplementations
  },
): VisibleModel<M, Specs> => {
  const int = readInternal(visible)
  const remaining =
    options?.confirmedIds === undefined
      ? visible.pending
      : visible.pending.filter(p => !options.confirmedIds!.has(p.id))

  const nextBaseKept: Record<string, PipelineState<any, any> | undefined> = {}
  const cw = options?.confirmedWrites
  for (const k of Object.keys(int.specs)) {
    const b = int.keptBindings[k]
    if (b === undefined) {
      nextBaseKept[k] = undefined
      continue
    }
    const prevPipe = int.baseKept[k]
    if (cw !== undefined && prevPipe !== undefined) {
      const res = stepKept(prevPipe, visible.base, nextBase, cw, b.sourcePath)
      if (Option.isSome(res)) {
        nextBaseKept[k] = res.value.state
        continue
      }
    }
    nextBaseKept[k] = initKept(b, nextBase)
  }

  const nextBaseDerived = evalDerivedAll(int.specs, nextBase, nextBaseKept, options?.foreign)
  return foldIntents(
    visible.machine,
    visible.mode,
    nextBase,
    nextBaseRevision,
    remaining,
    {
      specs: int.specs,
      plansByArm: int.plansByArm,
      keptBindings: int.keptBindings,
      baseDerived: nextBaseDerived,
      baseKept: nextBaseKept,
    },
    options?.foreign,
  )
}
