import { DatabaseSync } from 'node:sqlite'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

// The column names also occur inside json_each and the text normalization query.
const Row = Schema.Struct({ value: Schema.Array(Schema.String), t: Schema.String })
const { row } = Path.forEnv({ row: Row })
const dialect = { dialect: 'sqlite' } as const

it.each([
  ['an ASCII needle beyond the pattern limit', 'x'.repeat(50_001), 'a'.repeat(50_001)],
  ['escaped pattern syntax', 'x'.repeat(16_667), '*'.repeat(16_667)],
  ['multibyte text', 'x'.repeat(16_667), '\ufffd'.repeat(16_667)],
  ['a long match', '['.repeat(16_667), '['.repeat(16_667)],
  ['a lone surrogate inside a longer string', 'a\ud800b', 'a\ufffdb'],
  ['a distinct noncharacter', '\udfff', '\ufffe'],
  ['mixed valid and malformed text', '한\ufffd\ufffe\ud800\uffff', '한\ufffd\ufffe\ufffd\uffff'],
  ['a case difference', 'A', 'a'],
  ['a supplementary character', '😀', '😀'],
])('SQLite list membership agrees with evaluation for %s', (_, element, needle) => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE items (value TEXT, t TEXT COLLATE NOCASE)')
    const data = { value: [element], t: needle }
    db.prepare('INSERT INTO items VALUES (?, ?)').run(JSON.stringify(data.value), needle)
    for (const term of [Arr.has(row.value, row.t), Arr.has(row.value, needle)]) {
      const expected = Number(Expr.evaluate(term, { row: data }))
      const value = Result.getOrThrow(Sql.toValue(term, dialect))
      const where = Result.getOrThrow(Sql.toWhere(term, dialect))
      expect(
        db.prepare(`SELECT (${value.text}) AS found FROM items`).get(...value.params)?.['found'],
      ).toBe(expected)
      expect(
        db.prepare(`SELECT count(*) AS kept FROM items WHERE ${where.text}`).get(...where.params)?.[
          'kept'
        ],
      ).toBe(expected)
    }
  } finally {
    db.close()
  }
})
