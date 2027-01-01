import { Option, Schema } from 'effect'
import { Bool, Node, Path, Str } from '@doeixd/metakit'
import { describe, expect, it } from 'vitest'
import {
  Collation,
  Entity,
  Expr,
  Order,
  Query,
  dependenciesOf,
  type Operation,
  type Predicate,
} from '../src/index.js'
import { Blog } from './blogFixture.js'
import { shapeOf, shapesOf } from './termShape.js'

const { Post } = Blog

describe('Expr builds a comparison as data', () => {
  it('coerces a field and a literal, and performs no work doing it', () => {
    const predicate = Expr.eq(Post.fields.title, 'hello')

    const node = Path.nodeOf(predicate)
    expect(Node.$is('Call')(node)).toBe(true)
    if (!Node.$is('Call')(node)) return
    expect(node.op.id).toBe('eq.equals')
    expect(node.args.map(Node.key)).toEqual([
      Node.key(Path.nodeOf(Expr.field(Post.fields.title))),
      Node.key(Path.nodeOf(Expr.literal('hello'))),
    ])
    expect(Expr.show(predicate)).toBe('Post.title = "hello"')
  })

  it('keeps an input a placeholder, not the value it will be given', () => {
    const slug = Expr.input('slug', Schema.String)
    const predicate = Expr.eq(Post.fields.title, slug)

    const node = Path.nodeOf(predicate)
    expect(Node.$is('Call')(node) && node.args.map(Node.key)[1]).toBe(Node.key(Path.nodeOf(slug)))
    expect(slug.term).toBe('input')
    expect(slug.key).toBe('slug')
    expect(Expr.show(predicate)).toBe('Post.title = $slug')
  })

  it('carries the Entity identity, so two Entities of one name are two fields', () => {
    const Other = Blog.Comment
    const here = Expr.eq(Post.fields.id, 'p1')
    const there = Expr.eq(Other.fields.id, 'p1')

    expect(Node.key(Path.nodeOf(here))).toBe(Node.key(Path.nodeOf(Expr.eq(Post.fields.id, 'p1'))))
    expect(dependenciesOf(here).fields.map(field => field.owner)).toEqual([Post.identity])
    expect(dependenciesOf(there).fields.map(field => field.owner)).toEqual([Other.identity])
  })

  it('converts a field once: an expression of a field given again is the same value', () => {
    const once = Expr.field(Post.fields.title)
    const twice = Expr.eq(once, 'hello')

    const node = Path.nodeOf(twice)
    expect(Node.key(node)).toBe(Node.key(Path.nodeOf(Expr.eq(Post.fields.title, 'hello'))))
    expect(Node.$is('Call')(node) && Node.key(node.args[0]!)).toBe(Node.key(Path.nodeOf(once)))
  })

  it('compares two fields', () => {
    const predicate = Expr.eq(Post.fields.title, Expr.field(Post.fields.id))

    const node = Path.nodeOf(predicate)
    expect(Node.$is('Call')(node) && node.op.id).toBe('eq.equals')
    expect(dependenciesOf(predicate).fields.map(field => field.key)).toEqual(['title', 'id'])
  })
})

describe('Order is a term over a scalar', () => {
  it('takes a field or an expression, in either direction', () => {
    expect(shapeOf(Order.asc(Post.fields.id))).toEqual({
      _tag: 'Term',
      direction: 'asc',
      expr: Node.key(Path.nodeOf(Expr.field(Post.fields.id))),
      nulls: 'last',
      // An id orders by code point unless its field says otherwise.
      collation: Option.some(Collation.binary),
    })
    // Rows without a value: last ascending and first descending, unless said.
    expect(Order.desc(Post.fields.id).nulls).toBe('first')
    expect(Order.asc(Post.fields.id, { nulls: 'first' }).nulls).toBe('first')
    expect(Order.desc(Expr.field(Post.fields.title)).direction).toBe('desc')
  })
})

describe('Order.chosen orders by the field the input names', () => {
  const sort = Expr.input(
    'sort',
    Schema.NullOr(
      Schema.Struct({
        by: Schema.Literals(['title', 'id']),
        direction: Schema.Literals(['asc', 'desc']),
      }),
    ),
  )
  const body = Query.from(Post).pipe(
    Query.orderBy(Order.chosen(sort, { title: Post.fields.title, id: Post.fields.id })),
  )

  it('resolves, per input, to the one term it names, or to none, then the id', () => {
    expect(shapesOf(Query.orderFor(body, { sort: { by: 'title', direction: 'desc' } }))).toEqual(
      shapesOf([Order.desc(Post.fields.title), Order.asc(Post.fields.id)]),
    )
    expect(shapesOf(Query.orderFor(body, { sort: null }))).toEqual(
      shapesOf([Order.asc(Post.fields.id)]),
    )
  })

  it('ends on the id once: an order that reads it already is total', () => {
    expect(shapesOf(Query.orderFor(body, { sort: { by: 'id', direction: 'desc' } }))).toEqual(
      shapesOf([Order.desc(Post.fields.id)]),
    )
  })

  it('ends on the id as it is after one read with its case folded, which ties "a" and "A"', () => {
    const folded = Query.from(Post).pipe(
      Query.orderBy(Order.desc(Post.fields.id, { collation: Collation.asciiFold })),
    )
    expect(shapesOf(Query.orderFor(folded, {}))).toEqual(
      shapesOf([
        Order.desc(Post.fields.id, { collation: Collation.asciiFold }),
        Order.asc(Post.fields.id),
      ]),
    )
  })

  it('refuses an input naming no order it offers, or no direction it knows', () => {
    expect(() => Query.orderFor(body, { sort: { by: 'published', direction: 'asc' } })).toThrow(
      /names no order it offers/,
    )
    expect(() => Query.orderFor(body, { sort: { by: 'title', direction: 'up' } })).toThrow(
      /names no order it offers/,
    )
    // A name an object has from its prototype is not an order it offers.
    expect(() => Query.orderFor(body, { sort: { by: 'constructor', direction: 'asc' } })).toThrow(
      /names no order it offers/,
    )
  })

  it('reads every field it may choose, and the input that chooses', () => {
    const read = Query.dependencies(body)
    expect(read.order.map(field => field.key)).toEqual(['title', 'id'])
    expect(read.inputs).toEqual(['sort'])
  })

  it('is shown as the input among its choices', () => {
    expect(Query.show(body)).toBe(
      'FROM Post\nORDER BY $sort among (title: Post.title, id: Post.id)',
    )
  })

  it('refuses a choice from another Entity than the query reads', () => {
    expect(() =>
      Query.from(Post).pipe(
        // @ts-expect-error the type refuses it too: a choice is an ordering term's field
        Query.orderBy(Order.chosen(sort, { title: Blog.Author.fields.name, id: Post.fields.id })),
      ),
    ).toThrow(/reads Author\.name, but the query is from Post/)
  })

  it('refuses a choice that is neither a field nor a call', () => {
    expect(() =>
      Order.chosen(
        Expr.input(
          'sort',
          Schema.NullOr(
            Schema.Struct({
              by: Schema.Literals(['x']),
              direction: Schema.Literals(['asc', 'desc']),
            }),
          ),
        ),
        {
          x: Expr.literal(1),
        },
      ),
    ).toThrow(/"x" is neither a field nor a call/)
  })
})

describe('dependenciesOf says what an expression reads', () => {
  it('names the fields, the inputs, and the operations', () => {
    const predicate = Expr.eq(Post.fields.title, Expr.input('title', Schema.String))

    expect(dependenciesOf(predicate)).toEqual({
      fields: [{ entity: 'Post', key: 'title', owner: Post.identity }],
      inputs: ['title'],
      next: [],
      operations: ['eq'],
      operators: [],
      reaches: [],
    })
  })

  it('counts a field once however often it is read', () => {
    const left = Expr.eq(Post.fields.id, 'p1')
    const right = Expr.eq(Post.fields.id, Expr.input('id', Schema.String))

    expect(dependenciesOf(left, right).fields).toEqual([
      { entity: 'Post', key: 'id', owner: Post.identity },
    ])
  })

  it('reads an ordering term as well as a predicate', () => {
    const found = dependenciesOf(
      Expr.eq(Post.fields.published, true),
      Order.desc(Post.fields.title),
      Order.asc(Post.fields.id),
    )

    expect(found.fields).toEqual([
      { entity: 'Post', key: 'published', owner: Post.identity },
      { entity: 'Post', key: 'title', owner: Post.identity },
      { entity: 'Post', key: 'id', owner: Post.identity },
    ])
    expect(found.inputs).toEqual([])
  })

  it('finds nothing in a comparison of two constants', () => {
    expect(dependenciesOf(Expr.eq(Expr.literal(1), 1))).toEqual({
      fields: [],
      inputs: [],
      next: [],
      operations: ['eq'],
      operators: [],
      reaches: [],
    })
  })

  it('is the bySlug body of the CMS, which is what this kernel was sized to', () => {
    // packages/cms-drizzle/src/index.ts — `where: input => eq(column, input.slug)`
    // with `orderBy: [{ key: id, direction: 'asc' }]`.
    const where: Predicate = Expr.eq(Post.fields.title, Expr.input('slug', Schema.String))
    const order = [Order.asc(Post.fields.id)]

    expect(dependenciesOf(where, ...order)).toEqual({
      fields: [
        { entity: 'Post', key: 'title', owner: Post.identity },
        { entity: 'Post', key: 'id', owner: Post.identity },
      ],
      inputs: ['slug'],
      next: [],
      operations: ['eq'],
      operators: [],
      reaches: [],
    })
  })
})

describe('Query composes which rows, as data', () => {
  const published = Expr.eq(Post.fields.published, true)
  const byTitle = Expr.eq(Post.fields.title, Expr.input('title', Schema.String))

  it('starts as every row of an Entity, with nothing said about them', () => {
    const all = Query.from(Post)

    expect(all.entity).toBe(Post)
    expect(all.where).toEqual([])
    expect(all.orderBy).toEqual([])
  })

  it('conjoins two wheres: the second narrows, it does not replace', () => {
    const both = Query.from(Post).pipe(Query.where(published), Query.where(byTitle))

    expect(both.where).toEqual([published, byTitle])
  })

  it('appends two orderings, so the earlier term stays the more significant', () => {
    const ordered = Query.from(Post).pipe(
      Query.orderBy(Order.desc(Post.fields.title)),
      Query.orderBy(Order.asc(Post.fields.id)),
    )

    expect(shapesOf(ordered.orderBy)).toEqual(
      shapesOf([Order.desc(Post.fields.title), Order.asc(Post.fields.id)]),
    )
  })

  it('takes several predicates or terms at once, the same as several calls', () => {
    const together = Query.from(Post).pipe(Query.where(published, byTitle))
    const apart = Query.from(Post).pipe(Query.where(published), Query.where(byTitle))

    expect(together.where).toEqual(apart.where)
  })

  it('leaves the query it was given alone: each step is a new value', () => {
    const all = Query.from(Post)
    const narrowed = all.pipe(Query.where(published))

    expect(all.where).toEqual([])
    expect(narrowed).not.toBe(all)
  })

  it('is frozen, so a step cannot be undone by writing to one', () => {
    const all = Query.from(Post)

    expect(Object.isFrozen(all)).toBe(true)
    expect(Object.isFrozen(all.where)).toBe(true)
  })

  it('returns the same query when a step says nothing', () => {
    const all = Query.from(Post)

    expect(all.pipe(Query.where())).toBe(all)
    expect(all.pipe(Query.orderBy())).toBe(all)
  })

  it('reuses a fragment across queries over the same Entity', () => {
    const onlyPublished = Query.where(published)
    const newest = Query.orderBy(Order.desc(Post.fields.title))

    const list = Query.from(Post).pipe(onlyPublished, newest)
    const one = Query.from(Post).pipe(onlyPublished, Query.where(byTitle))

    expect(list.where).toEqual([published])
    expect(one.where).toEqual([published, byTitle])
  })

  it('says what the whole query reads, and which fields decide membership and which order', () => {
    const q = Query.from(Post).pipe(Query.where(byTitle), Query.orderBy(Order.asc(Post.fields.id)))
    const title = { entity: 'Post', key: 'title', owner: Post.identity }
    const id = { entity: 'Post', key: 'id', owner: Post.identity }

    expect(Query.dependencies(q)).toEqual({
      fields: [title, id],
      inputs: ['title'],
      next: [],
      operations: ['eq'],
      operators: [],
      reaches: [],
      predicate: [title],
      order: [id],
    })
  })

  it('names a field that both filters and orders in both roles, and once in fields', () => {
    const q = Query.from(Post).pipe(
      Query.where(byTitle),
      Query.orderBy(Order.desc(Post.fields.title), Order.asc(Post.fields.id)),
    )
    const keys = (fields: ReadonlyArray<{ readonly key: string }>) => fields.map(f => f.key)
    const found = Query.dependencies(q)

    expect(keys(found.fields)).toEqual(['title', 'id'])
    expect(keys(found.predicate)).toEqual(['title'])
    expect(keys(found.order)).toEqual(['title', 'id'])
  })
})

describe('The operations the CMS worklist needs', () => {
  it('asks whether a value is absent, either way round, as one node', () => {
    const absent = Expr.isNull(Post.fields.title)
    const present = Expr.isNotNull(Post.fields.title)
    const title = Path.nodeOf(Expr.field(Post.fields.title))
    const node = Path.nodeOf(absent)
    expect(Node.$is('Call')(node) && node.op.id).toBe('null.isNull')
    expect(Node.$is('Call')(node) && node.args.map(Node.key)).toEqual([Node.key(title)])
    // Present is the absent question negated, as one built node.
    expect(Node.key(Path.nodeOf(present))).toBe(
      Node.key(Node.Call({ op: Bool.notOp, args: [node] })),
    )
  })

  it('takes a predicate where a boolean is wanted, which is the branchless form', () => {
    // `archived ? isNotNull(x) : isNull(x)` asked as one static question:
    // "is-archived equals what you asked for".
    const archived = Expr.input('archived', Schema.Boolean)
    const predicate = Expr.eq(Expr.isNotNull(Post.fields.title), archived)

    const node = Path.nodeOf(predicate)
    expect(Node.$is('Call')(node)).toBe(true)
    if (!Node.$is('Call')(node)) return
    expect(node.op.id).toBe('eq.equals')
    expect(Node.key(node.args[0]!)).toBe(Node.key(Path.nodeOf(Expr.isNotNull(Post.fields.title))))
    expect(Node.key(node.args[1]!)).toBe(Node.key(Path.nodeOf(archived)))
  })

  it('asks whether text contains text, folded to one case on both sides', () => {
    const q = Expr.input('q', Schema.String)
    const predicate = Expr.contains(Post.fields.title, q)
    const node = Path.nodeOf(predicate)
    expect(Node.$is('Call')(node) && node.op.id).toBe('str.contains')
    const lower = (arg: Node.Node) => Node.Call({ op: Str.lowerAsciiOp, args: [arg] })
    expect(Node.key(node)).toBe(
      Node.key(
        Node.Call({
          op: Str.containsOp,
          args: [lower(Path.nodeOf(Expr.field(Post.fields.title))), lower(Path.nodeOf(q))],
        }),
      ),
    )
  })

  it('asks whether a predicate is absent, which is whether it is unknown', () => {
    // A predicate is a boolean value like any other, so it has an absence.
    const unknown = Expr.isNull(Expr.eq(Post.fields.title, 'x'))
    const node = Path.nodeOf(unknown)
    expect(Node.$is('Call')(node) && node.op.id).toBe('null.isNull')
    expect(Expr.show(unknown)).toBe('(Post.title = "x") is null')
  })

  it('refuses a predicate as the text to search', () => {
    expect(() =>
      // @ts-expect-error a predicate is an answer, and holds no text
      Expr.contains(Expr.eq(Post.fields.title, 'x'), 'y'),
    ).toThrow()
  })

  it('refuses a search a row decides, which SQL would have to escape as a pattern', () => {
    expect(() =>
      // @ts-expect-error a field as the search
      Expr.contains(Post.fields.title, Post.fields.title),
    ).toThrow('Expr.contains: the search is Post.title; search for a value or an input')
  })

  it('reads the fields and inputs of a nested predicate', () => {
    const worklist = [
      Expr.eq(Post.fields.title, Expr.input('type', Schema.String)),
      Expr.eq(Expr.isNotNull(Post.fields.published), Expr.input('archived', Schema.Boolean)),
      Expr.contains(Post.fields.title, Expr.input('search', Schema.String)),
    ]

    expect(dependenciesOf(...worklist)).toEqual({
      fields: [
        { entity: 'Post', key: 'title', owner: Post.identity },
        { entity: 'Post', key: 'published', owner: Post.identity },
      ],
      inputs: ['type', 'archived', 'search'],
      next: [],
      operations: ['eq', 'isNotNull', 'contains'],
      operators: [],
      reaches: [],
    })
  })

  it('checks a nested predicate against the Entity the query is from', () => {
    expect(() =>
      // @ts-expect-error the type refuses it too; the run-time check is for what the type cannot see
      Query.from(Post).pipe(Query.where(Expr.eq(Expr.isNotNull(Blog.Comment.fields.body), true))),
    ).toThrow('reads Comment.body, but the query is from Post')
  })

  it("refuses a field of another Entity that shares the query's Entity's name, saying so", () => {
    // The type names Entities by name, so only this run-time check sees it (#479).
    const Namesake = Entity.define(
      'Post',
      Schema.Struct({ id: Schema.String, secret: Schema.String }),
    )
    expect(() => Query.from(Post).pipe(Query.where(Expr.eq(Namesake.fields.secret, 'x')))).toThrow(
      'reads Post.secret, but the query is from Post: the field belongs to another Entity defined with that name',
    )
    expect(() =>
      // @ts-expect-error another name is refused by the type as well
      Query.from(Post).pipe(Query.where(Expr.eq(Blog.Comment.fields.body, 'x'))),
    ).toThrow(/is from Post$/)
  })
})

describe('An interpreter can tell what it cannot run', () => {
  const everything: ReadonlyArray<Operation> = ['eq', 'isNull', 'isNotNull', 'contains']

  it('says nothing is missing when the interpreter runs it all', () => {
    const q = Query.from(Post).pipe(
      Query.where(Expr.eq(Post.fields.published, true), Expr.contains(Post.fields.title, 'a')),
    )

    expect(Query.unsupported(q, everything)).toEqual([])
  })

  it('names the operations the interpreter does not run', () => {
    const q = Query.from(Post).pipe(
      Query.where(Expr.eq(Post.fields.published, true), Expr.contains(Post.fields.title, 'a')),
    )

    expect(Query.unsupported(q, ['eq'])).toEqual(['contains'])
    expect(Query.unsupported(q, [])).toEqual(['eq', 'contains'])
  })

  it('sees an operation nested inside a comparison', () => {
    // `eq(isNotNull(x), flag)` needs both, and the outer one does not hide the inner.
    const q = Query.from(Post).pipe(Query.where(Expr.eq(Expr.isNotNull(Post.fields.title), true)))

    expect(Query.unsupported(q, ['eq'])).toEqual(['isNotNull'])
  })

  it('tells isNull and isNotNull apart, since an interpreter may have one', () => {
    const nulls = Query.from(Post).pipe(Query.where(Expr.isNull(Post.fields.title)))

    expect(Query.unsupported(nulls, ['isNotNull'])).toEqual(['isNull'])
    expect(Query.unsupported(nulls, ['isNull'])).toEqual([])
  })

  it('asks nothing of an interpreter for a query with no predicates', () => {
    expect(Query.unsupported(Query.from(Post), [])).toEqual([])
  })
})

describe('show renders a query for a person to read', () => {
  it('names a field by its Entity, and an input as a placeholder', () => {
    expect(Expr.show(Expr.eq(Post.fields.title, Expr.input('q', Schema.String)))).toBe(
      'Post.title = $q',
    )
  })

  it('renders a literal as the value it is, including null', () => {
    expect(Expr.show(Expr.eq(Post.fields.published, true))).toBe('Post.published = true')
    expect(Expr.show(Expr.eq(Post.fields.title, 'a b'))).toBe('Post.title = "a b"')
    expect(Expr.show(Expr.eq(Post.fields.title, null as never))).toBe('Post.title = null')
  })

  it('says which way a null test runs, since one node covers both', () => {
    expect(Expr.show(Expr.isNull(Post.fields.title))).toBe('Post.title is null')
    expect(Expr.show(Expr.isNotNull(Post.fields.title))).toBe('Post.title is not null')
  })

  it('names contains rather than borrowing a dialect that would mean something else', () => {
    // `like` would be a lie: this is case-insensitive with no wildcards, which
    // no backend's `like` is by default.
    expect(Expr.show(Expr.contains(Post.fields.title, 'ab'))).toBe('contains(Post.title, "ab")')
  })

  it('parenthesises a predicate standing where a value is wanted', () => {
    // Without them `Post.title is not null = $flag` reads as three operands and
    // is two.
    const nested = Expr.eq(Expr.isNotNull(Post.fields.title), Expr.input('flag', Schema.Boolean))

    expect(Expr.show(nested)).toBe('(Post.title is not null) = $flag')
  })

  it('renders a whole query clause by clause', () => {
    const q = Query.from(Post).pipe(
      Query.where(Expr.eq(Post.fields.published, true)),
      Query.where(Expr.contains(Post.fields.title, Expr.input('q', Schema.String))),
      Query.orderBy(Order.desc(Post.fields.title), Order.asc(Post.fields.id)),
    )

    expect(Query.show(q)).toBe(
      [
        'FROM Post',
        'WHERE Post.published = true',
        '  AND contains(Post.title, $q)',
        'ORDER BY Post.title DESC, Post.id ASC',
      ].join('\n'),
    )
  })

  it('omits the clauses the query does not have, rather than printing empty ones', () => {
    expect(Query.show(Query.from(Post))).toBe('FROM Post')
    expect(Query.show(Query.from(Post).pipe(Query.orderBy(Order.asc(Post.fields.id))))).toBe(
      'FROM Post\nORDER BY Post.id ASC',
    )
  })
})

describe('and, or and not', () => {
  const titled = Expr.eq(Post.fields.title, 'hello')
  const live = Expr.eq(Post.fields.published, true)
  const draft = Expr.isNull(Post.fields.published)

  it('flattens a connective of the same kind into its parent, and nothing else', () => {
    const key = (built: Predicate) => Node.key(Path.nodeOf(built))
    const flat = Expr.and(titled, live, draft)
    expect(key(Expr.and(Expr.and(titled, live), draft))).toBe(key(flat))
    expect(key(Expr.and(titled, Expr.and(live, draft)))).toBe(key(flat))
    const either = Expr.or(titled, live, draft)
    expect(key(Expr.or(titled, Expr.or(live, draft)))).toBe(key(either))
    // The flat form is a left-to-right chain of the connective's operation.
    expect(key(flat)).toBe(
      Node.key(
        Node.Call({
          op: Bool.andOp,
          args: [
            Node.Call({ op: Bool.andOp, args: [Path.nodeOf(titled), Path.nodeOf(live)] }),
            Path.nodeOf(draft),
          ],
        }),
      ),
    )
    // An or under an and is a grouping, so it stays.
    const grouped = Expr.and(Expr.or(titled, live), draft)
    expect(key(grouped)).not.toBe(key(flat))
    expect(key(grouped)).toBe(
      Node.key(
        Node.Call({
          op: Bool.andOp,
          args: [
            Node.Call({ op: Bool.orOp, args: [Path.nodeOf(titled), Path.nodeOf(live)] }),
            Path.nodeOf(draft),
          ],
        }),
      ),
    )
  })

  it('is one operand when given one, adding no node', () => {
    expect(Expr.or(titled)).toBe(titled)
    expect(Expr.and(live)).toBe(live)
  })

  it('refuses no operands, and an operand that is not a predicate', () => {
    const none: ReadonlyArray<Predicate> = []
    // @ts-expect-error a list that may be empty
    expect(() => Expr.or(...none)).toThrow('Expr.or: no operands, which would match no row')
    // @ts-expect-error a list that may be empty
    expect(() => Expr.and(...none)).toThrow('Expr.and: no operands, which would match every row')
    // @ts-expect-error a text field is a value
    expect(() => Expr.and(titled, Expr.field(Post.fields.title))).toThrow(
      'every operand is a predicate',
    )
    // @ts-expect-error a text field is a value
    expect(() => Expr.not(Expr.field(Post.fields.title))).toThrow('the operand is a predicate')
    // A boolean field is a predicate itself.
    expect(() => Expr.and(titled, Expr.field(Post.fields.published))).not.toThrow()
    expect(() => Expr.not(Expr.field(Post.fields.published))).not.toThrow()
  })

  it('refuses a flattened list longer than a query may hold, before building it twice over', () => {
    let wide: Predicate = Expr.or(titled, live)
    expect(() => {
      // Twelve doublings is 8,192 operands: past the cap, and cheap to build without it.
      for (let depth = 0; depth < 12; depth++) wide = Expr.or(wide, wide)
    }).toThrow('more than 1000 operands')
  })

  it('reads every field under it, and names the operations it uses', () => {
    expect(dependenciesOf(Expr.or(titled, Expr.not(Expr.and(live, draft))))).toEqual({
      fields: [
        { entity: 'Post', key: 'title', owner: Post.identity },
        { entity: 'Post', key: 'published', owner: Post.identity },
      ],
      inputs: [],
      next: [],
      operations: ['or', 'eq', 'not', 'and', 'isNull'],
      operators: [],
      reaches: [],
    })
  })

  it('is checked against the Entity the query is from, however deep', () => {
    expect(() =>
      Query.from(Post).pipe(
        // @ts-expect-error the type refuses it too, however deep
        Query.where(Expr.or(titled, Expr.not(Expr.eq(Blog.Comment.fields.body, 'x')))),
      ),
    ).toThrow('reads Comment.body, but the query is from Post')
  })

  it('is shown parenthesised among several wheres, so the clauses read as they conjoin', () => {
    const query = Query.from(Post).pipe(Query.where(Expr.or(titled, live), draft))
    expect(Query.show(query)).toBe(
      [
        'FROM Post',
        'WHERE (Post.title = "hello" or Post.published = true)',
        '  AND Post.published is null',
      ].join('\n'),
    )
    expect(Query.show(Query.from(Post).pipe(Query.where(Expr.or(titled, live))))).toBe(
      'FROM Post\nWHERE Post.title = "hello" or Post.published = true',
    )
  })

  it('is shown grouped as written', () => {
    expect(Expr.show(Expr.and(Expr.or(titled, live), Expr.not(draft)))).toBe(
      '(Post.title = "hello" or Post.published = true) and not (Post.published is null)',
    )
  })

  it('builds an optional filter as an or over whether its input is given', () => {
    const chosen = Expr.input('title', Schema.NullOr(Schema.String))
    const filter = Expr.whenGiven(chosen, title => Expr.eq(Post.fields.title, title))
    expect(Expr.show(filter)).toBe('$title is null or Post.title = $title')
  })
})

describe('comparisons', () => {
  const Ranked = Entity.define(
    'Ranked',
    Schema.Struct({ id: Schema.String, rank: Schema.Number, name: Schema.String }),
  ).pipe(Entity.annotateMembers({ name: Collation.of(Collation.binary) }))

  it('orders numbers with no collation, and text under the field’s', () => {
    const call = (predicate: Predicate) => {
      const node = Path.nodeOf(predicate)
      if (!Node.$is('Call')(node)) throw new Error('not a call')
      return node
    }
    const number = call(Expr.lt(Ranked.fields.rank, 3))
    expect(number.op.id).toBe('ord.lt')
    const binary = call(Expr.gte(Ranked.fields.name, 'm'))
    expect(binary.op.id).toBe('str.gte')
    // Binary text compares as it is stored; asciiFold folds both sides first.
    expect(binary.args.map(Node.key)).toEqual([
      Node.key(Path.nodeOf(Expr.field(Ranked.fields.name))),
      Node.key(Path.nodeOf(Expr.literal('m'))),
    ])
    const folded = call(Expr.gte(Post.fields.title, 'm', { collation: Collation.asciiFold }))
    expect(folded.op.id).toBe('str.gte')
    expect(folded.args.map(Node.key)).toEqual(
      [Path.nodeOf(Expr.field(Post.fields.title)), Path.nodeOf(Expr.literal('m'))].map(each =>
        Node.key(Node.Call({ op: Str.lowerAsciiOp, args: [each] })),
      ),
    )
  })

  it('refuses text no interpreter would order alike: no collation, a locale, or no field', () => {
    expect(() => Expr.lt(Post.fields.title, 'm')).toThrow(
      'Post.title is text with no declared collation',
    )
    expect(() => Expr.lt(Post.fields.title, 'm', { collation: Collation.locale('en') })).toThrow(
      'compares by the backend\'s "en" collation',
    )
    expect(() =>
      Expr.lt(Expr.input('a', Schema.String), 'm', { collation: Collation.binary }),
    ).toThrow('text compared with no field')
    // Numbers need neither a field nor a collation.
    expect(() => Expr.lt(Expr.input('n', Schema.Number), 3)).not.toThrow()
  })

  it('refuses what does not order as stored, and a number against text', () => {
    // @ts-expect-error a boolean does not order
    expect(() => Expr.lt(Expr.input('flag', Schema.Boolean), true)).toThrow(
      'only numbers with numbers, or text with text',
    )
    expect(() =>
      // @ts-expect-error the sides are of two kinds
      Expr.lt(Ranked.fields.rank, Expr.input('name', Schema.String)),
    ).toThrow('only numbers with numbers, or text with text')
  })

  it('reads both sides, and is named as one operation', () => {
    expect(dependenciesOf(Expr.gt(Ranked.fields.rank, Expr.input('n', Schema.Number)))).toEqual({
      fields: [{ entity: 'Ranked', key: 'rank', owner: Ranked.identity }],
      inputs: ['n'],
      next: [],
      operations: ['compare'],
      operators: [],
      reaches: [],
    })
  })

  it('is shown with its symbol', () => {
    expect(Expr.show(Expr.lte(Ranked.fields.rank, 3))).toBe('Ranked.rank <= 3')
  })
})
