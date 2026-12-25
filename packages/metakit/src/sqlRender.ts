/**
 * What `@doeixd/metakit/sql` and `@doeixd/metakit-drizzle` share to render lowered pieces:
 * a literal written into DDL, the value a driver binds, one column per path,
 * and the shape of a subquery over the rows related to the row a predicate
 * is asked of.
 */
import { Option, Result } from 'effect'
import type { ForeignLowerings } from './operationSql.js'
import * as Path from './path.js'
import { hasNul, holdsLoneSurrogate, wellFormed } from './portable.js'
import type { RelationRef } from './foldMade.js'
import type { Relation } from './relation.js'
import type { LowerUnsupportedError } from './passes/error.js'
import {
  literal,
  postgresArrayType,
  postgresScalarType,
  sqlBoolText,
  sqlIsBoolText,
  unsupported,
  type ParameterCast,
  type RelatedFold,
  type Sql,
  type SqlDialect,
  type SqlPiece,
} from './sqlPieces.js'
import { sqliteCollation } from './sqlExact.js'
import { columnOfRows, type RowSchema } from './sqlPresence.js'

/** SQLite's `SQLITE_MAX_VARIABLE_NUMBER` since 3.32, and the 16-bit parameter count of Postgres's protocol. */
export const PARAMETER_LIMIT = { sqlite: 32_766, postgres: 65_535 } as const satisfies Record<
  SqlDialect,
  number
>

/**
 * A relation as a table of relations names it: the `Relation` value, with
 * the Schema of its rows, which says what their keys hold.
 */
export type RelationName = Pick<Relation<unknown, unknown>, '_tag' | 'name' | 'slot' | 'from'>

/**
 * The entries of a list of `[relation, table]` pairs by the relation itself, its `slot`.
 * A relation listed twice throws.
 */
export const relationTables = <R>(
  pairs: ReadonlyArray<readonly [RelationName, R]>,
): ReadonlyMap<symbol, R> => {
  const entries = new Map<symbol, R>()
  for (const [relation, value] of pairs) {
    if (entries.has(relation.slot)) {
      throw new Error(
        `[metakit/sql] relations: ${relation.name} is listed twice; list each relation once.`,
      )
    }
    entries.set(relation.slot, value)
  }
  return entries
}

/** Snapshot `[relation, def]` pairs once at entrypoint so option getters cannot diverge across reads. */
export const snapshotRelations = <R extends RelationName, T, K>(
  relations:
    | ReadonlyArray<
        readonly [
          R,
          {
            readonly table: T
            readonly foreignKey: K | ReadonlyArray<K>
            readonly key?: K | ReadonlyArray<K>
          },
        ]
      >
    | undefined,
):
  | ReadonlyArray<
      readonly [
        R,
        {
          readonly table: T
          readonly foreignKey: K | ReadonlyArray<K>
          readonly key?: K | ReadonlyArray<K>
        },
      ]
    >
  | undefined =>
  relations === undefined
    ? undefined
    : Array.from(relations, ([rel, def]) => {
        const { table, foreignKey, key } = def
        return [
          rel,
          {
            table,
            foreignKey: Array.isArray(foreignKey) ? [...foreignKey] : foreignKey,
            ...(key === undefined ? {} : { key: Array.isArray(key) ? [...key] : key }),
          },
        ] as const
      })

/** ASCII-fold A–Z to a–z, matching SQLite's identifier comparison (`sqlite3StrICmp`). */
const foldAscii = (name: string): string => name.replace(/[A-Z]/g, ch => ch.toLowerCase())

/** Dialect-aware identifier identity key: ASCII case-insensitive on SQLite, exact on Postgres. */
export const identKey = (name: string, dialect: SqlDialect): string =>
  dialect === 'sqlite' ? foldAscii(name) : name

/** Whether two SQL identifiers name the same identifier under `dialect`. */
export const sameIdent = (a: string, b: string, dialect: SqlDialect): boolean =>
  identKey(a, dialect) === identKey(b, dialect)

/**
 * Validate and quote a SQL identifier for `dialect`: refuses embedded NUL
 * characters and lone UTF-16 surrogates (which driver encoding rewrites to
 * U+FFFD), and empty identifiers on Postgres (zero-length delimited identifier).
 */
export const quoteIdentFor = (
  name: string,
  dialect: SqlDialect,
  role = 'identifier',
): Result.Result<string, LowerUnsupportedError> => {
  if (hasNul(name)) {
    return unsupported(
      `${role} ${JSON.stringify(name)} holds a NUL character, which ${dialect} cannot represent as an identifier`,
    )
  }
  if (holdsLoneSurrogate(name)) {
    return unsupported(
      `${role} ${JSON.stringify(name)} holds a lone surrogate, which ${dialect} drivers rewrite to U+FFFD`,
    )
  }
  if (dialect === 'postgres' && name.length === 0) {
    return unsupported(`${role} is empty, which Postgres rejects as a zero-length identifier`)
  }
  return Result.succeed(`"${name.replaceAll('"', '""')}"`)
}

/**
 * The aliases of a statement's self-relations, `__rel_0` on, skipping any
 * name colliding with `tables` under `dialect`'s identifier equivalence
 * (ASCII case-insensitive on SQLite, exact on Postgres).
 */
export const selfAliases = (
  tables: Iterable<string>,
  dialect: SqlDialect = 'postgres',
): (() => string) => {
  const taken = new Set(Array.from(tables, table => identKey(table, dialect)))
  let count = 0
  return () => {
    let alias = `__rel_${count++}`
    while (taken.has(identKey(alias, dialect))) alias = `__rel_${count++}`
    taken.add(identKey(alias, dialect))
    return alias
  }
}

/** The entry of `table` for a relation, refused by name where it has none. */
export const relationSql = <R>(
  table: ReadonlyMap<symbol, R>,
  { name, slot }: RelationRef,
): Result.Result<R, LowerUnsupportedError> => {
  const entry = table.get(slot)
  if (entry !== undefined) return Result.succeed(entry)
  const namesake = Array.from(table.keys()).some(given => given.description === name)
  return unsupported(
    `no table is given for the rows related through ${name}${namesake ? `: the one given for "${name}" is for another relation of that name` : ''}`,
  )
}

/** Text with each lone surrogate as U+FFFD, as evaluation reads it: what SQL is given of a value, bound or written. */
const textAsRead = (value: unknown): unknown =>
  typeof value === 'string' ? wellFormed(value) : value

/** A literal written into SQL text, for DDL, which takes no parameters. */
export const inlineLiteral = (
  given: unknown,
  dialect: SqlDialect = 'postgres',
): Result.Result<string, LowerUnsupportedError> => {
  const value = textAsRead(given)
  if (typeof value === 'boolean') return Result.succeed(sqlBoolText(dialect, value))
  if (typeof value === 'number') return Result.succeed(String(value))
  if (typeof value === 'string') return Result.succeed(`'${value.replaceAll("'", "''")}'`)
  return unsupported(`cannot inline a literal of type ${typeof value}`)
}

const postgresType = (value: unknown, cast: ParameterCast): Option.Option<string> =>
  Array.isArray(value) ? postgresArrayType(value, cast) : postgresScalarType(value, cast)

/**
 * The text written before and after a bound parameter where `cast` is set:
 * on Postgres, its type from its value's kind (nothing beside it types it);
 * on SQLite, `INTEGER` around an integer, an operand or a custom operation's
 * argument, as SQLite's drivers bind every number as `REAL` and integer
 * arithmetic over it turns floating point (`2 / ?` with 9007199254740991 is
 * 2.2e-16, not 0; a lowering's `(? + 5) / 6` of 12 is 2.83, not 2).
 */
export const parameterCast = (
  value: unknown,
  cast: ParameterCast | undefined,
  dialect: SqlDialect,
): readonly [before: string, after: string] => {
  if (cast === undefined) return ['', '']
  if (dialect === 'sqlite') {
    return Number.isInteger(value) ? ['CAST(', ' AS INTEGER)'] : ['', '']
  }
  return Option.match(postgresType(value, cast), {
    onNone: () => ['', ''] as const,
    onSome: type => ['', `::${type}`] as const,
  })
}

/**
 * The value a driver binds: SQLite has no boolean, and its drivers refuse one,
 * and it reads a list as JSON text, which `listParameter` writes through
 * `json(…)`. Postgres's drivers bind a list as an array. Text is bound with
 * each lone surrogate as U+FFFD, a list's texts too, as evaluation reads it,
 * so no answer rests on what a driver makes of one.
 */
export const bound = (given: unknown, dialect: SqlDialect): unknown => {
  const value = Array.isArray(given) ? given.map(textAsRead) : textAsRead(given)
  if (dialect !== 'sqlite') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  return Array.isArray(value) ? JSON.stringify(value) : value
}

/** Whether a bound parameter is a list SQLite reads as JSON, written `json(?)`. */
export const listParameter = (value: unknown, dialect: SqlDialect): boolean =>
  dialect === 'sqlite' && Array.isArray(value)

/**
 * Holds each column to the first path that names it. Two paths that come to
 * one name (`a_b` and `a.b` under the default naming, or `"a"` and `"A"` on
 * SQLite) would read one column for two fields.
 */
export const onePathPerColumn = (
  dialect: SqlDialect,
): ((column: string, path: string) => Result.Result<void, LowerUnsupportedError>) => {
  const paths = new Map<string, string>()
  return (column, path) => {
    const key = identKey(column, dialect)
    const prior = paths.get(key)
    if (prior !== undefined && prior !== path) {
      return unsupported(`paths "${prior}" and "${path}" both name the column ${column}`)
    }
    paths.set(key, path)
    return Result.void
  }
}

/** Names each path's column in `rows`, and refuses two paths of one. */
export const columnNames = (
  name: (segments: ReadonlyArray<string>) => string,
  rows: ReadonlyArray<RowSchema>,
  dialect: SqlDialect = 'postgres',
): ((segments: ReadonlyArray<string>) => Result.Result<string, LowerUnsupportedError>) => {
  const held = onePathPerColumn(dialect)
  const inRows = columnOfRows(
    rows,
    segments => Option.some(name(segments)),
    () => onePathPerColumn(dialect),
  )
  return segments => {
    const column = name(segments)
    return Result.map(
      Result.flatMap(inRows(segments, column), () => held(column, Path.format(segments))),
      () => column,
    )
  }
}

const SAFE = String(Number.MAX_SAFE_INTEGER)

/**
 * A related sum as evaluation gives it (`total` in `ops/folds.ts`), over the
 * values of a derived table's column `"v"`: where every value is a safe
 * integer, their exact total, null past ±(2^53−1). The lowering refuses a sum
 * of a value that may hold a fraction, whose total depends on the order of the
 * rows; a value that is not a safe integer here breaks its Schema, and its
 * total is null too, as no order is kept to add it in. Null is how SQL writes
 * the refusal.
 *
 * - `wholes`: every value is a safe integer (true over none).
 * - `exact`: the exact total of those integers, null past the safe range.
 */
const sumParts = (() => {
  const exactOf = (whole: string): string =>
    `(CASE WHEN COALESCE(SUM(${whole}), 0) BETWEEN -${SAFE} AND ${SAFE} THEN COALESCE(SUM(${whole}), 0) END)`
  const f = 'CAST("v" AS DOUBLE PRECISION)'
  // SQLite's `SUM` uses a signed 64-bit accumulator that overflows on 1,025 ±(2^53−1) rows even when
  // the true total is 0. Splitting each safe integer into three base-2^18 signed limbs keeps every
  // limb sum within int64 up to 2^45 rows (past SQLite's architectural database limit).
  const w = `CASE WHEN "v" BETWEEN -${SAFE} AND ${SAFE} THEN CAST("v" AS INTEGER) END`
  const t1 = `("s1" + "s0" / 262144)`
  const t2 = `("s2" + ${t1} / 262144)`
  const combined = `(${t2} * 68719476736 + (${t1} % 262144) * 262144 + ("s0" % 262144))`
  return {
    postgres: {
      wholes: `COALESCE(SUM(CASE WHEN ${f} <> trunc(${f}) OR ${f} NOT BETWEEN -${SAFE} AND ${SAFE} THEN 1 ELSE 0 END), 0) = 0`,
      exact: exactOf(`CASE WHEN ${f} BETWEEN -${SAFE} AND ${SAFE} THEN CAST(${f} AS BIGINT) END`),
    },
    sqlite: {
      limbs: `COALESCE(MAX(CASE WHEN "v" <> CAST("v" AS INTEGER) OR "v" NOT BETWEEN -${SAFE} AND ${SAFE} THEN 1 ELSE 0 END), 0) AS "w", COALESCE(SUM((${w}) / 68719476736), 0) AS "s2", COALESCE(SUM(((${w}) / 262144) % 262144), 0) AS "s1", COALESCE(SUM((${w}) % 262144), 0) AS "s0"`,
      exact: `CASE WHEN "w" = 0 AND ${t2} BETWEEN -131072 AND 131072 THEN (CASE WHEN ${combined} BETWEEN -${SAFE} AND ${SAFE} THEN ${combined} END) END`,
    },
  } as const
})()

/**
 * Every value of a derived table's column `"v"` is finite, as a related `min`
 * or `max` needs (`numberOf` in `ops/folds.ts` refuses one that is not), even
 * where the value's Schema says it is: a `DOUBLE PRECISION` or `REAL` column
 * holds what it is given. SQLite stores NaN as null, which the fold skips.
 */
const finite = (() => {
  const nonFinite = (dialect: SqlDialect) =>
    dialect === 'postgres'
      ? `CAST("v" AS DOUBLE PRECISION) IN ('Infinity'::float8, '-Infinity'::float8, 'NaN'::float8)`
      : `"v" IN (9e999, -9e999)`
  const none = (dialect: SqlDialect) =>
    `COALESCE(MAX(CASE WHEN ${nonFinite(dialect)} THEN 1 ELSE 0 END), 0) = 0`
  return { postgres: none('postgres'), sqlite: none('sqlite') } as const
})()

/** Render a `rows.reduce` aggregate expression (`CASE WHEN COUNT("v") = 0 THEN id ELSE agg END`). */
export const reduceAggregate = <S>(
  piece: Extract<SqlPiece, { readonly _tag: 'Rows' }>,
  dialect: SqlDialect,
  foreign: ForeignLowerings,
  renderSql: (sql: Sql) => Result.Result<S, LowerUnsupportedError>,
  text: (sql: string) => S,
  join: (chunks: ReadonlyArray<S>) => S,
): Result.Result<Option.Option<S>, LowerUnsupportedError> => {
  const op = piece.op
  if (piece.fold !== 'reduce' || op === undefined) return Result.succeed(Option.none())
  if (Option.isNone(piece.value)) {
    return unsupported('rows.reduce over related rows has no value to fold')
  }
  const identity = op.claims?.identity
  if (identity === undefined) return unsupported('rows.reduce over related rows has no identity')
  return Result.flatMap(literal(identity.value), idPieces =>
    Result.flatMap(renderSql(idPieces), idSql =>
      Result.map(
        foreign.renderAggregate(
          dialect,
          op,
          text('"v"'),
          each => Result.succeed(each),
          parts => join(parts.map(part => (typeof part === 'string' ? text(part) : part))),
        ),
        agg =>
          Option.some(
            join([
              text('CASE WHEN COUNT("v") = 0 THEN '),
              idSql,
              text(' ELSE '),
              agg,
              text(' END'),
            ]),
          ),
      ),
    ),
  )
}

/**
 * A correlated subquery over the related rows, in a renderer's form of SQL:
 * `from` is their table, `matches` says a row points at the row asked of,
 * and an element passes only where `where` is true. Over none that passes,
 * `count` and `sum` are 0, `min` and `max` null, `any` false and `every` true.
 * A sum is held to safe integers and the safe range as evaluation holds it,
 * and `min` and `max` to finite values.
 */
export const relatedSubquery = <S>(
  fold: RelatedFold,
  parts: {
    readonly dialect: SqlDialect
    readonly from: S
    readonly matches: S
    readonly where: Option.Option<S>
    readonly value: Option.Option<S>
    /** For `reduce`: the aggregate, already rendered, since it is written where it is rendered. */
    readonly aggregate?: S | undefined
    readonly textDistinct?: boolean | undefined
  },
  text: (sql: string) => S,
  join: (chunks: ReadonlyArray<S>) => S,
): Result.Result<S, LowerUnsupportedError> => {
  const { from, matches, where } = parts
  const isTrueSuffix = sqlIsBoolText(parts.dialect, true)
  const passes = Option.match(where, {
    onNone: () => [],
    onSome: test => [text(' AND ('), test, text(`)${isTrueSuffix}`)],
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
  const ofValue = (shape: (value: S) => S): Result.Result<S, LowerUnsupportedError> =>
    Option.match(parts.value, {
      onNone: () => unsupported(`rows.${fold} over related rows has no value to fold`),
      onSome: value => Result.succeed(shape(value)),
    })
  switch (fold) {
    case 'any':
      return Result.succeed(join([text('(EXISTS '), select('1', [], ''), text(')')]))
    case 'every':
      // No row whose test is not true: one that is null fails, as it does not pass.
      return Result.succeed(
        Option.match(where, {
          onNone: () => text(sqlBoolText(parts.dialect, true)),
          onSome: test =>
            join([
              text('('),
              text('NOT EXISTS (SELECT 1 FROM '),
              from,
              text(' WHERE '),
              matches,
              text(' AND NOT (('),
              test,
              text(`)${isTrueSuffix}))`),
              text(')'),
            ]),
        }),
      )
    case 'count':
      return Result.succeed(select('COUNT(*)', [], ''))
    case 'countDistinct':
      return ofValue(value =>
        select(
          'COUNT(DISTINCT ',
          [value],
          `${sqliteCollation(parts.dialect, parts.textDistinct === true)})`,
        ),
      )
    case 'the':
      return ofValue(value =>
        join([
          text('(SELECT '),
          value,
          text(' FROM '),
          from,
          text(' WHERE '),
          matches,
          ...passes,
          text(' LIMIT 1)'),
        ]),
      )
    case 'sum':
      return ofValue(value => {
        // Each value once, under "v", so SQLite's `?` binds in the order the text names it.
        const values = select('', [value], ' AS "v"')
        if (parts.dialect === 'sqlite') {
          const { limbs, exact } = sumParts.sqlite
          return join([
            text(`(SELECT ${exact} FROM (SELECT ${limbs} FROM `),
            values,
            text(' AS "__sum") AS "__limbs")'),
          ])
        }
        const { wholes, exact } = sumParts.postgres
        return join([
          text(`(SELECT CASE WHEN ${wholes} THEN ${exact} END FROM `),
          values,
          text(' AS "__sum")'),
        ])
      })
    case 'min':
    case 'max': {
      const extremum =
        parts.dialect === 'postgres'
          ? `(${fold.toUpperCase()}("v") + 0)`
          : `${fold.toUpperCase()}("v")`
      return ofValue(value =>
        join([
          text(`(SELECT CASE WHEN ${finite[parts.dialect]} THEN ${extremum} END FROM `),
          select('', [value], ' AS "v"'),
          text(` AS "__${fold}")`),
        ]),
      )
    }
    case 'reduce':
      return parts.aggregate === undefined
        ? unsupported('rows.reduce over related rows has no aggregate lowering')
        : Option.match(parts.value, {
            onNone: () => Result.succeed(select('', [parts.aggregate!], '')),
            onSome: value =>
              Result.succeed(
                join([
                  text('(SELECT '),
                  parts.aggregate!,
                  text(' FROM '),
                  select('', [value], ' AS "v"'),
                  text(' AS "__reduce")'),
                ]),
              ),
          })
  }
}
