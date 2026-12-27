/**
 * What a hub's subscriber is sent, by what it was sent before: the rows as they are
 * when its stream opens, whatever the page read earlier, and then only what differs.
 * The reads of a gate are let through one at a time, so a test says which ends first.
 */
import { Deferred, Effect, Fiber, Schema, Stream } from 'effect'
import { Entity } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer, RemoteServerError, type LiveHub } from '../src/index.js'

const Note = Entity.make(
  'Note',
  Schema.Struct({ id: Schema.String, body: Schema.String, tags: Schema.Array(Schema.String) }),
)

interface Stored {
  readonly body: string
  readonly tags: ReadonlyArray<string>
  /** Whom the note is hidden from. */
  readonly hiddenFrom?: ReadonlyArray<string>
}

/** Notes, and a source over them that answers a read as the notes were when it began. */
const backend = () => {
  const notes = new Map<string, Stored>([['n1', { body: 'one', tags: ['a'] }]])
  const gates: Array<Deferred.Deferred<void>> = []
  let gated = false
  let reads = 0
  let down = false
  const source = RemoteServer.entity<string>(Note, {
    authorize: (principal, fields) =>
      principal === 'visitor' ? fields.filter(field => field !== 'body') : fields,
    read: ({ ids, fields, principal }) =>
      Effect.gen(function* () {
        reads += 1
        if (down) return yield* new RemoteServerError({ message: 'db down' })
        const answer = ids.flatMap(id => {
          const note = notes.get(id)
          if (note === undefined || note.hiddenFrom?.includes(principal) === true) return []
          const values = { id, body: note.body, tags: [...note.tags] }
          return [
            {
              id,
              values: Object.fromEntries(
                Object.entries(values).filter(([field]) => fields.includes(field)),
              ),
            },
          ]
        })
        if (gated) {
          const gate = yield* Deferred.make<void>()
          gates.push(gate)
          yield* Deferred.await(gate)
        }
        return answer
      }),
  })
  return {
    source,
    set: (id: string, change: Partial<Stored>) =>
      notes.set(id, { ...(notes.get(id) ?? { body: '', tags: [] }), ...change }),
    remove: (id: string) => notes.delete(id),
    gate: (on: boolean) => {
      gated = on
    },
    fail: (on: boolean) => {
      down = on
    },
    /** Lets the read that began `at`th through. */
    pass: (at: number) => Effect.andThen(Deferred.succeed(gates[at]!, undefined), settle),
    waiting: () => gates.length,
    reads: () => reads,
  }
}

const settle = Effect.gen(function* () {
  for (let i = 0; i < 20; i++) yield* Effect.yieldNow
})

/** A subscriber's events, short: `n1 body=two`, `n1 gone`. */
const listening = (
  hub: LiveHub<string>,
  { principal = 'ada', ids = ['n1'], fields = ['body'] } = {},
) =>
  Effect.gen(function* () {
    const heard: Array<string> = []
    const fiber = yield* hub
      .subscribe({
        requirements: ids.map(id => ({ entity: 'Note', id, fields })),
        after: 0,
        principal,
      })
      .pipe(
        Stream.runForEach(event =>
          Effect.sync(() => {
            if (event._tag === 'EntityDeleted') heard.push(`${event.id} gone`)
            if (event._tag === 'EntityPatched')
              heard.push(
                `${event.id} ${Object.entries(event.values)
                  .map(([field, value]) => `${field}=${String(value)}`)
                  .join()}`,
              )
          }),
        ),
        Effect.forkChild,
      )
    yield* settle
    return { heard, fiber }
  })

const changed = (hub: LiveHub<string>, id = 'n1', fields = ['body', 'tags']) =>
  hub.changed({ entity: 'Note', id }, fields)

const run = <A>(
  test: (hub: LiveHub<string>, notes: ReturnType<typeof backend>) => Effect.Effect<A, unknown>,
) => {
  const notes = backend()
  return Effect.runPromise(
    Effect.flatMap(RemoteServer.liveHub([notes.source]), hub => Effect.scoped(test(hub, notes))),
  )
}

describe('a stream opens with the rows as they are', () => {
  it('so a write between the page’s read and the subscription is not lost', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        // The page read `one`; another wrote, and nothing writes again.
        notes.set('n1', { body: 'two' })
        yield* changed(hub)
        const { heard } = yield* listening(hub)
        expect(heard).toEqual(['n1 body=two'])
      }),
    ))

  it('in one read however many they are, and in another each time it opens', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        notes.set('n2', { body: 'two' })
        const first = yield* listening(hub, { ids: ['n1', 'n2'] })
        expect(first.heard).toEqual(['n1 body=one', 'n2 body=two'])
        expect(notes.reads()).toBe(1)
        // The page follows one more row: its stream is a new one, and is sent all three.
        yield* Fiber.interrupt(first.fiber)
        notes.set('n3', { body: 'three' })
        const { heard } = yield* listening(hub, { ids: ['n1', 'n2', 'n3'] })
        expect(heard).toEqual(['n1 body=one', 'n2 body=two', 'n3 body=three'])
        expect(notes.reads()).toBe(2)
      }),
    ))

  it('and with the deletion of one that went since', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        notes.remove('n1')
        const { heard } = yield* listening(hub)
        expect(heard).toEqual(['n1 gone'])
      }),
    ))

  it('and says the same of a row that is hidden as of one that never was', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        notes.set('n1', { hiddenFrom: ['ada'] })
        const { heard } = yield* listening(hub, { ids: ['n1', 'never'] })
        expect(heard).toEqual(['n1 gone', 'never gone'])
        // It changes, goes and comes back, and neither is heard of again.
        notes.set('n1', { body: 'two' })
        yield* changed(hub)
        notes.remove('n1')
        yield* hub.deleted({ entity: 'Note', id: 'n1' })
        notes.set('n1', { hiddenFrom: ['ada'] })
        yield* changed(hub)
        yield* changed(hub, 'never')
        yield* settle
        expect(heard).toEqual(['n1 gone', 'never gone'])
      }),
    ))

  it('and tells nothing of a row its reader may read no asked field of', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        const { heard } = yield* listening(hub, { principal: 'visitor', ids: ['n1', 'never'] })
        // Another subscriber of the same principal asks what it may read, in the same read.
        const other = yield* listening(hub, { principal: 'visitor', fields: ['tags'] })
        notes.remove('n1')
        yield* changed(hub)
        yield* hub.deleted({ entity: 'Note', id: 'n1' })
        yield* settle
        expect(heard).toEqual([])
        expect(other.heard).toEqual(['n1 tags=a', 'n1 gone'])
      }),
    ))

  it('and fails where they cannot be read, so its client asks again', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        notes.fail(true)
        const { fiber } = yield* listening(hub)
        const exit = yield* Fiber.await(fiber)
        expect(exit._tag).toBe('Failure')
        expect(yield* hub.size).toBe(0)
      }),
    ))
})

describe('after that it is sent what differs', () => {
  it('and nothing where its own answer is as it was, by what a list holds', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        const { heard } = yield* listening(hub, { fields: ['body', 'tags'] })
        yield* changed(hub)
        notes.set('n1', { tags: ['a', 'b'] })
        yield* changed(hub)
        yield* changed(hub)
        yield* settle
        expect(heard).toEqual(['n1 body=one,tags=a', 'n1 tags=a,b'])
      }),
    ))

  it('and nothing of a value that went and came back between two reads', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        const { heard } = yield* listening(hub)
        notes.set('n1', { body: 'two' })
        notes.set('n1', { body: 'one' })
        yield* changed(hub)
        yield* changed(hub)
        yield* settle
        expect(heard).toEqual(['n1 body=one'])
        // Sent, and sent back: each is news then.
        notes.set('n1', { body: 'two' })
        yield* changed(hub)
        notes.set('n1', { body: 'one' })
        yield* changed(hub)
        yield* settle
        expect(heard).toEqual(['n1 body=one', 'n1 body=two', 'n1 body=one'])
      }),
    ))

  it.each([
    ['deleted', { gone: true }],
    ['hidden from it', { gone: false }],
  ])('and one deletion of a row it saw that is %s, then the row when it is back', (_, { gone }) =>
    run((hub, notes) =>
      Effect.gen(function* () {
        const { heard } = yield* listening(hub)
        const bob = yield* listening(hub, { principal: 'bob' })
        if (gone) notes.remove('n1')
        else notes.set('n1', { hiddenFrom: ['ada'] })
        yield* hub.deleted({ entity: 'Note', id: 'n1' })
        yield* changed(hub)
        notes.set('n1', { body: 'one', hiddenFrom: [] })
        yield* changed(hub)
        yield* settle
        // The same body as before it went, which its reader no longer has.
        expect(heard).toEqual(['n1 body=one', 'n1 gone', 'n1 body=one'])
        expect(bob.heard).toEqual(gone ? heard : ['n1 body=one'])
      }),
    ),
  )
})

describe('reads that overlap', () => {
  it('a change while the rows are first read is sent, and the older row does not undo it', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        notes.gate(true)
        const { heard } = yield* listening(hub, { fields: ['body', 'tags'] })
        notes.set('n1', { body: 'two' })
        yield* Effect.forkChild(changed(hub, 'n1', ['body']))
        yield* settle
        expect(notes.waiting()).toBe(2)
        yield* notes.pass(1)
        yield* notes.pass(0)
        // The first read's body is older; its tags are all there is of them.
        expect(heard).toEqual(['n1 body=two', 'n1 tags=a'])
      }),
    ))

  it('a change that ends after the first read is compared with it', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        notes.gate(true)
        const { heard } = yield* listening(hub)
        yield* Effect.forkChild(changed(hub))
        yield* settle
        yield* notes.pass(0)
        yield* notes.pass(1)
        expect(heard).toEqual(['n1 body=one'])
      }),
    ))

  it('of two changes, the older read does not undo the newer', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        const { heard } = yield* listening(hub)
        notes.gate(true)
        notes.set('n1', { body: 'two' })
        yield* Effect.forkChild(changed(hub))
        yield* settle
        notes.set('n1', { body: 'three' })
        yield* Effect.forkChild(changed(hub))
        yield* settle
        yield* notes.pass(1)
        yield* notes.pass(0)
        expect(heard).toEqual(['n1 body=one', 'n1 body=three'])
      }),
    ))

  it('nor does an older row bring back one that has gone', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        const { heard } = yield* listening(hub)
        notes.gate(true)
        notes.set('n1', { body: 'two' })
        yield* Effect.forkChild(changed(hub))
        yield* settle
        notes.remove('n1')
        yield* Effect.forkChild(hub.deleted({ entity: 'Note', id: 'n1' }))
        yield* settle
        yield* notes.pass(1)
        yield* notes.pass(0)
        expect(heard).toEqual(['n1 body=one', 'n1 gone'])
      }),
    ))

  it('nor an older absence take one that is back', () =>
    run((hub, notes) =>
      Effect.gen(function* () {
        const { heard } = yield* listening(hub)
        notes.gate(true)
        notes.remove('n1')
        yield* Effect.forkChild(hub.deleted({ entity: 'Note', id: 'n1' }))
        yield* settle
        notes.set('n1', { body: 'two' })
        yield* Effect.forkChild(changed(hub))
        yield* settle
        yield* notes.pass(1)
        yield* notes.pass(0)
        expect(heard).toEqual(['n1 body=one', 'n1 body=two'])
      }),
    ))
})

it('a subscriber that leaves while its rows are read is no subscriber', () =>
  run((hub, notes) =>
    Effect.gen(function* () {
      notes.gate(true)
      const { fiber } = yield* listening(hub)
      expect(yield* hub.size).toBe(1)
      yield* Fiber.interrupt(fiber)
      expect(yield* hub.size).toBe(0)
    }),
  ))
