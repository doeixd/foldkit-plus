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
 * `Sql.toUpdate`, kept under the transition's executable hash and its state
 * Schema's fingerprint, with the table, the input and the options; it takes
 * no `column`, `rewritePolicy` or `implementations`, which no key can hold.
 * The input is checked against its Schema before the store is read, so a kept
 * statement never answers an input `Sql.toUpdate` refuses.
 */
export const toUpdate = stored.toUpdate
