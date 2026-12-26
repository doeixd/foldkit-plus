/**
 * MetaKit's rules as Drizzle's own `SQL`: a Schema's for `check(name, sql)`,
 * a boolean expression for `.where(...)`, any expression for a `select`, and a
 * transition as `{ set, where }` for `db.update(table)`. MetaKit writes the
 * statement; this says what a table, a column and a parameter are to Drizzle.
 */
import {
  aliasedTableColumn,
  getTableColumns,
  getTableName,
  getTableSchema,
  isTableAlias,
  sql,
  type AnyColumn,
  type SQL,
  type Table,
} from 'drizzle-orm'
import { Result } from 'effect'
import * as SqlWriter from '@doeixd/metakit/sql/writer'

/** A column and the key its table gives it, by which `db.update` sets it. */
interface ColumnRef {
  readonly key: string
  readonly column: AnyColumn
}

/** `{ set, where }` for `db.update(table).set(set).where(where)`, `set` by the table's column keys. */
export interface DrizzleUpdate {
  readonly set: Readonly<Record<string, SQL>>
  readonly where: SQL
}

/**
 * Where the rows related to a row through a relation are: their table, the
 * column of it that holds the id of the row they point at, and the column of
 * the row's own table that id is (default its `id`). A column that is not of
 * its table is refused when the relation is lowered.
 */
export interface DrizzleRelation extends SqlWriter.RelatedTable<Table, AnyColumn> {}

/** The table of each relation a term reads, as `[relation, table]` pairs. A relation listed twice throws. */
export type DrizzleRelations = SqlWriter.RelatedTables<Table, AnyColumn>

export interface DrizzleOptions extends SqlWriter.StatementOptions<Table, AnyColumn> {}

/** An array column is its element's in all but `dimensions`: the SQL type and what is given are one element's. */
const typeOf = (column: AnyColumn): SqlWriter.SqlColumnType => {
  const element: SqlWriter.SqlElementType = {
    sql: column.getSQLType(),
    // `text({ enum })` has the data type of an enum too; only `pgEnum` is one in the database.
    kind: column.columnType.startsWith('PgEnum') ? 'enum' : 'scalar',
    ...givenBy(column),
  }
  return 'dimensions' in column && Number(column.dimensions) > 0
    ? { kind: 'array', of: element }
    : element
}

/** Drizzle's name for what it gives (`number int53`), its kind first; a custom column's is its author's. */
const givenBy = (column: AnyColumn) => {
  const [gives = ''] = String(column.dataType).split(' ')
  return gives === 'custom' ? {} : { gives }
}

const describe = (table: Table): SqlWriter.SqlTable<AnyColumn, ColumnRef> => {
  const columns: Readonly<Record<string, AnyColumn>> = getTableColumns(table)
  const schema = isTableAlias(table) ? undefined : getTableSchema(table)
  const found = (key: string, column: AnyColumn): SqlWriter.SqlColumn<ColumnRef> => ({
    ref: { key, column },
    name: column.name,
    type: typeOf(column),
  })
  const at = (key: string) => {
    const column = Object.hasOwn(columns, key) ? columns[key] : undefined
    return column === undefined
      ? Result.fail(`table has no column "${key}"`)
      : Result.succeed(found(key, column))
  }
  return {
    ...(schema === undefined ? {} : { schema }),
    name: getTableName(table),
    at: path => at(path.join('_')),
    named: column => {
      const entry = Object.entries(columns).find(([, each]) => each === column)
      return entry === undefined
        ? Result.fail(`"${column.name}" is not a column of its table`)
        : Result.succeed(found(...entry))
    },
    id: () => at('id'),
  }
}

type Statements = SqlWriter.SqlStatements<Table, AnyColumn, SQL, DrizzleUpdate>

const statements: Statements = SqlWriter.make({
  table: describe,
  text: text => sql.raw(text),
  // `sql.param`: Drizzle spreads a bare array into a parenthesized list.
  param: value => sql`${sql.param(value)}`,
  join: parts => sql.join([...parts]),
  column: ({ column }, row) =>
    SqlWriter.SqlRow.$match(row, {
      Own: () => sql`${column}`,
      Outer: () => sql`${column}`,
      Related: ({ alias }) => sql`${aliasedTableColumn(column, alias)}`,
    }),
  from: (table: Table, alias) =>
    isTableAlias(table)
      ? Result.fail(`"${getTableName(table)}" is a Drizzle alias; pass the base table`)
      : Result.succeed(sql`${table} AS ${sql.identifier(alias)}`),
  update: (sets, where): DrizzleUpdate => {
    const set: Record<string, SQL> = Object.create(null)
    for (const [{ key }, value] of sets) set[key] = value
    return { set, where }
  },
})

// Destructuring makes declaration emit name private MetaKit types in each signature.
export const toCheck: Statements['toCheck'] = statements.toCheck
export const toCheckPartial: Statements['toCheckPartial'] = statements.toCheckPartial
export const toWhere: Statements['toWhere'] = statements.toWhere
export const toValue: Statements['toValue'] = statements.toValue
export const toUpdate: Statements['toUpdate'] = statements.toUpdate
