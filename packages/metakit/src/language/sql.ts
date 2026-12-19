import { Option } from 'effect'
import type { Language } from '../language.js'
import * as Node from '../node.js'
import { differenceFrom } from '../operationImplementations.js'
import { lowerings, type ForeignLowerings, type SqlDialect } from '../operationSql.js'

/**
 * Check that the supplied or default SQL lowerings cover every operation for
 * `dialect`, each with a lowering declared for that operation, not for another
 * of its `id@version`.
 */
export const sql = (
  language: Language,
  dialect: SqlDialect,
  table?: ForeignLowerings,
): ForeignLowerings => {
  const entries = table?.entries ?? language.lowerings?.entries
  for (const op of language.operations) {
    const key = Node.foreignName(op.descriptor)
    const entry = entries?.get(key)
    if (entry?.[dialect] === undefined) {
      throw new Error(
        `[metakit/sql] no ${dialect} lowering of "${key}"; declare one with lowering(..., { ${dialect} }) from @doeixd/metakit/operation/sql.`,
      )
    }
    const how = differenceFrom(entry.op, op.descriptor)
    if (Option.isSome(how)) {
      throw new Error(
        `[metakit/sql] the lowering of "${key}" was declared for another operation of it (${how.value}); declare one for the language's operation.`,
      )
    }
  }
  return table ?? lowerings(...(entries?.values() ?? []))
}
