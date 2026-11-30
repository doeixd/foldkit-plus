/**
 * What `@doeixd/metakit/sql` and `@doeixd/metakit/drizzle` share to render lowered pieces:
 * a literal written into DDL, the value a driver binds, one column per path,
 * and the shape of a subquery over the rows related to the row a predicate
 * is asked of.
 */
import { Option, Result } from 'effect'
import * as Path from './path.js'
import type { Relation } from './relation.js'
import { SqlUnsupportedError, type RelatedFold, type SqlDialect } from './sqlLowering.js'

const unsupported = (reason: string): Result.Result<never, SqlUnsupportedError> =>
  Result.fail(new SqlUnsupportedError({ reason }))

/** A relation as a table of relations names it: the `Relation` value, by its name. */
export type RelationName = Pick<Relation<unknown>, '_tag' | 'name'>

/**
 * The entries of a list of `[relation, table]` pairs by the relation's name.
 * A relation listed twice throws.
 */
export const relationTables = <R>(
  pairs: ReadonlyArray<readonly [RelationName, R]>,
): ReadonlyMap<string, R> => {
  const entries = new Map<string, R>()
  for (const [relation, value] of pairs) {
    if (entries.has(relation.name)) {
      throw new Error(
        `[metakit/sql] relations: ${relation.name} is listed twice; list each relation once.`,
      )
    }
    entries.set(relation.name, value)
  }
  return entries
}

/** The entry of `table` for a relation, refused by name where it has none. */
export const relationSql = <R>(
  table: ReadonlyMap<string, R>,
  relation: string,
): Result.Result<R, SqlUnsupportedError> => {
  const entry = table.get(relation)
  return entry === undefined
    ? unsupported(`no table is given for the rows related through ${relation}`)
    : Result.succeed(entry)
}

/** A literal written into SQL text, for DDL, which takes no parameters. */
export const inlineLiteral = (value: unknown): Result.Result<string, SqlUnsupportedError> => {
  if (typeof value === 'boolean') return Result.succeed(value ? 'TRUE' : 'FALSE')
  if (typeof value === 'number') return Result.succeed(String(value))
  if (typeof value === 'string') return Result.succeed(`'${value.replaceAll("'", "''")}'`)
  return unsupported(`cannot inline a literal of type ${typeof value}`)
}

const postgresType = (value: unknown): Option.Option<string> => {
  if (typeof value === 'boolean') return Option.some('boolean')
  if (typeof value === 'string') return Option.some('text')
  if (typeof value === 'number') {
    return Option.some(Number.isInteger(value) ? 'bigint' : 'double precision')
  }
  if (!Array.isArray(value)) return Option.none()
  const types = new Set(
    value.filter(each => each !== null).map(each => Option.getOrElse(postgresType(each), () => '')),
  )
  const [only] = types
  return types.size === 1 && only !== '' ? Option.some(`${only}[]`) : Option.none()
}

/**
 * The cast a bound parameter is written with where `cast` is set (no column of
 * its call types it), from its value's kind; SQLite needs none.
 */
export const parameterCast = (
  value: unknown,
  cast: boolean | undefined,
  dialect: SqlDialect,
): string =>
  dialect === 'postgres' && cast === true
    ? Option.match(postgresType(value), { onNone: () => '', onSome: type => `::${type}` })
    : ''

/** The value a driver binds: SQLite has no boolean, and its drivers refuse one. */
export const bound = (value: unknown, dialect: SqlDialect): unknown =>
  dialect === 'sqlite' && typeof value === 'boolean' ? (value ? 1 : 0) : value

/**
 * Names each path's column once. Two paths that come to one name (`a_b` and
 * `a.b` under the default naming) would read one column for two fields.
 */
export const columnNames = (
  name: (segments: ReadonlyArray<string>) => string,
): ((segments: ReadonlyArray<string>) => Result.Result<string, SqlUnsupportedError>) => {
  const paths = new Map<string, string>()
  return segments => {
    const column = name(segments)
    const path = Path.format(segments)
    const prior = paths.get(column)
    if (prior !== undefined && prior !== path) {
      return unsupported(`paths "${prior}" and "${path}" both name the column ${column}`)
    }
    paths.set(column, path)
    return Result.succeed(column)
  }
}

/**
 * A correlated subquery over the related rows, in a renderer's form of SQL:
 * `from` is their table, `matches` says a row points at the row asked of,
 * and an element passes only where `where` is true. Over none that passes,
 * `count` and `sum` are 0, `min` and `max` null, `any` false and `every` true.
 */
export const relatedSubquery = <S>(
  fold: RelatedFold,
  parts: {
    readonly from: S
    readonly matches: S
    readonly where: Option.Option<S>
    readonly value: Option.Option<S>
    /** For `reduce`: the aggregate, already rendered, since it is written where it is rendered. */
    readonly aggregate?: S | undefined
  },
  text: (sql: string) => S,
  join: (chunks: ReadonlyArray<S>) => S,
): Result.Result<S, SqlUnsupportedError> => {
  const { from, matches, where } = parts
  const passes = Option.match(where, {
    onNone: () => [],
    onSome: test => [text(' AND ('), test, text(') IS TRUE')],
  })
  const select = (what: string, value: ReadonlyArray<S>, close: string): S =>
    join([
      text(`(SELECT ${what}`),
      ...value,
      text(`${close} FROM `),
      from,
      text(' WHERE '),
      matches,
      ...passes,
      text(')'),
    ])
  const ofValue = (shape: (value: S) => S): Result.Result<S, SqlUnsupportedError> =>
    Option.match(parts.value, {
      onNone: () => unsupported(`rows.${fold} over related rows has no value to fold`),
      onSome: value => Result.succeed(shape(value)),
    })
  switch (fold) {
    case 'any':
      return Result.succeed(join([text('EXISTS '), select('1', [], '')]))
    case 'every':
      // No row whose test is not true: one that is null fails, as it does not pass.
      return Result.succeed(
        Option.match(where, {
          onNone: () => text('TRUE'),
          onSome: test =>
            join([
              text('NOT EXISTS (SELECT 1 FROM '),
              from,
              text(' WHERE '),
              matches,
              text(' AND NOT (('),
              test,
              text(') IS TRUE))'),
            ]),
        }),
      )
    case 'count':
      return Result.succeed(select('COUNT(*)', [], ''))
    case 'sum':
      return ofValue(value => select('COALESCE(SUM(', [value], '), 0)'))
    case 'min':
      return ofValue(value => select('MIN(', [value], ')'))
    case 'max':
      return ofValue(value => select('MAX(', [value], ')'))
    case 'reduce':
      return parts.aggregate === undefined
        ? unsupported('rows.reduce over related rows has no aggregate lowering')
        : Result.succeed(select('', [parts.aggregate], ''))
  }
}
