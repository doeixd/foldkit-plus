/** The SQL lowering of a fold over related rows: which relation it reads, and the status that carries a refusal out of it. */
import { Option, Result } from 'effect'
import * as Node from './node.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Path from './path.js'
import {
  isRelatedFold,
  rowsPiece,
  unsupported,
  q,
  type Sql,
  type SqlPiece,
  type LoweringContext,
} from './sqlPieces.js'
import { falseIfNull } from './sqlBuilders.js'

/**
 * Why SQL lowers no fold of `rows`, where it lowers none: SQL names a fold by
 * its id, so it takes only the kernel's own fold of that id. A fold the kernel
 * did not build, and one built under a kernel name with a reading of its own
 * (`Machine.each`'s guard, which refuses a repeated key, and its patch), are
 * refused here, the one door every SQL fold path goes through.
 */
export const foldRefusal = (rows: Node.Rows): Option.Option<string> =>
  Option.orElse(
    Option.map(Node.unknownFold(rows), refusal => refusal.detail),
    () =>
      Option.map(
        Node.ownerOf(rows.fold),
        owner =>
          `rows.${rows.fold.id} built by ${owner} has a reading of its own, not the kernel's "${rows.fold.id}"; SQL lowers only the kernel's folds`,
      ),
  )

/**
 * `foldRefusal` of the first `Rows` node anywhere in `root`, bodies and
 * sources included: a statement checks every term it lowers whole, so no
 * term reaches SQL past the door by a path that lowers it only in part
 * (an emit's refusal is lowered only where the term may refuse).
 */
export const foldRefusalIn = (root: Node.Node): Option.Option<string> => {
  const seen = new Set<Node.Node>()
  const pending: Array<Node.Node> = [root]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (seen.has(node)) continue
    seen.add(node)
    const refused = Node.$match(node, {
      Rows: rows => {
        pending.push(Node.rowsSource(rows.over), ...Node.rowsBody(rows))
        return foldRefusal(rows)
      },
      Call: ({ args }) => {
        pending.push(...args)
        return Option.none()
      },
      If: ({ cond, then, otherwise }) => {
        pending.push(cond, then, otherwise)
        return Option.none()
      },
      Match: ({ on, cases, otherwise }) => {
        pending.push(on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise))
        return Option.none()
      },
      Lit: () => Option.none(),
      Path: () => Option.none(),
      Opaque: () => Option.none(),
    })
    if (Option.isSome(refused)) return refused
  }
  return Option.none()
}

export const relatedRows = (
  rows: Node.Rows,
  rowPrefix: ReadonlyArray<string>,
): Result.Result<
  Pick<Extract<SqlPiece, { readonly _tag: 'Rows' }>, 'fold' | 'relation' | 'of' | 'op'>,
  LowerUnsupportedError
> => {
  const refused = foldRefusal(rows)
  if (Option.isSome(refused)) return unsupported(refused.value)
  return Node.RowsOver.$match(rows.over, {
    List: () =>
      unsupported(
        `rows.${rows.fold.id} over a list: a list held in a column is not lowered to SQL`,
      ),
    Related: ({ of, relation }) => {
      const fold = rows.fold.id
      if (!isRelatedFold(fold)) {
        return unsupported(
          `rows.${fold} over related rows: SQL has no order or list for its answer`,
        )
      }
      if (!Node.$is('Path')(of) || !Path.isPrefix(rowPrefix, of.segments)) {
        return unsupported(`rows.${fold} over related rows of a row that is not the one asked of`)
      }
      return Result.succeed({
        fold,
        relation,
        of: of.segments.slice(rowPrefix.length),
        ...(rows.op === undefined ? {} : { op: rows.op }),
      })
    },
  })
}

export type RelatedRows = Result.Result.Success<ReturnType<typeof relatedRows>>

export const eachContext = (
  ctx: LoweringContext,
  lowerEach: NonNullable<LoweringContext['lowerEach']>,
  binder: Node.Binder,
): LoweringContext => ({
  dialect: ctx.dialect,
  observe: 'value',
  lower: (node, observe = 'value') => lowerEach(binder, node, observe),
  lowerCovered: (node, observe = 'value') => lowerEach(binder, node, observe, true),
})

export const numericFold = (fold: Node.RowsFold): boolean =>
  fold === 'sum' || fold === 'min' || fold === 'max'

/** A decisive test wins over refusal, and refusal wins over every other test. */
export const quantifiedStatus = (related: RelatedRows, check: Sql, test: Sql): Sql =>
  rowsPiece({
    ...related,
    fold: 'max',
    where: Option.none(),
    value: Option.some(
      q`(CASE WHEN ${check} THEN 1 WHEN (${test}) IS ${related.fold === 'any' ? 'TRUE' : 'NOT TRUE'} THEN 2 ELSE 0 END)`,
    ),
  })

export const anyBodyRefusal = (related: RelatedRows, where: Sql, value: Sql, test: Sql): Sql => {
  const check =
    value.length === 0
      ? where
      : test.length === 0
        ? value
        : q`(CASE${where.length === 0 ? [] : q` WHEN ${where} THEN TRUE`} WHEN (${test}) IS TRUE THEN ${falseIfNull(value)} ELSE FALSE END)`
  return check.length === 0
    ? []
    : rowsPiece({ ...related, fold: 'any', where: Option.some(check), value: Option.none() })
}
