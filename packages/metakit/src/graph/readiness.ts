/**
 * Dependent-query readiness (`@doeixd/metakit/graph/readiness`).
 *
 * Kept in its own module so browser pages using `@doeixd/metakit/graph/match` never
 * load `sqlLowering` or `ops/residualize`.
 */
import { Option, Redacted, Result, type SchemaAST } from 'effect'
import { isEffectRedacted } from '../effectValue.js'
import { ARRAY_INDEX, residualizeNode } from '../build.js'
import * as Expr from '../expr.js'
import { effectOption } from '../loweredOption.js'
import * as Node from '../node.js'
import type { LowerUnsupportedError } from '../passes/error.js'
import * as Path from '../path.js'
import { openedInTerm } from '../pathStore.js'
import { isLiteralPrefix } from '../pathSegments.js'
import { readForms } from '../pathReadOf.js'
import { put } from '../platform.js'
import { relatedRowAst } from '../relationHash.js'
import { defaultRowPrefix, literal, lowerPredicate, type Sql } from '../sqlLowering.js'
import { matchSqlPiece, pieces, unsupportedError } from '../sqlPieces.js'
import { rowsOfTerm, type RowSchema } from '../sqlPresence.js'
import { parameterRefusal } from '../sqlBinding.js'
import { columnNames } from '../sqlRender.js'
import { atPiece } from '../sqlSource.js'
import { defaultColumn } from '../sqlText.js'
import { minimizePaths } from './match.js'
import { nodeOf } from '../term.js'

const pathKey = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)

/**
 * A copy of what a partial environment holds, each part read once and no
 * accessor run, or none where the value cannot be read. A record's field that
 * cannot be read is left out, as one not yet known; any other value (a list, a
 * `Set`, a `Map`, an `Option`, a keyed list) is unknown where a part of it is.
 */
const readPartial = (
  value: unknown,
  seen = new Map<object, Option.Option<unknown>>(),
): Option.Option<unknown> => {
  if (value === null || typeof value !== 'object') return Option.some(value)
  const known = seen.get(value)
  if (known !== undefined) return known
  // Until it is read, a value that holds itself holds an unknown.
  seen.set(value, Option.none())
  const read = Option.flatten(
    Result.getSuccess(Result.try(() => partialParts(value, part => readPartial(part, seen)))),
  )
  seen.set(value, read)
  return read
}

const partialParts = (
  value: object,
  read: (part: unknown) => Option.Option<unknown>,
): Option.Option<unknown> => {
  if (isEffectRedacted(value)) return Option.map(read(Redacted.value(value)), Redacted.make)
  const option = effectOption(value)
  if (option?.read === 'accessor') return Option.none()
  if (option?.read === 'none') return Option.some(value)
  if (option !== undefined) return Option.map(read(option.held), Option.some)
  // Keep the keyed list. Its rows alone lose the distinction between partial and complete knowledge.
  if (Path.isHeldList(value)) return Option.map(Option.all(value.toArray().map(read)), () => value)
  if (value instanceof Set)
    return Option.map(Option.all([...value].map(read)), parts => new Set(parts))
  if (value instanceof Map)
    return Option.map(
      Option.all([...value].map(([key, held]) => Option.all([read(key), read(held)]))),
      entries => new Map(entries),
    )
  const list = Array.isArray(value)
  const proto: unknown = Object.getPrototypeOf(value)
  // Any other instance is read by its own methods, as evaluation reads it.
  if (proto !== (list ? Array.prototype : Object.prototype) && (list || proto !== null))
    return Option.some(value)
  const out: Record<string, unknown> = list
    ? Object.assign([], { length: value.length })
    : Object.create(null)
  for (const key of Object.keys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key)
    const part: Option.Option<unknown> =
      field !== undefined && Object.hasOwn(field, 'value') ? read(field.value) : Option.none()
    if (Option.isSome(part)) put(out, key, part.value)
    // A list says where each element is, so one it cannot read leaves the list unknown.
    else if (list) return Option.none()
  }
  return Option.some(out)
}

const containsSymbol = (value: unknown, seen = new Set<unknown>()): boolean => {
  if (typeof value === 'symbol') return true
  if (typeof value !== 'object' || value === null || seen.has(value)) return false
  seen.add(value)
  try {
    const unwrapped = openedInTerm(value)
    if (!Object.is(unwrapped, value)) return containsSymbol(unwrapped, seen)
    if (isEffectRedacted(value)) return containsSymbol(Redacted.value(value), seen)
    if (Path.isHeldList(value)) return value.toArray().some(each => containsSymbol(each, seen))
    if (value instanceof Set) {
      for (const each of value) if (containsSymbol(each, seen)) return true
      return false
    }
    if (value instanceof Map) {
      for (const [k, v] of value) {
        if (containsSymbol(k, seen) || containsSymbol(v, seen)) return true
      }
      return false
    }
    for (const key of Object.keys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (desc !== undefined && Object.hasOwn(desc, 'value') && containsSymbol(desc.value, seen)) {
        return true
      }
    }
    return false
  } catch {
    return false
  }
}

const collectPathAsts = (root: Node.Node): ReadonlyMap<string, SchemaAST.AST> => {
  const asts = new Map<string, SchemaAST.AST>()
  const binderPrefixes = new Map<Node.Binder, ReadonlyArray<string>>()
  const visit = (node: Node.Node): void => {
    Node.$match(node, {
      Lit: () => {},
      Opaque: () => {},
      Path: path => {
        if (Option.isNone(path.ast)) return
        if (path.bound === undefined) {
          const key = pathKey(path.segments)
          if (!asts.has(key)) asts.set(key, path.ast.value)
          return
        }
        const prefix = binderPrefixes.get(path.bound)
        if (prefix !== undefined) {
          const key = pathKey([...prefix, ...path.segments])
          if (!asts.has(key)) asts.set(key, path.ast.value)
        }
      },
      Call: ({ args }) => {
        for (const arg of args) visit(arg)
      },
      If: ({ cond, then, otherwise }) => {
        visit(cond)
        visit(then)
        visit(otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, arm] of cases) visit(arm)
        if (Option.isSome(otherwise)) visit(otherwise.value)
      },
      Rows: rows => {
        const source = Node.rowsSource(rows.over)
        visit(source)
        if (Node.RowsOver.$is('List')(rows.over) && Node.$is('Path')(source)) {
          if (source.bound === undefined) {
            binderPrefixes.set(rows.binder, [...source.segments, '*'])
          } else {
            const outer = binderPrefixes.get(source.bound)
            if (outer !== undefined) {
              binderPrefixes.set(rows.binder, [...outer, ...source.segments, '*'])
            }
          }
        }
        for (const part of Node.rowsBody(rows)) visit(part)
      },
    })
  }
  visit(root)
  return asts
}

const isBoundInPartial = (
  partial: unknown,
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
): boolean => {
  const star = segments.indexOf('*')
  if (star === -1) {
    return Node.$is('Lit')(
      residualizeNode(Node.Path({ segments, ast, ...readForms(segments, ast) }), partial),
    )
  }
  let current: unknown = partial
  for (let i = 0; i < star; i++) {
    const segment = segments[i]!
    current = openedInTerm(current)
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
  current = openedInTerm(current)
  if (current === null) return true
  const rest = segments.slice(star + 1)
  if (Path.isHeldList(current)) {
    if (!current.whole) return false
    const rows = current.toArray()
    for (let i = 0; i < rows.length; i++) {
      if (!Object.hasOwn(rows, i) || !isBoundInPartial(rows[i], rest, ast)) return false
    }
    return true
  }
  if (Array.isArray(current)) {
    for (let i = 0; i < current.length; i++) {
      if (!Object.hasOwn(current, i) || !isBoundInPartial(current[i], rest, ast)) return false
    }
    return true
  }
  return false
}

const checkStructural = (
  sql: Sql,
  rows: ReadonlyArray<RowSchema>,
): Result.Result<void, LowerUnsupportedError> => {
  let paramCount = 0
  const column = columnNames(defaultColumn, rows)
  const relatedColumnNames = new Map<symbol, ReturnType<typeof columnNames>>()
  const counted = (): Result.Result<void, LowerUnsupportedError> =>
    Option.match(parameterRefusal('postgres', ++paramCount, undefined), {
      onNone: () => Result.void,
      onSome: Result.fail,
    })
  const walk = (
    lowered: Sql,
    relatedStack: ReadonlyArray<ReturnType<typeof columnNames>> = [],
  ): Result.Result<void, LowerUnsupportedError> => {
    for (const piece of pieces(lowered)) {
      const step: Result.Result<unknown, LowerUnsupportedError> = matchSqlPiece(piece, {
        Text: () => Result.succeed(undefined),
        Column: ({ segments }) => column(segments),
        Value: counted,
        Among: counted,
        Foreign: ({ args }) => {
          for (const arg of args) {
            const checked = walk(arg, relatedStack)
            if (Result.isFailure(checked)) return checked
          }
          return Result.succeed(undefined)
        },
        Each: ({ segments, depth }) => {
          const entry = relatedStack[relatedStack.length - 1 - depth]
          return entry === undefined
            ? Result.fail(unsupportedError('a related row is read outside its rows'))
            : entry(segments)
        },
        Rows: ({ fold, of, ofDepth, relation, value, where, op }) => {
          if (of.length > 0) {
            return Result.fail(
              unsupportedError(`rows related to a row reached through "${of.join('.')}"`),
            )
          }
          if (ofDepth !== 'root' && relatedStack[relatedStack.length - 1 - ofDepth] === undefined) {
            return Result.fail(unsupportedError('a related row is read outside its rows'))
          }
          let relColumn = relatedColumnNames.get(relation.slot)
          if (relColumn === undefined) {
            const row = relatedRowAst(relation)
            if (Option.isNone(row)) {
              return Result.fail(
                unsupportedError(
                  `relation ${relation.name} says no Schema of its rows, so which columns they have cannot be told`,
                ),
              )
            }
            relColumn = columnNames(defaultColumn, [{ at: [], ast: row.value }])
            relatedColumnNames.set(relation.slot, relColumn)
          }
          const nextStack = [...relatedStack, relColumn]
          if (fold === 'reduce') {
            if (op === undefined) {
              return Result.fail(
                unsupportedError('rows.reduce over related rows has no aggregate lowering'),
              )
            }
            if (Option.isNone(value)) {
              return Result.fail(
                unsupportedError('rows.reduce over related rows has no value to fold'),
              )
            }
            const identity = op.claims?.identity
            if (identity === undefined) {
              return Result.fail(unsupportedError('rows.reduce over related rows has no identity'))
            }
            const idChecked = Result.flatMap(literal(identity.value), idPieces =>
              walk(idPieces, nextStack),
            )
            if (Result.isFailure(idChecked)) return idChecked
          }
          if (Option.isSome(value)) {
            const checked = walk(value.value, nextStack)
            if (Result.isFailure(checked)) return checked
          }
          if (Option.isSome(where)) {
            const checked = walk(where.value, nextStack)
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
  givenEnv: NoInfer<Expr.PartialEnv<Env>>,
  options?: {
    readonly rowPrefix?: Path.AnyPath
    /** The selected backend's preparation, called after all parameters are bound. */
    readonly prepare?: (
      residual: Expr.Expr<Env, A>,
    ) => Result.Result<unknown, LowerUnsupportedError>
  },
): QueryReadiness<Env, A> => {
  const node = nodeOf(expr)
  const { rowPrefix = defaultRowPrefix, prepare } = options ?? {}
  // cast: the copy holds the readable parts of the partial environment, itself one
  const partialEnv = Option.getOrElse(readPartial(givenEnv), () => ({})) as NoInfer<
    Expr.PartialEnv<Env>
  >
  if (typeof partialEnv === 'object' && partialEnv !== null) {
    const symbolEntry = Object.entries(partialEnv).find(([, value]) => containsSymbol(value))
    if (symbolEntry !== undefined) {
      return {
        ready: false,
        missing: Option.some([]),
        unsupported: Option.some(
          unsupportedError(
            `the parameter "${symbolEntry[0]}" holds a symbol, which is not a value a column holds`,
            node,
          ),
        ),
        residual: expr,
      }
    }
  }
  const residual = Expr.residualize(expr, partialEnv)
  const reads = Expr.reads(residual)
  if (Option.isNone(reads)) {
    return { ready: false, missing: Option.none(), unsupported: Option.none(), residual }
  }
  const pathAsts = collectPathAsts(node)
  const prefix = Path.segmentsOf(rowPrefix)
  const missing = minimizePaths(
    reads.value.filter(
      segs =>
        !isLiteralPrefix(prefix, segs) &&
        !isBoundInPartial(partialEnv, segs, Option.fromUndefinedOr(pathAsts.get(pathKey(segs)))),
    ),
  )
  if (missing.length > 0) {
    return { ready: false, missing: Option.some(missing), unsupported: Option.none(), residual }
  }
  const remaining = nodeOf(residual)
  const prepared =
    prepare === undefined
      ? Result.flatMap(
          lowerPredicate(remaining, { dialect: 'postgres', rowPrefix }, 'toWhere'),
          sql => checkStructural(sql, rowsOfTerm(remaining, prefix)),
        )
      : prepare(residual)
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
