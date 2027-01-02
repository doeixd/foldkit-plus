// @vitest-environment node
/**
 * The end of a document's positions: past `Number.MAX_SAFE_INTEGER` a sequence is
 * not told from the next, so the journal takes no operation there. Asked of each
 * store: `node:sqlite`, D1 (Miniflare), and D1's interface on `node:sqlite`.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import * as D1Client from '@effect/sql-d1/D1Client'
import { Effect, Exit, Layer, Result, Schema, Scope } from 'effect'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { liteD1 } from '../../remote-drizzle/test/support/liteD1.js'
import { Journal } from '../src/core.js'
import {
  Cursor,
  Sequence,
  actorId,
  cursor,
  documentId,
  makeJournal,
  opId,
  sequence,
  type Journal as JournalShape,
} from '../src/index.js'

const LAST = Number.MAX_SAFE_INTEGER
const Note = Schema.Struct({ id: Schema.String })
type Note = typeof Note.Type
type Notes = JournalShape<Note, ReadonlyArray<string>, string>

interface Store {
  readonly journal: Notes
  /** Whether a batch is one transaction; D1 has none, and commits each operation on its own. */
  readonly isWhole: boolean
  /** A statement past the journal: its rows. */
  readonly ask: (text: string) => Promise<ReadonlyArray<object>>
}

const options = {
  operation: Note,
  snapshot: Schema.Array(Schema.String),
  empty: (): ReadonlyArray<string> => [],
  reduce: (ids: ReadonlyArray<string>, note: Note) => [...ids, note.id],
  opId: (note: Note) => opId(note.id),
  actorId: (principal: string) => actorId(principal),
}

const scope = Effect.runSync(Scope.make())
const inScope = <A, E>(open: Effect.Effect<A, E, Scope.Scope>): Promise<A> =>
  Effect.runPromise(Effect.provideService(open, Scope.Scope, scope))

type D1 = Awaited<ReturnType<Miniflare['getD1Database']>>
const overD1 = (name: string, db: D1): Promise<Notes> => {
  const Held = Journal.define<Note, ReadonlyArray<string>, string>(`test/lastPosition/${name}`)
  return inScope(
    Layer.build(
      Held.layer({ ...options, d1: true }).pipe(Layer.provide(D1Client.layer({ db }))),
    ).pipe(Effect.flatMap(services => Effect.provide(Held.tag, services))),
  )
}

let miniflare: Miniflare
const directory = mkdtempSync(join(tmpdir(), 'foldkit-last-position-'))
const lite = new DatabaseSync(':memory:')
const raw: Array<DatabaseSync> = [lite]

const stores: Readonly<Record<string, () => Promise<Store>>> = {
  'node:sqlite': async () => {
    const file = join(directory, 'journal.sqlite')
    const journal = await inScope(
      makeJournal<Note, ReadonlyArray<string>, string>({ file, ...options }),
    )
    const database = new DatabaseSync(file)
    raw.push(database)
    return { journal, isWhole: true, ask: async text => database.prepare(text).all() }
  },
  D1: async () => {
    miniflare = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response("ok") } }',
      d1Databases: ['DB'],
      host: '127.0.0.1',
      port: 0,
    })
    const db = await miniflare.getD1Database('DB')
    return {
      journal: await overD1('d1', db),
      isWhole: false,
      ask: async text => (await db.prepare(text).all<object>()).results,
    }
  },
  'D1 on node:sqlite': async () => ({
    journal: await overD1('lite', liteD1(lite)),
    isWhole: false,
    ask: async text => lite.prepare(text).all(),
  }),
}

afterAll(async () => {
  await Effect.runPromise(Scope.close(scope, Exit.void))
  await miniflare?.dispose()
  for (const database of raw) database.close()
  rmSync(directory, { recursive: true, force: true })
})

const note = (id: string): Note => ({ id })
const answer = <A, E extends { readonly _tag: string }>(asked: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.result(asked))

describe.each(Object.entries(stores))('a journal over %s', (_, open) => {
  let store: Store
  beforeAll(async () => {
    store = await open()
  }, 60_000)

  /** A document whose one operation is at `at`. */
  const heldAt = async (name: string, at: number) => {
    const key = documentId(name)
    await Effect.runPromise(store.journal.append(key, note(`${name}:1`), 'ada'))
    await store.ask(`UPDATE operations SET sequence = ${at} WHERE key = '${name}'`)
    // The stored snapshot, where it holds the operation, holds it at its new place.
    await store.ask(
      `UPDATE documents SET cursor = ${at}, snapshot_cursor = CASE snapshot_cursor WHEN 1 THEN ${at} ELSE 0 END WHERE key = '${name}'`,
    )
    return key
  }
  /** Everything a document has stored. */
  const stored = async (name: string) =>
    Promise.all(
      ['documents', 'operations', 'epochs', 'replicas'].map(table =>
        store.ask(`SELECT * FROM ${table} WHERE key = '${name}' ORDER BY 1, 2`),
      ),
    ).then(rows => JSON.stringify(rows))

  it('takes the last position, and refuses the operation after it by name with nothing written', async () => {
    const key = await heldAt('last', LAST - 1)
    expect(await answer(store.journal.append(key, note('last:2'), 'ada'))).toMatchObject({
      success: { _tag: 'Committed', committed: { sequence: LAST } },
    })
    const before = await stored('last')
    expect(await answer(store.journal.append(key, note('last:3'), 'ada'))).toMatchObject({
      failure: { _tag: 'JournalFullError', opId: 'last:3', cursor: LAST },
    })
    expect(await stored('last')).toBe(before)
    // What it holds is answered still, and read.
    expect(await answer(store.journal.append(key, note('last:2'), 'ada'))).toMatchObject({
      success: { _tag: 'Committed', committed: { sequence: LAST } },
    })
    expect(await Effect.runPromise(store.journal.read(key, cursor(LAST - 1)))).toMatchObject([
      { opId: 'last:2', sequence: LAST },
    ])
    expect(await Effect.runPromise(store.journal.load(key))).toEqual({
      snapshot: ['last:1', 'last:2'],
      cursor: LAST,
    })
  })

  it('refuses a batch where it passes the last position', async () => {
    const key = await heldAt('batch', LAST - 1)
    const before = await stored('batch')
    const batch = store.journal.appendAll(key, [note('batch:2'), note('batch:3')], 'ada')
    expect(await answer(batch)).toMatchObject({
      failure: { _tag: 'JournalFullError', opId: 'batch:3' },
    })
    if (store.isWhole) expect(await stored('batch')).toBe(before)
    else expect(await Effect.runPromise(store.journal.cursor(key))).toBe(LAST)
  })

  it.each([-1, 1.5])('fails as a JournalError where the database holds the cursor %d', async at => {
    const name = `bad ${at}`
    const key = await heldAt(name, 1)
    await store.ask(`UPDATE documents SET cursor = ${at} WHERE key = '${name}'`)
    const { journal } = store
    const failures = {
      cursor: await answer(journal.cursor(key)),
      load: await answer(journal.load(key)),
      read: await answer(journal.read(key, cursor(0))),
      append: await answer(journal.append(key, note(`${name}:2`), 'ada')),
      compact: await answer(journal.compact(key, sequence(0))),
    }
    for (const [asked, result] of Object.entries(failures))
      expect(result, asked).toMatchObject({ failure: { _tag: 'JournalError' } })
  })

  it('fails as a JournalError where the database holds a floor, a sequence or a named cursor that is none', async () => {
    const key = await heldAt('floor', 1)
    const { journal } = store
    await Effect.runPromise(journal.cursors.track(key, 'work'))
    await store.ask("UPDATE foldkit_durable_cursors SET cursor = -1 WHERE key = 'floor'")
    expect(await answer(journal.cursors.settled(key, 'work'))).toMatchObject({
      failure: { _tag: 'JournalError' },
    })
    await store.ask("UPDATE documents SET compact_before = -1 WHERE key = 'floor'")
    for (const result of [
      await answer(journal.floor(key)),
      await answer(journal.read(key, cursor(0))),
      await answer(journal.compact(key, sequence(1))),
    ])
      expect(result).toMatchObject({ failure: { _tag: 'JournalError' } })
    await store.ask("UPDATE operations SET sequence = -1 WHERE key = 'floor'")
    expect(await answer(journal.append(key, note('floor:1'), 'ada'))).toMatchObject({
      failure: { _tag: 'JournalError' },
    })
  })
})

it.each([
  ['Sequence', Sequence],
  ['Cursor', Cursor],
])('a %s is a safe integer from 0', (_, position) => {
  const isPosition = Schema.is(position)
  expect([0, 1, LAST].map(value => isPosition(value))).toEqual([true, true, true])
  expect([-1, 0.5, LAST + 1, NaN, Infinity].map(value => isPosition(value))).toEqual(
    Array.from({ length: 5 }, () => false),
  )
  expect(Result.isFailure(Schema.decodeUnknownResult(position)('1'))).toBe(true)
})
