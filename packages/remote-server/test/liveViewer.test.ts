/**
 * A live hub whose `key` shares re-reads between readers (a role) still reads
 * a member answered per viewer once per viewer: one reader's `liked` never
 * reaches another who shares their key.
 */
import { Effect, Fiber, Option, Schema, Stream } from 'effect'
import { Entity } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer, type EntitySource } from '../src/index.js'

const Post = Entity.make(
  'Post',
  Schema.Struct({ id: Schema.String, title: Schema.String, liked: Schema.String }),
)

interface Reader {
  readonly entity: string
  readonly id: string
  readonly role: string
}

/** Each read, by the viewer it was made for. */
const reads: Array<string> = []
/** Which of the post's writes a read answers. */
let written = 0

/** `liked` names who reads it; `title` is everyone's alike. */
const source = (perViewer: ReadonlyArray<string>): EntitySource<Reader> => ({
  ...RemoteServer.entity<Reader>(Post, {
    read: ({ ids, fields, viewer }) =>
      Effect.sync(() => {
        const who = Option.match(viewer ?? Option.none(), {
          onNone: () => 'nobody',
          onSome: ref => ref.id,
        })
        reads.push(who)
        return ids.map(id => ({
          id,
          values: Object.fromEntries(
            fields.map(field => [
              field,
              field === 'liked' ? `by ${who} ${written}` : `Hello ${written}`,
            ]),
          ),
        }))
      }),
  }),
  perViewer,
})

/** What each reader is sent after `p1` changes, its re-reads shared by role. */
const sent = (perViewer: ReadonlyArray<string>, readers: ReadonlyArray<Reader>) => {
  reads.length = 0
  written = 0
  return Effect.runPromise(
    Effect.gen(function* () {
      const hub = yield* RemoteServer.liveHub([source(perViewer)], {
        key: reader => reader.role,
      })
      const fibers = yield* Effect.forEach(readers, reader =>
        Effect.forkChild(
          hub
            .subscribe({
              requirements: [{ entity: 'Post', id: 'p1', fields: ['title', 'liked'] }],
              after: 0,
              principal: reader,
              viewer: Option.some({ entity: reader.entity, id: reader.id }),
            })
            .pipe(Stream.drop(1), Stream.take(1), Stream.runCollect),
        ),
      )
      // Each reads the post once for itself as its stream opens.
      for (let turn = 0; turn < 100 && reads.length < readers.length; turn++) yield* Effect.yieldNow
      expect(reads).toHaveLength(readers.length)
      reads.length = 0
      written = 1
      yield* hub.changed({ entity: 'Post', id: 'p1' }, ['title', 'liked'])
      return yield* Effect.forEach(fibers, Fiber.join)
    }),
  )
}

const ada = { entity: 'User', id: 'ada', role: 'member' }
const bob = { entity: 'User', id: 'bob', role: 'member' }

describe('a live hub keyed coarser than its readers', () => {
  it('reads a member answered per viewer once for each viewer', async () => {
    expect(await sent(['liked'], [ada, bob])).toMatchObject([
      [{ _tag: 'EntityPatched', values: { liked: 'by ada 1' } }],
      [{ _tag: 'EntityPatched', values: { liked: 'by bob 1' } }],
    ])
    expect(reads).toEqual(['ada', 'bob'])
  })

  it('keeps viewers distinct when a colon moves from the id to the entity', async () => {
    expect(
      await sent(
        ['liked'],
        [
          { ...ada, id: 'ada:x' },
          { ...ada, entity: 'User:ada', id: 'x' },
        ],
      ),
    ).toMatchObject([[{ values: { liked: 'by ada:x 1' } }], [{ values: { liked: 'by x 1' } }]])
  })

  it('still shares one read where no member is per viewer', async () => {
    await sent([], [ada, bob])
    expect(reads).toEqual(['ada'])
  })
})
