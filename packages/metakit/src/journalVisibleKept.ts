/**
 * Internal `Change` plan and `Kept` pipeline maintenance helpers for `VisibleModel`.
 */
import { nodeOf } from './term.js'
import { Effect, Match, Option } from 'effect'
import type { Authentic } from './made.js'
import * as Change from './change.js'
import type { Plan, Plans } from './changeShape.js'
import type { AnyMachine, StateOf } from './historyTypes.js'
import { deltasFromObserved } from './keptDelta.js'
import { fromExpr as keptFromExpr } from './keptFromExpr.js'
import type { CollectionPipeline, FoldPipeline, KeptPipeline } from './keptMakePipeline.js'
import { initPipeline, pipelineOutcome, stepPipeline, type PipelineState } from './keptPipeline.js'
import { entryAt, KeyedTable } from './keyedTable.js'
import * as Node from './node.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { readAt } from './pathStore.js'
import type { Expr } from './path.js'
import type { ObservedWrite } from './transitionObserveSchema.js'

/** Specification of one derived value maintained alongside a `VisibleModel`. */
export interface DerivedSpec<S, A> {
  readonly expr: Expr<S, A>
  readonly kept?: FoldPipeline<any, A> | CollectionPipeline<any, A> | undefined
}

/** Computed derived values record matching `Specs`. */
export type DerivedValues<Specs extends Readonly<Record<string, DerivedSpec<any, any>>>> = {
  readonly [K in keyof Specs]: Specs[K] extends DerivedSpec<any, infer A> ? A : never
}

export type SpecsOf<M extends AnyMachine> = Readonly<Record<string, DerivedSpec<StateOf<M>, any>>>
export type KeptMap = Readonly<Record<string, PipelineState<any, any> | undefined>>

export interface KeptBinding {
  readonly sourcePath: ReadonlyArray<string>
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

export const resolveKept = (spec: DerivedSpec<any, any>): KeptBinding | undefined => {
  if (spec.kept !== undefined) {
    let sourcePath: ReadonlyArray<string> | undefined
    try {
      sourcePath = keptFromExpr(spec.expr).sourcePath
    } catch {
      sourcePath = findRowsSourcePath(nodeOf(spec.expr))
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
  Option.getOrUndefined(readAt(segs, state))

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

export const initKept = (b: KeptBinding, state: unknown) =>
  initPipeline(b.pipeline, entriesOf(readPath(state, b.sourcePath)), state)

export const writesOverlap = (
  writes: ReadonlyArray<ObservedWrite>,
  target: ReadonlyArray<string>,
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

export const evalDerivedAll = <S, Specs extends Readonly<Record<string, DerivedSpec<S, any>>>>(
  specs: Specs,
  state: S,
  keptStates: KeptMap,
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
    putOwn(out, k, evalNode(nodeOf(specs[k]!.expr), state, foreign))
  }
  return Object.freeze(out) as DerivedValues<Specs>
}

export const buildPlansByArm = <M extends AnyMachine, Specs extends SpecsOf<M>>(
  machine: M,
  specs: Specs,
  provided?: Plans<any, any>,
) => {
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
  const tagByRef = new Map(Object.entries(machine.transitions).map(([t, a]) => [a, t] as const))
  for (const row of sourcePlans.rows) {
    const tr = row.transition as { readonly name?: unknown } | null
    const tag = tagByRef.get(tr) ?? (typeof tr?.name === 'string' ? tr.name : undefined)
    if (tag === undefined) continue
    const perKey = nullDict<Plan<any>>()
    const rp = row.plans as Readonly<Record<string, { readonly plan: Plan<any> }>>
    for (const k of keys) if (Object.hasOwn(rp, k)) perKey[k] = rp[k]!.plan
    map.set(tag, perKey)
  }
  return map
}
