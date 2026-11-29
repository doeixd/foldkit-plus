import { Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Language from '../src/language.js'
import * as LanguageSql from '../src/language/sql.js'
import * as Operation from '../src/operation.js'
import * as Sql from '../src/operationSql.js'

const define = (id: string) =>
  Operation.define({ id, version: 1, args: [Schema.Int], returns: Schema.Int, nulls: 'strict' })

const Double = define('double')
const Triple = define('triple')
const sqlite = Sql.lowering(Double, { sqlite: x => Sql.piece`(${x} * 2)` })
const postgres = Sql.lowering(Double, { postgres: x => Sql.piece`(${x} + ${x})` })
const triple = Sql.lowering(Triple, { sqlite: x => Sql.piece`(${x} * 3)` })
const families = { math: { double: Double } }
const language = Language.make(families, { lowerings: Sql.lowerings(sqlite) })

it('restricts default lowerings to the retained operations', () => {
  const full = Language.make(
    { math: { double: Double, triple: Triple } },
    { lowerings: Sql.lowerings(sqlite, triple) },
  )

  const restricted = Language.restrict(full, { math: { double: full.families.math.double } })

  expect([...LanguageSql.sql(restricted, 'sqlite').entries]).toEqual([[sqlite.key, sqlite]])
})

it('retains a default lowering when the other language has none for the operation', () => {
  const composed = Language.compose(language, Language.make(families))

  expect(LanguageSql.sql(composed, 'sqlite').entries.get(sqlite.key)?.sqlite).toBe(sqlite.sqlite)
})

it('merges independent dialect lowerings and repeated references', () => {
  const other = Language.make(families, { lowerings: Sql.lowerings(postgres) })
  const composed = Language.compose(Language.compose(language, other), language)

  expect(LanguageSql.sql(composed, 'sqlite').entries.get(sqlite.key)?.sqlite).toBe(sqlite.sqlite)
  expect(LanguageSql.sql(composed, 'postgres').entries.get(postgres.key)?.postgres).toBe(
    postgres.postgres,
  )
})

const differentSqlite = Sql.lowering(Double, { sqlite: x => Sql.piece`(${x} * 2)` })
const sum = Sql.lowering(Double, { aggregate: { sqlite: x => Sql.piece`sum(${x})` } })
const max = Sql.lowering(Double, { aggregate: { sqlite: x => Sql.piece`max(${x})` } })

it.each([
  { kind: 'scalar', left: sqlite, right: differentSqlite },
  { kind: 'aggregate', left: sum, right: max },
])('refuses conflicting $kind lowerings for the same operation and dialect', ({ left, right }) => {
  const a = Language.make(families, { lowerings: Sql.lowerings(left) })
  const b = Language.make(families, { lowerings: Sql.lowerings(right) })
  expect(() => Language.compose(a, b)).toThrow(
    expect.objectContaining({
      constructor: Language.LanguageConflictError,
      location: sqlite.key,
      detail: expect.stringContaining('sqlite'),
    }),
  )
})
