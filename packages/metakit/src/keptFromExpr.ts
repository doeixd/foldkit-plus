/**
 * Extraction builds the view and supplies its observation's receiving plan.
 * Readers of the view's parts need neither the constructor nor the writer.
 */
import { Option } from 'effect'
import type * as Expr from './expr.js'
import { EMPTY_FOREIGN } from './implementationTable.js'
import type { CollectionOpTop, ReadOp } from './keptMake.js'
import { bindRow, isIntegerNode, madeReduce, type FoldSpec, type RowTerm } from './keptMakeFolds.js'
import type { KeptPipeline, KeptSource } from './keptMakePipeline.js'
import { readReceiver } from './keptReceive.js'
import { keptRows, readsSource } from './keptRows.js'
import { sourceKeys } from './keptSourceKeys.js'
import { KeptTypeId, keptRecord } from './keptVariance.js'
import { repeatingRow } from './listElement.js'
import { type Authentic, made } from './made.js'
import * as Node from './node.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import { readerOptions } from './optionReads.js'
import { format } from './pathStore.js'
import { facts, freeze } from './platform.js'
import { endingAt } from './readPlan.js'
import { nodeOf } from './term.js'

/** Options for extracting a kept pipeline from a MetaKit expression AST. */
export interface FromExprOptions {
  readonly implementations?: Node.ForeignImplementations | undefined
  readonly rewritePolicy?: ForeignRewritePolicy | undefined
}

const extracted = /* @__PURE__ */ facts<
  object,
  { term: Node.Node; implementations: Node.ForeignImplementations; sourcePath: Node.PathNode }
>() // state: a reusable extraction lives only as long as its pipeline

/**
 * Extract a kept `FoldPipeline` or `CollectionPipeline` from a MetaKit `Expr`
 * built with `Arr.keep`, `Arr.sum`, `Arr.count`, `Arr.min`, `Arr.max`,
 * `Arr.every`, `Arr.any`, or `Arr.reduce` (including chains like
 * `Arr.sum(Arr.keep(lines, pred), value)`).
 * A row may read fixed outer values. Reading the source list outside its row prevents extraction.
 */
export const fromExpr = <Env, Out>(
  expr: Expr.Expr<Env, Out>,
  options?: FromExprOptions,
): {
  readonly sourcePath: ReadonlyArray<string>
  readonly pipeline: KeptPipeline<unknown, Out>
} => {
  const given = readerOptions(options, 'implementations')
  const term = nodeOf(expr)
  const implementations = given.implementations ?? EMPTY_FOREIGN
  const { sourcePath, pipeline } = build<Out>(term, implementations, given.rewritePolicy)
  for (const stage of pipeline.operators) freeze(stage)
  freeze(pipeline.operators)
  if (pipeline._tag === 'FoldPipeline') freeze(pipeline.fold)
  freeze(pipeline)
  if (given.rewritePolicy === undefined)
    extracted.set(pipeline, { term, implementations, sourcePath })
  return { sourcePath: sourcePath.segments, pipeline }
}

/** Visible must read the source as the expression does, including its declared openings. */
export const extractPipeline = <Env, Out>(
  expr: Expr.Expr<Env, Out>,
  options: { readonly implementations: Authentic<Node.ForeignImplementations> | undefined },
  hint?: KeptPipeline<unknown, Out>,
): {
  readonly sourcePath: Node.PathNode
  readonly pipeline: KeptPipeline<unknown, Out>
} => {
  const term = nodeOf(expr)
  const implementations = options.implementations ?? EMPTY_FOREIGN
  if (hint !== undefined) {
    const prior = extracted.get(hint)
    if (prior?.term === term && prior.implementations === implementations)
      return { sourcePath: prior.sourcePath, pipeline: hint }
  }
  return build<Out>(term, implementations)
}

const build = <Out>(
  current: Node.Node,
  implementations: Authentic<Node.ForeignImplementations>,
  rewritePolicy?: Authentic<ForeignRewritePolicy>,
): {
  readonly sourcePath: Node.PathNode
  readonly pipeline: KeptPipeline<unknown, Out>
} => {
  const operators: Array<CollectionOpTop> = []

  const unwindSource = (
    node: Node.Node,
    answer: 'whole' | 'held',
    own: ReadonlyArray<Node.Node> = [],
  ): { readonly sourcePath: Node.PathNode; readonly source: KeptSource } => {
    const rows = keptRows(node, own)
    if (Option.isNone(rows)) {
      throw new Error(
        '[metakit] Kept.fromExpr: source must be a list path (optionally wrapped in Arr.keep)',
      )
    }
    const { path, rowTerms } = rows.value
    if (Option.isNone(path.ast)) {
      throw new Error(
        '[metakit] Kept.fromExpr: the list path carries no Schema; read it through a Schema path accessor',
      )
    }
    if (readsSource(path.segments, rowTerms)) {
      throw new Error(
        `[metakit] Kept.fromExpr: a row expression may read the source list "${format(path.segments)}" outside the row. Evaluate the expression afresh after a change.`,
      )
    }
    const source = freeze({ ast: path.ast.value })
    sourceKeys(source)
    const observe = (plan: ReadOp<unknown, unknown>['plan']) =>
      operators.push(
        made('kept-read', {
          [KeptTypeId]: keptRecord,
          _tag: 'Read',
          source,
          plan: freeze(plan),
          receiver: readReceiver,
        } as const),
      )
    if (Node.$is('Rows')(node)) {
      const row = repeatingRow(source.ast)
      if (Option.isNone(row)) {
        // Earlier keeps select a list declaration that later keeps must preserve.
        // Run the original selection over the updated list, retaining its binder scopes.
        const binder = Node.binder()
        const replaceList = (part: Node.Node): Node.Node =>
          Node.$is('Rows')(part)
            ? Node.mapRows(part, replaceList, body => body)
            : Node.Path({
                segments: [],
                bound: binder,
                ast: path.ast,
                forms: endingAt(['exact'], path.ast),
              })
        const selection = bindRow(replaceList(node), binder, implementations)
        observe({ kind: 'list', selection, answer })
      } else {
        for (const predicate of rows.value.filters) {
          operators.push({
            [KeptTypeId]: keptRecord,
            _tag: 'Filter',
            predicate: bindRow(predicate.node, predicate.binder, implementations),
          })
        }
        if (answer === 'whole') observe({ kind: 'each', ast: row.value })
      }
    }
    return { sourcePath: path, source }
  }

  if (Node.$is('Call')(current) && !Node.isForeign(current.op) && current.op.id === 'arr.count') {
    const { sourcePath, source } = unwindSource(current.args[0]!, 'whole')
    return {
      sourcePath,
      pipeline: {
        [KeptTypeId]: keptRecord,
        _tag: 'FoldPipeline',
        source,
        operators,
        fold: { [KeptTypeId]: keptRecord, _tag: 'Count' },
      } as KeptPipeline<unknown, Out>,
    }
  }

  if (!Node.$is('Rows')(current) || !Node.RowsOver.$is('List')(current.over)) {
    throw new Error(
      '[metakit] Kept.fromExpr: expected a list fold (Arr.sum/count/min/max/every/any/reduce/keep)',
    )
  }

  if (current.fold.id === 'keep') {
    const { sourcePath, source } = unwindSource(current, 'whole')
    return {
      sourcePath,
      pipeline: {
        [KeptTypeId]: keptRecord,
        _tag: 'CollectionPipeline',
        source,
        operators,
      } as KeptPipeline<unknown, Out>,
    }
  }

  const { sourcePath, source } = unwindSource(current.over.list, 'held', Node.rowsBody(current))
  const whereTerm: RowTerm<unknown, boolean | null> | undefined = Option.isSome(current.where)
    ? bindRow(current.where.value, current.binder, implementations)
    : undefined
  const valueTerm: RowTerm<unknown, number | null> | undefined = Option.isSome(current.value)
    ? bindRow(current.value.value, current.binder, implementations)
    : undefined

  const predicate = whereTerm === undefined ? {} : { where: whereTerm }
  const requiredValue = () => {
    if (valueTerm === undefined)
      throw new Error(`[metakit] Kept.fromExpr: ${current.fold.id} needs a value`)
    return valueTerm
  }
  let fold: FoldSpec<unknown, unknown>
  switch (current.fold.id) {
    case 'sum': {
      const value = requiredValue()
      fold = {
        [KeptTypeId]: keptRecord,
        _tag: 'Sum',
        value,
        ...predicate,
        integerOnly: isIntegerNode(value.node),
      }
      break
    }
    case 'count':
      fold = {
        [KeptTypeId]: keptRecord,
        _tag: 'Count',
        ...predicate,
      }
      break
    case 'countDistinct': {
      const value = requiredValue()
      fold = {
        [KeptTypeId]: keptRecord,
        _tag: 'CountDistinct',
        value: value as RowTerm<unknown, string | number | boolean | null>,
        ...predicate,
      }
      break
    }
    case 'the': {
      const value = requiredValue()
      fold = {
        [KeptTypeId]: keptRecord,
        _tag: 'The',
        value: value as RowTerm<unknown, unknown>,
        ...predicate,
      }
      break
    }
    case 'min': {
      const value = requiredValue()
      fold = {
        [KeptTypeId]: keptRecord,
        _tag: 'Min',
        value,
        nullable: true,
        ...predicate,
      }
      break
    }
    case 'max': {
      const value = requiredValue()
      fold = {
        [KeptTypeId]: keptRecord,
        _tag: 'Max',
        value,
        nullable: true,
        ...predicate,
      }
      break
    }
    case 'every': {
      if (whereTerm === undefined) throw new Error('[metakit] Kept.fromExpr: every needs a test')
      fold = { [KeptTypeId]: keptRecord, _tag: 'Every', where: whereTerm }
      break
    }
    case 'any': {
      if (whereTerm === undefined) throw new Error('[metakit] Kept.fromExpr: any needs a test')
      fold = { [KeptTypeId]: keptRecord, _tag: 'Any', where: whereTerm }
      break
    }
    case 'reduce': {
      if (current.op === undefined || valueTerm === undefined) {
        throw new Error('[metakit] Kept.fromExpr: reduce needs an operation and value')
      }
      fold = madeReduce({
        op: current.op,
        value: valueTerm as RowTerm<unknown, unknown>,
        ...predicate,
        implementations,
        rewritePolicy,
      })
      break
    }
    default:
      throw new Error(`[metakit] Kept.fromExpr: unsupported fold "${current.fold.id}"`)
  }

  return {
    sourcePath,
    pipeline: {
      [KeptTypeId]: keptRecord,
      _tag: 'FoldPipeline',
      source,
      operators,
      fold,
    } as KeptPipeline<unknown, Out>,
  }
}
