import type { Language } from '../language.js'
import * as Node from '../node.js'
import { lowerings, type ForeignLowerings, type SqlDialect } from '../operationSql.js'

/** Check that the supplied or default SQL lowerings cover every operation for `dialect`. */
export const sql = (
  language: Language,
  dialect: SqlDialect,
  table?: ForeignLowerings,
): ForeignLowerings => {
  const entries = table?.entries ?? language.lowerings?.entries
  for (const op of language.operations) {
    const key = Node.foreignName(op.descriptor)
    if (entries?.get(key)?.[dialect] === undefined) {
      throw new Error(
        `[metakit/sql] no ${dialect} lowering of "${key}"; declare one with lowering(..., { ${dialect} }) from @doeixd/metakit/operation/sql.`,
      )
    }
  }
  return table ?? lowerings(...(entries?.values() ?? []))
}
