/**
 * What a write sets from the viewer's row (`Entity.sets` over
 * `Expr.path(Expr.viewer(User), …)`) is read as the caller reads it (#946): a
 * field the server does not serve would be answered through the member it sets.
 */
import { Effect, Option, Schema } from 'effect'
import { Entity, Expr, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer, type MemoryStore } from '../src/index.js'

const User = Entity.define('User', Schema.Struct({ id: Schema.String, badge: Schema.String }))
const Post = Entity.define('Post', Schema.Struct({ id: Schema.String, badge: Schema.String })).pipe(
  Entity.sets({ badge: Expr.path(Expr.viewer(User), User.fields.badge) }, { on: 'create' }),
)
const Add = Mutation.write(
  'Add',
  Write.insert(Entity.input(Post, Schema.Struct({ id: Schema.String })), { id: 'id' }),
)

/** What a server serving `served` of a user answers to a post whose badge is its writer's. */
const added = async (served: ReadonlyArray<string>) => {
  const rows = new Map<string, Record<string, unknown>>()
  const store: MemoryStore = {
    rows: () => [...rows.values()],
    write: (_, id, values) => void rows.set(id, { ...rows.get(id), id, ...values }),
    remove: (_, id) => void rows.delete(id),
  }
  const users = RemoteServer.entity<string>(User, {
    // It answers more than it is asked for, as a source over `select *` does.
    read: ({ ids }) => Effect.succeed(ids.map(id => ({ id, values: { id, badge: 'HIDDEN' } }))),
  })
  const server = RemoteServer.make<string>({
    entities: [{ ...users, fields: new Set(served) }],
    mutations: [RemoteServer.write(Add, RemoteServer.memoryWriter(store, Post))],
    viewer: id => Option.some({ entity: 'User', id }),
  })
  const answer = await Effect.runPromise(
    RemoteServer.handlers(server, 'u1')
      .FoldkitRemoteMutate({ requestId: 'r', mutation: 'Add', input: { id: 'a1' } })
      .pipe(Effect.result),
  )
  return { answer, stored: [...rows.values()] }
}

describe('a member set from a field of the viewer’s row', () => {
  it('is refused when the server does not serve the field, and nothing is stored', async () => {
    const { answer, stored } = await added(['id'])
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'Forbidden' } })
    expect(stored).toEqual([])
  })

  it('is set from one it serves', async () => {
    const { answer, stored } = await added(['id', 'badge'])
    expect(answer).toMatchObject({ _tag: 'Success' })
    expect(stored).toMatchObject([{ badge: 'HIDDEN' }])
  })
})
