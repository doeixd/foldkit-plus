/**
 * A table keyed by a defined thing is a list of `[thing, value]` pairs: each
 * list refuses a thing listed twice, finds an entry by the thing's own
 * version, and keeps what it answers for the same inputs.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Ord, Path } from '@doeixd/metakit'
import { evidenceKey, type ArtifactFingerprint } from '@doeixd/metakit/artifact'
import * as Drizzle from '@doeixd/metakit/drizzle'
import { prepare } from '@doeixd/metakit/interpreter'
import * as Operation from '@doeixd/metakit/operation'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
const { row } = Path.forEnv({ row: Row })
const define = (version: number) =>
  Operation.define({
    id: 'app.double',
    version,
    args: [Schema.Int],
    returns: Schema.Int,
    nulls: 'strict',
  })
const double = define(1)
const doubleTwo = define(2)
const isBig = Ord.gt(double(row.n), 10)
const Lines = Relation.make('Line.owner', Row)
const hasLine = Relation.any(row, Lines, line => Ord.gt(line.n, 0))
const rows = sqliteTable('rows', { id: text('id').primaryKey(), n: integer('n') })
const lines = sqliteTable('lines', { id: text('id').primaryKey(), owner: text('owner') })
const doubled: Sql.ForeignSql<Sql.Sql> = {
  sql: ([n]) => [Sql.SqlPiece.Text({ text: '(2 * ' }), ...n!, Sql.SqlPiece.Text({ text: ')' })],
}

describe('a foreign SQL table', () => {
  it('refuses an operation listed twice', () => {
    expect(() =>
      Sql.toWhere(isBig, {
        foreign: [
          [double, doubled],
          [double, doubled],
        ],
      }),
    ).toThrow('foreign: app.double@1 is listed twice')
    expect(() =>
      Drizzle.toWhere(isBig, rows, {
        foreign: [
          [double, { sql: ([n]) => n! }],
          [double, { sql: ([n]) => n! }],
        ],
      }),
    ).toThrow('foreign: app.double@1 is listed twice')
  })

  it('lists two versions of one operation as two entries, and uses the version called', () => {
    const where = Sql.toWhere(isBig, {
      dialect: 'sqlite',
      foreign: [
        [doubleTwo, { sql: () => [Sql.SqlPiece.Text({ text: 'WRONG' })] }],
        [double, doubled],
      ],
    })
    expect(Result.getOrThrow(where).text).toBe('((2 * "n") > ?)')
  })

  it('refuses a call whose version only another version binds', () => {
    const where = Sql.toWhere(isBig, { dialect: 'sqlite', foreign: [[doubleTwo, doubled]] })
    expect(Result.isFailure(where) && where.failure.reason).toContain('app.double@1')
  })
})

describe('a relation table', () => {
  const relation = { table: 'lines', foreignKey: 'owner' } as const

  it('refuses a relation listed twice', () => {
    expect(() =>
      Sql.toWhere(hasLine, {
        table: 'rows',
        relations: [
          [Lines, relation],
          [Lines, relation],
        ],
      }),
    ).toThrow('relations: Line.owner is listed twice')
    const drizzleLine = { table: lines, foreignKey: lines.owner }
    expect(() =>
      Drizzle.toWhere(hasLine, rows, {
        relations: [
          [Lines, drizzleLine],
          [Lines, drizzleLine],
        ],
      }),
    ).toThrow('relations: Line.owner is listed twice')
  })

  it('finds the table of the relation the rows name', () => {
    const where = Result.getOrThrow(
      Sql.toWhere(hasLine, { dialect: 'sqlite', table: 'rows', relations: [[Lines, relation]] }),
    )
    expect(where.text).toContain('FROM "lines"')
    expect(where.text).toContain('"lines"."owner" = "rows"."id"')
  })
})

describe('foreign identities', () => {
  const fingerprint = `sha256:${'0'.repeat(64)}` as ArtifactFingerprint
  const reader = { id: 'metakit/sql', version: '1' }

  it('give the evidence key the record form gave', async () => {
    // Pinned from `evidenceKey` before the list form, with
    // `foreignIdentities: { 'app.double@1': Option.some('v1'), 'app.double@2': Option.some('v2') }`.
    const key = await Effect.runPromise(
      evidenceKey({
        fingerprint,
        reader,
        requiredForeignOps: ['app.double@1'],
        foreignIdentities: [
          [doubleTwo, Option.some('v2')],
          [double, Option.some('v1')],
        ],
      }),
    )
    expect(key).toEqual(Option.some(PINNED_KEY))
  })

  it('refuse an operation listed twice', async () => {
    expect(() =>
      evidenceKey({
        fingerprint,
        reader,
        foreignIdentities: [
          [double, Option.some('v1')],
          [double, Option.some('v1b')],
        ],
      }),
    ).toThrow('foreignIdentities: app.double@1 is listed twice')
    const plan = prepare(isBig, {
      foreignIdentities: [
        [double, Option.some('v1')],
        [double, Option.some('v1')],
      ],
    })
    await expect(Effect.runPromise(plan)).rejects.toThrow(
      'foreignIdentities: app.double@1 is listed twice',
    )
  })

  it('give no key where a required operation is identified only at another version', async () => {
    const key = await Effect.runPromise(
      evidenceKey({
        fingerprint,
        reader,
        requiredForeignOps: ['app.double@1'],
        foreignIdentities: [[doubleTwo, Option.some('v2')]],
      }),
    )
    expect(Option.isNone(key)).toBe(true)
  })
})

const PINNED_KEY = 'ev:sha256:96d457337914cec83f4ceab7f8513438810e40baf2b7b723a37722f78bb9c0e1'
