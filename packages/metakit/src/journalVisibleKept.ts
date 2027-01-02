/**
 * Internal `Change` plan and `Kept` pipeline maintenance helpers for `VisibleModel`.
 */
import { isExpr, nodeOf } from './term.js'
import { partOf } from './optionReads.js'
import { dataOf, freeze, isPlainObject, ownKeys } from './platform.js'
import { Effect, Match, Option } from 'effect'
import { type Authentic, isAuthentic } from './made.js'
import * as Change from './change.js'
import type { Plan, Plans } from './changeShape.js'
import type { AnyMachine, StateOf } from './historyTypes.js'
import { deltasFromObserved } from './keptDelta.js'
import { extractPipeline } from './keptFromExpr.js'
import type { CollectionPipeline, FoldPipeline, KeptPipeline } from './keptMakePipeline.js'
import { initPipeline, pipelineOutcome, stepPipeline, type PipelineState } from './keptPipeline.js'
import { isTable } from './keyedTable.js'
import { entriesOfTable } from './keptPositions.js'
import * as Node from './node.js'
import { evalNode, readPath, type ForeignImplementations } from './ops/eval.js'
import { isLiteralPrefix } from './pathSegments.js'
import type { Copying } from './copyWalk.js'
import type { Expr } from './path.js'
import type { ObservedWrite } from './transitionObserveSchema.js'

/** Specification of one derived value maintained alongside a `VisibleModel`. */
export interface DerivedSpec<S, A> {
  readonly expr: Expr<S, A>
  /** An extraction from Kept.fromExpr can be reused for the same expression and implementations. */
  readonly kept?: FoldPipeline<any, A> | CollectionPipeline<any, A> | undefined
}

/** Computed derived values record matching `Specs`. */
export type DerivedValues<Specs extends Readonly<Record<string, DerivedSpec<any, any>>>> = {
  readonly [K in keyof Specs]: Specs[K] extends DerivedSpec<any, infer A> ? A : never
}

export type SpecsOf<M extends AnyMachine> = Readonly<Record<string, DerivedSpec<StateOf<M>, any>>>
export type KeptMap = Readonly<Record<string, PipelineState<any, any> | undefined>>

export interface KeptBinding {
  readonly sourcePath: Node.PathNode
  readonly pipeline: KeptPipeline<any, any>
}

export const putOwn = (out: object, key: string, value: unknown): void => {
  Reflect.defineProperty(out, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

export const nullDict = <T>(): Record<string, T> => Object.create(null) as Record<string, T>

/** Planning and every later evaluation must refer to the same expression. */
export const snapshotSpecs = (given: unknown): object => {
  const specs = nullDict<unknown>()
  if (given === undefined) return specs
  try {
    if (isPlainObject(given)) {
      for (const key of ownKeys(given)) {
        const spec = dataOf(given, key)
        if (typeof key !== 'string' || !isPlainObject(spec))
          throw Node.unmadePart('Visible.make', 'a derived specification')
        const expr = partOf(spec, 'expr')
        if (!isExpr(expr)) throw Node.unmadePart('Visible.make', 'a derived expression')
        specs[key] = freeze({ expr, kept: partOf(spec, 'kept') })
      }
      return freeze(specs)
    }
  } catch (error) {
    if (Node.isRefusal(error)) throw error
  }
  throw Node.unmadePart('Visible.make', 'a record of derived specifications')
}

/** Only a row update can use a retained pipeline. All other sources stay with the evaluator. */
const stepsRows = (plan: Plan<unknown>): boolean => {
  if (plan._tag === 'KeepWhile') plan = plan.otherwise
  return plan._tag === 'Update' && plan.change._tag === 'Rows'
}

export const resolveKept = (
  spec: DerivedSpec<any, any>,
  plans: ReadonlyMap<string, Readonly<Record<string, Plan<unknown>>>>,
  key: string,
  foreign?: Authentic<ForeignImplementations>,
): KeptBinding | undefined => {
  for (const arm of plans.values()) {
    const plan = arm[key]
    if (plan !== undefined && stepsRows(plan)) {
      try {
        return extractPipeline(spec.expr, { implementations: foreign }, spec.kept)
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

export const initKept = (b: KeptBinding, state: unknown, reads: Copying) => {
  const col = readPath(b.sourcePath, state, reads, true)
  if (!isTable(col)) return undefined
  return initPipeline(b.pipeline, entriesOfTable(col), state)
}

export const writesOverlap = (
  writes: ReadonlyArray<ObservedWrite>,
  { segments: target }: Node.PathNode,
): boolean =>
  writes.some(w => {
    const len = Math.min(w.path.length, target.length)
    for (let i = 0; i < len; i++) if (w.path[i] !== target[i]) return false
    return true
  })

/** True iff every write targets `target` or a path strictly underneath it. */
export const allWritesWithin = (
  writes: ReadonlyArray<ObservedWrite>,
  target: ReadonlyArray<string>,
): boolean =>
  writes.every(w => {
    if (w.path.length < target.length) return false
    for (let i = 0; i < target.length; i++) if (w.path[i] !== target[i]) return false
    return true
  })

export const stepKept = (
  prevPipe: PipelineState<any, any>,
  beforeState: unknown,
  afterState: unknown,
  writes: ReadonlyArray<ObservedWrite>,
  listPath: ReadonlyArray<string>,
  path: Node.PathNode,
  reads: Copying,
) => {
  if (path.segments.length !== listPath.length || !isLiteralPrefix(path.segments, listPath))
    return Option.none()
  const beforeCol = readPath(path, beforeState, reads, true)
  const afterCol = readPath(path, afterState, reads, true)
  if (!isTable(beforeCol) || !isTable(afterCol)) return Option.none()
  const stepped = stepPipeline(prevPipe, deltasFromObserved(listPath, beforeCol, afterCol, writes))
  return Match.valueTags(pipelineOutcome(stepped.state), {
    Value: ({ value }) => Option.some({ state: stepped.state, value }),
    Incomplete: () => Option.none(),
    Refused: () => Option.none(),
  })
}

export const evalDerivedAll = <S, Specs extends Readonly<Record<string, DerivedSpec<S, any>>>>(
  specs: Specs,
  state: S,
  keptStates: KeptMap,
  reads: Copying,
  foreign?: Authentic<ForeignImplementations>,
): DerivedValues<Specs> => {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(specs)) {
    const pipe = keptStates[k]
    if (pipe !== undefined) {
      const outcome = pipelineOutcome(pipe)
      if (outcome._tag === 'Value') {
        putOwn(out, k, outcome.value)
        continue
      }
    }
    putOwn(out, k, evalNode(nodeOf(specs[k]!.expr), state, foreign, reads))
  }
  return Object.freeze(out) as DerivedValues<Specs>
}

export const buildPlansByArm = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  machine: M,
  specs: Specs,
  provided?: Plans<any, any>,
) => {
  if (provided !== undefined && !isAuthentic('change-plans', provided))
    throw Node.unmadePart('Visible.make', 'Change.plans')
  const map = new Map<string, Readonly<Record<string, Plan<any>>>>()
  const keys = Object.keys(specs)
  if (keys.length === 0) return map
  const valuesObj = nullDict<Expr<any, any>>()
  for (const k of keys) valuesObj[k] = specs[k]!.expr
  const sourcePlans: Plans<any, any> =
    provided ??
    Effect.runSync(
      Change.plans({
        transitions: Object.values(machine.transitions) as ReadonlyArray<any>,
        values: valuesObj as any,
      }),
    )
  // An arm name is local to its machine. An unmatched pair has no plan,
  // so advanceDerived evaluates the expression afresh.
  const tagByRef = new Map(Object.entries(machine.transitions).map(([t, a]) => [a, t] as const))
  for (const row of sourcePlans.rows) {
    if (!isAuthentic('schema-row', row)) continue
    const tag = tagByRef.get(row.transition)
    if (tag === undefined) continue
    const perKey = nullDict<Plan<any>>()
    for (const [key, pair] of Object.entries(row.plans)) {
      const current = valuesObj[key]
      if (current !== undefined && Node.sameTerm(pair.term, nodeOf(current)))
        perKey[key] = pair.plan
    }
    map.set(tag, perKey)
  }
  return map
}
