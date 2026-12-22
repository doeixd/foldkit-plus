/**
 * A query declared by what it means, run here. The claim this file exists to
 * check is that a compiled body is the same query the hand-written binding was
 * — same SQL, same parameters — and that compiling one cannot get past what the
 * binding says a principal may see.
 */
import { postgres } from '../src/pg.js'
import { eq, isNotNull, type SQL } from 'drizzle-orm'
import { pgTable, PgDialect, text, uuid } from 'drizzle-orm/pg-core'
import { sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import {
  Collation,
  Entity as DomainEntity,
  Expr,
  Order,
  Query as DomainQuery,
  evaluate,
  type OrderTerm,
  type Predicate,
} from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { RemoteServerError } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import {
  DrizzleDatabase,
  QueryCompileError,
  entity,
  query,
  supported,
  type DrizzleDatabaseService,
  type DrizzleStatement,
} from '../src/index.js'
import { compilePredicates } from '../src/compile.js'

postgres()

const posts = pgTable('posts', {
  id: uuid('id').primaryKey(),
  slug: text('slug').notNull(),
  archivedAt: text('archived_at'),
})

const Post = DomainEntity.define(
  'Post',
  Schema.Struct({ id: Schema.String, slug: Schema.String, archivedAt: Schema.String }),
)

const PostBinding = entity('Post', posts)

/** The CMS's `bySlug`, as it is written today: the meaning in the binding. */
const MadeBySlug = Query.make('PostsBySlug', {
  Input: Schema.Struct({ slug: Schema.String }),
  Result: Query.connection({ name: 'Post' }),
})

/** The same query, as a body the server compiles. */
const DefinedBySlug = Query.define('PostsBySlug', { slug: Schema.String }, ({ input }) =>
  Query.from(Post).pipe(
    Query.where(Expr.eq(Post.fields.slug, input.slug)),
    Query.orderBy(Order.asc(Post.fields.id)),
  ),
)

const fakeDatabase = () => {
  const calls: Array<{ where: unknown; orderBy: ReadonlyArray<unknown> | undefined }> = []
  const database: DrizzleDatabaseService = {
    select: () => {
      const call = {
        where: undefined as unknown,
        orderBy: undefined as ReadonlyArray<unknown> | undefined,
      }
      calls.push(call)
      const promise = Promise.resolve([] as ReadonlyArray<Record<string, unknown>>)
      const statement = {
        where: (condition: unknown) => {
          call.where = condition
          return statement
        },
        orderBy: (...order: ReadonlyArray<unknown>) => {
          call.orderBy = order
          return statement
        },
        limit: () => statement,
        then: promise.then.bind(promise),
      } as unknown as DrizzleStatement
      return { from: () => statement }
    },
  }
  return { database, calls }
}

const dialect = new PgDialect()
const rendered = (value: unknown) => {
  const { sql, params } = dialect.sqlToQuery(value as SQL)
  return { sql, params }
}

type AnySource = ReturnType<typeof query>

const run = (source: AnySource, database: DrizzleDatabaseService, slug = 'hello') =>
  Effect.runPromise(
    Effect.result(
      source
        .run({ input: { slug }, window: { first: 5 }, principal: null })
        .pipe(Effect.provideService(DrizzleDatabase, database)),
    ),
  )

describe('A compiled body is the query the binding used to spell out', () => {
  it('produces the same SQL and parameters as the hand-written where', async () => {
    const made = query(MadeBySlug, {
      entity: PostBinding,
      where: input => eq(posts.slug, (input as { slug: string }).slug),
      orderBy: [{ key: posts.id, direction: 'asc' }],
    })
    const defined = query(DefinedBySlug, { entity: PostBinding })

    const madeDb = fakeDatabase()
    const definedDb = fakeDatabase()
    await run(made, madeDb.database)
    await run(defined, definedDb.database)

    // The hand-written comparison, beside the same one by code point, which
    // Drizzle's `eq` does not make under a column's own collation (#855).
    const hand = rendered(madeDb.calls[0]!.where)
    expect(rendered(definedDb.calls[0]!.where)).toEqual({
      sql: `(${hand.sql}) AND ("posts"."slug" = $2 COLLATE "C")`,
      params: [...hand.params, 'hello'],
    })
    expect(hand.params).toEqual(['hello'])
  })

  it('orders by what the body says, compiled to the columns of the binding', async () => {
    const defined = query(DefinedBySlug, { entity: PostBinding })
    const { database, calls } = fakeDatabase()

    await run(defined, database)

    expect(rendered(calls[0]!.orderBy![0]).sql).toContain('"posts"."id"')
    expect(rendered(calls[0]!.orderBy![0]).sql).toContain('asc')
  })

  it('still conjoins what the binding says a principal may see', async () => {
    const guarded = entity('Post', posts, {
      visible: principal => (principal === null ? isNotNull(posts.archivedAt) : undefined),
    })
    const defined = query(DefinedBySlug, { entity: guarded })
    const { database, calls } = fakeDatabase()

    await run(defined, database)

    const where = rendered(calls[0]!.where).sql
    expect(where).toContain('"posts"."slug"')
    expect(where).toContain('"archived_at" is not null')
  })

  it('conjoins an extra where of the server with the body, never replacing it', async () => {
    const defined = query(DefinedBySlug, {
      entity: PostBinding,
      where: () => isNotNull(posts.archivedAt),
    })
    const { database, calls } = fakeDatabase()

    await run(defined, database)

    const where = rendered(calls[0]!.where).sql
    expect(where).toContain('"posts"."slug"')
    expect(where).toContain('"archived_at" is not null')
  })

  it('tie-breaks a body order that does not end on the id, so paging is stable', async () => {
    // A body says what the rows mean, not how a cursor walks them. Ordering by
    // slug alone is ambiguous between two rows of the same slug, and keyset
    // paging over an ambiguous order can repeat or skip one.
    const BySlugOnly = Query.define('BySlugOnly', {}, () =>
      Query.from(Post).pipe(Query.orderBy(Order.desc(Post.fields.slug))),
    )
    const defined = query(BySlugOnly, { entity: PostBinding })
    const { database, calls } = fakeDatabase()

    await run(defined, database)

    expect(calls[0]!.orderBy!.map(term => rendered(term).sql)).toEqual([
      '"posts"."slug" desc',
      '"posts"."id" asc',
    ])
  })

  it('places nulls in the order of a column that can hold them, and only there', async () => {
    // Left unsaid, SQLite and Postgres disagree on where nulls go, and the
    // keyset predicate assumes one. A not-null column has none to place.
    const ByArchived = Query.define('ByArchived', {}, () =>
      Query.from(Post).pipe(Query.orderBy(Order.asc(Post.fields.archivedAt))),
    )
    const defined = query(ByArchived, { entity: PostBinding })
    const { database, calls } = fakeDatabase()

    await run(defined, database)

    expect(calls[0]!.orderBy!.map(term => rendered(term).sql)).toEqual([
      '"posts"."archived_at" asc nulls last',
      '"posts"."id" asc',
    ])
  })

  it('leaves a body order that already ends on the id alone', async () => {
    const defined = query(DefinedBySlug, { entity: PostBinding })
    const { database, calls } = fakeDatabase()

    await run(defined, database)

    expect(calls[0]!.orderBy!.map(term => rendered(term).sql)).toEqual(['"posts"."id" asc'])
  })

  it('refuses at registration a body ordering by a field the binding has no column for', () => {
    const Ghost = DomainEntity.define(
      'Post',
      Schema.Struct({ id: Schema.String, missing: Schema.String }),
    )
    const ByMissing = Query.define('ByMissing', {}, () =>
      Query.from(Ghost).pipe(Query.orderBy(Order.asc(Ghost.fields.missing))),
    )

    expect(() => query(ByMissing, { entity: PostBinding })).toThrow(QueryCompileError)
    expect(() => query(ByMissing, { entity: PostBinding })).toThrow(
      'query "ByMissing" reads the field "missing", which the binding has no column for',
    )
  })

  it('refuses a descriptor with neither a body nor an orderBy', () => {
    expect(() => query(MadeBySlug, { entity: PostBinding })).toThrow(
      'needs an orderBy, or a descriptor declared with Query.define whose body has one',
    )
  })

  it('refuses a body with no ordering at all: a connection pages on a stable order', () => {
    const Unordered = Query.define('Unordered', {}, () => Query.from(Post))

    expect(() => query(Unordered, { entity: PostBinding })).toThrow('has a body with no ordering')
  })

  it('compiles each collation on Postgres, and none on an id of type uuid', async () => {
    const orderedBy = async (...terms: ReadonlyArray<OrderTerm>) => {
      const Ordered = Query.define('Ordered', {}, () =>
        Query.from(Post).pipe(Query.orderBy(...terms)),
      )
      const { database, calls } = fakeDatabase()
      await Effect.runPromise(
        query(Ordered, { entity: PostBinding })
          .run({ input: {}, window: { first: 5 }, principal: null })
          .pipe(Effect.provideService(DrizzleDatabase, database)),
      )
      return (calls[0]?.orderBy ?? []).map(term => rendered(term).sql)
    }
    expect(await orderedBy(Order.asc(Post.fields.slug, { collation: Collation.binary }))).toEqual([
      '"posts"."slug" collate "C" asc',
      '"posts"."id" asc',
    ])
    expect(
      await orderedBy(Order.asc(Post.fields.slug, { collation: Collation.asciiFold })),
    ).toEqual(['lower("posts"."slug" collate "C") asc', '"posts"."id" asc'])
    expect(
      await orderedBy(Order.desc(Post.fields.slug, { collation: Collation.locale('en-US') })),
    ).toEqual(['"posts"."slug" collate "en-US" desc', '"posts"."id" asc'])
  })

  it('refuses a locale collation on SQLite, which has none, where the query is registered', () => {
    const notes = sqliteTable('notes', {
      id: sqliteText('id').primaryKey(),
      slug: sqliteText('slug'),
    })
    const Note = DomainEntity.define(
      'Note',
      Schema.Struct({ id: Schema.String, slug: Schema.String }),
    )
    const Ordered = Query.define('OrderedNotes', {}, () =>
      Query.from(Note).pipe(
        Query.orderBy(Order.asc(Note.fields.slug, { collation: Collation.locale('en-US') })),
      ),
    )
    expect(() => query(Ordered, { entity: entity('Note', notes) })).toThrow(/SQLite has no locales/)
  })

  it('refuses an orderBy beside a body that declares its order, which the client reads', () => {
    expect(() =>
      query(DefinedBySlug, {
        entity: PostBinding,
        orderBy: [{ key: posts.slug, direction: 'desc' }],
      }),
    ).toThrow(/declares its order in its body/)
  })

  it('orders by the field the input chose, per request, then by id', async () => {
    const Sorted = Query.define(
      'SortedPosts',
      {
        sort: Schema.NullOr(
          Schema.Struct({
            by: Schema.Literals(['slug']),
            direction: Schema.Literals(['asc', 'desc']),
          }),
        ),
      },
      ({ input }) =>
        Query.from(Post).pipe(Query.orderBy(Order.chosen(input.sort, { slug: Post.fields.slug }))),
    )
    const defined = query(Sorted, { entity: PostBinding })
    const ordered = async (sort: unknown) => {
      const { database, calls } = fakeDatabase()
      const result = await Effect.runPromise(
        Effect.result(
          defined
            .run({ input: { sort }, window: { first: 5 }, principal: null })
            .pipe(Effect.provideService(DrizzleDatabase, database)),
        ),
      )
      return { result, order: (calls[0]?.orderBy ?? []).map(term => rendered(term).sql) }
    }
    expect((await ordered({ by: 'slug', direction: 'desc' })).order).toEqual([
      '"posts"."slug" desc',
      '"posts"."id" asc',
    ])
    expect((await ordered(null)).order).toEqual(['"posts"."id" asc'])
    // A sort naming no order the body offers is the request's mistake.
    const unknown = await ordered({ by: 'id', direction: 'asc' })
    expect(unknown.result._tag).toBe('Failure')
    expect(unknown.order).toEqual([])
  })

  it('compares the same however the body wrote the comparison round', async () => {
    // The input on the left and the column on the right: Drizzle's `eq` wants
    // the column first, so the compiler has to turn this one around.
    const Reversed = Query.define('Reversed', { slug: Schema.String }, ({ input }) =>
      Query.from(Post).pipe(
        Query.where(Expr.eq(input.slug, Expr.field(Post.fields.slug))),
        Query.orderBy(Order.asc(Post.fields.id)),
      ),
    )
    const defined = query(Reversed, { entity: PostBinding })
    const { database, calls } = fakeDatabase()

    await run(defined, database)

    // Normalised to column-first, which is both what Drizzle's own `eq` reads
    // like and what the hand-written binding produced. `$1 = "posts"."slug"`
    // would be the same query and a different string, and the point of this
    // compiler is that the two are not merely equivalent but identical.
    expect(rendered(calls[0]!.where)).toEqual({
      sql: '("posts"."slug" = $1) AND ("posts"."slug" = $2 COLLATE "C")',
      params: ['hello', 'hello'],
    })
  })

  it('reads the value the request was given, not the one the body was built with', async () => {
    const defined = query(DefinedBySlug, { entity: PostBinding })
    const { database, calls } = fakeDatabase()

    await run(defined, database, 'another')

    // Bound twice: once for the plain comparison an index serves, once pinned to code points.
    expect(rendered(calls[0]!.where).params).toEqual(['another', 'another'])
  })
})

describe('A body the binding cannot answer is refused when it is registered', () => {
  const Ghost = DomainEntity.define(
    'Post',
    Schema.Struct({ id: Schema.String, missing: Schema.String }),
  )

  it('refuses a predicate over a field the binding has no column for', () => {
    const ByMissing = Query.define('ByMissingWhere', { v: Schema.String }, ({ input }) =>
      Query.from(Ghost).pipe(
        Query.where(Expr.eq(Ghost.fields.missing, input.v)),
        Query.orderBy(Order.asc(Ghost.fields.id)),
      ),
    )

    // Not on the first request that happens to run it: a server that starts is
    // a server whose queries can be answered.
    expect(() => query(ByMissing, { entity: PostBinding })).toThrow(
      'query "ByMissingWhere" reads the field "missing", which the binding has no column for',
    )
  })
})

describe('A search the compiled SQL cannot hold', () => {
  it('is refused as the query’s own error when it holds a NUL character, as the reference interpreter refuses it', async () => {
    const BySearch = Query.define('PostsBySearch', { slug: Schema.String }, ({ input }) =>
      Query.from(Post).pipe(
        Query.where(Expr.contains(Post.fields.slug, input.slug)),
        Query.orderBy(Order.asc(Post.fields.id)),
      ),
    )
    const { database, calls } = fakeDatabase()
    const source = query(BySearch, { entity: PostBinding })
    // The search is the client's: refused as a server error the client is told
    // of (`RemoteQueryError`), not a defect that fails the request's transport.
    const result = await run(source, database, `a${String.fromCharCode(0)}b`)
    expect(result._tag).toBe('Failure')
    const failure = result._tag === 'Failure' ? result.failure : undefined
    expect(failure).toBeInstanceOf(RemoteServerError)
    expect(failure?.message).toMatch(/NUL character/)
    expect(calls).toEqual([])
  })

  it('is refused in an equality or a membership test too', async () => {
    const BySlug = Query.define('PostsBySlug', { slug: Schema.String }, ({ input }) =>
      Query.from(Post).pipe(
        Query.where(Expr.eq(Post.fields.slug, input.slug)),
        Query.orderBy(Order.asc(Post.fields.id)),
      ),
    )
    // A list is values, so the NUL is the body's own here.
    const AmongSlugs = Query.define('PostsAmongSlugs', { slug: Schema.String }, () =>
      Query.from(Post).pipe(
        Query.where(Expr.in(Post.fields.slug, ['a', `b${String.fromCharCode(0)}`])),
        Query.orderBy(Order.asc(Post.fields.id)),
      ),
    )
    for (const declared of [BySlug, AmongSlugs]) {
      const { database, calls } = fakeDatabase()
      const result = await run(
        query(declared, { entity: PostBinding }),
        database,
        `a${String.fromCharCode(0)}b`,
      )
      expect(result._tag === 'Failure' ? result.failure.message : 'answered').toMatch(
        /NUL character/,
      )
      expect(calls).toEqual([])
    }
  })
})

describe('A body needing what this compiler does not run', () => {
  it('is refused at registration, naming the operation', () => {
    const Needs = Query.define('NeedsContains', { q: Schema.String }, ({ input }) =>
      Query.from(Post).pipe(
        Query.where(Expr.contains(Post.fields.slug, input.q)),
        Query.orderBy(Order.asc(Post.fields.id)),
      ),
    )

    // This compiler does run `contains`, so registration succeeds — the check
    // is what would refuse one that did not.
    expect(() => query(Needs, { entity: PostBinding })).not.toThrow()
    expect(Query.unsupported(Needs.body!, ['eq'])).toEqual(['contains'])
  })

  it('declares what it runs rather than leaving it to which cases exist', () => {
    expect([...supported].sort()).toEqual([
      'and',
      'compare',
      'contains',
      'eq',
      'in',
      'isNotNull',
      'isNull',
      'not',
      'now',
      'or',
      'viewer',
    ])
  })
})

describe('A defined operator', () => {
  const archived = Expr.operator('acme.archived', {
    input: [Schema.Unknown],
    output: Schema.Boolean,
    definedAs: at => Expr.isNotNull(at),
  })

  it('compiles to the SQL of what it means, written out', () => {
    const called = compilePredicates(
      [Expr.and(archived(Post.fields.archivedAt), Expr.eq(Post.fields.slug, 'hello'))],
      PostBinding,
      {},
      'Called',
    )
    const written = compilePredicates(
      [Expr.and(Expr.isNotNull(Post.fields.archivedAt), Expr.eq(Post.fields.slug, 'hello'))],
      PostBinding,
      {},
      'Written',
    )
    expect(called.map(rendered)).toEqual(written.map(rendered))
    expect(rendered(called[0])).toEqual({
      sql: '((NOT ("posts"."archived_at" IS NULL)) AND (("posts"."slug" = $1) AND ("posts"."slug" = $2 COLLATE "C")))',
      params: ['hello', 'hello'],
    })
  })

  it('is decided per request, as its body would be, when it reads no field', () => {
    const [decided] = compilePredicates(
      [archived(Expr.input('at', Schema.NullOr(Schema.String)))],
      PostBinding,
      { at: null },
      'Decided',
    )
    expect(rendered(decided)).toEqual({ sql: 'false', params: [] })
  })
})

describe('An input its encoded Schema does not admit', () => {
  const wrong = { slug: 7 }
  const slugIs = Expr.eq(Post.fields.slug, Expr.input('slug', Schema.String))
  const bySlug = DomainQuery.from(Post).pipe(DomainQuery.where(slugIs))

  it('is refused in the words `evaluate` refuses it in', () => {
    const said = (ask: () => unknown): string => {
      try {
        ask()
      } catch (error) {
        return (error as Error).message
      }
      throw new Error('it was not refused')
    }
    const reason = said(() => evaluate(bySlug, wrong, [])).replace('[foldkit-entity] ', '')
    expect(reason).toMatch(/^input "slug" was given decoded, .* it is a number/)
    const compile = () => compilePredicates([slugIs], PostBinding, wrong, 'BySlug')
    expect(compile).toThrow(QueryCompileError)
    expect(said(compile)).toContain(reason)
    // An input given nothing is null, as in memory.
    expect(() => compilePredicates([slugIs], PostBinding, {}, 'BySlug')).not.toThrow()
  })
})

describe('And, or and not', () => {
  /** The where one request compiles to, and the request's result. */
  const compiled = async (source: AnySource, input: Record<string, unknown>) => {
    const { database, calls } = fakeDatabase()
    const result = await Effect.runPromise(
      Effect.result(
        source
          .run({ input, window: { first: 5 }, principal: null })
          .pipe(Effect.provideService(DrizzleDatabase, database)),
      ),
    )
    return { result, where: calls.length === 0 ? undefined : rendered(calls[0]!.where) }
  }
  const OptionalSlug = Query.define(
    'OptionalSlug',
    { slug: Schema.NullOr(Schema.String) },
    ({ input }) =>
      Query.from(Post).pipe(
        Query.where(Expr.whenGiven(input.slug, slug => Expr.eq(Post.fields.slug, slug))),
        Query.orderBy(Order.asc(Post.fields.id)),
      ),
  )

  it('compiles an optional filter to the predicate alone when its input is given', async () => {
    expect(
      (await compiled(query(OptionalSlug, { entity: PostBinding }), { slug: 'hello' })).where,
    ).toEqual({
      sql: '("posts"."slug" = $1) AND ("posts"."slug" = $2 COLLATE "C")',
      params: ['hello', 'hello'],
    })
  })

  it('compiles an optional filter to no condition, and no parameter, when it is not', async () => {
    expect(
      (await compiled(query(OptionalSlug, { entity: PostBinding }), { slug: null })).where,
    ).toEqual({
      sql: 'true',
      params: [],
    })
  })

  it('compiles an or and a not to SQL’s own', async () => {
    const Either = Query.define('Either', { slug: Schema.String }, ({ input }) =>
      Query.from(Post).pipe(
        Query.where(
          Expr.or(Expr.eq(Post.fields.slug, input.slug), Expr.isNull(Post.fields.archivedAt)),
          Expr.not(Expr.eq(Post.fields.slug, 'draft')),
        ),
        Query.orderBy(Order.asc(Post.fields.id)),
      ),
    )
    expect(
      (await compiled(query(Either, { entity: PostBinding }), { slug: 'hello' })).where,
    ).toEqual({
      sql: '((((("posts"."slug" = $1) AND ("posts"."slug" = $2 COLLATE "C")) OR ("posts"."archived_at" IS NULL))) and ((NOT (("posts"."slug" = $3) AND ("posts"."slug" = $4 COLLATE "C")))))',
      params: ['hello', 'hello', 'draft', 'draft'],
    })
  })

  it('refuses a NUL in an operand that a decided one would have made moot, as evaluate does', async () => {
    const Moot = Query.define('Moot', { slug: Schema.NullOr(Schema.String) }, ({ input }) =>
      Query.from(Post).pipe(
        Query.where(
          Expr.or(
            Expr.isNull(input.slug),
            Expr.contains(Post.fields.slug, `a${String.fromCharCode(0)}b`),
          ),
        ),
        Query.orderBy(Order.asc(Post.fields.id)),
      ),
    )
    const { result, where } = await compiled(query(Moot, { entity: PostBinding }), { slug: null })
    expect(result._tag).toBe('Failure')
    const failure = result._tag === 'Failure' ? result.failure : undefined
    expect(failure?.message).toMatch(/NUL character/)
    expect(where).toBeUndefined()
  })
})

describe('Comparisons', () => {
  const whereOf = async (
    body: (input: { readonly s: ReturnType<typeof Expr.input<string>> }) => Predicate,
  ) => {
    const Compared = Query.define('Compared', { s: Schema.String }, ({ input }) =>
      Query.from(Post).pipe(Query.where(body(input)), Query.orderBy(Order.asc(Post.fields.id))),
    )
    const { database, calls } = fakeDatabase()
    await Effect.runPromise(
      Effect.result(
        query(Compared, { entity: PostBinding })
          .run({ input: { s: 'm' }, window: { first: 5 }, principal: null })
          .pipe(Effect.provideService(DrizzleDatabase, database)),
      ),
    )
    return rendered(calls[0]!.where)
  }

  it('compares Postgres text under "C" for binary, column first however it was written', async () => {
    const binary = { collation: Collation.binary }
    const written = await whereOf(input => Expr.lt(Post.fields.slug, input.s, binary))
    const swapped = await whereOf(input => Expr.gt(input.s, Expr.field(Post.fields.slug), binary))
    expect(written).toEqual({ sql: '"posts"."slug" collate "C" < $1', params: ['m'] })
    expect(swapped).toEqual(written)
  })

  it('folds both sides under "C" for asciiFold on Postgres', async () => {
    expect(
      await whereOf(input =>
        Expr.gte(Post.fields.slug, input.s, { collation: Collation.asciiFold }),
      ),
    ).toEqual({
      sql: 'lower("posts"."slug" collate "C") >= lower($1 collate "C")',
      params: ['m'],
    })
  })
})
