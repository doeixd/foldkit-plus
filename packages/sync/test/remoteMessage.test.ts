/**
 * A synced document whose Message holds what Remote answered: a mutation's result, its rows with
 * values JSON has no word for, is kept as text and read back as it was.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { ActorId, DocumentId as JournalDocumentId, Journal, OpId } from 'foldkit-durable'
import { MutationResult, Remote } from 'foldkit-remote'
import { MessageSet, Projection, Surface } from 'foldkit-surface'
import { expect, it } from 'vitest'
import { Sync, documentId, type Operation } from '../src/index.js'
import { serverJournal } from '../src/journal.js'

const Model = Schema.Struct({ answers: Schema.Array(MutationResult) })
const Message = defineMessageUnion({
  Answered: { result: MutationResult },
  GotRemoteMessage: { message: Remote.Message },
  Cleared: {},
})
const App = Surface.application({
  Model,
  Message,
  initial: { answers: [] },
  update: (model: typeof Model.Type, message: typeof Message.Type) =>
    Message.match(message, {
      Answered: ({ result }) => ({ model: { answers: [...model.answers, result] } }),
      GotRemoteMessage: () => ({ model }),
      Cleared: () => ({ model: { answers: [] } }),
    }),
})
const document = Sync.forApplication(App).make({
  documentId: documentId('answers'),
  shared: Projection.pick(App.model.answers),
  durable: MessageSet.make(App, [Message.Cleared]),
  serverOnly: MessageSet.make(App, [Message.Answered]),
})

it("a mutation's result goes through a journal and back", async () => {
  const folder = mkdtempSync(join(tmpdir(), 'remote-message-'))
  const result: typeof MutationResult.Type = {
    entities: [
      {
        entity: 'Todo',
        id: 't1',
        values: { title: 'Milk', at: new Date(0), much: 3n, tags: new Set(['a']) },
      },
    ],
    output: { made: 't1' },
  }
  const opened = Journal.make<Operation, typeof Model.Type, string>({
    ...document.journalContract(),
    file: join(folder, 'log.sqlite'),
    opId: operation => OpId.make(operation.opId),
    actorId: principal => ActorId.make(principal),
  })
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const journal = yield* opened
          const server = yield* serverJournal({ sync: document, journal, server: 'server' })
          yield* server.appendAsServer(Message.Answered({ result }), { key: 'once' })
        }),
      ),
    )
    // Read from the file by a journal that has cached nothing.
    const read = await Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(opened, journal => journal.load(JournalDocumentId.make('answers'))),
      ),
    )
    expect(read.snapshot.answers).toStrictEqual([result])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
