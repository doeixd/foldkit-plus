import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Path, Expr, Node } from '@doeixd/metakit'
import * as Domain from '@doeixd/metakit/domain'
import * as Sql from '@doeixd/metakit/sql'

const sqliteAccepts = (columnType: string, checkSql: string, value: unknown): boolean => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE "t" ("v" ${columnType}, ${checkSql})`)
    const insert = db.prepare('INSERT INTO "t" ("v") VALUES (?)')
    insert.run(value as never)
    return true
  } catch {
    return false
  } finally {
    db.close()
  }
}

describe('Sql.toCheck / Sql.toCheckPartial with schemaChecks lowering and omitted reporting', () => {
  let pg: PGlite
  let tableSeq = 0

  beforeAll(async () => {
    pg = await PGlite.create()
  }, 60_000)

  afterAll(async () => {
    await pg.close()
  })

  const pgAccepts = async (
    columnType: string,
    checkSql: string,
    value: unknown,
  ): Promise<boolean> => {
    const table = `t_${++tableSeq}`
    await pg.exec(`CREATE TABLE "${table}" ("v" ${columnType}, ${checkSql})`)
    try {
      await pg.query(`INSERT INTO "${table}" ("v") VALUES ($1)`, [value])
      return true
    } catch {
      return false
    }
  }

  it('reads a built-in check as a rule over a path that carries its Schema', () => {
    const Multiple = Schema.Struct({ v: Schema.Int.check(Schema.isMultipleOf(5)) })
    const pathsIn = (node: Node.Node): ReadonlyArray<Node.Node & { readonly _tag: 'Path' }> =>
      Node.$is('Path')(node) ? [node] : Node.$is('Call')(node) ? node.args.flatMap(pathsIn) : []
    const [rule] = Expr.rulesOfExact(Multiple).rules
    const reads = pathsIn(Path.nodeOf(rule!.expr))
    expect(reads.length).toBeGreaterThan(0)
    for (const read of reads) expect(Option.isSome(read.ast)).toBe(true)
  })

  it('lowers isMultipleOf(5) on Schema.Int and enforces it on SQLite and PGlite', async () => {
    const Multiple = Schema.Struct({
      v: Schema.Int.check(Schema.isMultipleOf(5)),
    })

    const pgCheck = Result.getOrThrow(Sql.toCheckPartial(Multiple, { dialect: 'postgres' }))
    const sqCheck = Result.getOrThrow(Sql.toCheckPartial(Multiple, { dialect: 'sqlite' }))

    for (const ok of [10, 0, -5]) {
      expect(sqliteAccepts('INTEGER', sqCheck.sql, ok)).toBe(true)
      expect(await pgAccepts('INTEGER', pgCheck.sql, ok)).toBe(true)
    }
    for (const bad of [7, -3, 1]) {
      expect(sqliteAccepts('INTEGER', sqCheck.sql, bad)).toBe(false)
      expect(await pgAccepts('INTEGER', pgCheck.sql, bad)).toBe(false)
    }
  })

  it.each([
    {
      name: 'isStartingWith',
      id: 'effect/schema/isStartingWith',
      stringSchema: Schema.Struct({ v: Schema.String.check(Schema.isStartingWith('pre_')) }),
      textSchema: Schema.Struct({ v: Domain.Text.schema.check(Schema.isStartingWith('pre_')) }),
      accept: ['pre_ok', 'pre_'],
      reject: ['nope', 'xpre_', ''],
    },
    {
      name: 'isEndingWith',
      id: 'effect/schema/isEndingWith',
      stringSchema: Schema.Struct({ v: Schema.String.check(Schema.isEndingWith('_suf')) }),
      textSchema: Schema.Struct({ v: Domain.Text.schema.check(Schema.isEndingWith('_suf')) }),
      accept: ['ok_suf', '_suf'],
      reject: ['nope', '_sufx', ''],
    },
    {
      name: 'isIncluding',
      id: 'effect/schema/isIncluding',
      stringSchema: Schema.Struct({ v: Schema.String.check(Schema.isIncluding('mid')) }),
      textSchema: Schema.Struct({ v: Domain.Text.schema.check(Schema.isIncluding('mid')) }),
      accept: ['a_mid_b', 'mid', 'mid_end'],
      reject: ['nope', 'mi', ''],
    },
    {
      name: 'isMaxCodePoints(3)',
      id: 'effect/schema/isMaxCodePoints',
      stringSchema: Schema.Struct({ v: Schema.String.check(Schema.isMaxCodePoints(3)) }),
      textSchema: Schema.Struct({ v: Domain.Text.schema.check(Schema.isMaxCodePoints(3)) }),
      accept: ['😀😀😀', 'abc', ''],
      reject: ['😀😀😀😀', 'abcd'],
    },
    {
      name: 'isMinCodePoints(2)',
      id: 'effect/schema/isMinCodePoints',
      stringSchema: Schema.Struct({ v: Schema.String.check(Schema.isMinCodePoints(2)) }),
      textSchema: Schema.Struct({ v: Domain.Text.schema.check(Schema.isMinCodePoints(2)) }),
      accept: ['😀😀', 'ab', 'abc'],
      reject: ['😀', 'a', ''],
    },
    {
      name: 'isBetweenCodePoints(2..3)',
      id: 'effect/schema/isBetweenCodePoints',
      stringSchema: Schema.Struct({
        v: Schema.String.check(Schema.isBetweenCodePoints(2, 3)),
      }),
      textSchema: Schema.Struct({
        v: Domain.Text.schema.check(Schema.isBetweenCodePoints(2, 3)),
      }),
      accept: ['😀😀', '😀😀😀', 'ab'],
      reject: ['😀', '😀😀😀😀', ''],
    },
  ])(
    'lowers $name on Text.schema and enforces it on PGlite and SQLite, omitting NUL-admitting Schema.String on both',
    async ({ id, stringSchema, textSchema, accept, reject }) => {
      const pgCheck = Result.getOrThrow(Sql.toCheckPartial(textSchema, { dialect: 'postgres' }))
      const sqCheck = Result.getOrThrow(Sql.toCheckPartial(textSchema, { dialect: 'sqlite' }))
      const pgStringCheck = Result.getOrThrow(
        Sql.toCheckPartial(stringSchema, { dialect: 'postgres' }),
      )
      const sqStringCheck = Result.getOrThrow(
        Sql.toCheckPartial(stringSchema, { dialect: 'sqlite' }),
      )

      expect(pgCheck.omitted).toEqual([])
      expect(sqCheck.omitted).toEqual([])
      expect(pgStringCheck.omitted.map(item => Option.getOrUndefined(item.id))).toEqual([id])
      expect(sqStringCheck.omitted.map(item => Option.getOrUndefined(item.id))).toEqual([id])
      expect(Result.getOrThrow(Sql.toCheck(textSchema, { dialect: 'postgres' }))).toBe(pgCheck.sql)
      expect(Result.getOrThrow(Sql.toCheck(textSchema, { dialect: 'sqlite' }))).toBe(sqCheck.sql)
      expect(Result.isFailure(Sql.toCheck(stringSchema, { dialect: 'postgres' }))).toBe(true)
      expect(Result.isFailure(Sql.toCheck(stringSchema, { dialect: 'sqlite' }))).toBe(true)

      for (const ok of accept) {
        expect(sqliteAccepts('TEXT', sqCheck.sql, ok)).toBe(true)
        expect(await pgAccepts('TEXT', pgCheck.sql, ok)).toBe(true)
      }
      for (const bad of reject) {
        expect(sqliteAccepts('TEXT', sqCheck.sql, bad)).toBe(false)
        expect(await pgAccepts('TEXT', pgCheck.sql, bad)).toBe(false)
      }
    },
  )

  it('reports omitted checks for isPattern and isMaxLength on both sqlite and postgres', () => {
    const Unlowered = Schema.Struct({
      slug: Schema.String.check(Schema.isPattern(/^[a-z]+$/)),
      label: Schema.String.check(Schema.isMaxLength(10)),
    })

    for (const dialect of ['sqlite', 'postgres'] as const) {
      const check = Result.getOrThrow(Sql.toCheckPartial(Unlowered, { dialect }))
      // SQLite types a column by nothing, so its CHECK still holds each column to text.
      expect(check.sql).toBe(
        dialect === 'sqlite'
          ? `CHECK ((typeof("slug") IN ('null', 'text') AND typeof("label") IN ('null', 'text')) IS 1)`
          : 'CHECK (TRUE)',
      )
      expect(
        check.omitted.map(item => ({ at: item.at, id: Option.getOrUndefined(item.id) })),
      ).toEqual([
        { at: ['slug'], id: 'effect/schema/isPattern' },
        { at: ['label'], id: 'effect/schema/isMaxLength' },
      ])
      expect(check.omitted[0]!.describe).toContain('effect/schema/isPattern')
      expect(check.omitted[1]!.describe).toContain('effect/schema/isMaxLength')
    }
  })

  it('enforces lowerable checks while reporting omitted checks on the same field', async () => {
    const Mixed = Schema.Struct({
      v: Domain.Text.schema.check(Schema.isStartingWith('pre_'), Schema.isPattern(/^[a-z_]+$/)),
    })

    const pgCheck = Result.getOrThrow(Sql.toCheckPartial(Mixed, { dialect: 'postgres' }))
    const sqCheck = Result.getOrThrow(Sql.toCheckPartial(Mixed, { dialect: 'sqlite' }))

    expect(pgCheck.omitted.map(item => Option.getOrUndefined(item.id))).toEqual([
      'effect/schema/isPattern',
    ])
    expect(sqCheck.omitted.map(item => Option.getOrUndefined(item.id))).toEqual([
      'effect/schema/isPattern',
    ])

    expect(sqliteAccepts('TEXT', sqCheck.sql, 'pre_ok')).toBe(true)
    expect(sqliteAccepts('TEXT', sqCheck.sql, 'bad_ok')).toBe(false)
    expect(await pgAccepts('TEXT', pgCheck.sql, 'pre_ok')).toBe(true)
    expect(await pgAccepts('TEXT', pgCheck.sql, 'bad_ok')).toBe(false)
  })

  it('preserves unread reason and none id for representation-less custom filters', () => {
    const Custom = Schema.Struct({
      v: Schema.String.check(
        Schema.makeFilter(s => (s !== 'forbidden' ? undefined : 'forbidden'), {
          expected: 'not forbidden',
        }),
      ),
    })

    const exact = Expr.rulesOfExact(Custom)
    expect(exact.rules).toEqual([])
    expect(exact.unread).toHaveLength(1)
    expect(exact.unread[0]!.id).toEqual(Option.none())
    expect(exact.unread[0]!.describe).toContain('not forbidden')

    const check = Result.getOrThrow(Sql.toCheckPartial(Custom, { dialect: 'sqlite' }))
    expect(check.omitted).toEqual(exact.unread)
  })
})
