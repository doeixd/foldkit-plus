/**
 * SQL lowerings for custom operations (`@doeixd/metakit/operation/sql`).
 *
 * Kept on its own subpath so no browser page bundles SQL lowering code.
 * One lowering serves both `@doeixd/metakit/sql` (text + parameters) and `@doeixd/metakit-drizzle`
 * (Drizzle `SQL`), using the `piece` tagged template whose holes are strictly
 * other `SqlPiece` values so no raw value enters SQL as text.
 */
import { Option, Result, type Schema } from 'effect'
import * as Node from './node.js'
import {
  bindingKey,
  boundTwice,
  differenceFrom,
  type ArgsOf,
  type Implementable,
} from './operationImplementations.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { unsupportedError } from './sqlPieces.js'

const PIECE_TAG = Symbol('metakit/operation/sqlPiece')
const RAW_TAG = Symbol('metakit/operation/sqlRaw')

interface RawHole {
  readonly [RAW_TAG]: true
  readonly raw: unknown
}

/** A safe SQL fragment built by `piece` or supplied as a lowered argument. */
export interface SqlPiece {
  readonly [PIECE_TAG]: true
  readonly strings: ReadonlyArray<string>
  readonly holes: ReadonlyArray<SqlPiece | RawHole>
}

const isSqlPiece = (value: unknown): value is SqlPiece =>
  typeof value === 'object' && value !== null && PIECE_TAG in value

const isRawHole = (value: unknown): value is RawHole =>
  typeof value === 'object' && value !== null && RAW_TAG in value

const containsLineComment = (fragment: SqlPiece): boolean =>
  fragment.strings.some(text => text.includes('--')) ||
  fragment.holes.some(hole => isSqlPiece(hole) && containsLineComment(hole))

/** Tagged template for SQL lowerings: holes may only be other `SqlPiece`s. */
export const piece = (
  strings: TemplateStringsArray,
  ...holes: ReadonlyArray<SqlPiece>
): SqlPiece => {
  for (const hole of holes) {
    if (!isSqlPiece(hole)) {
      throw new Error(
        '[metakit/sql] piece: every hole must be a SqlPiece built by piece(...) or passed as a lowering argument.',
      )
    }
  }
  return {
    [PIECE_TAG]: true,
    strings,
    holes,
  }
}

const rawPiece = <S>(raw: S): SqlPiece => ({
  [PIECE_TAG]: true,
  strings: ['', ''],
  holes: [{ [RAW_TAG]: true, raw }],
})

/**
 * Render `fragment`, rendering each argument hole as the walk reaches it, so
 * whatever an argument binds is bound in the order the text writes it.
 */
const renderPieceWith = <S, E>(
  fragment: SqlPiece,
  renderHole: (raw: unknown) => Result.Result<S, E>,
  combine: (parts: ReadonlyArray<string | S>) => S,
): Result.Result<S, E> => {
  if (!isSqlPiece(fragment)) {
    throw new Error(
      '[metakit/sql] renderPiece: expected a SqlPiece built by piece(...) or passed as a lowering argument.',
    )
  }
  const parts: Array<string | S> = []
  const walk = (node: SqlPiece): Result.Result<void, E> => {
    for (let i = 0; i < node.strings.length; i++) {
      const text = node.strings[i]!
      if (text.length > 0) parts.push(text)
      if (i < node.holes.length) {
        const hole = node.holes[i]!
        if (isSqlPiece(hole)) {
          const inner = walk(hole)
          if (Result.isFailure(inner)) return inner
        } else if (isRawHole(hole)) {
          const rendered = renderHole(hole.raw)
          if (Result.isFailure(rendered)) return Result.fail(rendered.failure)
          parts.push(rendered.success)
        } else {
          throw new Error(
            '[metakit/sql] renderPiece: invalid hole in SqlPiece; holes must be created by piece(...).',
          )
        }
      }
    }
    return Result.void
  }
  return Result.map(walk(fragment), () => combine(parts))
}

/** Render a `SqlPiece` tree into a target SQL representation `S`. */
export const renderPiece = <S>(
  fragment: SqlPiece,
  combine: (parts: ReadonlyArray<string | S>) => S,
): S => Result.getOrThrow(renderPieceWith(fragment, raw => Result.succeed(raw as S), combine))

type TupleOfSqlPieces<
  N extends number,
  Acc extends ReadonlyArray<SqlPiece> = readonly [],
> = number extends N
  ? ReadonlyArray<SqlPiece>
  : Acc['length'] extends N
    ? Acc
    : TupleOfSqlPieces<N, readonly [...Acc, SqlPiece]>

/** Tuple of `SqlPiece` matching an operation's argument arity. */
export type PieceArgs<Args extends ReadonlyArray<Schema.Top>> = TupleOfSqlPieces<Args['length']>

export type SqlDialect = 'sqlite' | 'postgres'

/** SQL lowering functions for one custom operation (or every instantiation of a generic one) across dialects. */
export interface SqlLowering<O extends Implementable = Implementable> {
  readonly op: O
  readonly key: string
  readonly sqlite?: (...args: ReadonlyArray<SqlPiece>) => SqlPiece
  readonly postgres?: (...args: ReadonlyArray<SqlPiece>) => SqlPiece
  readonly aggregate?: {
    readonly sqlite?: (arg: SqlPiece) => SqlPiece
    readonly postgres?: (arg: SqlPiece) => SqlPiece
  }
}

/**
 * Declare SQL lowerings for `op`, typed by `op`'s argument arity. Given a
 * generic operation, one lowering serves every instantiation.
 */
export const lowering = <O extends Implementable>(
  op: O,
  spec: {
    readonly sqlite?: (...args: PieceArgs<ArgsOf<O>>) => SqlPiece
    readonly postgres?: (...args: PieceArgs<ArgsOf<O>>) => SqlPiece
    readonly aggregate?: {
      readonly sqlite?: (arg: SqlPiece) => SqlPiece
      readonly postgres?: (arg: SqlPiece) => SqlPiece
    }
  },
): SqlLowering<O> => ({
  op,
  key: bindingKey(op, 'lowering'),
  ...(spec.sqlite !== undefined
    ? {
        sqlite: (...args: ReadonlyArray<SqlPiece>) =>
          spec.sqlite!(...(args as PieceArgs<ArgsOf<O>>)),
      }
    : {}),
  ...(spec.postgres !== undefined
    ? {
        postgres: (...args: ReadonlyArray<SqlPiece>) =>
          spec.postgres!(...(args as PieceArgs<ArgsOf<O>>)),
      }
    : {}),
  ...(spec.aggregate !== undefined ? { aggregate: spec.aggregate } : {}),
})

/** A table of SQL lowerings for custom operations. */
export interface ForeignLowerings {
  readonly entries: ReadonlyMap<string, SqlLowering>
  /** Look up the scalar lowering for `op` on `dialect`, or fail with an actionable message. */
  readonly forDialect: (
    dialect: SqlDialect,
    op: Node.ForeignOp,
  ) => Result.Result<(...args: ReadonlyArray<SqlPiece>) => SqlPiece, LowerUnsupportedError>
  /** Look up the aggregate lowering for `op` on `dialect`, or fail with an actionable message. */
  readonly aggregateForDialect: (
    dialect: SqlDialect,
    op: Node.ForeignOp,
  ) => Result.Result<(arg: SqlPiece) => SqlPiece, LowerUnsupportedError>
  /**
   * Render a scalar call lowering into `S` for `dialect`, in parentheses, or
   * fail with an actionable message. Each argument is rendered by `render` where the
   * lowering writes it, once per time it is written, so a positional
   * parameter (SQLite's `?`) binds in the order of the text.
   */
  readonly renderCall: <A, S>(
    dialect: SqlDialect,
    op: Node.ForeignOp,
    args: ReadonlyArray<A>,
    render: (arg: A) => Result.Result<S, LowerUnsupportedError>,
    combine: (parts: ReadonlyArray<string | S>) => S,
  ) => Result.Result<S, LowerUnsupportedError>
  /**
   * Render an aggregate lowering into `S` for `dialect`, in parentheses, or
   * fail with an actionable message. The argument is rendered by `render` where the
   * lowering writes it, once per time it is written, as `renderCall` does.
   */
  readonly renderAggregate: <A, S>(
    dialect: SqlDialect,
    op: Node.ForeignOp,
    arg: A,
    render: (arg: A) => Result.Result<S, LowerUnsupportedError>,
    combine: (parts: ReadonlyArray<string | S>) => S,
  ) => Result.Result<S, LowerUnsupportedError>
}

/**
 * The lowering of `op` in `entries`, or none where there is none; a lowering
 * under its name bound to another operation of it is refused by name.
 */
const loweringOf = (
  entries: ReadonlyMap<string, SqlLowering>,
  op: Node.ForeignOp,
): Result.Result<SqlLowering | undefined, LowerUnsupportedError> => {
  const entry = entries.get(Node.foreignName(op))
  if (entry === undefined) return Result.succeed(undefined)
  return Option.match(differenceFrom(entry.op, op), {
    onNone: () => Result.succeed(entry),
    onSome: how =>
      Result.fail(
        unsupportedError(
          `the lowering of "${Node.foreignName(op)}" was declared for another operation of it (${how}); declare one with lowering(op, …) for the operation called.`,
        ),
      ),
  })
}

/**
 * Collect SQL lowerings, refusing duplicates for one `id@version`. A lowering
 * is looked up for a call by `id@version` and serves only the operation it was
 * declared for (an instantiation of a generic one's, any of them).
 */
export const lowerings = (...list: ReadonlyArray<SqlLowering>): ForeignLowerings => {
  const entries = new Map<string, SqlLowering>()
  for (const item of list) {
    const previous = entries.get(item.key)
    if (previous !== undefined) {
      throw boundTwice(
        '[metakit/sql] lowerings',
        item.key,
        previous.op,
        item.op,
        'is lowered twice; pass one lowering per operation and version',
      )
    }
    entries.set(item.key, item)
  }

  // Only descriptors are available here. Renderers attach the call or fold at its SQL piece.
  const forDialect = (
    dialect: SqlDialect,
    op: Node.ForeignOp,
  ): Result.Result<(...args: ReadonlyArray<SqlPiece>) => SqlPiece, LowerUnsupportedError> =>
    Result.flatMap(loweringOf(entries, op), found => {
      const name = Node.foreignName(op)
      const entry = found?.[dialect]
      if (entry === undefined) {
        return Result.fail(
          unsupportedError(
            `no ${dialect} lowering of "${name}"; declare one with lowering(${op.id}, { ${dialect} }) from metakit/operation/sql.`,
          ),
        )
      }
      return Result.succeed(entry)
    })

  const aggregateForDialect = (
    dialect: SqlDialect,
    op: Node.ForeignOp,
  ): Result.Result<(arg: SqlPiece) => SqlPiece, LowerUnsupportedError> =>
    Result.flatMap(loweringOf(entries, op), found => {
      const name = Node.foreignName(op)
      const entry = found?.aggregate?.[dialect]
      if (entry === undefined) {
        return Result.fail(
          unsupportedError(
            `Arr.reduce over "${name}" has no ${dialect} aggregate; declare lowering(${op.id}, { aggregate: { ${dialect} } }) or read the rows into memory.`,
          ),
        )
      }
      return Result.succeed(entry)
    })

  // A lowering's text is written in parentheses, so an `OR` in it cannot bind
  // to the `AND` a guard or `whereId` writes beside it; a newline before `)`
  // keeps a trailing `--` line comment in the template from commenting it out.
  const parenthesized = <S>(
    fragment: SqlPiece,
    rendered: Result.Result<S, LowerUnsupportedError>,
    combine: (parts: ReadonlyArray<string | S>) => S,
  ): Result.Result<S, LowerUnsupportedError> =>
    Result.map(rendered, inner =>
      combine(['(', inner, containsLineComment(fragment) ? '\n)' : ')']),
    )

  const renderCall = <A, S>(
    dialect: SqlDialect,
    op: Node.ForeignOp,
    args: ReadonlyArray<A>,
    render: (arg: A) => Result.Result<S, LowerUnsupportedError>,
    combine: (parts: ReadonlyArray<string | S>) => S,
  ): Result.Result<S, LowerUnsupportedError> =>
    Result.flatMap(forDialect(dialect, op), fn => {
      const fragment = fn(...args.map(rawPiece))
      return parenthesized(
        fragment,
        renderPieceWith(fragment, raw => render(raw as A), combine),
        combine,
      )
    })

  const renderAggregate = <A, S>(
    dialect: SqlDialect,
    op: Node.ForeignOp,
    arg: A,
    render: (arg: A) => Result.Result<S, LowerUnsupportedError>,
    combine: (parts: ReadonlyArray<string | S>) => S,
  ): Result.Result<S, LowerUnsupportedError> =>
    Result.flatMap(aggregateForDialect(dialect, op), fn => {
      const fragment = fn(rawPiece(arg))
      return parenthesized(
        fragment,
        renderPieceWith(fragment, raw => render(raw as A), combine),
        combine,
      )
    })

  return { entries, forDialect, aggregateForDialect, renderCall, renderAggregate }
}
