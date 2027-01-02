/**
 * A synced Message and shared state are kept as text. Whatever the Schema holds,
 * what is read back is what was said, the same value under one key is a retry
 * and another is refused (#1016).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Effect, Exit, Schema, Scope } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { ActorId, Cursor, DocumentId as JournalDocumentId, Journal, OpId } from 'foldkit-durable'
import { MessageSet, Projection, Surface } from 'foldkit-surface'
import { afterEach, describe, expect, it } from 'vitest'
import { kinds } from '../../../test-support/kinds.mjs'
import { Sync, documentId, replicaId, type Operation } from '../src/index.js'
import { journalExchange, serverJournal } from '../src/journal.js'
import { memoryStorage } from './memoryStorage.js'

const scopes: Array<Scope.Closeable> = []
const folders: Array<string> = []
afterEach(() => {
  for (const scope of scopes.splice(0)) Effect.runSync(Scope.close(scope, Exit.void))
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const file = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'json-kinds-'))
  folders.push(folder)
  return join(folder, 'log.sqlite')
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const key = JournalDocumentId.make('kept')

/** A document that keeps every value it is told. */
const keeping = (schema: Schema.Codec<unknown, unknown>) => {
  const Model = Schema.Struct({ kept: Schema.Array(schema) })
  const Message = defineMessageUnion({ Kept: { value: schema }, Noted: { value: schema } })
  const App = Surface.application({
    Model,
    Message,
    initial: { kept: [] },
    update: (model: typeof Model.Type, message: typeof Message.Type) => ({
      model: { kept: [...model.kept, message.value] },
    }),
  })
  // `Noted` is the server's, so `appendAsServer` takes it.
  const document = Sync.forApplication(App).make({
    documentId: documentId('kept'),
    shared: Projection.pick(App.model.kept),
    durable: MessageSet.make(App, [Message.Kept]),
    serverOnly: MessageSet.make(App, [Message.Noted]),
  })
  const open = (at: string) => {
    const scope = Effect.runSync(Scope.make())
    scopes.push(scope)
    return Effect.runSync(
      Journal.make<Operation, { readonly kept: ReadonlyArray<unknown> }, string>({
        ...document.journalContract(),
        file: at,
        opId: operation => OpId.make(operation.opId),
        actorId: principal => ActorId.make(principal),
      }).pipe(Effect.provideService(Scope.Scope, scope)),
    )
  }
  return { Message, document, open }
}

describe('a synced value kept as text', () => {
  it.each(kinds)('$name is read back, retried and refused', async ({ schema, one, other }) => {
    const { Message, document, open } = keeping(schema)
    const at = file()
    const journal = open(at)
    const server = await run(serverJournal({ sync: document, journal, server: 'server' }))
    const append = (value: unknown) =>
      server.appendAsServer(Message.Noted({ value }), { key: 'once' })
    expect(await run(append(one()))).toMatchObject({ _tag: 'Committed' })
    expect(await run(append(one()))).toMatchObject({ committed: { sequence: 1 } })
    expect(await run(Effect.flip(append(other())))).toMatchObject({
      _tag: 'SyncServerKeyReusedError',
    })

    // Read from the file's rows by a journal that has cached nothing.
    const reopened = open(at)
    expect((await run(reopened.load(key))).snapshot.kept).toStrictEqual([one()])

    // And through a replica: sent, committed, and received by another.
    const exchange = Sync.transport.fromPromise(
      journalExchange({ sync: document, journal: reopened, principal: 'ada' }),
    )
    const storage = memoryStorage()
    const first = await run(document.openReplica(storage, { replicaId: replicaId('a') }))
    await run(first.submit(Message.Kept({ value: other() })))
    await run(Effect.provide(first.synchronize, exchange))
    expect(await run(first.pending)).toEqual([])
    const second = await run(document.openReplica(memoryStorage(), { replicaId: replicaId('b') }))
    await run(Effect.provide(second.synchronize, exchange))
    expect(await run(second.committed)).toEqual({ kept: [one(), other()] })
    // The stored replica is text too.
    const again = await run(document.openReplica(storage, { replicaId: replicaId('a') }))
    expect(await run(again.committed)).toEqual({ kept: [one(), other()] })
    expect((await run(reopened.read(key, Cursor.make(0)))).length).toBe(2)
  })

  it('writes an input that is JSON already as it did', async () => {
    const { Message, document, open } = keeping(Schema.Struct({ n: Schema.Number }))
    const at = file()
    const server = await run(serverJournal({ sync: document, journal: open(at), server: 'server' }))
    await run(server.appendAsServer(Message.Noted({ value: { n: 1 } }), { key: 'once' }))
    const database = new DatabaseSync(at)
    const row = database.prepare('select input from operations').get()
    database.close()
    expect(String(row?.['input'])).toContain('"message":{"_tag":"Noted","value":{"n":1}}')
  })

  it('refuses a written variant JSON cannot write, by its name', () => {
    expect(() => keeping(Schema.Unknown)).toThrow(
      'The Message of sync "kept", variant "Kept", has no JSON form',
    )
  })

  it('upcasts a version that JSON does not write as it stands', async () => {
    const V1 = Schema.Struct({
      _tag: Schema.Literal('Kept'),
      value: Schema.ReadonlySet(Schema.String),
    })
    const Model = Schema.Struct({ kept: Schema.Array(Schema.String) })
    const Kept = defineMessageUnion({ Kept: { value: Schema.Array(Schema.String) } })
    const history = Sync.migrations(V1).next(Kept, old => {
      expect(old.value).toBeInstanceOf(Set)
      return Kept.Kept({ value: [...old.value] })
    })
    const App = Surface.application({
      Model,
      Message: Kept,
      initial: { kept: [] },
      update: (model: typeof Model.Type, message: typeof Kept.Type) => ({
        model: { kept: [...model.kept, ...message.value] },
      }),
    })
    const document = Sync.forApplication(App).make({
      documentId: documentId('kept'),
      shared: Projection.pick(App.model.kept),
      durable: MessageSet.make(App, [Kept.Kept]),
      migrations: history,
    })
    const read = document.codec.normalizeOperation({
      protocolVersion: 1,
      schemaVersion: 1,
      documentId: 'kept',
      replicaId: 'a',
      localSequence: 1,
      opId: 'a:1',
      baseCursor: 0,
      message: { _tag: 'Kept', value: ['x'] },
    })
    expect(read.message).toStrictEqual({ _tag: 'Kept', value: ['x'] })
  })
})

describe('a log with an entry that cannot be read', () => {
  it('names the entry, and keeps the codec’s words on the cause', async () => {
    // A check of the application's own, whose words quote what it refuses.
    const { Message, document, open } = keeping(
      Schema.String.check(
        Schema.makeFilter(value => (value.startsWith('ok') ? undefined : `not ok: ${value}`)),
      ),
    )
    const at = file()
    const journal = open(at)
    const server = await run(serverJournal({ sync: document, journal, server: 'server' }))
    await run(server.appendAsServer(Message.Noted({ value: 'ok' }), { key: 'once' }))
    // A stored value the codec refuses, and quotes in refusing.
    const database = new DatabaseSync(at)
    database.exec(`update operations set input = json_set(input, '$.message.value', 'sekrit-4411')`)
    database.close()
    const exchange = journalExchange({ sync: document, journal: open(at), principal: 'ada' })
    const error = await exchange.exchange(0 as never, []).then(
      () => {
        throw new Error('the log was read')
      },
      (failure: unknown) => failure as Error,
    )
    expect(error.message).toMatch(/Could not read the log: entry 1 \(operation "server\//)
    expect(error.message).not.toContain('sekrit')
    expect(String(error.cause)).toContain('sekrit-4411')
  })
})

describe('a variant that is never written', () => {
  const Message = defineMessageUnion({
    Kept: { value: Schema.String },
    Failed: { error: Schema.Unknown },
    Picked: { file: Schema.instanceOf(Blob) },
  })
  const Model = Schema.Struct({ kept: Schema.Array(Schema.String), note: Schema.String })
  const App = Surface.application({
    Model,
    Message,
    initial: { kept: [], note: '' },
    update: (model: typeof Model.Type, message: typeof Message.Type) => ({
      model: message._tag === 'Kept' ? { ...model, kept: [...model.kept, message.value] } : model,
    }),
  })
  const shared = Projection.pick(App.model.kept)

  it.each([
    ['one Schema', {}],
    ['a history', { migrations: Sync.migrations(Message) }],
  ])('needs no JSON form, with %s', async (_, history) => {
    const document = Sync.forApplication(App).make({
      documentId: documentId('kept'),
      shared,
      durable: MessageSet.make(App, [Message.Kept]),
      ...history,
    })
    const replica = await run(document.openReplica(memoryStorage(), { replicaId: replicaId('a') }))
    await run(replica.submit(Message.Kept({ value: 'x' })))
    expect(await run(replica.shared)).toEqual({ kept: ['x'] })
    // @ts-expect-error the types refuse it too
    const local = replica.submit(Message.Failed({ error: 1 }))
    expect(await run(Effect.flip(local))).toMatchObject({
      message: 'Message is local-only',
    })
  })

  it('is refused by its name once durable or server-only', () => {
    const named = 'variant "Failed", has no JSON form: "error": it may hold anything'
    const id = documentId('kept')
    expect(() =>
      Sync.forApplication(App).make({
        documentId: id,
        shared,
        durable: MessageSet.make(App, [Message.Kept, Message.Failed]),
      }),
    ).toThrow(named)
    expect(() =>
      Sync.forApplication(App).make({
        documentId: id,
        shared,
        durable: MessageSet.make(App, [Message.Kept]),
        serverOnly: MessageSet.make(App, [Message.Failed]),
      }),
    ).toThrow(named)
  })

  it('refuses a stored version JSON cannot write, by its number', () => {
    const V1 = Schema.Struct({ _tag: Schema.Literal('Kept'), value: Schema.Unknown })
    expect(() =>
      Sync.forApplication(App).make({
        documentId: documentId('kept'),
        shared,
        durable: MessageSet.make(App, [Message.Kept]),
        migrations: Sync.migrations(V1).next(Message, old =>
          Message.Kept({ value: String(old.value) }),
        ),
      }),
    ).toThrow('Version 1 of the Message history of sync "kept" has no JSON form')
  })
})
