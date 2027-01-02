/**
 * A declared write whose input accepts what its Entity's field does not is
 * refused as `Invalid`, naming the field, before its writer is called (#943).
 */
import { Effect, Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer, type EntityWriter } from '../src/index.js'

const Small = Schema.Int.check(Schema.isLessThan(12))
const Part = Entity.define(
  'Part',
  Schema.Struct({
    id: Schema.String.check(Schema.isMaxCodePoints(3)),
    score: Small,
    revision: Small,
  }),
)
const Loose = Schema.Struct({ id: Schema.String, score: Schema.Int, revision: Schema.Int })
const Named = Schema.Struct({ id: Schema.String, revision: Schema.Int })
const Save = Mutation.write(
  'Save',
  Write.update(Entity.input(Part, Loose), { id: 'id', expect: 'revision' }),
)
const Add = Mutation.write('Add', Write.insert(Entity.input(Part, Loose), { id: 'id' }))
const Drop = Mutation.write(
  'Drop',
  Write.delete(Entity.input(Part, Named), { id: 'id', expect: 'revision' }),
)

/** Every write it is called with is a fault: the input is refused before it. */
const untouched: EntityWriter<unknown> = {
  entity: 'Part',
  store: { name: 'test double', isolation: 'serializable', parentRowLock: false },
  invariants: Entity.invariants,
  update: () => Effect.die('updated'),
  insert: () => Effect.die('inserted'),
  delete: () => Effect.die('deleted'),
}
const handlers = RemoteServer.handlers(
  RemoteServer.make({
    entities: [],
    mutations: [
      RemoteServer.write(Save, untouched),
      RemoteServer.write(Add, untouched),
      RemoteServer.write(Drop, untouched),
    ],
  }),
  undefined,
)

const good = { id: 'p1', score: 1, revision: 1 }

describe('a value the input accepts and the field does not', () => {
  it.each([
    ['Save', 'score', { ...good, score: 15 }],
    ['Save', 'id', { ...good, id: 'long' }],
    ['Save', 'revision', { ...good, revision: 15 }],
    ['Add', 'score', { ...good, score: 15 }],
    ['Add', 'revision', { ...good, revision: 15 }],
    ['Drop', 'id', { id: 'long', revision: 1 }],
    ['Drop', 'revision', { id: 'p1', revision: 15 }],
  ])('%s answers Invalid, naming %s', async (mutation, field, input) => {
    const answer = await Effect.runPromise(
      handlers.FoldkitRemoteMutate({ requestId: 'r', mutation, input }).pipe(Effect.result),
    )
    expect(answer).toMatchObject({
      _tag: 'Failure',
      failure: { refusal: { _tag: 'Invalid', entity: 'Part', path: [field] } },
    })
  })
})
