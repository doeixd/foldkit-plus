import { askRead } from './keptMakePipeline.js'
/**
 * Algebraic update-or-rescan classification for kept folds and operators,
 * migrating the classification rules from `foldkit-remote/maintained/classify.ts`
 * onto MetaKit expressions and persistent order-statistic indexes.
 *
 * Unlike the old mutable array indexes, persistent order-statistic B-trees
 * make `min`, `max`, and `sort` incremental O(log n) even on deletion of the
 * current extreme; non-integer sums, custom `reduce` operations lacking
 * applied invertibility claims, and `fallback` operators classify as `Rescan`
 * with the exact reason.
 */
import { foreignEntry } from './implementationTable.js'
import { readerOptions } from './optionReads.js'
import { Data, Match } from 'effect'
import type { CollectionOpTop, JoinOpTop } from './keptMake.js'
import { askReduce, type FoldSpecTop } from './keptMakeFolds.js'
import * as Node from './node.js'
import type { Top as OperationTop } from './operationTop.js'
import { reduceProperties } from './ops/reduceProperties.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'

/** Incremental update strategy or rescan reason for a kept fold or collection operator. */
export type Classification = Data.TaggedEnum<{
  Update: {
    readonly by:
      | 'fold-invertible'
      | 'fold-insert-only'
      | 'order-index'
      | 'row-local-filter'
      | 'row-local-map'
      | 'sorted-placement'
      | 'reverse-index'
      | 'support-count'
  }
  Rescan: {
    readonly reason:
      | 'fold-not-invertible-on-delete'
      | 'float-sum-not-invertible'
      | 'claims-not-applied'
      | 'no-incremental-rule'
  }
}>

export const Classification = Data.taggedEnum<Classification>()

/** Options controlling which delta kind is classified (`'delete'` is the worst case and default). */
export interface ClassifyOptions {
  readonly on?: 'insert' | 'delete' | undefined
}

/**
 * Classify a custom `reduce` operation under `rewritePolicy`: incremental on
 * insert when `commutative` and `associative` are applied, and invertible on
 * delete when `invertible` is also applied and its inverse is implemented.
 */
export const classifyOperation = (
  op: OperationTop | Node.ForeignOp,
  options?: {
    readonly on?: 'insert' | 'delete' | undefined
    readonly implementations?: Node.ForeignImplementations | undefined
    readonly rewritePolicy?: ForeignRewritePolicy | undefined
  },
): Classification => {
  const descriptor: Node.ForeignOp = 'descriptor' in op ? op.descriptor : op
  const on = options?.on ?? 'delete'
  const { implementations: impls, rewritePolicy } = readerOptions(options, 'implementations')
  const properties = reduceProperties(descriptor, { foreign: impls, rewritePolicy })
  if (properties.commutative === undefined || properties.associative === undefined) {
    return Classification.Rescan({ reason: 'claims-not-applied' })
  }
  const inv = descriptor.claims?.invertible?.inverse
  if (properties.invertible !== undefined && inv !== undefined) {
    const hasInverse =
      inv === 'self' ||
      impls === undefined ||
      foreignEntry(impls, Node.foreignName(inv)) !== undefined
    if (hasInverse) return Classification.Update({ by: 'fold-invertible' })
  }
  if (on === 'insert') return Classification.Update({ by: 'fold-insert-only' })
  return Classification.Rescan({ reason: 'fold-not-invertible-on-delete' })
}

/** Classify a kept `FoldSpec` into its incremental strategy or rescan reason. */
export const classifyFold = (spec: FoldSpecTop, options?: ClassifyOptions): Classification => {
  const on = options?.on ?? 'delete'
  return Match.valueTags(spec, {
    Sum: s =>
      s.integerOnly
        ? Classification.Update({ by: 'fold-invertible' })
        : Classification.Rescan({ reason: 'float-sum-not-invertible' }),
    Count: () => Classification.Update({ by: 'fold-invertible' }),
    CountDistinct: () => Classification.Update({ by: 'support-count' }),
    The: () => Classification.Update({ by: 'reverse-index' }),
    Every: () => Classification.Update({ by: 'fold-invertible' }),
    Any: () => Classification.Update({ by: 'fold-invertible' }),
    Min: () => Classification.Update({ by: 'order-index' }),
    Max: () => Classification.Update({ by: 'order-index' }),
    Reduce: given => {
      const { op, implementations, rewritePolicy } = askReduce(given, 'Kept.classifyFold')
      return classifyOperation(op, { on, implementations, rewritePolicy })
    },
  })
}

/** Classify a kept collection operator (`Filter`, `Map`, `Sort`, `Group`, `Distinct`, `Join`, `Fallback`). */
export const classifyOperator = (
  spec: CollectionOpTop | JoinOpTop,
  options?: ClassifyOptions,
): Classification =>
  Match.valueTags(spec, {
    Read: op =>
      askRead(op).plan.kind === 'each'
        ? Classification.Update({ by: 'row-local-map' })
        : Classification.Rescan({ reason: 'no-incremental-rule' }),
    Filter: () => Classification.Update({ by: 'row-local-filter' }),
    Map: () => Classification.Update({ by: 'row-local-map' }),
    Sort: () => Classification.Update({ by: 'sorted-placement' }),
    Group: g =>
      g.fold === undefined
        ? Classification.Update({ by: 'reverse-index' })
        : Classification.$match(classifyFold(g.fold, options), {
            Update: () => Classification.Update({ by: 'reverse-index' }),
            Rescan: r => Classification.Rescan(r),
          }),
    Join: j =>
      j.fold === undefined
        ? Classification.Update({ by: 'reverse-index' })
        : Classification.$match(classifyFold(j.fold, options), {
            Update: () => Classification.Update({ by: 'reverse-index' }),
            Rescan: r => Classification.Rescan(r),
          }),
    Distinct: () => Classification.Update({ by: 'support-count' }),
    Fallback: () => Classification.Rescan({ reason: 'no-incremental-rule' }),
  })

const reasonText: Readonly<
  Record<Extract<Classification, { readonly _tag: 'Rescan' }>['reason'], string>
> = {
  'fold-not-invertible-on-delete': 'fold has no inverse',
  'float-sum-not-invertible': 'floating-point sum is not invertible',
  'claims-not-applied': "no rewrite policy applies its operation's claims",
  'no-incremental-rule': 'operator has no incremental rule',
}

/** Format a log line for a rescanning classification (`undefined` when incremental). */
export const formatRescanLog = (
  name: string,
  classification: Classification,
  detail?: string,
): string | undefined =>
  Classification.$match(classification, {
    Update: () => undefined,
    Rescan: ({ reason }) =>
      `[metakit] kept "${name}" rescans on delete: ${detail ?? reasonText[reason]}.`,
  })

/** Entry in a rescan report listing a non-incremental kept definition. */
export interface RescanReportEntry {
  readonly name: string
  readonly reason: Extract<Classification, { readonly _tag: 'Rescan' }>['reason']
  readonly message: string
}

/** Return every rescanning kept fold or operator in `entries` with its reason and message. */
export const rescanReport = (
  entries: ReadonlyArray<
    | { readonly name: string; readonly kind: 'fold'; readonly spec: FoldSpecTop }
    | {
        readonly name: string
        readonly kind: 'operator'
        readonly spec: CollectionOpTop | JoinOpTop
      }
  >,
): ReadonlyArray<RescanReportEntry> => {
  const out: Array<RescanReportEntry> = []
  for (const entry of entries) {
    const cls =
      entry.kind === 'fold'
        ? classifyFold(entry.spec, { on: 'delete' })
        : classifyOperator(entry.spec, { on: 'delete' })
    Classification.$match(cls, {
      Update: () => {},
      Rescan: ({ reason }) => {
        out.push({
          name: entry.name,
          reason,
          message: formatRescanLog(entry.name, cls)!,
        })
      },
    })
  }
  return out
}
