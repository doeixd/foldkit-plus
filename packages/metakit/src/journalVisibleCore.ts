/**
 * Optimistic local state (`VisibleModel`) over a confirmed base state and an
 * ordered queue of pending commands, folded with zero emitted records and
 * maintained incrementally via `Change` plans and `Kept` pipelines.
 */
import { reading, type Copying } from './copyWalk.js'
import { nodeOf } from './term.js'
import { partOf, readerOptions } from './optionReads.js'
import { Data, Option, Result } from 'effect'
import * as Change from './change.js'
import type { Plan, Plans } from './changeShape.js'
import { partCopy, stepWritten } from './historyRecord.js'
import type { AnyMachine, HistoryMode, SentCommand, StateOf } from './historyTypes.js'
import { whyToWire, type WhyWire } from './historyWire.js'
import { intentIdIssue } from './journalTypes.js'
import {
  allWritesWithin,
  buildPlansByArm,
  evalDerivedAll,
  initKept,
  nullDict,
  putOwn,
  resolveKept,
  snapshotSpecs,
  stepKept,
  writesOverlap,
  type DerivedSpec,
  type DerivedValues,
  type KeptBinding,
  type KeptMap,
  type SpecsOf,
} from './journalVisibleKept.js'
import type { PipelineState } from './keptPipeline.js'
import { isClientArm } from './machineTypes.js'
import type { Authentic } from './made.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'

export type { DerivedSpec, DerivedValues }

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

interface VisibleInternal<M extends AnyMachine, Specs extends SpecsOf<M>> {
  readonly specs: Specs
  readonly foreign: Authentic<ForeignImplementations> | undefined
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

type StepOutcome<S> =
  | {
      readonly _tag: 'Admitted'
      readonly nextState: S
      /** None where a written value is one no history holds: which places changed is then not known. */
      readonly writes: Option.Option<ReadonlyArray<ObservedWrite>>
    }
  | { readonly _tag: 'Refused'; readonly why: WhyWire }

const fallbackWhy: WhyWire = { _tag: 'Evaluation', reason: 'failed', at: '' }

const stepOne = <M extends AnyMachine>(
  machine: M,
  mode: HistoryMode,
  state: StateOf<M>,
  intent: PendingIntent<M>,
  foreign: Authentic<ForeignImplementations> | undefined,
  whole: boolean,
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
  const stepped = stepWritten(tr, state, input, sup, readerOpts)
  if (Result.isSuccess(stepped)) {
    if (!whole) return { _tag: 'Refused', why: { _tag: 'Input' } }
    return { _tag: 'Admitted', nextState: stepped.success.state, writes: stepped.success.writes }
  }
  const { why } = stepped.failure
  const w = whyToWire(why, machine.stateSchema.ast)
  return { _tag: 'Refused', why: Result.isSuccess(w) ? w.success : fallbackWhy }
}

/**
 * The intent a visible model keeps: its parts read once, with copies of what
 * the arm takes, so a rebase replays what was stepped whatever the caller does
 * to its own. `whole` is false where a part could not be read so, which its
 * stage refuses.
 */
const ownIntent = <M extends AnyMachine>(
  machine: M,
  given: PendingIntent<M>,
): { readonly intent: PendingIntent<M>; readonly whole: boolean } => {
  const { id, command } = given
  const { _tag, arm, input, supplied } = command
  if (!Object.hasOwn(machine.transitions, arm)) {
    // cast: the command's own parts, each read once
    return {
      intent: { id, command: { _tag, arm, input, supplied } as SentCommand<M> },
      whole: true,
    }
  }
  const { inputSchema, suppliedSchema } = machine.transitions[arm] as Transition<
    StateOf<M>,
    unknown,
    unknown,
    unknown
  >
  const inputCopy = partCopy(inputSchema, input)
  const suppliedCopy = partCopy(suppliedSchema, supplied ?? {})
  return {
    intent: {
      id,
      // cast: the command's own parts, with a copy for each its arm's Schema could read
      command: {
        _tag,
        arm,
        input: Option.getOrElse(inputCopy, () => input),
        supplied: Option.getOrElse(suppliedCopy, () => supplied),
      } as SentCommand<M>,
    },
    whole: Option.isSome(inputCopy) && Option.isSome(suppliedCopy),
  }
}

const advanceDerived = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  int: VisibleInternal<M, Specs>,
  armTag: string,
  before: StateOf<M>,
  after: StateOf<M>,
  input: unknown,
  supplied: unknown,
  wrote: Option.Option<ReadonlyArray<ObservedWrite>>,
  prevDerived: DerivedValues<Specs>,
) => {
  const { currentKept: prevKept, foreign } = int
  const keys = Object.keys(int.specs)
  if (keys.length === 0) return { derived: prevDerived, kept: prevKept }

  const reads = reading()
  const armPlans = int.plansByArm.get(armTag)
  const beforeEnv = { state: before, input, supplied }
  const nextDerived: Record<string, unknown> = {}
  const nextKept = nullDict<PipelineState<any, any> | undefined>()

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
      return evalNode(nodeOf(spec.expr), after, foreign, reads)
    }

    const val =
      plan === undefined
        ? evalFresh()
        : Change.next(plan, {
            held: prevDerived[k],
            before: beforeEnv,
            evaluate: evalFresh,
            rows: listPath => {
              const writes = Option.filter(wrote, all => allWritesWithin(all, listPath))
              if (b === undefined || prevPipe === undefined || Option.isNone(writes)) {
                return evalFresh()
              }
              const res = stepKept(
                prevPipe,
                before,
                after,
                writes.value,
                listPath,
                b.sourcePath,
                reads,
              )
              if (Option.isNone(res)) return evalFresh()
              pipeAfter = res.value.state
              updatedViaRows = true
              return res.value.value
            },
          })
    putOwn(nextDerived, k, val)

    if (
      b !== undefined &&
      !updatedViaRows &&
      (ranEvaluate || !Option.exists(wrote, all => !writesOverlap(all, b.sourcePath)))
    ) {
      pipeAfter = initKept(b, after, reads)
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
  baseInt: VisibleInternal<M, Specs>,
) => {
  let state = base
  let derived = baseInt.baseDerived
  let kept = baseInt.baseKept
  const pending: Array<PendingIntent<M>> = []
  const rejected: Array<RejectedIntent<M>> = []

  for (const intent of intents) {
    const res = stepOne(machine, mode, state, intent, baseInt.foreign, true)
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

/** The kept values of a confirmed state, worked out from that state and nothing else. */
const keptOver = (
  bindings: Readonly<Record<string, KeptBinding | undefined>>,
  base: unknown,
  reads: Copying,
): KeptMap => {
  const kept = nullDict<PipelineState<any, any> | undefined>()
  for (const k of Object.keys(bindings)) {
    const b = bindings[k]
    kept[k] = b === undefined ? undefined : initKept(b, base, reads)
  }
  return kept
}

// A kept row term captures its implementation table at extraction. Reuse
// the binding only while that table and the expressions stay the same.
const bindBase = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  specs: Specs,
  plansByArm: VisibleInternal<M, Specs>['plansByArm'],
  base: StateOf<M>,
  foreign: Authentic<ForeignImplementations> | undefined,
  previous?: VisibleInternal<M, Specs>,
): VisibleInternal<M, Specs> => {
  let keptBindings: VisibleInternal<M, Specs>['keptBindings']
  if (previous === undefined || previous.foreign !== foreign) {
    const fresh = nullDict<KeptBinding | undefined>()
    for (const k of Object.keys(specs)) fresh[k] = resolveKept(specs[k]!, plansByArm, k, foreign)
    keptBindings = fresh
  } else keptBindings = previous.keptBindings
  const reads = reading()
  const baseKept = keptOver(keptBindings, base, reads)
  const baseDerived = evalDerivedAll(specs, base, baseKept, reads, foreign)
  return {
    foreign,
    specs,
    plansByArm,
    keptBindings,
    baseDerived,
    baseKept,
    currentKept: baseKept,
  }
}

const underTable = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  visible: VisibleModel<M, Specs>,
  foreign: Authentic<ForeignImplementations> | undefined,
) => {
  const prior = readInternal(visible)
  if (prior.foreign === foreign) return { int: prior, derived: visible.derived }
  const int = bindBase<M, Specs>(prior.specs, prior.plansByArm, visible.base, foreign)
  if (visible.state === visible.base) return { int, derived: int.baseDerived }
  const reads = reading()
  const currentKept = keptOver(int.keptBindings, visible.state, reads)
  const derived = evalDerivedAll(int.specs, visible.state, currentKept, reads, foreign)
  return { int: { ...int, currentKept }, derived }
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
    readonly foreign?: ForeignImplementations
  },
): VisibleModel<M, Specs> => {
  const { foreign } = readerOptions(options)
  // cast: the snapshot retains each key's original expression and optional pipeline.
  const specs = snapshotSpecs(partOf(options, 'derived')) as Specs
  const mode = partOf(options, 'mode') ?? 'host'
  const baseRevision = partOf(options, 'baseRevision') ?? 0
  const plansByArm = buildPlansByArm(machine, specs, partOf(options, 'plans'))
  const int = bindBase<M, Specs>(specs, plansByArm, base, foreign)
  return wrap(
    {
      machine,
      mode,
      baseRevision,
      base,
      pending: EMPTY,
      state: base,
      derived: int.baseDerived,
      rejected: EMPTY,
    },
    int,
  )
}

/** Optimistically enqueue one pending intent with zero emitted records. */
export const enqueue = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  visible: VisibleModel<M, Specs>,
  given: PendingIntent<M>,
  options?: { readonly foreign?: ForeignImplementations },
): Result.Result<VisibleModel<M, Specs>, DuplicateIntentError> => {
  const { foreign } = readerOptions(options)
  const { intent, whole } = ownIntent(visible.machine, given)
  const idIssue = intentIdIssue(intent.id)
  if (idIssue !== undefined) {
    throw new Error(`[metakit/visible] pending intent ${idIssue}`)
  }
  if (visible.pending.some(p => p.id === intent.id)) {
    return Result.fail(new DuplicateIntentError({ id: intent.id }))
  }
  const { int, derived: previous } = underTable(visible, foreign)
  const res = stepOne(visible.machine, visible.mode, visible.state, intent, foreign, whole)
  if (res._tag === 'Refused') {
    return Result.succeed(
      wrap(
        {
          ...visible,
          derived: previous,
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
    previous,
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
  const { foreign } = readerOptions(options)
  const remaining = visible.pending.filter(p => p.id !== intentId)
  if (remaining.length === visible.pending.length) {
    const { int, derived } = underTable(visible, foreign)
    return wrap({ ...visible, derived, rejected: EMPTY }, int)
  }
  const int = readInternal(visible)
  return foldIntents(
    visible.machine,
    visible.mode,
    visible.base,
    visible.baseRevision,
    remaining,
    int.foreign === foreign
      ? int
      : bindBase<M, Specs>(int.specs, int.plansByArm, visible.base, foreign),
  )
}

/** Rebase `visible` onto a newly confirmed `nextBase`, dropping `confirmedIds` and re-folding. */
export const rebase = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  visible: VisibleModel<M, Specs>,
  nextBase: NoInfer<StateOf<M>>,
  nextBaseRevision: number,
  options?: {
    readonly confirmedIds?: ReadonlySet<string>
    readonly foreign?: ForeignImplementations
  },
): VisibleModel<M, Specs> => {
  const { foreign } = readerOptions(options)
  const int = readInternal(visible)
  const confirmed = options?.confirmedIds
  const remaining =
    confirmed === undefined ? visible.pending : visible.pending.filter(p => !confirmed.has(p.id))

  const next = bindBase(int.specs, int.plansByArm, nextBase, foreign, int)
  return foldIntents(visible.machine, visible.mode, nextBase, nextBaseRevision, remaining, next)
}
