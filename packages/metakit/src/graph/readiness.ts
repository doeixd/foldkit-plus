/**
 * Dependent-query readiness (`@doeixd/metakit/graph/readiness`).
 *
 * Kept in its own module so browser pages using `@doeixd/metakit/graph/match` never
 * load `sqlLowering` or `ops/residualize`.
 */
import { Option, Result } from 'effect'
import { ARRAY_INDEX, isPlainObject } from '../build.js'
import * as Expr from '../expr.js'
import type { LowerUnsupportedError } from '../passes/error.js'
import * as Path from '../path.js'
import { defaultRowPrefix, lowerPredicate, type Sql } from '../sqlLowering.js'
import { matchSqlPiece, unsupportedError } from '../sqlPieces.js'
import { columnNames } from '../sqlRender.js'
import { atPiece } from '../sqlSource.js'
import { defaultColumn } from '../sqlText.js'
import { minimizePaths } from './match.js'

const POSTGRES_PARAMETER_LIMIT = 65_535

const isWholePartial = (value: unknown): boolean => {
  if (value === null || typeof value !== 'object') return true
  const unwrapped = Path.readable(value)
  if (!Object.is(unwrapped, value)) return isWholePartial(unwrapped)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i) || !isWholePartial(value[i])) return false
    }
    return true
  }
  if (Path.isHeldList(value)) {
    if (!value.whole) return false
    const rows = value.toArray()
    for (let i = 0; i < rows.length; i++) {
      if (!Object.hasOwn(rows, i) || !isWholePartial(rows[i])) return false
    }
    return true
  }
  if (value instanceof Set) {
    for (const element of value) {
      if (!isWholePartial(element)) return false
    }
    return true
  }
  return !isPlainObject(value)
}

const isBoundInPartial = (partial: unknown, segments: ReadonlyArray<string>): boolean => {
  let current: unknown = partial
  for (const segment of segments) {
    current = Path.readable(current)
    if (current === null) return true
    if (Path.isHeldList(current)) {
      if (!current.whole) return false
      if (!ARRAY_INDEX.test(segment)) return true
      const row = current.at(+segment)
      if (Option.isNone(row)) return true
      current = row.value
      continue
    }
    if (current === undefined || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return false
    }
    const next = (current as Record<string, unknown>)[segment]
    if (next === undefined) return false
    current = next
  }
  current = Path.readable(current)
  return current !== undefined && isWholePartial(current)
}

const isLiteralPrefix = (prefix: ReadonlyArray<string>, target: ReadonlyArray<string>): boolean => {
  if (prefix.length > target.length) return false
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== target[i]) return false
  }
  return true
}

const checkStructural = (sql: Sql): Result.Result<void, LowerUnsupportedError> => {
  let paramCount = 0
  const column = columnNames(defaultColumn)
  const relatedColumnNames = new Map<string, ReturnType<typeof columnNames>>()
  const walk = (
    pieces: Sql,
    related?: ReturnType<typeof columnNames>,
  ): Result.Result<void, LowerUnsupportedError> => {
    for (const piece of pieces) {
      const step: Result.Result<unknown, LowerUnsupportedError> = matchSqlPiece(piece, {
        Text: () => Result.succeed(undefined),
        Column: ({ segments }) => column(segments),
        Value: () => {
          paramCount++
          return paramCount > POSTGRES_PARAMETER_LIMIT
            ? Result.fail(
                unsupportedError(
                  `postgres binds at most ${POSTGRES_PARAMETER_LIMIT} parameters in one statement, and this one binds more`,
                ),
              )
            : Result.succeed(undefined)
        },
        Foreign: ({ args }) => {
          for (const arg of args) {
            const checked = walk(arg, related)
            if (Result.isFailure(checked)) return checked
          }
          return Result.succeed(undefined)
        },
        Each: ({ segments }) =>
          related === undefined
            ? Result.fail(unsupportedError('a related row is read outside its rows'))
            : related(segments),
        Rows: ({ of, relation, value, where }) => {
          if (of.length > 0) {
            return Result.fail(
              unsupportedError(`rows related to a row reached through "${of.join('.')}"`),
            )
          }
          let relColumn = relatedColumnNames.get(relation)
          if (relColumn === undefined) {
            relColumn = columnNames(defaultColumn)
            relatedColumnNames.set(relation, relColumn)
          }
          if (Option.isSome(value)) {
            const checked = walk(value.value, relColumn)
            if (Result.isFailure(checked)) return checked
          }
          if (Option.isSome(where)) {
            const checked = walk(where.value, relColumn)
            if (Result.isFailure(checked)) return checked
          }
          return Result.succeed(undefined)
        },
      })
      if (Result.isFailure(step)) return Result.fail(atPiece(step.failure, piece))
    }
    return Result.succeed(undefined)
  }
  return walk(sql)
}

export type QueryReadiness<Env, A> =
  | {
      readonly ready: true
      readonly residual: Expr.Expr<Env, A>
    }
  | {
      readonly ready: false
      /** The parameter paths still unbound; none when an opaque term declares no reads. */
      readonly missing: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
      /** Why preparation failed after every parameter was bound. */
      readonly unsupported: Option.Option<LowerUnsupportedError>
      readonly residual: Expr.Expr<Env, A>
    }

/**
 * Fills in parameters and checks the residual filter. By default it checks
 * structural SQL lowering. Pass `prepare` to check the actual renderer and its
 * configuration, including foreign operations and relation mappings.
 */
export const queryReadiness = <Env, A>(
  expr: Expr.Expr<Env, A>,
  partialEnv: NoInfer<Expr.PartialEnv<Env>>,
  options?: {
    readonly rowPrefix?: Path.AnyPath
    /** The selected backend's preparation, called after all parameters are bound. */
    readonly prepare?: (
      residual: Expr.Expr<Env, A>,
    ) => Result.Result<unknown, LowerUnsupportedError>
  },
): QueryReadiness<Env, A> => {
  const rowPrefix = options?.rowPrefix ?? defaultRowPrefix
  const residual = Expr.residualize(expr, partialEnv)
  const reads = Expr.reads(residual)
  if (Option.isNone(reads)) {
    return { ready: false, missing: Option.none(), unsupported: Option.none(), residual }
  }
  const missing = minimizePaths(
    reads.value.filter(
      segs => !isLiteralPrefix(rowPrefix.segments, segs) && !isBoundInPartial(partialEnv, segs),
    ),
  )
  if (missing.length > 0) {
    return { ready: false, missing: Option.some(missing), unsupported: Option.none(), residual }
  }
  const prepared =
    options?.prepare === undefined
      ? Result.flatMap(
          lowerPredicate(residual.node, { dialect: 'postgres', rowPrefix }, 'toWhere'),
          checkStructural,
        )
      : options.prepare(residual)
  return Result.match(prepared, {
    onSuccess: (): QueryReadiness<Env, A> => ({ ready: true, residual }),
    onFailure: error => ({
      ready: false,
      missing: Option.some([]),
      unsupported: Option.some(error),
      residual,
    }),
  })
}
