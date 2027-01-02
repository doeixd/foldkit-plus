/** The pieces of lowered SQL and the context a lowering runs in. */
import { Data, Option, Result } from 'effect'
import type { ForeignClaimKind } from './ops/rewritePolicy.js'
import * as Node from './node.js'
import { refusal, type LowerUnsupportedError, type PassMeta } from './passes/error.js'
import { hasNul } from './portable.js'
import { onlyPiece, pieces, Sql } from './sqlRope.js'
import { copySite, sourced } from './sqlSource.js'

/** SQLite requires a UTF-8 database for lossless text and code point ordering. */
export type SqlDialect = 'postgres' | 'sqlite'

/** The name the SQL target's refusals carry (`LowerUnsupportedError.target`). */
export const sqlTargetId = 'sql'

/**
 * The SQL lowering, which every SQL refusal names: from a term, a step or a
 * Schema to pieces, and the pieces to text or Drizzle `SQL`, since a
 * dialect's lowering of a custom operation, a relation's table and a column's
 * name are chosen where the pieces are written. Bump `version` where a change
 * could change a statement's text: a stored statement is keyed by it
 * (`sqlStoredCompile.ts`).
 */
export const sqlLowerPass: PassMeta = { id: 'metakit.sql.lower', version: 30 }

/** The refusal of a part SQL cannot lower, naming `node` where one term is refused. */
export const unsupportedError = (detail: string, node?: Node.Node): LowerUnsupportedError =>
  refusal(sqlTargetId, sqlLowerPass, detail, { node })

/** One piece of lowered SQL. */
export type SqlPiece = Data.TaggedEnum<{
  Text: { readonly text: string }
  /**
   * A value the reader binds as a parameter or inlines; never null. `cast` is set
   * where Postgres cannot type the parameter from what it meets (`ParameterCast`).
   */
  Value: { readonly value: unknown; readonly cast?: ParameterCast }
  /**
   * The test that what stands before it is among `items`, scalars of one kind,
   * bound as one parameter however many they are: a database takes only so many
   * parameters (D1 a hundred), and one text for every length is one statement to
   * prepare. A `CHECK` binds nothing and holds no subquery, so it lists them.
   * `exact` compares text by code point on Postgres (`exactMatch`).
   */
  Among: { readonly items: ReadonlyArray<string | number | boolean>; readonly exact: boolean }
  /** A column, by its path under the row. */
  Column: { readonly segments: ReadonlyArray<string> }
  /** A call of a foreign operation over its lowered arguments, which the renderer's own table writes. */
  Foreign: { readonly op: Node.ForeignOp; readonly args: ReadonlyArray<Sql> }
  /** A column of a related row a `Rows` body reads (`depth` 0 is the innermost subquery, 1 its parent, etc.). */
  Each: { readonly segments: ReadonlyArray<string>; readonly depth: number }
  /**
   * A question asked of the rows pointing through `relation` at the row (at
   * `of` under it: none is the row itself, and `ofDepth` is `'root'` for the
   * outer table or a non-negative depth into enclosing `Rows` subqueries),
   * which the renderer writes as a correlated subquery from its own table of
   * relations.
   */
  Rows: {
    readonly fold: RelatedAnswer
    readonly relation: Node.RelationRef
    readonly of: ReadonlyArray<string>
    readonly ofDepth: 'root' | number
    readonly where: Option.Option<Sql>
    readonly value: Option.Option<Sql>
    readonly op?: Node.ForeignOp | undefined
    readonly textDistinct?: boolean | undefined
  }
}>

/** The folds SQL asks of related rows: the others answer in an order, or with a list. */
export type RelatedFold = Extract<
  Node.RowsFold,
  'any' | 'every' | 'count' | 'countDistinct' | 'sum' | 'min' | 'max' | 'reduce' | 'the'
>

/**
 * What a `Rows` piece answers: a fold, or the highest `status` of the rows,
 * which is 0 over none (`quantifiedAnswer`). Every one is null where there is
 * no row for the others to point at, and only a renderer that reaches it
 * through a link knows that: a caller names each answer it expects and leaves
 * null to be null, since an `ELSE` or a `COALESCE` would take it for one.
 */
export type RelatedAnswer = RelatedFold | 'status'

const relatedFolds: ReadonlySet<string> = new Set<RelatedFold>([
  'any',
  'every',
  'count',
  'countDistinct',
  'sum',
  'min',
  'max',
  'reduce',
  'the',
])

export const isRelatedFold = (fold: Node.RowsFold): fold is RelatedFold => relatedFolds.has(fold)

/**
 * How a parameter's cast types an integer on Postgres:
 * - `'operand'`: an operand of SQL's own operators, cast `bigint`, so
 *   arithmetic over literals keeps 64 bits and a literal past 32 bits meets an
 *   `INTEGER` column; on SQLite cast `INTEGER`, as its drivers bind a number
 *   as `REAL`.
 * - `'argument'`: a literal argument of a custom operation's lowering, cast
 *   `integer` while it fits 32 bits, which every function taking an integer
 *   resolves (`left(text, integer)` has no `bigint` form) and which Postgres
 *   widens where a `bigint` is taken; on SQLite cast `INTEGER`, as an operand is.
 */
export type ParameterCast = 'operand' | 'argument'

/**
 * Private raw constructors: lowering modules cannot construct `Value`, `Foreign`,
 * or `Rows` pieces directly, so every literal, parameter, foreign call, and
 * related subquery must pass through the single emitter that enforces its rules.
 */
const Piece = Data.taggedEnum<SqlPiece>()

/** Read-only pattern match over a `SqlPiece` for renderers. */
export const matchSqlPiece = Piece.$match

/** Read-only tag guard over a `SqlPiece`. */
export const isSqlPiece = Piece.$is

export { onlyPiece, pieces, Sql }

export type Lowered = Result.Result<Sql, LowerUnsupportedError>

export const unsupported = (
  detail: string,
  node?: Node.Node,
): Result.Result<never, LowerUnsupportedError> => Result.fail(unsupportedError(detail, node))

/** Internal: wrap a template slot marker as a `Value` piece (used by `sqlTemplate.ts`). */
export const rawValuePiece = (value: unknown, cast?: ParameterCast): Sql =>
  Sql.of([cast === undefined ? Piece.Value({ value }) : Piece.Value({ value, cast })])

/** Static SQL text piece (keywords and punctuation only; never runtime values). */
export const textPiece = (text: string): Sql =>
  text === '' ? Sql.empty : Sql.of([Piece.Text({ text })])

/**
 * Dialect boolean constant text: `1`/`0` on SQLite (avoiding column-name
 * resolution of unquoted `TRUE`/`FALSE` when a table has a column of that
 * name), `TRUE`/`FALSE` on Postgres.
 */
export const sqlBoolText = (dialect: SqlDialect, value: boolean): string =>
  dialect === 'sqlite' ? (value ? '1' : '0') : value ? 'TRUE' : 'FALSE'

/** Dialect boolean constant piece (`sqlBoolText`). */
export const sqlBool = (dialect: SqlDialect, value: boolean): Sql =>
  textPiece(sqlBoolText(dialect, value))

/** Dialect truth-observation suffix (` IS 1` / ` IS 0` on SQLite; ` IS TRUE` / ` IS FALSE` on Postgres). */
export const sqlIsBoolText = (dialect: SqlDialect, value: boolean, negated = false): string =>
  ` IS ${negated ? 'NOT ' : ''}${sqlBoolText(dialect, value)}`

/** Observe whether `expr` is strictly true (`IS TRUE` on Postgres, `IS 1` on SQLite). */
export const sqlIsTrue = (dialect: SqlDialect, expr: Sql): Sql =>
  q`(${expr})${sqlIsBoolText(dialect, true)}`

/** Observe whether `expr` is strictly false (`IS FALSE` on Postgres, `IS 0` on SQLite). */
export const sqlIsFalse = (dialect: SqlDialect, expr: Sql): Sql =>
  q`(${expr})${sqlIsBoolText(dialect, false)}`

/** Observe whether `expr` is not strictly true (`IS NOT TRUE` on Postgres, `IS NOT 1` on SQLite). */
export const sqlIsNotTrue = (dialect: SqlDialect, expr: Sql): Sql =>
  q`(${expr})${sqlIsBoolText(dialect, true, true)}`

/**
 * `target` is among `items`, with text compared by code point (`exactMatch`):
 * Postgres is asked twice of text, so that an index of the column's own collation serves.
 */
export const amongItems = (
  dialect: SqlDialect,
  target: Sql,
  items: ReadonlyArray<unknown>,
): Lowered => {
  const held: Array<string | number | boolean> = []
  for (const item of items) {
    const why = unheld(item)
    if (Option.isSome(why)) return unsupported(why.value)
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')
      held.push(item)
  }
  const test = (exact: boolean): Sql => q`${target}${Sql.of([Piece.Among({ items: held, exact })])}`
  return Result.succeed(
    dialect === 'postgres' && held.some(item => typeof item === 'string')
      ? q`((${test(false)}) AND (${test(true)}))`
      : q`(${test(false)})`,
  )
}

/** A column read under the current row. */
export const columnPiece = (segments: ReadonlyArray<string>): Sql =>
  Sql.of([Piece.Column({ segments })])

/** A column read under a related row (`depth` 0 is the innermost `Rows` body). */
export const eachPiece = (segments: ReadonlyArray<string>, depth = 0): Sql =>
  Sql.of([Piece.Each({ segments, depth })])

/** A foreign call piece with untyped-parameter casting applied. */
export const foreignPiece = (op: Node.ForeignOp, args: ReadonlyArray<Sql>): Sql =>
  markUntyped(Sql.of([Piece.Foreign({ op, args })]))

/** A correlated subquery piece over related rows. */
export const rowsPiece = ({
  node,
  ...spec
}: {
  readonly node: Node.Rows
  readonly fold: RelatedAnswer
  readonly relation: Node.RelationRef
  readonly of: ReadonlyArray<string>
  readonly ofDepth: 'root' | number
  readonly where: Option.Option<Sql>
  readonly value: Option.Option<Sql>
  readonly op?: Node.ForeignOp | undefined
  readonly textDistinct?: boolean | undefined
}): Sql => sourced(Sql.of([Piece.Rows(spec)]), node)

/**
 * Lowered SQL from a template whose holes are lowered SQL or plain text. A
 * hole is held by reference, so wrapping a term costs the wrapping, not a copy
 * of the term.
 */
export const q = (strings: TemplateStringsArray, ...holes: ReadonlyArray<Sql | string>): Sql => {
  const parts: Array<SqlPiece | Sql> = []
  strings.forEach((text, index) => {
    if (text !== '') parts.push(Piece.Text({ text }))
    const hole = holes[index]
    if (typeof hole === 'string') parts.push(Piece.Text({ text: hole }))
    else if (hole !== undefined) parts.push(hole)
  })
  return Sql.of(parts)
}

const castValues = (sql: Sql): Sql =>
  Sql.of(
    pieces(sql).map(piece =>
      Piece.$match(piece, {
        Text: each => each,
        Among: each => each,
        Column: each => each,
        Each: each => each,
        Rows: each => each,
        Value: piece =>
          copySite(piece, Piece.Value({ value: piece.value, cast: piece.cast ?? 'operand' })),
        Foreign: piece =>
          copySite(piece, Piece.Foreign({ op: piece.op, args: piece.args.map(castValues) })),
      }),
    ),
  )

/**
 * A custom call's literal argument, its scalar or typed-array value marked for
 * a cast: the lowering may only test it (`$1 IS NULL`) or pass it to a
 * polymorphic function (`array_length($1, 1)`), which leaves Postgres no type
 * for it even beside a column. It stays one `Value` piece, so a renderer that
 * types an argument by the operation's declared input still finds it.
 */
export const markArgument = (sql: Sql): Sql =>
  Sql.of(
    pieces(sql).map(piece =>
      Piece.$is('Value')(piece)
        ? copySite(
            piece,
            Array.isArray(piece.value)
              ? Option.isSome(postgresArrayType(piece.value))
                ? Piece.Value({ value: piece.value, cast: 'operand' })
                : Piece.Value({ value: piece.value })
              : Piece.Value({ value: piece.value, cast: 'argument' }),
          )
        : piece,
    ),
  )

/**
 * Cast a standalone Postgres array literal value piece (e.g. `Sql.toValue`),
 * refusing empty, all-null, or mixed-kind array literals that Postgres cannot type.
 */
export const castPostgresArrayValue = (sql: Sql): Option.Option<Lowered> => {
  const only = onlyPiece(sql)
  if (Option.isNone(only)) return Option.none()
  const piece = only.value
  if (!Piece.$is('Value')(piece) || !Array.isArray(piece.value)) return Option.none()
  if (Option.isNone(postgresArrayType(piece.value))) {
    return Option.some(
      unsupported(
        'cannot type an empty, all-null, or mixed-kind array literal in a Postgres value expression',
      ),
    )
  }
  return Option.some(
    Result.succeed(
      piece.cast === undefined
        ? Sql.of([Piece.Value({ value: piece.value, cast: 'operand' })])
        : sql,
    ),
  )
}

/** Whether `sql` is a single uncast `Value` piece (for Postgres `CASE` arm typing). */
export const isUncastValue = (sql: Sql): boolean =>
  Option.exists(onlyPiece(sql), piece => Piece.$is('Value')(piece) && piece.cast === undefined)

/**
 * A call's lowered SQL, its values marked for a cast when no column or related
 * row is among its operands: Postgres types a parameter by the column it meets
 * and cannot type one that meets none (`$1 IS NULL`).
 */
export const markUntyped = (sql: Sql): Sql => (sql.readsColumn ? sql : castValues(sql))

export const joined = (parts: ReadonlyArray<Sql>, separator: string): Sql =>
  Sql.of(
    parts.flatMap((part, index) =>
      index === 0 ? [part] : [Piece.Text({ text: separator }), part],
    ),
  )

/** Why a column cannot hold `value` as evaluation reads it, or none where it can. */
export const unheld = (value: unknown): Option.Option<string> => {
  if (Node.isRefusal(value)) {
    // A refusal folded from a known input or environment: SQL has no value to bind for it.
    return Option.some(`a refused value (${value.reason}, ${value.message}) is not written as SQL`)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return Option.some(`non-finite number literal: ${value}`)
    if (Math.abs(value) > Number.MAX_SAFE_INTEGER) {
      return Option.some(`number literal past ±(2^53−1): ${value}`)
    }
    return Option.none()
  }
  if (typeof value === 'string') {
    return hasNul(value) ? Option.some('text literal holds a NUL character') : Option.none()
  }
  if (typeof value === 'boolean') return Option.none()
  return Option.some(`a literal of type ${typeof value} is not a value a column holds`)
}

/** Text is left to take the type of what it meets (a column of an enum type, say); other values are cast. */
const castByValue = (value: unknown): boolean =>
  typeof value === 'number' ||
  typeof value === 'boolean' ||
  (Array.isArray(value) && value.every(each => each === null || typeof each !== 'string'))

/**
 * A constant: a scalar, or a list of scalars and nulls. Postgres refuses a
 * NUL in text, and neither dialect stores NaN or an infinity as JavaScript
 * compares them, nor a number past ±(2^53−1) as a double holds it, so those
 * are refused here, for a bound parameter as for an inlined literal, and so is
 * a refusal and any other value no column holds.
 *
 * A number, a boolean, or a list of them is cast (`'operand'`), as evaluation
 * reads it: Postgres types a bare parameter by what it meets (`integer` beside
 * an `INTEGER` column, which a wider literal overflows, and `text` alone in a
 * `SELECT` list), and SQLite's drivers bind every number as `REAL`.
 *
 * The value is bound as given: a literal node reaches here through the shared
 * front (`passes/front.ts`), which has already read a `-0` as `0` and an
 * `undefined` as `null`.
 */
// Raw bindings (including whereId) have no term. lowerAt supplies it for a literal in a definition.
export const literal = (value: unknown): Lowered => {
  if (value === null) return Result.succeed(q`NULL`)
  const why = Array.isArray(value)
    ? Option.firstSomeOf(value.map(item => (item === null ? Option.none() : unheld(item))))
    : unheld(value)
  if (Option.isSome(why)) return unsupported(why.value)
  return Result.succeed(
    Sql.of([castByValue(value) ? Piece.Value({ value, cast: 'operand' }) : Piece.Value({ value })]),
  )
}

/** One literal `NULL` token, whether written directly or simplified from a subexpression. */
export const isBareNull = (sql: Sql): boolean =>
  Option.exists(onlyPiece(sql), piece => Piece.$is('Text')(piece) && piece.text === 'NULL')

const fitsInt4 = (value: number): boolean => value >= -(2 ** 31) && value < 2 ** 31

const isNumericPgType = (type: string): boolean =>
  type === 'integer' || type === 'bigint' || type === 'double precision'

/** The Postgres scalar type name for a non-null scalar literal, or none. */
export const postgresScalarType = (
  value: unknown,
  cast: ParameterCast = 'operand',
): Option.Option<string> => {
  if (typeof value === 'boolean') return Option.some('boolean')
  if (typeof value === 'string') return Option.some('text')
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) return Option.some('double precision')
    return Option.some(cast === 'argument' && fitsInt4(value) ? 'integer' : 'bigint')
  }
  return Option.none()
}

/**
 * The Postgres array type name for a homogeneous (or mixed numeric) non-empty
 * literal array, or none for empty, all-null, or mixed-kind arrays.
 */
export const postgresArrayType = (
  value: ReadonlyArray<unknown>,
  cast: ParameterCast = 'operand',
): Option.Option<string> => {
  const types = new Set(
    value
      .filter(each => each !== null)
      .map(each => Option.getOrElse(postgresScalarType(each, cast), () => '')),
  )
  if (types.size === 0 || types.has('')) return Option.none()
  if (types.size === 1) {
    const [only] = types
    return Option.some(`${only}[]`)
  }
  if ([...types].every(isNumericPgType)) {
    return Option.some(types.has('double precision') ? 'double precision[]' : 'bigint[]')
  }
  return Option.none()
}

/**
 * How an enclosing SQL position observes a node's result:
 * - `'truth'`: only TRUE matters (FALSE and NULL both fail to hold).
 * - `'falsity'`: only FALSE matters (TRUE and NULL both fail to hold under NOT).
 * - `'value'`: NULL is distinguished from concrete values.
 */
export type SqlObserve = 'truth' | 'falsity' | 'value'

export const flipObserve = (observe: SqlObserve): SqlObserve =>
  observe === 'truth' ? 'falsity' : observe === 'falsity' ? 'truth' : 'value'

export interface SqlContext {
  readonly dialect: SqlDialect
  readonly observe: SqlObserve
  readonly lower: (node: Node.Node, observe?: SqlObserve) => Lowered
}

export type SqlLowerer = (args: ReadonlyArray<Node.Node>, ctx: SqlContext) => Lowered

export interface LoweringContext extends SqlContext {
  /** The enclosing CASE already tests this term's refusal. */
  readonly covered?: boolean
  /** The SQL is a `CHECK`, which holds no subquery. */
  readonly check?: boolean
  readonly lowerCovered?: SqlContext['lower']
  /** Enter the scope of a `Rows` body binding `binder` (appended to `scopes`). */
  readonly enterEach?: (binder: Node.Binder) => LoweringContext
  readonly rowPrefix?: ReadonlyArray<string>
  /** Lexical stack of enclosing `Rows` binders, outermost to innermost. */
  readonly scopes?: ReadonlyArray<Node.Binder>
  /**
   * Whether the caller's rewrite policy lets the lowering answer from a custom
   * operation's `total` claim (`RewritePolicy.applies`); absent, no claim is read.
   */
  readonly total?: (op: Node.ForeignOp) => boolean
  /**
   * Whether the caller's rewrite policy lets the lowering answer from a custom
   * operation's declared claim (`RewritePolicy.applies`); absent, no claim is read.
   */
  readonly claim?: (op: Node.ForeignOp, kind: ForeignClaimKind) => boolean
}

/**
 * Whether `value` is or holds a symbol, which no `Lit` has a key for
 * (`nodeKey.ts`): walked with a stack of its own, so a value of any depth
 * answers rather than overflowing the call stack.
 */
export const holdsSymbol = (value: unknown): boolean => {
  const seen = new Set<unknown>()
  const pending: Array<unknown> = [value]
  while (pending.length > 0) {
    const each = pending.pop()
    if (typeof each === 'symbol') return true
    if (typeof each !== 'object' || each === null || seen.has(each)) continue
    seen.add(each)
    for (const inner of Object.values(each)) pending.push(inner)
  }
  return false
}
