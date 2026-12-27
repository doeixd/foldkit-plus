import { postgres } from '../src/pg.js'
import { sql } from 'drizzle-orm'
import { integer, pgTable, PgDialect, text, uuid } from 'drizzle-orm/pg-core'
import {
  integer as sqliteInteger,
  SQLiteDialect,
  sqliteTable,
  text as sqliteText,
} from 'drizzle-orm/sqlite-core'
import { Collation } from 'foldkit-entity'
import { describe, expect, it } from 'vitest'
import { orderByTerms, placedBy } from '../src/cursor.js'
import { cursorSelection, keysetWhere, type OrderTerm } from '../src/index.js'

postgres()

const events = pgTable('events', {
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  rank: integer('rank').notNull(),
  note: text('note'),
})

const render = (
  terms: readonly [OrderTerm, ...OrderTerm[]],
  values: readonly unknown[],
  traversal: 'forward' | 'backward',
) => new PgDialect().sqlToQuery(keysetWhere(terms, values, traversal))

const normalized = (predicate: ReturnType<typeof render>) => predicate.sql.replace(/\s+/g, ' ')

describe('keysetWhere', () => {
  it('compares an expression key as written, its value bound as is', () => {
    const predicate = render(
      [{ key: sql`abs(${events.rank} - 5)`, direction: 'asc' }],
      [2],
      'forward',
    )
    expect(normalized(predicate)).toBe(
      '((abs("events"."rank" - 5) > $1) or ((abs("events"."rank" - 5) is null)))',
    )
    expect(predicate.params).toEqual([2])
  })

  it('refuses a collation beside an expression key, which says its own', () => {
    expect(() =>
      render(
        [{ key: sql`lower(${events.id})`, direction: 'asc', collation: Collation.binary }],
        ['x'],
        'forward',
      ),
    ).toThrow('says its collation in its own SQL')
  })

  it('folds no case of a Postgres column that is not text, which has none', () => {
    // Postgres refuses `lower` of an integer; the column orders as it is.
    const predicate = render(
      [{ key: events.rank, direction: 'asc', collation: Collation.asciiFold }],
      [2],
      'forward',
    )
    expect(normalized(predicate)).toContain('"events"."rank" > $1')
    expect(predicate.sql).not.toContain('lower')
  })

  it.each([
    ['asc', 'forward', '>'],
    ['desc', 'forward', '<'],
    ['asc', 'backward', '<'],
    ['desc', 'backward', '>'],
  ] as const)('single %s %s compares with %s', (direction, traversal, comparator) => {
    const predicate = render([{ key: events.id, direction }], ['e1'], traversal)

    expect(normalized(predicate)).toContain(`"events"."id" ${comparator} $1`)
    expect(predicate.params).toEqual(['e1'])
  })

  it.each([
    ['asc', 'forward', null, ['false'], [], []],
    ['asc', 'forward', 'v', ['> $1', 'is null'], [], ['v']],
    ['asc', 'backward', null, ['is not null'], [], []],
    ['asc', 'backward', 'v', ['< $1'], ['is null'], ['v']],
    ['desc', 'forward', null, ['is not null'], [], []],
    ['desc', 'forward', 'v', ['< $1'], ['is null'], ['v']],
    ['desc', 'backward', null, ['false'], [], []],
    ['desc', 'backward', 'v', ['> $1', 'is null'], [], ['v']],
  ] as const)('handles nulls: %s %s %s', (direction, traversal, value, present, absent, params) => {
    const predicate = render([{ key: events.note, direction }], [value], traversal)
    const sql = normalized(predicate)
    for (const part of present) expect(sql).toContain(part)
    for (const part of absent) expect(sql).not.toContain(part)
    expect(predicate.params).toEqual([...params])
  })

  it('asks a column declared not null for no nulls, which would read every row before the cursor', () => {
    const predicate = render([{ key: events.id, direction: 'asc' }], ['e1'], 'forward')
    expect(predicate.sql).not.toContain('is null')
  })

  it('uses IS NULL for a null equality in a multi-column order', () => {
    const predicate = render(
      [
        { key: events.createdAt, direction: 'desc' },
        { key: events.id, direction: 'asc' },
      ],
      [null, 'e1'],
      'forward',
    )
    const sql = normalized(predicate)

    expect(sql).toContain('"events"."created_at" is not null')
    expect(sql).toContain('"events"."created_at" is null')
    expect(sql).toContain('"events"."id" > $1')
    expect(predicate.params).toEqual(['e1'])
  })

  it('builds lexicographic branches for a multi-column order', () => {
    const terms: readonly [OrderTerm, ...OrderTerm[]] = [
      { key: events.createdAt, direction: 'desc' },
      { key: events.id, direction: 'desc' },
      { key: events.rank, direction: 'asc' },
    ]
    const predicate = render(terms, ['t1', 'e1', 7], 'forward')
    const sql = normalized(predicate)

    expect(sql).toContain('"events"."created_at" < $1')
    expect(sql).toContain('"events"."created_at" = $2')
    expect(sql).toContain('"events"."id" < $3')
    expect(sql).toContain('"events"."created_at" = $4')
    expect(sql).toContain('"events"."id" = $5')
    expect(sql).toContain('"events"."rank" > $6')
    expect(predicate.params).toEqual(['t1', 't1', 'e1', 't1', 'e1', 7])
  })

  it('flips every comparator for a backward traversal', () => {
    const terms: readonly [OrderTerm, ...OrderTerm[]] = [
      { key: events.createdAt, direction: 'desc' },
      { key: events.id, direction: 'asc' },
    ]
    const predicate = render(terms, ['t1', 'e1'], 'backward')
    const sql = normalized(predicate)

    expect(sql).toContain('"events"."created_at" > $1')
    expect(sql).toContain('"events"."created_at" = $2')
    expect(sql).toContain('"events"."id" < $3')
  })

  it('orders ids by letter too where a column may find two equal, and no others', () => {
    const uuids = pgTable('uuids', { id: uuid('id').primaryKey() })
    const texts = sqliteTable('texts', { id: sqliteText('id').primaryKey() })
    const numbers = sqliteTable('numbers', { id: sqliteInteger('id').primaryKey() })
    const pg = new PgDialect()
    const sqlite = new SQLiteDialect()
    const orders = [
      { dialect: pg, id: events.id },
      { dialect: pg, id: uuids.id },
      { dialect: sqlite, id: texts.id },
      { dialect: sqlite, id: numbers.id },
    ].map(({ dialect, id }) =>
      orderByTerms(placedBy([{ key: id, direction: 'asc' }], id), 'backward').map(
        term => dialect.sqlToQuery(term).sql,
      ),
    )
    expect(orders).toEqual([
      ['"events"."id" desc', '"events"."id" collate "C" desc'],
      ['"uuids"."id" desc'],
      ['"texts"."id" desc', '"texts"."id" collate binary desc'],
      ['"numbers"."id" desc'],
    ])
    const byLetter = [{ key: events.id, direction: 'asc', collation: Collation.binary }] as const
    expect(orderByTerms(placedBy(byLetter, events.id), 'forward')).toHaveLength(1)
  })

  it('has no predicate without an ordering', () => {
    expect(keysetWhere([], [], 'forward')).toBeUndefined()
  })

  it("selects each term's key under an alias of its own", () => {
    expect(
      cursorSelection([
        { key: events.createdAt, direction: 'desc' },
        { key: events.id, direction: 'asc' },
      ]),
    ).toEqual({ key0: events.createdAt, key1: events.id })
  })
})
