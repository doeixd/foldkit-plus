/**
 * `@doeixd/metakit/sql/writer`: MetaKit's statements written with a query
 * library's own values, so its columns, parameters and updates stay what the
 * library knows. `make` takes one description of the library, a `SqlWriter`,
 * and gives `toCheck`, `toCheckPartial`, `toWhere`, `toValue` and `toUpdate`
 * over its tables. MetaKit keeps every decision about the SQL: what is
 * lowered, cast, aliased and refused. `@doeixd/metakit-drizzle` is one writer.
 *
 * A writer is trusted, as a driver is: one that puts a `param` into text is
 * wrong, and nothing here can tell.
 */
import { Option, Result, type Schema } from 'effect'
// Loading columns before the front keeps the published writer within its Brotli budget.
import { columnRead, type SqlColumnType, type SqlElementType } from './sqlColumns.js'
import type * as Expr from './expr.js'
import type { ForeignLowerings } from './operationSql.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Front from './passes/front.js'
import * as Pipeline from './passes/pipeline.js'
import type * as Path from './path.js'
import { pipelinesOf, type SharedOptions, type SqlForm } from './sqlPipeline.js'
import { unsupported, unsupportedError, type SqlDialect } from './sqlPieces.js'
import { rowsOfSchema } from './sqlPresence.js'
import type { ParameterOptions } from './sqlBinding.js'
import { quoteIdentFor, snapshotRelations } from './sqlRender.js'
import {
  rendering,
  type FoundColumn,
  type RelatedTables,
  type SqlParam,
  type SqlRow,
  type StatementWriter,
} from './sqlRenderer.js'
import type { AskedOptions } from './optionReads.js'
import {
  askClaims,
  claimsOf,
  exactCheck,
  lowerCheckPartial,
  namingTransition,
  suppliedOf,
  type ClaimOptions,
  type PartialCheck,
  type SuppliedOptionsArgs,
} from './sqlStatements.js'
import { nodeOf } from './term.js'
import type { Refused, Transition } from './transition.js'

export {
  ColumnFit,
  columnFit,
  readsAs,
  type ColumnReading,
  type ColumnUse,
  type SqlColumnType,
  type SqlElementType,
} from './sqlColumns.js'
export type { SqlDialect } from './sqlPieces.js'
export { SqlRow, type RelatedTable, type RelatedTables, type SqlParam } from './sqlRenderer.js'
export type { ClaimOptions, PartialCheck, SuppliedOptionsArgs } from './sqlStatements.js'

const elementNow = ({ sql, kind, gives }: SqlElementType): SqlElementType => ({ sql, kind, gives })
/** A type as it is now, each part read once. */
const typeNow = (type: SqlColumnType): SqlColumnType =>
  type.kind === 'array' ? { kind: 'array', of: elementNow(type.of) } : elementNow(type)

export interface SqlColumn<Ref> {
  /** What the library calls the column. MetaKit only hands it back. */
  readonly ref: Ref
  /** Its name in the database, unquoted. Two paths that reach one name are refused. */
  readonly name: string
  /** Its declared type, where the library knows it. MetaKit reads `sql` and never writes it. */
  readonly type?: SqlColumnType
}

/** A table as a library describes it. Each failure is a reason, which MetaKit places. */
export interface SqlTable<Key, Ref> {
  readonly schema?: string
  /** Absent where the statement names no table: related rows are then refused. */
  readonly name?: string
  /** The column a path of the row is stored in, or why there is none. */
  readonly at: (path: ReadonlyArray<string>) => Result.Result<SqlColumn<Ref>, string>
  /** The column a relation's `foreignKey` or `key` names, or why it is not one of this table. */
  readonly named: (key: Key) => Result.Result<SqlColumn<Ref>, string>
  /** The column a relation points at when it names no `key`. */
  readonly id: () => Result.Result<SqlColumn<Ref>, string>
}

export interface SqlWriter<Table, Key, Ref, Out, Update> {
  readonly table: (table: Table) => SqlTable<Key, Ref>
  /** SQL text, written as it is. */
  readonly text: (sql: string) => Out
  /** A value the driver binds. */
  readonly param: (value: SqlParam) => Out
  readonly join: (parts: ReadonlyArray<Out>) => Out
  readonly column: (ref: Ref, row: SqlRow) => Out
  /** `"posts" AS "__rel_0"`, or why the table cannot stand there. */
  readonly from: (table: Table, alias: string) => Result.Result<Out, string>
  /** The columns a step writes, in order, and the rows it writes them to, as the library takes an update. */
  readonly update: (sets: ReadonlyArray<readonly [Ref, Out]>, where: Out) => Update
}

/** As `Sql.toWhere`'s options, each relation given by the library's own table and columns. */
export interface StatementOptions<Table, Key> extends ClaimOptions, ParameterOptions {
  /** Default `postgres`. */
  readonly dialect?: SqlDialect
  /** Default `row`; `Path.root()` reads every path as a column. */
  readonly rowPrefix?: Path.AnyPath
  readonly env?: Readonly<Record<string, unknown>>
  /** The lowerings of the foreign operations called. */
  readonly foreign?: ForeignLowerings
  readonly relations?: RelatedTables<Table, Key>
  /** The rewrites the term goes through before it is lowered. */
  readonly front?: Front.Front
}

export type UpdateOptions = Pick<StatementOptions<never, never>, 'dialect' | 'foreign' | 'front'> &
  ClaimOptions &
  ParameterOptions

export interface SqlStatements<Table, Key, Out, Update> {
  /** A Schema's rules as one expression for a `CHECK`; fails on any it cannot state. */
  readonly toCheck: <S extends Schema.Top>(
    schema: S,
    table: Table,
    options?: { readonly dialect?: SqlDialect },
  ) => Result.Result<Out, LowerUnsupportedError>
  /** `toCheck`'s expression with the rules it cannot state listed in `omitted`. */
  readonly toCheckPartial: <S extends Schema.Top>(
    schema: S,
    table: Table,
    options?: { readonly dialect?: SqlDialect },
  ) => Result.Result<PartialCheck<Out>, LowerUnsupportedError>
  /** A boolean `Expr` as a predicate, which keeps a row only where it is true. */
  readonly toWhere: <Env>(
    expr: Expr.Expr<Env, boolean | null>,
    table: Table,
    options?: StatementOptions<Table, Key>,
  ) => Result.Result<Out, LowerUnsupportedError>
  /** An `Expr` as a value, for a `SELECT` list: null, and a refusal, are `NULL`. */
  readonly toValue: <Env>(
    expr: Expr.Expr<Env, unknown>,
    table: Table,
    options?: StatementOptions<Table, Key>,
  ) => Result.Result<Out, LowerUnsupportedError>
  /**
   * A `Transition` and one `input` as the library's update. It writes a row only
   * where the guard holds and the step does not refuse. Supplied values, a Schema's
   * refusal (`Refused`) and the naming of a machine's arm are as `Sql.toUpdate`'s.
   */
  readonly toUpdate: <State, Input, Emit, Supplied, InputServices>(
    transition: Transition<State, Input, Emit, Supplied, InputServices>,
    input: NoInfer<Input>,
    table: Table,
    ...options: SuppliedOptionsArgs<Supplied, UpdateOptions>
  ) => Result.Result<Update, LowerUnsupportedError | Refused>
}

/** The statements of the library `writer` describes. */
export const make = <Table, Key, Ref, Out, Update>(
  writer: SqlWriter<Table, Key, Ref, Out, Update>,
): SqlStatements<Table, Key, Out, Update> => {
  const { table: describe, text, param, join, column, from, update } = writer

  const written = (dialect: SqlDialect): StatementWriter<Table, Key, Ref, Out> => {
    const checked = (
      found: Result.Result<SqlColumn<Ref>, string>,
      role: string,
      place = '',
    ): Result.Result<FoundColumn<Ref>, LowerUnsupportedError> => {
      if (Result.isFailure(found)) return unsupported(`${place}${found.failure}`)
      // Read once: what is checked here is what the statement holds.
      const { ref, name, type } = found.success
      return Result.map(quoteIdentFor(name, dialect, role), label => ({
        ref,
        label,
        ...(type === undefined
          ? {}
          : {
              read: columnRead(dialect, name, typeNow(type)),
            }),
      }))
    }
    return {
      table: given => {
        const { schema, name, at, named, id } = describe(given)
        return {
          schema,
          name,
          at: path => checked(at(path), 'column name'),
          named: (key, role) => checked(named(key), role, `${role} `),
          id: role => checked(id(), role, `${role}: `),
        }
      },
      text,
      param,
      join,
      column,
      from: (table, alias, role) =>
        Result.mapError(from(table, alias), why => unsupportedError(`${role} ${why}`)),
    }
  }

  type Options = SharedOptions & {
    readonly table: Table
    readonly relations?: RelatedTables<Table, Key> | undefined
  }
  const form: SqlForm<Table, Options, UpdateOptions, FoundColumn<Ref>, Out, Out, Update> = {
    expr: (options, dialect, rows) => ({
      ...rendering(written(dialect), {
        dialect,
        rows,
        inline: false,
        table: options.table,
        foreign: options.foreign,
        relations: options.relations,
        parameterLimit: options.parameterLimit,
      }),
      finish: out => out,
    }),
    step: (table, options, dialect, rows) =>
      Result.succeed({
        ...rendering(written(dialect), {
          dialect,
          rows,
          inline: false,
          table,
          foreign: options.foreign,
          parameterLimit: options.parameterLimit,
        }),
        finish: (sets, where) =>
          update(
            sets.map(([{ ref }, value]) => [ref, value] as const),
            where,
          ),
      }),
  }
  const pipelines = pipelinesOf(form)

  /** The options every statement reads, each read once, with the claims that were asked. */
  const shared = (
    { dialect, foreign, parameterLimit, front = Front.standard }: UpdateOptions = {},
    asked: AskedOptions<'implementations'>,
  ) => ({
    ...(dialect === undefined ? {} : { dialect }),
    ...(foreign === undefined ? {} : { foreign }),
    ...(parameterLimit === undefined ? {} : { parameterLimit }),
    front,
    ...claimsOf(asked),
  })

  const expression = (
    expr: Expr.Expr<never, unknown>,
    table: Table,
    given: StatementOptions<Table, Key> | undefined,
    observe: 'truth' | 'value',
  ) => {
    const asked = askClaims(given)
    if (Result.isFailure(asked)) return Result.fail(asked.failure)
    const { rowPrefix, env, relations } = given ?? {}
    const options = {
      ...shared(given, asked.success),
      ...(rowPrefix === undefined ? {} : { rowPrefix }),
      ...(env === undefined ? {} : { env }),
      relations: snapshotRelations(relations),
      table,
    }
    return Pipeline.runSync(pipelines(options.front).expr, { node: nodeOf(expr), options, observe })
  }

  const toCheckPartial: SqlStatements<Table, Key, Out, Update>['toCheckPartial'] = (
    schema,
    table,
    options,
  ) => {
    const dialect = options?.dialect ?? 'postgres'
    const { render } = rendering(written(dialect), {
      dialect,
      table,
      rows: rowsOfSchema(Option.some(schema)),
      inline: true,
    })
    return Result.flatMap(lowerCheckPartial(schema, dialect), ({ sql, omitted }) =>
      Result.map(render(sql), rendered => ({ sql: rendered, omitted })),
    )
  }

  return {
    toCheckPartial,
    toCheck: (schema, table, options) =>
      Result.flatMap(toCheckPartial(schema, table, options), exactCheck),
    toWhere: (expr, table, options) => expression(expr, table, options, 'truth'),
    toValue: (expr, table, options) => expression(expr, table, options, 'value'),
    toUpdate: (transition, input, table, ...[given]) => {
      const asked = askClaims(given)
      if (Result.isFailure(asked)) return namingTransition(transition, Result.fail(asked.failure))
      const supplied = suppliedOf(given)
      if (Result.isFailure(supplied))
        return namingTransition(transition, Result.fail(supplied.failure))
      const options = shared(given, asked.success)
      return Pipeline.runSync(pipelines(options.front).step, {
        table,
        transition,
        input,
        supplied: supplied.success,
        key: Option.none(),
        options,
      })
    },
  }
}
