/**
 * The one renderer of lowered pieces. It decides what is written and in what
 * order: the casts, the parameter limit, the columns two paths may not share,
 * the aliases, the subquery over related rows and every refusal. A
 * `StatementWriter` turns each part into its own form: SQL text
 * (`sqlText.ts`), or a library's (`sqlWriter.ts`).
 */
import { Data, Option, Result, type SchemaAST } from 'effect'
import type { LowerUnsupportedError } from './passes/error.js'
import { astOperandKind } from './passes/shapeKind.js'
import * as Path from './path.js'
import { lowerings, type ForeignLowerings } from './operationSql.js'
import type { ColumnRead } from './sqlColumns.js'
import { nestingRefusal } from './sqlDepth.js'
import { joinCollation } from './sqlExact.js'
import {
  matchSqlPiece,
  pieces,
  unsupported,
  type ParameterCast,
  type Sql,
  type SqlDialect,
  type SqlPiece,
} from './sqlPieces.js'
import { columnKey, sameIdent } from './sqlIdent.js'
import { columnOfRows, fieldsOf, type RowSchema } from './sqlPresence.js'
import {
  amongInline,
  amongParameter,
  parameterRefusal,
  type ParameterOptions,
} from './sqlBinding.js'
import {
  bound,
  inlineLiteral,
  listParameter,
  onePathPerColumn,
  parameterCast,
  quoteIdentFor,
  reduceAggregate,
  relatedSubquery,
  relationSql,
  relationTables,
  selfAliases,
  type RelationName,
} from './sqlRender.js'
import { atPiece } from './sqlSource.js'

/**
 * A value a statement binds, as the driver of `D` takes it: on SQLite a number
 * or text (a boolean is bound as 1 or 0, a list as JSON text read through
 * `json(?)`), which `node:sqlite`'s `run` and better-sqlite3 take; on Postgres
 * also a boolean or a list of scalars and nulls, which PGlite and `pg` bind
 * as an array. Null is never bound: it is written `NULL` or `IS NULL`.
 */
export type SqlParam<D extends SqlDialect = SqlDialect> = D extends 'sqlite'
  ? string | number
  : string | number | boolean | ReadonlyArray<string | number | boolean | null>

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/**
 * `value` as a `SqlParam`. Every value a lowering binds passed `literal`, so
 * any other is a defect of the lowering, not of the caller's input.
 */
export const asParam = (value: unknown): SqlParam => {
  if (isScalar(value)) return value
  if (Array.isArray(value) && value.every(each => each === null || isScalar(each))) return value
  throw new Error(`[metakit/sql] a lowering bound ${String(value)}, which no SQL parameter holds`)
}

/** Whose column is read: the statement's row, that row from inside a subquery, or a related row. */
export type SqlRow = Data.TaggedEnum<{
  Own: {}
  Outer: {}
  Related: { readonly alias: string }
}>
export const SqlRow = Data.taggedEnum<SqlRow>()

/** Where the rows related through a relation are: their table, and the columns that join them. */
export interface RelatedTable<Table, Key> {
  readonly table: Table
  readonly foreignKey: Key | ReadonlyArray<Key>
  readonly key?: Key | ReadonlyArray<Key>
}

export type RelatedTables<Table, Key> = ReadonlyArray<
  readonly [RelationName, RelatedTable<Table, Key>]
>

/** A column a writer found: `label` is its checked name as SQL text, which says when two paths share it. */
export interface FoundColumn<Ref> {
  readonly ref: Ref
  readonly label: string
  /** How its declared type is read, of a writer that knows it. */
  readonly read?: ColumnRead | undefined
  /** The Schemas the rows declare its field with, none where they do not say. */
  readonly declared?: ReadonlyArray<SchemaAST.AST> | undefined
}

type Found<Ref> = Result.Result<FoundColumn<Ref>, LowerUnsupportedError>

interface StatementTable<Key, Ref> {
  readonly schema?: string | undefined
  readonly name?: string | undefined
  readonly at: (path: ReadonlyArray<string>) => Found<Ref>
  /** `role` names the key in a refusal: `relation Job.company foreignKey`. */
  readonly named: (key: Key, role: string) => Found<Ref>
  readonly id: (role: string) => Found<Ref>
}

/** What one statement is written with. `param` is called once per value written, in the order of the text. */
export interface StatementWriter<Table, Key, Ref, Out> {
  readonly table: (table: Table) => StatementTable<Key, Ref>
  readonly text: (sql: string) => Out
  readonly param: (value: SqlParam) => Out
  readonly join: (parts: ReadonlyArray<Out>) => Out
  readonly column: (ref: Ref, row: SqlRow) => Out
  /** Related rows' table under `alias`; its schema and name are checked before this is asked. */
  readonly from: (
    table: Table,
    alias: string,
    role: string,
  ) => Result.Result<Out, LowerUnsupportedError>
}

interface Rendering<Ref, Out> {
  /** The column a write names, refused where it may hold another value than it is given. */
  readonly column: (
    segments: ReadonlyArray<string>,
  ) => Result.Result<FoundColumn<Ref>, LowerUnsupportedError>
  readonly render: (sql: Sql) => Result.Result<Out, LowerUnsupportedError>
}

const isList = <K>(keys: K | ReadonlyArray<K>): keys is ReadonlyArray<K> => Array.isArray(keys)
const listOf = <K>(keys: K | ReadonlyArray<K>): ReadonlyArray<K> => (isList(keys) ? keys : [keys])

/** Renders pieces over the rows of `table` with `writer`. One per statement. */
export const rendering = <Table, Key, Ref, Out>(
  writer: StatementWriter<Table, Key, Ref, Out>,
  options: ParameterOptions & {
    readonly dialect: SqlDialect
    readonly table: Table
    /** The Schemas of the table's rows, which say which columns it has; none where no Schema is known. */
    readonly rows: ReadonlyArray<RowSchema>
    /** The Schemas of the rows it leaves, where they are not `rows` (a migration's). */
    readonly into?: ReadonlyArray<RowSchema> | undefined
    readonly inline: boolean
    readonly foreign?: ForeignLowerings | undefined
    readonly relations?: RelatedTables<Table, Key> | undefined
    /** Writes a value itself, or leaves it: a stored statement's slot is no value yet. */
    readonly onValue?:
      | ((value: unknown, cast: ParameterCast | undefined) => Option.Option<Out>)
      | undefined
  },
): Rendering<Ref, Out> => {
  const { dialect } = options
  interface Described {
    readonly schema: string | undefined
    readonly name: string | undefined
    readonly table: StatementTable<Key, Ref>
    /** The column of a path, held to no other path of the same database table. */
    readonly at: (path: ReadonlyArray<string>) => Found<Ref>
  }
  /**
   * One database table given twice, whose paths then share its columns. A table
   * with no schema is not taken for the one in `public`: which it is, the
   * connection's `search_path` says. Where they are one, two paths of one
   * column are not refused; a join's aliases do not depend on it.
   */
  const sameTable = (a: Described, b: Described): boolean =>
    a.name !== undefined &&
    b.name !== undefined &&
    sameIdent(a.name, b.name, dialect) &&
    (a.schema === undefined
      ? b.schema === undefined
      : b.schema !== undefined && sameIdent(a.schema, b.schema, dialect))
  /** Each table as it was given, and what holds each of its columns to one path. */
  const described: Array<{
    readonly given: Table
    readonly rows: ReadonlyArray<RowSchema>
    readonly as: Described
    readonly held: ReturnType<typeof onePathPerColumn>
  }> = []
  const describe = (given: Table, rows: ReadonlyArray<RowSchema>): Described => {
    const known = described.find(each => each.given === given && each.rows === rows)
    if (known !== undefined) return known.as
    const table = writer.table(given)
    const { schema, name } = table
    // The writer is asked once for a column, whether it is read or only named.
    const asked = new Map<string, Found<Ref>>()
    const ask = (segments: ReadonlyArray<string>): Found<Ref> => {
      const path = Path.format(segments)
      const known = asked.get(path)
      if (known !== undefined) return known
      const column = table.at(segments)
      asked.set(path, column)
      return column
    }
    const inRows = columnOfRows(
      rows,
      segments => Option.map(Result.getSuccess(ask(segments)), ({ label }) => label),
      () => onePathPerColumn(dialect),
    )
    const as: Described = {
      schema,
      name,
      table,
      at: segments => {
        const path = Path.format(segments)
        return Result.flatMap(ask(segments), column =>
          Result.flatMap(inRows(segments, column.label), declared =>
            Result.map(entry.held(column.label, path), () => ({ ...column, declared })),
          ),
        )
      },
    }
    const entry = {
      given,
      rows,
      as,
      held:
        described.find(each => each.given === given || sameTable(each.as, as))?.held ??
        onePathPerColumn(dialect),
    }
    described.push(entry)
    return as
  }

  const root = describe(options.table, options.rows)
  const relations = relationTables(
    (options.relations ?? []).map(([relation, related]) => {
      const row = relation.from.ast
      return [relation, { ...related, row, rows: [{ at: [], ast: row }] }] as const
    }),
  )
  const freshAlias = selfAliases(
    [
      root,
      ...Array.from(relations.values(), related => describe(related.table, related.rows)),
    ].flatMap(({ name }) => (name === undefined ? [] : [name])),
    dialect,
  )
  const validName = (
    name: string | undefined,
    role: string,
  ): Result.Result<unknown, LowerUnsupportedError> =>
    name === undefined ? Result.void : quoteIdentFor(name, dialect, role)
  const validTable = ({ schema, name }: Described, role: string) =>
    Result.flatMap(validName(schema, `${role} schema`), () => validName(name, `${role} name`))
  const validRoot = validTable(root, 'table')
  const foreign = options.foreign ?? lowerings()
  // Asked before anything is bound, so a limit that is no count is refused whatever the statement binds.
  const noCount = parameterRefusal(dialect, 0, options.parameterLimit)
  let params = 0
  const counted = (): Option.Option<LowerUnsupportedError> =>
    parameterRefusal(dialect, ++params, options.parameterLimit)

  /** A row in scope: whose columns they are, and how a column of it is written. */
  interface Scope {
    readonly table: Described
    readonly row: SqlRow
  }
  const outside = 'a related row is read outside its rows'
  const read = (
    { table, row }: Scope,
    segments: ReadonlyArray<string>,
  ): Result.Result<Out, LowerUnsupportedError> =>
    Result.flatMap(table.at(segments), ({ ref, read, declared = [] }) =>
      Result.map(read?.read(segments, declared) ?? Result.succeed(Option.none()), as => {
        const column = writer.column(ref, row)
        return Option.match(as, {
          onNone: () => column,
          onSome: ({ before, after }) =>
            writer.join([writer.text(before), column, writer.text(after)]),
        })
      }),
    )

  const render = (
    sql: Sql,
    scopes: ReadonlyArray<Scope> = [],
  ): Result.Result<Out, LowerUnsupportedError> => {
    if (Result.isFailure(validRoot)) return Result.fail(validRoot.failure)
    if (Option.isSome(noCount)) return Result.fail(noCount.value)
    if (scopes.length === 0) {
      const nested = nestingRefusal(dialect, sql)
      if (Option.isSome(nested)) return Result.fail(nested.value)
    }
    const parts: Array<Out> = []
    for (const piece of pieces(sql)) {
      const part = matchSqlPiece(piece, {
        Text: ({ text }): Result.Result<Out, LowerUnsupportedError> =>
          Result.succeed(writer.text(text)),
        Column: ({ segments }) =>
          read({ table: root, row: scopes.length > 0 ? SqlRow.Outer() : SqlRow.Own() }, segments),
        Value: ({ value, cast }) => {
          if (options.inline) return Result.map(inlineLiteral(value, dialect), writer.text)
          const past = counted()
          if (Option.isSome(past)) return Result.fail(past.value)
          const own = options.onValue?.(value, cast) ?? Option.none()
          if (Option.isSome(own)) return Result.succeed(own.value)
          const param = writer.param(asParam(bound(value, dialect)))
          const [before, after] = listParameter(value, dialect)
            ? ['json(', ')']
            : parameterCast(value, cast, dialect)
          return Result.succeed(
            writer.join([
              ...(before === '' ? [] : [writer.text(before)]),
              param,
              ...(after === '' ? [] : [writer.text(after)]),
            ]),
          )
        },
        Among: piece => {
          if (options.inline) {
            return Result.map(amongInline(dialect, piece.items, piece.exact), writer.text)
          }
          const past = counted()
          if (Option.isSome(past)) return Result.fail(past.value)
          return Result.succeed(
            amongParameter(piece, dialect, writer.text, writer.param, writer.join),
          )
        },
        // Each argument is rendered where the lowering writes it: SQLite's `?` binds in text order.
        Foreign: ({ op, args }) =>
          foreign.renderCall(dialect, op, args, arg => render(arg, scopes), joined),
        Each: ({ segments, depth }) => {
          const scope = scopes[scopes.length - 1 - depth]
          return scope === undefined ? unsupported(outside) : read(scope, segments)
        },
        Rows: piece => renderRows(piece, scopes),
      })
      if (Result.isFailure(part)) return Result.fail(atPiece(part.failure, piece))
      parts.push(part.success)
    }
    return Result.succeed(writer.join(parts))
  }
  const joined = (parts: ReadonlyArray<string | Out>): Out =>
    writer.join(parts.map(part => (typeof part === 'string' ? writer.text(part) : part)))

  const renderRows = (
    piece: Extract<SqlPiece, { readonly _tag: 'Rows' }>,
    scopes: ReadonlyArray<Scope>,
  ): Result.Result<Out, LowerUnsupportedError> => {
    if (piece.of.length > 0) {
      return unsupported(`rows related to a row reached through "${piece.of.join('.')}"`)
    }
    if (root.name === undefined) {
      return unsupported(`rows related through ${piece.relation.name} need the table they point at`)
    }
    const target: Scope | undefined =
      piece.ofDepth === 'root'
        ? { table: root, row: SqlRow.Outer() }
        : scopes[scopes.length - 1 - piece.ofDepth]
    if (target === undefined) return unsupported(outside)
    return Result.flatMap(relationSql(relations, piece.relation), related => {
      const table = describe(related.table, related.rows)
      const role = `relation ${piece.relation.name}`
      const valid = validTable(table, 'relation table')
      if (Result.isFailure(valid)) return Result.fail(valid.failure)
      const alias = freshAlias()
      const foreignKeys = listOf(related.foreignKey)
      const keys = related.key === undefined ? undefined : listOf(related.key)
      if (foreignKeys.length === 0) {
        return unsupported(`${role} foreignKey must name at least one column`)
      }
      if (keys === undefined && foreignKeys.length !== 1) {
        return unsupported(
          `${role} foreignKey names ${foreignKeys.length} columns but no key, whose default is the single column "id"`,
        )
      }
      if (keys !== undefined && foreignKeys.length !== keys.length) {
        return unsupported(
          `${role} foreignKey (${foreignKeys.length}) and key (${keys.length}) column counts differ`,
        )
      }
      // A join compares its keys as a WHERE compares a column it reads.
      const exact = (found: Found<Ref>) =>
        Result.flatMap(found, column =>
          Result.map(
            column.read?.read([column.read.name], []) ?? Result.succeed(Option.none()),
            () => column,
          ),
        )
      const joinedBy = Result.all([
        writer.from(related.table, alias, `${role} table`),
        Result.all(foreignKeys.map(key => exact(table.table.named(key, `${role} foreignKey`)))),
        Result.all(
          keys === undefined
            ? [exact(target.table.table.id(`${role} key`))]
            : keys.map(key => exact(target.table.table.named(key, `${role} key`))),
        ),
      ])
      return Result.flatMap(joinedBy, ([from, pointing, pointedAt]) => {
        const rowFields = Option.getOrElse(fieldsOf(related.row), () => [])
        // A key holds text by its declared type, or where the field of the related rows its column is declares text.
        const isText = ({ label, read }: FoundColumn<Ref>): boolean =>
          read !== undefined
            ? read.holdsText
            : rowFields.some(field => {
                if (typeof field.name !== 'string') return false
                const column = Result.getOrUndefined(table.at([field.name]))
                return (
                  column !== undefined &&
                  columnKey(column.label, dialect) === columnKey(label, dialect) &&
                  astOperandKind(field.type) === 'text'
                )
              })
        const row = SqlRow.Related({ alias })
        const matches = writer.join(
          pointing.flatMap((key, index) => [
            ...(index === 0 ? [] : [writer.text(' AND ')]),
            writer.column(key.ref, row),
            writer.text(`${joinCollation(dialect, isText(key))} = `),
            // One of each, as counted above.
            writer.column(pointedAt[index]!.ref, target.row),
          ]),
        )
        const inner: ReadonlyArray<Scope> = [...scopes, { table, row }]
        const body = (part: Option.Option<Sql>) =>
          Option.match(part, {
            onNone: () => Result.succeed(Option.none<Out>()),
            onSome: each => Result.map(render(each, inner), Option.some),
          })
        // The aggregate (with its identity), then the value, then the filter: the order the text
        // names them, `(SELECT CASE WHEN COUNT("v") = 0 THEN id ELSE agg("v") END FROM (SELECT value
        // AS "v" FROM … WHERE filter) AS "__reduce")`, in which SQLite's `?` binds.
        const parts = Result.all([
          reduceAggregate(
            piece,
            dialect,
            foreign,
            each => render(each, inner),
            writer.text,
            writer.join,
          ),
          body(piece.value),
          body(piece.where),
        ])
        return Result.flatMap(parts, ([aggregate, value, where]) =>
          relatedSubquery(
            piece.fold,
            {
              dialect,
              from,
              matches,
              where,
              value,
              aggregate: Option.getOrUndefined(aggregate),
              textDistinct: piece.textDistinct,
            },
            writer.text,
            writer.join,
          ),
        )
      })
    })
  }
  const written = options.into === undefined ? root : describe(options.table, options.into)
  return {
    column: segments =>
      Result.flatMap(written.at(segments), column =>
        Result.map(
          column.read?.write(segments, column.declared ?? []) ?? Result.void,
          () => column,
        ),
      ),
    render: sql => render(sql),
  }
}
