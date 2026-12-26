import type { SQL } from 'drizzle-orm'
import type { Dialect } from '../../../metakit/test/support/sqlStress.js'

/** Drizzle's `SQL` as text and parameters, numbered as each dialect binds them. */
export const drizzleQuery = (dialect: Dialect, where: SQL) => {
  const query = where.toQuery({
    escapeName: name => `"${name.replaceAll('"', '""')}"`,
    escapeParam: index => (dialect === 'postgres' ? `$${index + 1}` : '?'),
    escapeString: value => `'${value.replaceAll("'", "''")}'`,
  })
  return { text: query.sql, params: query.params }
}
