// @vitest-environment node
/**
 * Pages over ids their column finds equal: "a" and "A", kept two rows by an index of another
 * collation. Each is in one page, whichever way the list is paged and by whatever order.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import {
  integer as pgInteger,
  pgTable,
  primaryKey as pgPrimaryKey,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Collation, Entity, Order, Relation } from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DrizzleDatabase, bind, databaseLayer, query, queryPlans, source } from '../src/index.js'
import { postgres } from '../src/pg.js'

postgres()

const Shelf = Entity.define('Shelf', Schema.Struct({ id: Schema.String }))
const Book = Entity.define('Book', Schema.Struct({ id: Schema.String, rank: Schema.Number }))
const Library = Entity.relate(
  { Shelf, Book },
  { Shelf: { books: Relation.many(Book), lent: Relation.many(Book) } },
)

const tables = {
  shelves: sqliteTable('shelves', { id: text('id').primaryKey() }),
  books: sqliteTable('books', {
    id: text('id').primaryKey(),
    rank: integer('rank').notNull(),
    size: integer('size').notNull(),
    shelf: text('shelf').notNull(),
  }),
  lent: sqliteTable(
    'lent',
    { shelf: text('shelf').notNull(), book: text('book').notNull() },
    lent => [primaryKey({ columns: [lent.shelf, lent.book] })],
  ),
}
const pgTables = {
  shelves: pgTable('shelves', { id: pgText('id').primaryKey() }),
  books: pgTable('books', {
    id: pgText('id').primaryKey(),
    rank: pgInteger('rank').notNull(),
    size: pgInteger('size').notNull(),
    shelf: pgText('shelf').notNull(),
  }),
  lent: pgTable(
    'lent',
    { shelf: pgText('shelf').notNull(), book: pgText('book').notNull() },
    lent => [pgPrimaryKey({ columns: [lent.shelf, lent.book] })],
  ),
}

const bound = ({ shelves, books, lent }: typeof tables | typeof pgTables) =>
  bind(Library, {
    Shelf: {
      table: shelves,
      relations: {
        books: { foreignKey: books.shelf },
        lent: { through: lent, localColumn: lent.shelf, foreignColumn: lent.book },
      },
    },
    Book: { table: books },
  } as const)

const Books = Query.make('Books', { Input: {}, Result: Query.connection(Book) })
const Folded = Query.define('Folded', {}, () =>
  Query.from(Book).pipe(
    Query.orderBy(Order.asc(Book.fields.id, { collation: Collation.asciiFold })),
  ),
)

const sources = (Db: ReturnType<typeof bound>) => {
  const { id, rank, size } = Db.Book.table
  return {
    'by nothing': query(Books, { entity: Db.Book, orderBy: () => [] }),
    'by the id, written here': query(Books, {
      entity: Db.Book,
      orderBy: [{ key: id, direction: 'asc' }],
    }),
    'by the id, last first': query(Books, {
      entity: Db.Book,
      orderBy: () => [{ key: id, direction: 'desc' }],
    }),
    'by a rank': query(Books, {
      entity: Db.Book,
      orderBy: () => [{ key: rank, direction: 'asc' }],
    }),
    'by the id, then a size': query(Books, {
      entity: Db.Book,
      orderBy: () => [
        { key: id, direction: 'asc' },
        { key: size, direction: 'desc' },
      ],
    }),
    'by the id folded': query(Books, {
      entity: Db.Book,
      orderBy: () => [{ key: id, direction: 'asc', collation: Collation.asciiFold }],
    }),
    'by the id folded, in a body': query(Folded, { entity: Db.Book }),
  }
}
type Named = keyof ReturnType<typeof sources>
const named: ReadonlyArray<Named> = [
  'by nothing',
  'by the id, written here',
  'by the id, last first',
  'by a rank',
  'by the id, then a size',
  'by the id folded',
  'by the id folded, in a body',
]

/**
 * "a" and "A" tie by rank too, as do "b" and "B"; "c" stands alone after them. The one that comes
 * first by letter is the smaller, so a size asked for largest first would put it after the other.
 */
const rows = (id: string, apart: string) => `
  create table shelves (id text primary key);
  create table books (${id} not null, rank integer not null, size integer not null, shelf text not null);
  create unique index books_id on books (id collate ${apart});
  create table lent (shelf text not null, ${id.replace('id', 'book')} not null);
  insert into shelves values ('s');
  insert into books values ('b', 1, 4, 's'), ('a', 1, 2, 's'), ('A', 1, 1, 's'), ('c', 2, 5, 's'), ('B', 1, 3, 's');
  insert into lent select shelf, id from books;
`
const all = ['A', 'B', 'a', 'b', 'c']

const pages = (
  open: () => { Db: ReturnType<typeof bound>; layer: ReturnType<typeof databaseLayer> },
) => {
  const run = <A, E>(effect: Effect.Effect<A, E, DrizzleDatabase>) =>
    Effect.runPromise(effect.pipe(Effect.provide(open().layer)))

  describe.each(named)('a list %s', name => {
    const read = (window: Parameters<ReturnType<typeof sources>[Named]['run']>[0]['window']) =>
      run(sources(open().Db)[name].run({ input: {}, window, principal: null }))

    it.each([1, 2, 3])('holds each row once, %i a page, either way', async size => {
      const whole = (await read({ first: 9 })).edges.map(edge => edge.id)
      expect([...whole].sort()).toEqual(all)
      const forward: Array<string> = []
      for (let after: { after?: string } = {}; ;) {
        const { edges, end } = await read({ first: size, ...after })
        forward.push(...edges.map(edge => edge.id))
        if (end._tag !== 'Cursor') break
        expect(forward.length).toBeLessThan(all.length)
        after = { after: end.cursor }
      }
      expect(forward).toEqual(whole)
      const backward: Array<string> = []
      for (let before: { before?: string } = {}; ;) {
        const { edges, start } = await read({ last: size, ...before })
        backward.unshift(...edges.map(edge => edge.id))
        if (start._tag !== 'Cursor') break
        expect(backward.length).toBeLessThan(all.length)
        before = { before: start.cursor }
      }
      expect(backward).toEqual(whole)
    })
  })

  it('has ids their column finds equal', async () => {
    const found = await run(
      Effect.gen(function* () {
        const { Book } = open().Db
        const database = yield* DrizzleDatabase
        return yield* Effect.promise(async () =>
          database.select({ id: Book.table.id }).from(Book.table).where(eq(Book.table.id, 'A')),
        )
      }),
    )
    expect(found.map(row => row.id).sort()).toEqual(['A', 'a'])
  })

  it('goes on from a cursor given out before ids were told apart', async () => {
    const page = await run(
      sources(open().Db)['by a rank'].run({
        input: {},
        window: { first: 9, after: 'k:[1,"A"]' },
        principal: null,
      }),
    )
    expect(page.edges.map(edge => edge.id)).toEqual(['a', 'B', 'b', 'c'])
  })

  describe.each(['books', 'lent'] as const)('the %s of a shelf', field => {
    const read = async (window: object) => {
      const [shelf] = await run(
        source(open().Db.Shelf).read({
          ids: ['s'],
          fields: [field],
          principal: null,
          windows: { [field]: window },
        }),
      )
      const { refs, hasNext, hasPrevious } = Schema.decodeUnknownSync(
        Schema.Struct({
          refs: Schema.Array(Schema.String),
          hasNext: Schema.Boolean,
          hasPrevious: Schema.Boolean,
        }),
      )(shelf?.values[field])
      return { ids: refs.map(ref => ref.replace('Book:', '')), refs, hasNext, hasPrevious }
    }

    it.each([1, 2, 3])('holds each book once, %i a page, either way', async size => {
      const whole = (await read({ first: 9 })).ids
      expect(whole).toEqual(['A', 'a', 'B', 'b', 'c'])
      const forward: Array<string> = []
      for (let after: { after?: string } = {}; ;) {
        const page = await read({ first: size, ...after })
        expect(page.ids.length).toBeLessThanOrEqual(size)
        forward.push(...page.ids)
        if (!page.hasNext) break
        expect(forward.length).toBeLessThan(all.length)
        after = { after: page.refs.at(-1)! }
      }
      expect(forward).toEqual(whole)
      const backward: Array<string> = []
      for (let before: { before?: string } = {}; ;) {
        const page = await read({ last: size, ...before })
        backward.unshift(...page.ids)
        if (!page.hasPrevious) break
        expect(backward.length).toBeLessThan(all.length)
        before = { before: page.refs[0]! }
      }
      expect(backward).toEqual(whole)
    })
  })

  it('is served by an index of the order, the ties alone put in order', async () => {
    const { Db } = open()
    const cases = (['by nothing', 'by a rank'] as const).map(name => ({
      source: sources(Db)[name],
      input: {},
      principal: null,
    }))
    const plans = await run(queryPlans(cases))
    expect(plans.map(({ page, verdict }) => ({ page, verdict }))).toEqual([
      { page: 'first', verdict: 'served' },
      { page: 'later', verdict: 'served' },
      { page: 'first', verdict: 'sorted' },
      { page: 'later', verdict: 'sorted' },
    ])
    // The later page begins at its cursor, and reads none of the rows before it.
    expect(plans[1]!.plan.join(' | ')).toMatch(/Index Cond: \(id >= |\(id>\?\)/)
  })
}

describe('on SQLite, ids under NOCASE', () => {
  const client = new DatabaseSync(':memory:')
  client.exec(`${rows('id text collate nocase', 'binary')}
    create index books_by_id on books (id);`)
  const opened = { Db: bound(tables), layer: databaseLayer(drizzle({ client })) }
  pages(() => opened)
})

describe('on Postgres, ids under a collation that folds case', () => {
  let client: PGlite
  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(`
      create collation folds (provider = icu, locale = '@colStrength=secondary', deterministic = false);
      ${rows('id text collate folds', '"C"')}
      create index books_by_id on books (id);`)
  })
  afterAll(() => client.close())
  pages(() => ({ Db: bound(pgTables), layer: databaseLayer(drizzlePg({ client })) }))
})
