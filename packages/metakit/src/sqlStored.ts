/**
 * SQL compiled once (`@doeixd/metakit/sql/stored`): `toCheck`, `toWhere`,
 * `toValue` and `toUpdate` of `@doeixd/metakit/sql`, kept in the
 * `Artifact.EvidenceStore` in context. A statement compiled before for the
 * same definition, dialect, options and compiler is returned as `reused`
 * without compiling; another is compiled and kept. A refusal is not kept. A
 * definition with no hash, or an input or `env` value JSON cannot write,
 * fails with `Unhashable`.
 */
import { sqlCompiler, storedWith } from './sqlStoredCompile.js'

export type { StoredOptions, StoredSql, StoredSqlOptions } from './sqlStoredCompile.js'

const stored = storedWith(sqlCompiler)

/** `Sql.toCheck`, kept under the Schema's fingerprint, so a Schema whose interface is unchanged is not compiled again. */
export const toCheck = stored.toCheck
/** `Sql.toWhere`, kept under the expression's fingerprint. */
export const toWhere = stored.toWhere
/** `Sql.toValue`, kept under the expression's fingerprint. */
export const toValue = stored.toValue
/**
 * `Sql.toUpdate`, lowered to an instance-free `SqlTemplate` kept under the
 * transition's executable hash, `Target.identity`, dialect, table, and
 * `whereId` field name (never `input`, `supplied` or `whereId.value`); it
 * takes no `column`, `rewritePolicy` or `implementations`, which no key can
 * hold. The input and the supplied values are checked against their Schemas
 * before the store is read, and bound at call time with `unheld()` and
 * `-0 -> 0` checks.
 */
export const toUpdate = stored.toUpdate
