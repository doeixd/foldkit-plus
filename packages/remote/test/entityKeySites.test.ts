/**
 * Every module that scans, splits or builds a store key reads an entity name
 * with a `:` through `storeKey.ts` (#764). Each case names its entity
 * `Org:...`, which a raw `${name}:` prefix cannot find in the store.
 */
import { Option, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Collation, Derived, Entity, Expr, Operators, Order, Relation, Write } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import {
  Mutation,
  Query,
  Remote,
  RowPlace,
  entityKey,
  placeIn,
  rowTag,
  terminal,
  type Connection,
  type NormalizedPatch,
} from '../src/index.js'

const Id = Schema.String
const binary = { collation: Collation.binary }
const Model = Schema.Struct({ remote: Remote.Model, me: Schema.String })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })

const readRows = (rows: ReadonlyArray<NormalizedPatch>) => ({
  _tag: 'ReadReceived' as const,
  requests: rows.map(row => ({
    entity: row.entity,
    id: row.id,
    fields: Object.keys(row.values),
  })),
  result: { settled: [], entities: [...rows] },
  now: 0,
})

it('tags a row by its escaped key, so two entities cannot share a tag', () => {
  expect(rowTag('A:b', 'c')).not.toBe(rowTag('A', 'b:c'))
  expect(rowTag('Post', '1')).toBe('row:Post:1')
})

describe('a row placed in a list over an entity named with a colon', () => {
  const Doc = Entity.define('Org:Doc', Schema.Struct({ id: Id, status: Schema.String }))
  const Data = Remote.make({ model: App.model.remote, entities: [Doc] })

  it('places a row whose id the store does not hold as a field', () => {
    const ById = Query.define('ById', {}, () =>
      Query.from(Doc).pipe(Query.orderBy(Order.asc(Doc.fields.id))),
    )
    const edge = (id: string) => ({
      key: entityKey('Org:Doc', id),
      ref: { entity: 'Org:Doc', id },
    })
    const list: Connection = {
      segments: [{ edges: [edge('a'), edge('c')], start: terminal, end: terminal }],
      stale: false,
      receivedAt: 0,
    }
    const store = Data.reduce(
      { remote: Remote.initial, me: 'ada' },
      readRows([
        { entity: 'Org:Doc', id: 'a', values: { status: 'open' } },
        { entity: 'Org:Doc', id: 'b', values: { status: 'open' } },
        { entity: 'Org:Doc', id: 'c', values: { status: 'open' } },
      ]),
    ).remote.entities
    expect(
      placeIn(store, list, ById.body!, {}, entityKey('Org:Doc', 'b'), Operators.kernel),
    ).toEqual(RowPlace.Before({ segment: 0, edge: entityKey('Org:Doc', 'c') }))
  })
})

describe('a list judged through a related row, entities named with a colon', () => {
  const CategoryFields = Entity.define('Org:Category', Schema.Struct({ id: Id, name: Id }))
  const ProductFields = Entity.define('Org:Product', Schema.Struct({ id: Id, name: Id }))
  const Shop = Entity.relate(
    { Category: CategoryFields, Product: ProductFields },
    { Product: { category: Relation.one(CategoryFields) } },
  )
  const { Category, Product } = Shop
  const InToys = Query.define('InToys', {}, () =>
    Query.from(Product).pipe(
      Query.where(Expr.eq(Expr.path(Product.relations.category, Category.fields.name), 'toys')),
      Query.orderBy(Order.asc(Product.fields.name, binary), Order.asc(Product.fields.id, binary)),
    ),
  )
  const Rename = Mutation.write(
    'Rename',
    Write.update(Entity.input(Category, Schema.Struct({ id: Id, name: Id })), { id: 'id' }),
  )
  const Data = Remote.make({
    model: App.model.remote,
    entities: [Category, Product],
    queries: [InToys],
    mutations: [Rename],
  })
  const toys = Data.query(InToys, {}, { select: Entity.select(Product, { name: true }), first: 10 })
  Data.subscriptions({
    page: Surface.at(App.surface('Shop', { model: () => ({ toys }) }), undefined),
  })
  const c1 = entityKey('Org:Category', 'c1')
  const c2 = entityKey('Org:Category', 'c2')
  const held: Model = [
    readRows([
      { entity: 'Org:Category', id: 'c1', values: { id: 'c1', name: 'toys' } },
      { entity: 'Org:Category', id: 'c2', values: { id: 'c2', name: 'tools' } },
      { entity: 'Org:Product', id: 'p1', values: { id: 'p1', name: 'ball', category: c1 } },
      { entity: 'Org:Product', id: 'p2', values: { id: 'p2', name: 'saw', category: c2 } },
    ]),
    {
      _tag: 'ConnectionMerged' as const,
      connection: toys.ref.identity,
      page: {
        edges: [{ key: entityKey('Org:Product', 'p1'), ref: { entity: 'Org:Product', id: 'p1' } }],
        start: terminal,
        end: terminal,
      },
    },
  ].reduce(Data.reduce, { remote: Remote.initial, me: 'ada' })

  it('takes in a held row the renamed category now admits', () => {
    const started = Data.mutate(held, Rename, { id: 'c2', name: 'toys' })
    const model = Data.reduce(started.model, {
      _tag: 'MutationSucceeded',
      requestId: started.requestId,
      entities: [{ entity: 'Org:Category', id: 'c2', values: { name: 'toys' } }],
      now: 1,
    })
    const read = toys.read(model)
    expect(
      read._tag === 'Ready' || read._tag === 'Refreshing'
        ? read.value.items.map(item => item.name)
        : read._tag,
    ).toEqual(['ball', 'saw'])
  })
})

describe('a Derived.exists over entities named with a colon', () => {
  const UserFields = Entity.define('Org:User', Schema.Struct({ id: Id }))
  const PostFields = Entity.define('Org:Post', Schema.Struct({ id: Id }))
  const LikeFields = Entity.define('Org:Like', Schema.Struct({ id: Id }))
  const Social = Entity.relate(
    { User: UserFields, Post: PostFields, Like: LikeFields },
    { Like: { post: Relation.one(PostFields), user: Relation.one(UserFields) } },
  )
  const Post = Social.Post.pipe(
    Entity.derived({
      liked: Derived.exists(Social.Like.relations.post, { viewer: Social.Like.relations.user }),
    }),
  )
  const Unlike = Mutation.write(
    'Unlike',
    Write.delete(Entity.input(Social.Like, Schema.Struct({ id: Id })), { id: 'id' }),
  )
  const Data = Remote.make({
    model: App.model.remote,
    entities: [Social.User, Post, Social.Like],
    mutations: [Unlike],
    viewer: model => Option.some(Remote.ref(Social.User, model.me)),
  })
  const held = Data.reduce(
    { remote: Remote.initial, me: 'ada' },
    readRows([{ entity: 'Org:Post', id: 'p1', values: { id: 'p1', liked: 'l1' } }]),
  )

  it('loses the like a delete takes back, found by scanning the escaped owner', () => {
    const { model } = Data.mutate(held, Unlike, { id: 'l1' })
    const read = Data.get(Entity.select(Post, { liked: true }), 'p1').read(model)
    expect(read._tag === 'Ready' ? Option.getOrNull(read.value.liked) : read._tag).toBe(null)
  })
})

describe('a delete over entities named with a colon', () => {
  const UserFields = Entity.define('Org:User', Schema.Struct({ id: Id }))
  const PostFields = Entity.define('Org:Post', Schema.Struct({ id: Id }))
  const LikeFields = Entity.define('Org:Like', Schema.Struct({ id: Id }))
  const Social = Entity.relate(
    { User: UserFields, Post: PostFields, Like: LikeFields },
    {
      Post: { author: Relation.one(UserFields, { optional: true, onDelete: 'setNull' }) },
      Like: { post: Relation.one(PostFields, { onDelete: 'cascade' }) },
    },
  )
  const DeleteUser = Mutation.write(
    'DeleteUser',
    Write.delete(Entity.input(Social.User, Schema.Struct({ id: Id })), { id: 'id' }),
  )
  const DeletePost = Mutation.write(
    'DeletePost',
    Write.delete(Entity.input(Social.Post, Schema.Struct({ id: Id })), { id: 'id' }),
  )
  const Data = Remote.make({
    model: App.model.remote,
    entities: [Social.User, Social.Post, Social.Like],
    mutations: [DeleteUser, DeletePost],
  })
  const user = entityKey('Org:User', 'u1')
  const post = entityKey('Org:Post', 'p1')
  const held: Model = Data.reduce(
    { remote: Remote.initial, me: 'ada' },
    readRows([
      { entity: 'Org:User', id: 'u1', values: { id: 'u1' } },
      { entity: 'Org:Post', id: 'p1', values: { id: 'p1', author: user } },
      { entity: 'Org:Like', id: 'l1', values: { id: 'l1', post } },
    ]),
  )

  it('clears the link of each row that points at the deleted one', () => {
    const { model } = Data.mutate(held, DeleteUser, { id: 'u1' })
    expect(Data.storeOf(model)[post]?.values.author).toBe(null)
  })

  it('takes with it the rows that cascade from the deleted one', () => {
    const { model } = Data.mutate(held, DeletePost, { id: 'p1' })
    expect(Data.storeOf(model)[entityKey('Org:Like', 'l1')]?.tombstone).toBe(true)
  })
})
