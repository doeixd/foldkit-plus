/**
 * A table keyed by a defined thing names the thing itself: each refuses a
 * thing listed twice, finds an entry by the thing's own version, and keeps
 * what it answers for the same inputs.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Ord, Path } from '@doeixd/metakit'
import { evidenceKey, type ArtifactFingerprint } from '@doeixd/metakit/artifact'
import * as Drizzle from '@doeixd/metakit/drizzle'
import { prepare } from '@doeixd/metakit/interpreter'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece, type SqlPiece } from '@doeixd/metakit/operation/sql'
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
const doubled = { sqlite: (n: SqlPiece) => piece`(2 * ${n})` }

describe('foreign lowerings', () => {
  it('refuse an operation lowered twice', () => {
    expect(() => lowerings(lowering(double, doubled), lowering(double, doubled))).toThrow(
      '"app.double@1" is lowered twice',
    )
  })

  it('take two versions of one operation as two entries, and use the version called', () => {
    const foreign = lowerings(
      lowering(doubleTwo, { sqlite: () => piece`WRONG` }),
      lowering(double, doubled),
    )
    expect(Result.getOrThrow(Sql.toWhere(isBig, { dialect: 'sqlite', foreign })).text).toBe(
      '(NULLIF(NULLIF(((2 * ("n" + 0))), 9e999), -9e999) > CAST(? AS INTEGER))',
    )
  })

  it('refuse a call whose version only another version lowers', () => {
    const foreign = lowerings(lowering(doubleTwo, doubled))
    const where = Sql.toWhere(isBig, { dialect: 'sqlite', foreign })
    expect(Result.isFailure(where) && where.failure.message).toContain('app.double@1')
    const drizzleWhere = Drizzle.toWhere(isBig, rows, { dialect: 'sqlite', foreign })
    expect(Result.isFailure(drizzleWhere) && drizzleWhere.failure.message).toContain('app.double@1')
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
    expect(where.text).toContain('FROM "lines" AS "__rel_0"')
    expect(where.text).toContain('"__rel_0"."owner" COLLATE BINARY = "rows"."id"')
  })
})

describe('foreign identities', () => {
  const fingerprint = `sha256:${'0'.repeat(64)}` as ArtifactFingerprint
  const reader = { id: 'metakit/sql', version: '1' }

  it('give the evidence key the record form gave', async () => {
    // Pinned from `evidenceKey` before the list form, with
    // `foreignIdentities: { 'app.double@1': Option.some('v1'), 'app.double@2': Option.some('v2') }`,
    // repinned when evidence keys took the domain tag `metakit/evidence@1` (W4 C1), and at `@2` (W12 item 38).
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

const PINNED_KEY = 'ev:sha256:99dfff300773e256d052354d7e325c0bfd9056391391b5b7378351d941e01a1e'
