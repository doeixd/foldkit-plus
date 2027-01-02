/** The SQL lowering of a fold over related rows: which relation it reads, and the status that carries a refusal out of it. */
import { children } from './sqlSource.js'
import { Option, Result } from 'effect'
import * as Node from './node.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Path from './path.js'
import {
  isRelatedFold,
  unsupportedError,
  rowsPiece,
  sqlBool,
  sqlIsNotTrue,
  sqlIsTrue,
  unsupported,
  q,
  Sql,
  type SqlDialect,
  type SqlPiece,
} from './sqlPieces.js'
import { falseIfNull } from './sqlBuilders.js'

/**
 * Why SQL lowers no fold of `rows`, where it lowers none: SQL names a fold by
 * its id, so it takes only the kernel's own fold of that id. One built under a
 * kernel name with a reading of its own (`Machine.each`'s guard, which refuses
 * a repeated key, and its patch) is refused here, the one door every SQL fold
 * path goes through; no term holds a fold MetaKit did not build.
 */
export const foldRefusal = (rows: Node.Rows): Option.Option<string> =>
  Option.map(
    Node.ownerOf(rows.fold),
    owner =>
      `rows.${rows.fold.id} built by ${owner} has a reading of its own, not the kernel's "${rows.fold.id}"; SQL lowers only the kernel's folds`,
  )

/**
 * `foldRefusal` of the first `Rows` node anywhere in `root`, bodies and
 * sources included: a statement checks every term it lowers whole, so no
 * term reaches SQL past the door by a path that lowers it only in part
 * (an emit's refusal is lowered only where the term may refuse).
 */
export const foldRefusalIn = (root: Node.Node): Option.Option<LowerUnsupportedError> => {
  const seen = new Set<Node.Node>()
  const pending: Array<Node.Node> = [root]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (seen.has(node)) continue
    seen.add(node)
    if (Node.$is('Rows')(node)) {
      const refused = foldRefusal(node)
      if (Option.isSome(refused)) return Option.some(unsupportedError(refused.value, node))
    }
    pending.push(...children(node))
  }
  return Option.none()
}

export const relatedRows = (
  rows: Node.Rows,
  rowPrefix: ReadonlyArray<string>,
  scopes: ReadonlyArray<Node.Binder> = [],
): Result.Result<
  Pick<
    Extract<SqlPiece, { readonly _tag: 'Rows' }>,
    'fold' | 'relation' | 'of' | 'ofDepth' | 'op'
  > & {
    readonly node: Node.Rows
  },
  LowerUnsupportedError
> => {
  const refused = foldRefusal(rows)
  if (Option.isSome(refused)) return unsupported(refused.value, rows)
  return Node.RowsOver.$match(rows.over, {
    List: () =>
      unsupported(
        `rows.${rows.fold.id} over a list: a list held in a column is not lowered to SQL`,
        rows,
      ),
    Related: ({ of, relation }) => {
      const fold = rows.fold.id
      if (!isRelatedFold(fold)) {
        return unsupported(
          `rows.${fold} over related rows: SQL has no order or list for its answer`,
          rows,
        )
      }
      if (Node.$is('Path')(of) && of.bound !== undefined) {
        const idx = scopes.lastIndexOf(of.bound)
        if (idx === -1) {
          return unsupported(
            `rows.${fold} over related rows of a row bound outside the enclosing scope`,
            of,
          )
        }
        if (of.segments.length > 0) {
          return unsupported(
            `rows.${fold} over related rows of "${Path.format(of.segments)}" under a related row`,
            of,
          )
        }
        return Result.succeed({
          node: rows,
          fold,
          relation,
          of: [],
          ofDepth: scopes.length - 1 - idx,
          ...(rows.op === undefined ? {} : { op: rows.op }),
        })
      }
      if (!Node.$is('Path')(of) || !Path.isPrefix(rowPrefix, of.segments)) {
        return unsupported(
          `rows.${fold} over related rows of a row that is not the one asked of`,
          of,
        )
      }
      return Result.succeed({
        node: rows,
        fold,
        relation,
        of: of.segments.slice(rowPrefix.length),
        ofDepth: 'root' as const,
        ...(rows.op === undefined ? {} : { op: rows.op }),
      })
    },
  })
}

type RelatedRows = Result.Result.Success<ReturnType<typeof relatedRows>>

export const numericFold = (fold: Node.RowsFold): boolean =>
  fold === 'sum' || fold === 'min' || fold === 'max'

/**
 * What the rows make of an `any` or an `every`: 2 where one decides it, else
 * 1 where one refuses, else 0, which is what no rows make of it too.
 */
const quantifiedStatus = (
  dialect: SqlDialect,
  related: RelatedRows,
  check: Sql,
  test: Sql,
): Sql => {
  const obs = related.fold === 'any' ? sqlIsTrue(dialect, test) : sqlIsNotTrue(dialect, test)
  return rowsPiece({
    ...related,
    fold: 'status',
    where: Option.none(),
    value: Option.some(q`(CASE WHEN ${check} THEN 1 WHEN ${obs} THEN 2 ELSE 0 END)`),
  })
}

/** Whether an `any` or an `every` is refused, where `check` says that a row refuses `test`. */
export const quantifiedRefusal = (
  dialect: SqlDialect,
  related: RelatedRows,
  check: Sql,
  test: Sql,
): Sql => q`(${quantifiedStatus(dialect, related, check, test)} = 1)`

/**
 * What an `any` or an `every` answers, null where it is refused. No status
 * is taken for another: it is null where there is no row to ask of, and so is
 * the answer.
 */
export const quantifiedAnswer = (
  dialect: SqlDialect,
  related: RelatedRows,
  check: Sql,
  test: Sql,
): Sql => {
  const decided = related.fold === 'any'
  return q`(CASE ${quantifiedStatus(dialect, related, check, test)} WHEN 0 THEN ${sqlBool(dialect, !decided)} WHEN 1 THEN NULL WHEN 2 THEN ${sqlBool(dialect, decided)} END)`
}

export const anyBodyRefusal = (
  dialect: SqlDialect,
  related: RelatedRows,
  where: Sql,
  value: Sql,
  test: Sql,
): Sql => {
  const t = sqlBool(dialect, true)
  const f = sqlBool(dialect, false)
  const check =
    value.length === 0
      ? where
      : test.length === 0
        ? value
        : q`(CASE${where.length === 0 ? Sql.empty : q` WHEN ${where} THEN ${t}`} WHEN ${sqlIsTrue(dialect, test)} THEN ${falseIfNull(dialect, value)} ELSE ${f} END)`
  return check.length === 0
    ? Sql.empty
    : rowsPiece({ ...related, fold: 'any', where: Option.some(check), value: Option.none() })
}
