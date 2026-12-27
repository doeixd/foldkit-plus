/**
 * Text that is not well formed, in a literal and in the names of a literal's
 * record, asked of both databases: a term reads such text with U+FFFD for each
 * lone surrogate, and a `WHERE` keeps the rows the reference answers `true` at.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Path, Rec, Str, Transition } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { agrees, referenceOutcome, value } from './support/holdLaw.js'

const lone = '\ud800'
const Row = Schema.Struct({
  id: Schema.String,
  s: Schema.String,
  tags: Schema.Array(Schema.String),
  box: Schema.Struct({ in: Schema.String }),
  words: Schema.Record(Schema.String, Schema.String),
})
type Row = typeof Row.Type
const Env = Path.forSchema(Schema.Struct({ row: Row }))
const { row } = Env

const rowOf = (id: string, text: string): Row => ({
  id,
  s: text,
  tags: ['x', text],
  box: { in: text },
  words: { [text]: text },
})
/** What a store can hold: text it was given is well formed by the time it is a row. */
const rows = [
  rowOf('replaced', '\ufffd'),
  rowOf('twice', '\ufffd\ufffd'),
  rowOf('plain', 'a'),
  rowOf('empty', ''),
  rowOf('pair', '\u{1f600}'),
]

const terms = {
  'a text': Eq.is(row.s, lone),
  'a text it is not': Bool.not(Eq.is(row.s, lone)),
  'a text in a longer one': Eq.is(row.s, `${lone}${lone}`),
  'a pair is one character': Eq.is(row.s, '\ud83d\ude00'),
  'one of several': Eq.among(row.s, ['a', lone]),
  'a prefix': Str.startsWith(row.s, lone),
  'a member of a list': Arr.has(row.tags, lone),
  'a field of a record': Eq.is(row.box.in, lone),
  'a choice': Eq.is(Expr.when(Eq.is(row.id, 'plain'), { then: row.s, else: lone }), lone),
}

const holding = (term: (typeof terms)[keyof typeof terms]): ReadonlyArray<string> =>
  rows
    .filter(each => agrees(value(true), referenceOutcome(term, { row: each })))
    .map(each => each.id)
    .sort()

let lite: DatabaseSync
let pg: PGlite
beforeAll(async () => {
  lite = new DatabaseSync(':memory:')
  lite.exec(`CREATE TABLE "r" ("id" TEXT, "s" TEXT, "tags" TEXT, "box_in" TEXT)`)
  pg = await PGlite.create()
  await pg.exec(`CREATE TABLE "r" ("id" TEXT, "s" TEXT, "tags" TEXT[], "box_in" TEXT)`)
  for (const each of rows) {
    lite
      .prepare('INSERT INTO "r" VALUES (?, ?, ?, ?)')
      .run(each.id, each.s, JSON.stringify(each.tags), each.box.in)
    await pg.query('INSERT INTO "r" VALUES ($1, $2, $3, $4)', [
      each.id,
      each.s,
      each.tags,
      each.box.in,
    ])
  }
}, 60_000)
afterAll(async () => {
  lite.close()
  await pg.close()
})

describe('a literal that is not well-formed text', () => {
  it.each(Object.entries(terms))('is read by SQL as evaluation reads it: %s', async (_, term) => {
    const kept = holding(term)
    expect(kept.length).toBeGreaterThan(0)
    const forLite = Sql.toWhere(term, { dialect: 'sqlite' })
    const forPg = Sql.toWhere(term)
    const answers = {
      sqlite: Result.isFailure(forLite)
        ? forLite.failure
        : lite
            .prepare(`SELECT "id" FROM "r" WHERE ${forLite.success.text} ORDER BY "id"`)
            .all(...forLite.success.params.map(each => (typeof each === 'boolean' ? +each : each)))
            .map(found => found['id']),
      postgres: Result.isFailure(forPg)
        ? forPg.failure
        : (
            await pg.query<{ id: string }>(
              `SELECT "id" FROM "r" WHERE ${forPg.success.text} ORDER BY "id"`,
              [...forPg.success.params],
            )
          ).rows.map(each => each.id),
    }
    expect(answers).toEqual({ sqlite: kept, postgres: kept })
  })

  it.each([
    ['a list', Eq.is(row.tags, ['x', lone])],
    ['a record', Eq.is(row.box, { in: lone })],
    ['a dictionary', Eq.is(row.words, { [lone]: lone })],
    [
      'a field of a record made',
      Eq.is(
        row.s,
        Rec.get(Rec.make(Row.fields.box, { in: lone }), each => each.in),
      ),
    ],
  ])('is refused by both, not read apart, where SQL compares no such value: %s', (_, term) => {
    expect(rows.map(each => referenceOutcome(term, { row: each }))[0]).toEqual(value(true))
    expect(Result.isFailure(Sql.toWhere(term, { dialect: 'sqlite' }))).toBe(true)
    expect(Result.isFailure(Sql.toWhere(term))).toBe(true)
  })

  it('is stored by an update as a step stores it', async () => {
    const Held = Schema.Struct({ id: Schema.String, s: Schema.String, box: Row.fields.box })
    const written = Transition.make({
      state: Held,
      input: Schema.Struct({ text: Schema.String }),
      apply: ({ state, input }) => [
        Transition.set(state.s, Str.concat(lone, input.text)),
        Transition.set(state.box, { in: lone }),
      ],
    })
    const input = { text: 'b' }
    const stepped = Transition.step(written, { id: 'plain', s: 'a', box: { in: 'a' } }, input)
    const { state } = Result.getOrThrow(stepped)
    expect(state).toEqual({ id: 'plain', s: '\ufffdb', box: { in: '\ufffd' } })
    const read = 'SELECT "s", "box_in" FROM "r" WHERE "id" = \'plain\''
    const asRow = { s: state.s, box_in: state.box.in }
    const onLite = Result.getOrThrow(
      Sql.toUpdate('r', written, input, {
        dialect: 'sqlite',
        whereId: { field: each => each.id, value: 'plain' },
      }),
    )
    lite
      .prepare(onLite.text)
      .run(...onLite.params.map(each => (typeof each === 'boolean' ? +each : each)))
    expect({ ...lite.prepare(read).get() }).toEqual(asRow)
    const onPg = Result.getOrThrow(
      Sql.toUpdate('r', written, input, { whereId: { field: each => each.id, value: 'plain' } }),
    )
    await pg.query(onPg.text, [...onPg.params])
    expect((await pg.query(read)).rows).toEqual([asRow])
  })
})
