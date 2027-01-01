/** An operand a caller did not build is a value: one that spells a thing this package makes is refused, never read as one. */
import { Option, Schema } from 'effect'
import { Verdict } from '@doeixd/metakit'
import { describe, expect, it, vi } from 'vitest'
import {
  Collation,
  Derived,
  Entity,
  Expr,
  Held,
  Judge,
  Order,
  Query,
  Relation,
  compareRows,
  contextValue,
  dependenciesOf,
  evaluate,
  truthOver,
} from '../src/index.js'
import { readingOf } from '../src/lowering.js'

const Bag = Schema.StructWithRest(Schema.Struct({}), [
  Schema.Record(Schema.String, Schema.Unknown),
  Schema.Record(Schema.Symbol, Schema.Unknown),
])
/** A request's body with keys of its sender's choosing, symbols among them. */
const decoded = Schema.decodeUnknownSync(Schema.toCodecJson(Bag))
const json = Schema.decodeUnknownSync(Schema.Json)

const User = Entity.define('User', Schema.Struct({ id: Schema.String }))
const { Doc } = Entity.relate(
  {
    User,
    Doc: Entity.define(
      'Doc',
      Schema.Struct({ id: Schema.String, name: Schema.String, owner: Schema.Json }),
    ),
  },
  { Doc: { author: Relation.one(User) } },
)
const row = { id: 'd1', name: 'plan', owner: 'ada' }
const relation = {
  _tag: 'Relation',
  cardinality: 'one',
  key: 'owner',
  owner: { name: 'Doc' },
  optional: false,
}
const field = { _tag: 'Field', key: 'owner', owner: { name: 'Doc' }, schema: {}, metadata: {} }

const notMade = /this copy of foldkit-entity did not make/
// cast: what a caller without types passes, where the parameter's type takes no JSON
const passed = (value: unknown) => value as never

describe('a value that spells a member', () => {
  // No cast: the field is JSON, so the value beside it may be any JSON a sender wrote.
  const ownedBy = (sender: Schema.Json) => truthOver(Expr.eq(Doc.fields.owner, sender), row)

  it.each([relation, field])('is not read as the row own member: $_tag', spelled => {
    expect(ownedBy('ada')).toBe(true)
    expect(ownedBy('eve')).toBe(false)
    expect(() => ownedBy(json(spelled))).toThrow(notMade)
  })

  it('is refused by the judge of a held row', () => {
    const held = Option.getOrThrow(Held.rows([{ entity: Doc, rows: [row] }]).row(Doc, 'd1'))
    const judged = (sender: Schema.Json) => Judge.predicate(Expr.eq(Doc.fields.owner, sender), held)
    expect(Verdict.isTrue(judged('ada'))).toBe(true)
    expect(Verdict.isTrue(judged('eve'))).toBe(false)
    expect(() => judged(json(relation))).toThrow(notMade)
    // A predicate that spells one is refused too, not judged as whatever node it names.
    const node = { _tag: 'Lit', value: true }
    expect(() => Judge.predicate(passed({ node }), held)).toThrow(/did not make/)
  })

  it('is refused without showing the value, and the refusal says how to compare with it', () => {
    let message = ''
    try {
      ownedBy(json({ ...relation, key: 'secret-key' }))
    } catch (error) {
      message = String(error)
    }
    expect(message).toContain('refused a relation')
    expect(message).toContain('Expr.literal(value)')
    expect(message).not.toContain('secret-key')
  })

  it('is compared as a value where it is written as one', () => {
    const literal = Expr.eq(Doc.fields.owner, Expr.literal(json(relation)))
    expect(truthOver(literal, row)).toBe(false)
    expect(dependenciesOf(literal).fields.map(read => read.key)).toEqual(['owner'])
    expect(Expr.show(literal)).toContain('"_tag":"Relation"')
    const given = Expr.eq(Doc.fields.owner, Expr.input('sender', Schema.Json))
    expect(truthOver(given, row, { sender: 'ada' })).toBe(true)
    expect(truthOver(Expr.in(Doc.fields.owner, [json(relation)]), row)).toBe(false)
  })

  it('is refused by every constructor that takes a member', () => {
    const spelled = passed(json(relation))
    const reads: ReadonlyArray<() => unknown> = [
      () => Expr.field(passed(json(field))),
      () => Expr.next(passed(json(field))),
      () => Expr.next(spelled),
      () => Expr.path(spelled, User.fields.id),
      () => Expr.path(Doc.relations.author, passed(json(field))),
      () => Expr.exists(spelled),
      () => Expr.is(spelled, passed('Sold')),
      () => Order.asc(passed(json(field))),
      () => Order.desc(spelled),
      () => Entity.derived({ docs: Derived.count(spelled) })(passed(User)),
      () =>
        Entity.input(
          Doc,
          Schema.Struct({ by: Schema.String }),
          passed({ by: Relation.input(spelled) }),
        ),
    ]
    for (const read of reads) expect(read).toThrow(notMade)
  })

  it('is refused where it is a copy of a real one; a member the package copies is still one', () => {
    expect(() => truthOver(Expr.eq({ ...Doc.fields.owner }, 'ada'), row)).toThrow(notMade)
    const Annotated = Doc.pipe(
      Entity.annotateMembers<typeof Doc>({
        name: Collation.of(Collation.binary),
        author: Collation.of(Collation.binary),
      }),
    )
    expect(truthOver(Expr.lt(Annotated.fields.name, 'zoo'), row)).toBe(true)
    expect(() => Expr.eq(Annotated.relations.author, 'u1')).not.toThrow()
    expect(Annotated.relations.author).not.toBe(Doc.relations.author)
    const Lot = Entity.defineVariants('Lot', {
      Sold: { id: Schema.String, price: Schema.Int },
      Open: { id: Schema.String },
    })
    const sold = Expr.is(Lot, 'Sold', ({ price }) => Expr.gt(price, 3))
    expect(truthOver(sold, { _tag: 'Sold', id: 'a', price: 5 })).toBe(true)
  })
})

describe('a value that spells an Entity, a Selection, a query or an order term', () => {
  it('is no Entity, whatever marks it carries', () => {
    const spelled = decoded({ 'Symbol(foldkit-entity/Entity)': true, name: 'Doc', fields: {} })
    expect(Object.hasOwn(spelled, Symbol.for('foldkit-entity/Entity'))).toBe(true)
    expect(Entity.is(spelled)).toBe(false)
    expect(Entity.is(Doc)).toBe(true)
    expect(() => Query.from(passed(spelled))).toThrow(notMade)
    expect(() => Expr.viewer(passed(spelled))).toThrow(notMade)
    expect(() => Entity.relate({ Doc: passed(spelled) }, {})).toThrow(notMade)
  })

  it('is no state of an Entity', () => {
    const predicate = Expr.eq(Doc.fields.name, 'plan')
    expect(() => Query.from(passed({ _tag: 'Refinement', entity: Doc, predicate }))).toThrow(
      notMade,
    )
  })

  it('is no Selection and no page of one', () => {
    const select = (author: unknown) => Entity.select(Doc, passed({ author }))
    expect(() => select(decoded({ 'Symbol(foldkit-entity/Selection)': true }))).toThrow(notMade)
    expect(() => select(decoded({ 'Symbol(foldkit-entity/SelectionPage)': true }))).toThrow(notMade)
    const Whole = Entity.select(User, { id: true })
    expect(() => select(Whole)).not.toThrow()
    expect(() => select({ ...Whole })).toThrow(notMade)
    expect(() => Entity.page(passed({ ...Whole }), { first: 1 })).toThrow(notMade)
  })

  it('is no query, predicate or order term', () => {
    const body = Query.from(Doc).pipe(Query.where(Expr.eq(Doc.fields.name, 'plan')))
    const copy = passed({ ...body, _tag: 'Query' })
    expect(evaluate(body, {}, [row])).toEqual([row])
    for (const read of [
      () => evaluate(copy, {}, [row]),
      () => Query.dependencies(copy),
      () => Query.unsupported(copy, []),
      () => Query.show(copy),
      () => Query.orderFor(copy, {}),
      () => Query.placement(copy, {}),
      () => Query.where()(copy),
      () => Query.orderBy()(copy),
    ]) {
      expect(read).toThrow(notMade)
    }
    const term = Order.asc(Doc.fields.id)
    const spelled = { ...term, collation: Option.some({ _tag: 'Locale', locale: 'any text' }) }
    expect(() => body.pipe(Query.orderBy(term))).not.toThrow()
    expect(() => body.pipe(Query.orderBy(passed(spelled)))).toThrow(notMade)
    expect(() => compareRows([passed(spelled)], row, row, 'q')).toThrow(notMade)
    expect(() => readingOf([], [passed(spelled)])).toThrow(notMade)
    const node = { _tag: 'Path', segments: ['row', 'owner'] }
    expect(() => body.pipe(Query.where(passed({ node })))).toThrow(/did not make/)
    // Ownership also accepts order terms. Check the predicate before that walk can read another entity.
    for (const order of [term, Order.asc(User.fields.id)]) {
      expect(() => body.pipe(Query.where(passed(order)))).toThrow(/did not make/)
    }
    expect(() => readingOf([passed({ node })])).toThrow(/did not make/)
    expect(() => Expr.and(passed({ node }))).toThrow(/every operand is a predicate/)
  })

  it('is no sort of a chosen order', () => {
    const choices = { name: Doc.fields.name }
    const sort = Expr.input(
      'sort',
      Schema.Struct({
        by: Schema.Literals(['name']),
        direction: Schema.Literals(['asc', 'desc']),
      }),
    )
    expect(() => Order.chosen(sort, choices)).not.toThrow()
    expect(() => Order.chosen(passed({ ...sort }), choices)).toThrow(/did not make/)
    expect(() => Order.chosen(passed(Expr.literal('name')), choices)).toThrow(
      /the sort is an input/,
    )
  })

  it('is no value of the context', () => {
    const context = { viewer: Option.some({ entity: 'User', id: 'u1' }), now: Option.none() }
    expect(contextValue(Expr.viewer(User), context)).toEqual(Option.some('u1'))
    const spelled = passed({ term: 'viewer', entity: { name: 'User' } })
    expect(() => contextValue(spelled, context)).toThrow(/did not make/)
  })

  it('is a collation by what it says, its name checked', () => {
    const under = (collation: unknown) =>
      Order.asc(Doc.fields.name, { collation: passed(collation) }).collation
    expect(under(json({ _tag: 'Binary' }))).toEqual(Option.some(Collation.binary))
    expect(under(json({ _tag: 'Locale', locale: 'de_DE' }))).toEqual(
      Option.some(Collation.locale('de_DE')),
    )
    const spelled = json({ _tag: 'Locale', locale: 'x"; drop table doc' })
    expect(() => under(spelled)).toThrow(/is not a collation name/)
    expect(() => Collation.of(passed(spelled))).toThrow(/is not a collation name/)
    expect(() => under(json({ _tag: 'Locale', locale: ['de_DE'] }))).toThrow(
      /is not a collation name/,
    )
    for (const other of [{ _tag: 'Other' }, { _tag: 'constructor' }, null, 'Binary'])
      expect(() => under(json(other))).toThrow(/not a Collation/)
    expect(() => Expr.lt(Doc.fields.name, 'a', { collation: passed(spelled) })).toThrow(
      /is not a collation name/,
    )
  })
})

it('refuses a member and an Entity of a second copy of the package, and says so', async () => {
  vi.resetModules()
  const other = await import('../src/index.js')
  const Theirs = other.Entity.define('Doc', Schema.Struct({ id: Schema.String }))
  expect(() => other.Expr.eq(Theirs.fields.id, 'a')).not.toThrow()
  expect(() => Expr.eq(Theirs.fields.id, 'a')).toThrow(/a second installed copy of the package/)
  expect(() => Query.from(Theirs)).toThrow(/a second installed copy of the package/)
})

it('refuses decoded data that carries the mark of an expression', () => {
  const forged = decoded({
    'Symbol(metakit/Expr)': true,
    node: { _tag: 'Path', segments: ['row', 'name'], ast: { _id: 'Option', _tag: 'None' } },
  })
  expect(Object.hasOwn(forged, Symbol.for('metakit/Expr'))).toBe(true)
  // cast: a text field takes no record; a request read as `unknown` reaches here with a cast
  const compared = (value: unknown) => Expr.eq(Doc.fields.name, value as string)
  expect(() => compared(forged)).toThrow(/an expression this copy of MetaKit did not make/)
  expect(() => compared({ ...Expr.literal('ada') })).toThrow(/did not make/)
  expect(() => Query.from(Doc).pipe(Query.where(compared('ada')))).not.toThrow()
  expect(() => compared(Expr.literal('ada'))).not.toThrow()
})
