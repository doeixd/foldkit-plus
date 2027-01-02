/**
 * Public types, tagged result enums, cycle-safe `canonicalStateKey`, bounds
 * resolution, and phase coverage tracking for bounded BFS exploration.
 */
import { Data, Option, Redacted, Schema } from 'effect'
import type { Authentic } from './made.js'
import { isEffectRedacted } from './effectValue.js'
import { heldOption } from './heldOption.js'
import type * as History from './history.js'
import { phaseTable, type PhaseNameOf, type PhaseTable, type Placed } from './machinePhaseGraph.js'
import type { Phase } from './machinePhases.js'
import type { ForeignImplementations } from './ops/eval.js'
import * as Path from './path.js'
import { isHeldList } from './pathStore.js'
import { regExpKey } from './platform.js'
import type {
  ArmAssumption,
  ArmInputSummary,
  AssumptionSummary,
  DrawnArm,
} from './temporalInputs.js'

import type { Transition } from './transitionShape.js'

export type StateArm<M extends History.AnyMachine> = Transition<
  History.StateOf<M>,
  unknown,
  unknown,
  unknown
>

export interface PreparedExploration<M extends History.AnyMachine> {
  readonly seed: number
  readonly mode: History.HistoryMode
  readonly bounds: ResolvedBounds
  readonly starts: ReadonlyArray<History.StateOf<M>>
  readonly startsExhaustive: boolean
  readonly activeArms: ReadonlyArray<readonly [History.TagOf<M>, StateArm<M>]>
  readonly drawnArms: ReadonlyArray<DrawnArm<History.TagOf<M>>>
  readonly invariants: ReadonlyArray<History.StatePredicate<M>>
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly assumptionDetails: ReadonlyArray<AssumptionSummary>
  readonly foreignImpls: Authentic<ForeignImplementations> | undefined
}

export interface HostedExploration<M extends History.AnyMachine> extends PreparedExploration<M> {
  readonly foreignImpls: Authentic<ForeignImplementations>
}

/** Resource bounds for bounded BFS exploration and generation. */
export interface ExploreBounds {
  /** Maximum BFS depth (admitted transitions from start). Default: 8. */
  readonly maxDepth?: number
  /** Maximum distinct reachable states kept (enforced on enqueue). Default: 500. */
  readonly maxStates?: number
  /** Maximum total reference step evaluations. Default: 5_000. */
  readonly maxSteps?: number
  /** Maximum `(input, supplied)` pairs per arm when not finitely enumerated. Default: 12. */
  readonly maxInputsPerArm?: number
  /** Maximum cardinality for exact finite enumeration via `Shape.valuesOf`. Default: 32. */
  readonly finiteCap?: number
  /** Maximum start states drawn from `assumptions.start` or accepted in `from`. Default: `Math.min(finiteCap, maxStates)`. */
  readonly maxStarts?: number
  /** Maximum dead-end witness histories to retain. Default: 16. */
  readonly maxDeadEnds?: number
}

/** Narrowed Schema assumptions for bounded exploration or generation. */
export interface ExploreAssumptions<M extends History.AnyMachine> {
  /** Narrowed Schema from which to draw start states (mutually exclusive with `from`). */
  readonly start?: Schema.Codec<NoInfer<History.StateOf<M>>, unknown, unknown, unknown>
  /** Per-arm narrowed input/supplied Schemas, built with `Temporal.narrow(arm, ...)`. */
  readonly arms?: ReadonlyArray<ArmAssumption<NoInfer<History.ArmOf<M>>>>
}

/** Options shared by `Temporal.explore`, `Temporal.reach` and `Temporal.generate` (the last two omit `invariants`). */
export interface ExploreOptions<M extends History.AnyMachine> {
  readonly seed?: number
  readonly mode?: History.HistoryMode
  /** Explicit start states (mutually exclusive with `assumptions.start`; checked via `checkedState`). */
  readonly from?: ReadonlyArray<NoInfer<History.StateOf<M>>>
  /** Restrict exploration to a subset of arms (typed references, Rule 22). */
  readonly arms?: ReadonlyArray<NoInfer<History.ArmOf<M>>>
  /** Additional state invariants (validated up front with `hasOnlyCoreOps`, Rule 11). */
  readonly invariants?: ReadonlyArray<History.StatePredicateBuilder<History.StateOf<M>>>
  readonly assumptions?: ExploreAssumptions<M>
  readonly bounds?: ExploreBounds
}

export interface EdgeCoverage<State, Name extends string, Tag extends string> {
  readonly phase: Phase<State, Name>
  readonly message: Tag
  readonly to: Phase<State, Name>
  readonly count: number
}

export interface PhaseCoverage<State, Name extends string, Tag extends string> {
  readonly covered: ReadonlyArray<EdgeCoverage<State, Name, Tag>>
  readonly uncovered: ReadonlyArray<Omit<EdgeCoverage<State, Name, Tag>, 'count'>>
  readonly total: number
  /** Placed child machines (`Machine.lift` / `Machine.each`), matching `Machine.phaseTable`. */
  readonly children: ReadonlyArray<Placed<PhaseCoverage<unknown, string, Tag>>>
}

export interface DeadEnd<M extends History.AnyMachine> {
  readonly state: History.StateOf<M>
  readonly trace: History.Generated<M>
}

export interface ExploreStats<M extends History.AnyMachine> {
  readonly seed: number
  readonly statesVisited: number
  readonly stepsEvaluated: number
  readonly maxDepthReached: number
  /** True iff the BFS queue emptied before hitting `maxDepth`, `maxStates`, or `maxSteps`. */
  readonly exhausted: boolean
  /** True iff every explored arm's `(input, supplied)` product was enumerated without truncation. */
  readonly exhaustiveInputs: boolean
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly assumptionDetails: ReadonlyArray<AssumptionSummary>
  readonly inputs: ReadonlyArray<ArmInputSummary<History.TagOf<M>>>
  /**
   * States at `depth < maxDepth` whose full arm × candidate expansion finished
   * without hitting `maxSteps` and admitted zero transitions.
   */
  readonly deadEnds: ReadonlyArray<DeadEnd<M>>
  /** Present when the machine has phases (`Machine.phases` or `Machine.states`). */
  readonly phaseCoverage: Option.Option<
    PhaseCoverage<History.StateOf<M>, PhaseNameOf<History.TransitionsOf<M>>, History.TagOf<M>>
  >
}

export type ExploreResult<M extends History.AnyMachine> = Data.TaggedEnum<{
  /** Shortest `Witness<M>` to the failing step (`reached: true` iff start equals `machine.start`). */
  readonly Defect: { readonly witness: History.Witness<M>; readonly stats: ExploreStats<M> }
  /** A caller-supplied invariant already failed at a start state (depth 0). */
  readonly StartDefect: {
    readonly start: History.StateOf<M>
    readonly invariantIndex: number
    readonly stats: ExploreStats<M>
  }
  /** Bounded exploration never answers `True`; it reports only bounded evidence. */
  readonly Unknown: { readonly stats: ExploreStats<M> }
}>

interface ExploreResultDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: ExploreResult<
    this['A'] extends History.AnyMachine ? this['A'] : History.AnyMachine
  >
}

export const ExploreResult = /* @__PURE__ */ Data.taggedEnum<ExploreResultDefinition>()

export type ReachResult<M extends History.AnyMachine> = Data.TaggedEnum<{
  readonly Reached: {
    readonly history: History.Generated<M>
    readonly state: History.StateOf<M>
    readonly depth: number
    readonly stats: ExploreStats<M>
  }
  readonly Unreached: { readonly stats: ExploreStats<M> }
}>

interface ReachResultDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: ReachResult<
    this['A'] extends History.AnyMachine ? this['A'] : History.AnyMachine
  >
}

export const ReachResult = /* @__PURE__ */ Data.taggedEnum<ReachResultDefinition>()

/**
 * Cycle-safe canonical state key for BFS deduplication.
 * Maps `Redacted` values to ephemeral per-run tokens (`#r0`, `#r1`, …) keyed
 * by their inner canonical key so structurally equal redacted values
 * deduplicate without ever exposing plaintext secrets in the returned key.
 */
export const canonicalStateKey = (value: unknown, redactedIds: Map<string, number>): string => {
  const encode = (v: unknown, visiting: Set<object>): string => {
    if (v === null) return 'null'
    if (v === undefined) return 'undefined'
    if (typeof v === 'boolean') return v ? 'b:1' : 'b:0'
    if (typeof v === 'number') {
      if (Object.is(v, -0)) return 'n:-0'
      if (Number.isNaN(v)) return 'n:NaN'
      if (v === Number.POSITIVE_INFINITY) return 'n:+Inf'
      if (v === Number.NEGATIVE_INFINITY) return 'n:-Inf'
      return `n:${String(v)}`
    }
    if (typeof v === 'bigint') return `bi:${v.toString()}`
    if (typeof v === 'string') return `s:${JSON.stringify(v)}`
    if (typeof v !== 'object') return `${typeof v}:${String(v)}`
    if (visiting.has(v)) return '#cycle'
    visiting.add(v)
    try {
      if (isEffectRedacted(v)) {
        const inner = encode(Redacted.value(v), visiting)
        let id = redactedIds.get(inner)
        if (id === undefined) {
          id = redactedIds.size
          redactedIds.set(inner, id)
        }
        return `#r${id}`
      }
      if (v instanceof Date) {
        return `date:${Number.isNaN(v.getTime()) ? 'NaN' : v.getTime()}`
      }
      if (v instanceof RegExp) return `re:${regExpKey(v)}`
      if (isHeldList(v)) {
        return `keyed:[${v
          .toArray()
          .map(item => encode(item, visiting))
          .join(',')}]`
      }
      if (v instanceof Set) {
        return `set:[${Array.from(v, item => encode(item, visiting))
          .sort()
          .join(',')}]`
      }
      if (v instanceof Map) {
        const entries = Array.from(
          v.entries(),
          ([k, val]) => `${encode(k, visiting)}=>${encode(val, visiting)}`,
        ).sort()
        return `map:{${entries.join(',')}}`
      }
      if (Array.isArray(v)) {
        return `[${v.map(item => encode(item, visiting)).join(',')}]`
      }
      const option = heldOption(v)
      if (Option.isSome(option)) {
        return Option.match(option.value, {
          onNone: () => 'opt:none',
          onSome: inner => `opt:some(${encode(inner, visiting)})`,
        })
      }
      const rec = v as Readonly<Record<string, unknown>>
      const keys = Object.keys(rec).sort()
      return `{${keys.map(k => `${JSON.stringify(k)}:${encode(rec[k], visiting)}`).join(',')}}`
    } finally {
      visiting.delete(v)
    }
  }
  return encode(value, new Set())
}

interface ResolvedBounds {
  readonly maxDepth: number
  readonly maxStates: number
  readonly maxSteps: number
  readonly maxInputsPerArm: number
  readonly finiteCap: number
  readonly maxStarts: number
  readonly maxDeadEnds: number
}

const checkBound = (name: string, value: number, min: number, reader: string): number => {
  if (!Number.isInteger(value) || value < min) {
    throw new Error(
      `[metakit] ${reader}: bounds.${name} must be an integer >= ${min}, got ${String(value)}`,
    )
  }
  return value
}

export const resolveBounds = (
  bounds: ExploreBounds | undefined,
  reader: string,
): ResolvedBounds => {
  const maxDepth = checkBound('maxDepth', bounds?.maxDepth ?? 8, 0, reader)
  const maxStates = checkBound('maxStates', bounds?.maxStates ?? 500, 1, reader)
  const maxSteps = checkBound('maxSteps', bounds?.maxSteps ?? 5_000, 1, reader)
  const maxInputsPerArm = checkBound('maxInputsPerArm', bounds?.maxInputsPerArm ?? 12, 1, reader)
  const finiteCap = checkBound('finiteCap', bounds?.finiteCap ?? 32, 1, reader)
  const maxStarts = checkBound(
    'maxStarts',
    bounds?.maxStarts ?? Math.min(finiteCap, maxStates),
    1,
    reader,
  )
  const maxDeadEnds = checkBound('maxDeadEnds', bounds?.maxDeadEnds ?? 16, 0, reader)
  return { maxDepth, maxStates, maxSteps, maxInputsPerArm, finiteCap, maxStarts, maxDeadEnds }
}

export const boundsRecord = (b: ResolvedBounds): Readonly<Record<string, number>> => ({
  maxDepth: b.maxDepth,
  maxStates: b.maxStates,
  maxSteps: b.maxSteps,
  maxInputsPerArm: b.maxInputsPerArm,
  finiteCap: b.finiteCap,
  maxStarts: b.maxStarts,
  maxDeadEnds: b.maxDeadEnds,
})

export interface PhaseTracker<M extends History.AnyMachine> {
  readonly record: (
    before: History.StateOf<M>,
    tag: History.TagOf<M>,
    after: History.StateOf<M>,
  ) => boolean
  readonly snapshot: () => PhaseCoverage<
    History.StateOf<M>,
    PhaseNameOf<History.TransitionsOf<M>>,
    History.TagOf<M>
  >
}

const phasePathOf = (machine: History.AnyMachine): Option.Option<ReadonlyArray<string>> => {
  if ('states' in machine) return Option.some(['_tag'])
  for (const arm of Object.values(machine.transitions)) {
    if (
      typeof arm === 'object' &&
      arm !== null &&
      'phaseEdges' in arm &&
      typeof arm.phaseEdges === 'object' &&
      arm.phaseEdges !== null &&
      'path' in arm.phaseEdges &&
      Array.isArray(arm.phaseEdges.path)
    ) {
      return Option.some(arm.phaseEdges.path as ReadonlyArray<string>)
    }
  }
  return Option.none()
}

const buildChildCoverage = <Tag extends string>(
  table: PhaseTable<unknown, string, Tag>,
): PhaseCoverage<unknown, string, Tag> => {
  const uncovered: Array<Omit<EdgeCoverage<unknown, string, Tag>, 'count'>> = []
  for (const row of table.rows) {
    for (const move of row.moves) {
      for (const to of move.to) {
        uncovered.push({ phase: row.phase, message: move.message, to })
      }
    }
  }
  return {
    covered: [],
    uncovered,
    total: uncovered.length,
    children: table.children.map(child => ({
      at: child.at,
      state: child.state,
      each: child.each,
      answer: buildChildCoverage(child.answer),
    })),
  }
}

export const createPhaseTracker = <M extends History.AnyMachine>(
  machine: M,
  foreignImpls: Authentic<ForeignImplementations> | undefined,
): Option.Option<PhaseTracker<M>> => {
  const pathOpt = phasePathOf(machine)
  let table: PhaseTable<History.StateOf<M>, PhaseNameOf<History.TransitionsOf<M>>, History.TagOf<M>>
  try {
    table = phaseTable(
      machine,
      foreignImpls === undefined ? undefined : { foreign: foreignImpls },
    ) as unknown as PhaseTable<
      History.StateOf<M>,
      PhaseNameOf<History.TransitionsOf<M>>,
      History.TagOf<M>
    >
  } catch {
    return Option.none()
  }

  const counts = new Map<string, number>()
  const edgeKey = (from: string, tag: string, to: string): string =>
    `${from}\u0000${tag}\u0000${to}`
  const declared = new Set<string>()
  for (const row of table.rows) {
    for (const move of row.moves) {
      for (const to of move.to) {
        declared.add(edgeKey(row.phase.name, move.message, to.name))
      }
    }
  }

  const readPhase = Option.map(pathOpt, segs => Path.make<unknown, unknown>(segs))
  const children = table.children.map(child => ({
    at: child.at,
    state: child.state,
    each: child.each,
    answer: buildChildCoverage(child.answer),
  }))

  return Option.some({
    record: (before, tag, after) => {
      if (Option.isNone(readPhase)) return false
      const fromVal = Path.get(readPhase.value, before)
      const toVal = Path.get(readPhase.value, after)
      if (Option.isNone(fromVal) || Option.isNone(toVal)) return false
      if (typeof fromVal.value !== 'string' || typeof toVal.value !== 'string') return false
      const k = edgeKey(fromVal.value, tag, toVal.value)
      const prev = counts.get(k) ?? 0
      counts.set(k, prev + 1)
      return prev === 0 && declared.has(k)
    },
    snapshot: () => {
      const covered: Array<
        EdgeCoverage<History.StateOf<M>, PhaseNameOf<History.TransitionsOf<M>>, History.TagOf<M>>
      > = []
      const uncovered: Array<
        Omit<
          EdgeCoverage<History.StateOf<M>, PhaseNameOf<History.TransitionsOf<M>>, History.TagOf<M>>,
          'count'
        >
      > = []
      for (const row of table.rows) {
        for (const move of row.moves) {
          for (const to of move.to) {
            const c = counts.get(edgeKey(row.phase.name, move.message, to.name)) ?? 0
            if (c > 0) covered.push({ phase: row.phase, message: move.message, to, count: c })
            else uncovered.push({ phase: row.phase, message: move.message, to })
          }
        }
      }
      return { covered, uncovered, total: covered.length + uncovered.length, children }
    },
  })
}
