// @vitest-environment node
/**
 * Pages over ids their column finds equal: "a" and "A", kept two rows by an index of another
 * collation. Each is in one page, whichever way the list is paged and by whatever order.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { citext as citextExtension } from '@electric-sql/pglite/contrib/citext'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import {
  customType,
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

/** A type of the application's own, which this package knows nothing of: it folds case whatever the collation. */
const citext = customType<{ data: string }>({ dataType: () => 'citext' })
/** One that Postgres turns into text by a function, which a plan then prints. */
const name = customType<{ data: string }>({ dataType: () => 'name' })
/** `citext`, storing "a" as "xa". */
const coded = customType<{ data: string; driverData: string }>({
  dataType: () => 'citext',
  toDriver: word => `x${word}`,
  fromDriver: held => held.slice(1),
})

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
const pgTables = (word: typeof pgText | typeof citext | typeof coded | typeof name) => ({
  shelves: pgTable('shelves', { id: word('id').primaryKey() }),
  books: pgTable('books', {
    id: word('id').primaryKey(),
    rank: pgInteger('rank').notNull(),
    size: pgInteger('size').notNull(),
    shelf: word('shelf').notNull(),
  }),
  lent: pgTable('lent', { shelf: word('shelf').notNull(), book: word('book').notNull() }, lent => [
    pgPrimaryKey({ columns: [lent.shelf, lent.book] }),
  ]),
})

const bound = ({ shelves, books, lent }: typeof tables | ReturnType<typeof pgTables>) =>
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

const inBody = (Db: ReturnType<typeof bound>) => query(Folded, { entity: Db.Book })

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
  }
}
type Named = keyof ReturnType<typeof sources> | 'by the id folded, in a body'
const named: ReadonlyArray<Named> = [
  'by nothing',
  'by the id, written here',
  'by the id, last first',
  'by a rank',
  'by the id, then a size',
  'by the id folded',
]

/**
 * "a" and "A" tie by rank too, as do "b" and "B"; "c" stands alone after them. The one that comes
 * first by letter is the smaller, so a size asked for largest first would put it after the other.
 */
const rows = (id: string, apart: string) => `
  create table shelves (id text primary key);
  create table books (${id} not null, rank integer not null, size integer not null, shelf text not null);
  create unique index books_id on books (${apart});
  create table lent (shelf text not null, ${id.replace('id', 'book')} not null);
  insert into shelves values ('s');
  insert into books values ('b', 1, 4, 's'), ('a', 1, 2, 's'), ('A', 1, 1, 's'), ('c', 2, 5, 's'), ('B', 1, 3, 's');
  insert into lent select shelf, id from books;
`
const all = ['A', 'B', 'a', 'b', 'c']

const pages = (
  open: () => { Db: ReturnType<typeof bound>; layer: ReturnType<typeof databaseLayer> },
  bodies = true,
) => {
  const run = <A, E>(effect: Effect.Effect<A, E, DrizzleDatabase>) =>
    Effect.runPromise(effect.pipe(Effect.provide(open().layer)))

  describe.each<Named>(bodies ? [...named, 'by the id folded, in a body'] : named)(
    'a list %s',
    name => {
      const listed = () => {
        const { Db } = open()
        return name === 'by the id folded, in a body' ? inBody(Db) : sources(Db)[name]
      }
      const read = (window: Parameters<ReturnType<typeof inBody>['run']>[0]['window']) =>
        run(listed().run({ input: {}, window, principal: null }))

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
    },
  )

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
  client.exec(`${rows('id text collate nocase', 'id collate binary')}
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
      ${rows('id text collate folds', 'id collate "C"')}
      create index books_by_id on books (id);`)
  }, 60_000)
  afterAll(() => client.close())
  pages(() => ({ Db: bound(pgTables(pgText)), layer: databaseLayer(drizzlePg({ client })) }))
})

describe.each([
  ['citext', citext, ''],
  [
    'citext, each written another way',
    coded,
    "update shelves set id = 'x' || id; update books set id = 'x' || id, shelf = 'x' || shelf; update lent set shelf = 'x' || shelf, book = 'x' || book;",
  ],
])('on Postgres, ids in %s', (_, word, written) => {
  let client: PGlite
  beforeAll(async () => {
    client = await PGlite.create({ extensions: { citext: citextExtension } })
    await client.exec(`
      create extension citext;
      ${rows('id citext', '(id::text) collate "C"')}
      ${written}
      create index books_by_id on books (id);`)
  }, 60_000)
  afterAll(() => client.close())
  pages(() => ({ Db: bound(pgTables(word)), layer: databaseLayer(drizzlePg({ client })) }), false)
  it('refuses a body, which orders by the text of its id', () => {
    expect(() => inBody(bound(pgTables(word)))).toThrow('is citext, which compares text otherwise')
  })
})

it('is served by an index of ids that Postgres turns into text by a function', async () => {
  const client = await PGlite.create()
  await client.exec(`
    ${rows('id name', 'id')}
    create index books_by_id on books (id);`)
  const source = sources(bound(pgTables(name)))['by nothing']
  const plans = await Effect.runPromise(
    queryPlans([{ source, input: {}, principal: null }]).pipe(
      Effect.provide(databaseLayer(drizzlePg({ client }))),
    ),
  )
  await client.close()
  expect(plans.map(({ page, verdict }) => ({ page, verdict }))).toEqual([
    { page: 'first', verdict: 'served' },
    { page: 'later', verdict: 'served' },
  ])
}, 60_000)
