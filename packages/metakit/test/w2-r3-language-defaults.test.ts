import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Language from '../src/language.js'
import * as LanguageSql from '../src/language/sql.js'
import * as Operation from '../src/operation.js'
import * as Sql from '../src/operationSql.js'

const define = (id: string) =>
  Operation.define({ id, version: 1, args: [Schema.Int], returns: Schema.Int, nulls: 'strict' })

const Double = define('w2r3.double')
const Triple = define('w2r3.triple')
const doubleSqlite = Sql.lowering(Double, { sqlite: x => Sql.piece`(${x} * 2)` })
const doublePostgres = Sql.lowering(Double, { postgres: x => Sql.piece`(${x} + ${x})` })
const tripleSqlite = Sql.lowering(Triple, { sqlite: x => Sql.piece`(${x} * 3)` })

describe('W2 review finding 11: structural copy of a language keeps its SQL defaults', () => {
  it('preserves default SQL lowerings through Language.restrict on a spread copy', () => {
    const defaults = Sql.lowerings(doubleSqlite, tripleSqlite)
    const full = Language.make(
      { math: { double: Double, triple: Triple } },
      { lowerings: defaults },
    )
    const copy = { ...full }

    expect(copy.lowerings).toEqual({ entries: defaults.entries })
    expect(LanguageSql.sql(copy, 'sqlite').entries.get(doubleSqlite.key)?.sqlite).toBe(
      doubleSqlite.sqlite,
    )

    const restricted = Language.restrict(copy, { math: ['double'] })
    expect([...LanguageSql.sql(restricted, 'sqlite').entries]).toEqual([
      [doubleSqlite.key, doubleSqlite],
    ])
  })

  it('preserves default SQL lowerings and conflict checks through Language.compose on spread copies', async () => {
    const a = Language.make(
      { math: { double: Double } },
      { lowerings: Sql.lowerings(doubleSqlite) },
    )
    const b = Language.make(
      { math: { double: Double } },
      { lowerings: Sql.lowerings(doublePostgres) },
    )

    const composed = await Effect.runPromise(Language.compose({ ...a }, { ...b }))
    expect(LanguageSql.sql(composed, 'sqlite').entries.get(doubleSqlite.key)?.sqlite).toBe(
      doubleSqlite.sqlite,
    )
    expect(LanguageSql.sql(composed, 'postgres').entries.get(doublePostgres.key)?.postgres).toBe(
      doublePostgres.postgres,
    )

    const altSqlite = Sql.lowering(Double, { sqlite: x => Sql.piece`(${x} + ${x})` })
    const c = Language.make({ math: { double: Double } }, { lowerings: Sql.lowerings(altSqlite) })
    const err = await Effect.runPromise(Effect.flip(Language.compose({ ...a }, { ...c })))
    expect(err).toBeInstanceOf(Language.LanguageConflictError)
  })
})
