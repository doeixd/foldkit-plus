import { Option, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity as DomainEntity, Expr, Held, Order, Relation } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { holderOf } from '../src/held.js'
import { entityKeyPrefix } from '../src/storeKey.js'
import {
  Entity,
  Query,
  Remote,
  Selection,
  emptyStore,
  entityKey,
  matching,
  refParts,
  writeEntity,
} from '../src/index.js'

describe.each(['Org:Doc', 'Org%Doc', 'Org%3A:Doc'])('store keys for %s', name => {
  const Doc = DomainEntity.define(name, Schema.Struct({ id: Schema.String, title: Schema.String }))
  const ByTitle = Query.define('ByTitle', { title: Schema.String }, ({ input }) =>
    Query.from(Doc).pipe(
      Query.where(Expr.eq(Doc.fields.title, input.title)),
      Query.orderBy(Order.asc(Doc.fields.id)),
    ),
  )
  const id = 'a:b%3A'
  const key = entityKey(name, id)

  it('matches only this entity in a mixed store', () => {
    const other = writeEntity(emptyStore, entityKey('Org', 'Doc:' + id), { title: 'Intro' })
    const store = writeEntity(other, key, { title: 'Intro' })
    expect(matching(store, ByTitle, { title: 'Intro' }).matched).toEqual([key])
  })

  it('decodes the name once and leaves the id intact', () => {
    expect(refParts(key)).toEqual({ entity: name, id })
  })

  it('reads the target through a wire ref', () => {
    const Target = Entity.make(name, Schema.Struct({ id: Schema.String, title: Schema.String }))
    const Post = Entity.make('Post', Schema.Struct({ id: Schema.String, doc: Entity.ref(Target) }))
    const Model = Schema.Struct({ remote: Remote.Model })
    const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
    const Data = Remote.make({ model: App.model.remote, entities: [Target, Post] })
    const card = Selection.make(Post, { doc: Selection.make(Target, { title: true }) })
    const doc = Schema.encodeSync(Entity.ref(Target))(Target.ref(id))
    const entities = [
      { entity: name, id, values: { title: 'Intro' } },
      { entity: Post.name, id: 'p1', values: { doc } },
    ]
    const model = Data.reduce(
      { remote: Remote.initial },
      {
        _tag: 'ReadReceived',
        requests: entities.map(({ entity, id, values }) => ({
          entity,
          id,
          fields: Object.keys(values),
        })),
        result: { settled: [], entities },
        now: 1,
      },
    )
    expect(Data.get(card, 'p1').read(model)).toMatchObject({
      _tag: 'Ready',
      value: { doc: { title: 'Intro' } },
    })
  })
})

it('enumerates held rows and reverse links by the escaped owner name', () => {
  const User = DomainEntity.define('Org:User', Schema.Struct({ id: Schema.String }))
  const Post = DomainEntity.define('Org%:Post', Schema.Struct({ id: Schema.String }))
  const { Post: Linked } = DomainEntity.relate(
    { User, Post },
    { Post: { author: Relation.one(User) } },
  )
  const author = entityKey(User.name, 'ada:x')
  const store = writeEntity(
    writeEntity(emptyStore, author, { id: 'ada:x' }),
    entityKey(Post.name, 'p1'),
    {
      id: 'p1',
      author,
    },
  )
  const { rows } = holderOf(store)
  const user = Option.getOrThrow(rows.row(User, 'ada:x'))
  const posts = user.pointing(Linked.relations.author, new Map()).rows
  expect(posts.map(row => row.field('id'))).toEqual([Held.of('p1')])
  expect(rows.rows(Linked).map(row => row.field('author'))).toEqual([Held.of('ada:x')])
})

it('round-trips distinct pairs and scans exactly the rows of each generated name', () => {
  const parts = ['', ':', '%', '%25', '%3A', 'a', '文']
  const names = [...new Set(parts.flatMap(left => parts.map(right => left + right)))]
  const pairs = names.flatMap(entity => names.map(id => ({ entity, id })))
  const keys = pairs.map(({ entity, id }) => entityKey(entity, id))
  expect(new Set(keys).size).toBe(pairs.length)
  for (const pair of pairs) expect(refParts(entityKey(pair.entity, pair.id))).toEqual(pair)
  for (const entity of names) {
    const prefix = entityKeyPrefix(entity)
    expect(keys.filter(key => key.startsWith(prefix)).map(refParts)).toEqual(
      names.map(id => ({ entity, id })),
    )
  }
})
