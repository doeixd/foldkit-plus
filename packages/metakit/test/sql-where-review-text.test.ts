/**
 * L2 of the reader review of `Sql.toValue` (2026-12-14): text holding a lone
 * surrogate comes back from the database as U+FFFD, where evaluation returns
 * the surrogate. `docs/semantics.md` ("Text normalization") says so, and this
 * pins the drivers' side of it: the lowering binds the text as it is.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Expr, Path } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Sql from '@doeixd/metakit/sql'

const { p } = Path.forEnv({ p: Schema.NullOr(Schema.String) })
const lone = '\ud800'

describe('text with a lone surrogate crossing to SQL', () => {
  it('is bound as it is and read back as U+FFFD, on SQLite', () => {
    const lowered = Result.getOrThrow(Sql.toValue(p, { dialect: 'sqlite', env: { p: lone } }))
    expect(lowered.params).toEqual([lone])
    const lite = new DatabaseSync(':memory:')
    expect(lite.prepare(`SELECT ${lowered.text} AS "v"`).get(...lowered.params)).toEqual({
      v: '�',
    })
    lite.close()
  })

  it('is read back as U+FFFD, on Postgres', async () => {
    const lowered = Result.getOrThrow(Sql.toValue(p, { dialect: 'postgres', env: { p: lone } }))
    const pg = await PGlite.create()
    const { rows } = await pg.query<{ v: string }>(`SELECT ${lowered.text} AS "v"`, [
      ...lowered.params,
    ])
    expect(rows).toEqual([{ v: '�' }])
    await pg.close()
  })

  it('is normalized to U+FFFD by evaluation at ingress (Row 296 Decision 4)', () => {
    expect(Expr.evalResult(p, { p: lone })).toEqual(Result.succeed('\uFFFD'))
  })
})
