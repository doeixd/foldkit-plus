// @vitest-environment node
/**
 * A read of several ids answers in the order asked, whatever order its source
 * keeps. `pnpm mutate packages/remote-server/test/readOrder.mutations.ts`.
 */
import { Effect, Option, Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer } from '../src/index.js'

const Note = Entity.define('Note', Schema.Struct({ id: Schema.String, title: Schema.String }))
/** Answers in the order of its own rows, and one it was not asked for. */
const Notes = RemoteServer.entity(Note, {
  read: ({ ids }) =>
    Effect.succeed(
      ['a', 'b', 'c', 'd', 'extra']
        .filter(id => id === 'extra' || ids.includes(id))
        .map(id => ({ id, values: { title: id } })),
    ),
})
const asked = ['c', 'a', 'missing', 'd', 'b', 'a']

describe('A read of several ids', () => {
  it('answers in the order asked', async () => {
    const handlers = RemoteServer.handlers(RemoteServer.make({ entities: [Notes] }), undefined)
    const read = handlers.FoldkitRemoteRead({
      version: REMOTE_PROTOCOL_VERSION,
      requests: asked.map(id => ({ entity: 'Note', id, fields: ['title'] })),
    })
    const { entities } = await Effect.runPromise(read)
    expect(entities.map(({ id }) => id)).toEqual(['c', 'a', 'd', 'b'])
  })

  it('answers so where a source is read through `readAs`', async () => {
    const records = await Effect.runPromise(
      RemoteServer.readAs(Notes, { ids: asked, fields: ['title'], principal: undefined }),
    )
    expect(Option.getOrThrow(records).map(({ id }) => id)).toEqual(['c', 'a', 'd', 'b'])
  })
})
