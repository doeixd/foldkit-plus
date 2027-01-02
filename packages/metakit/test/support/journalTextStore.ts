/**
 * A journal store that keeps text and nothing else: each read is a log this
 * process has never seen, as it is after a restart or on a second server.
 */
import { Effect } from 'effect'
import * as Journal from '../../src/journal.js'

const LIMITS = { maxBytes: 4_000_000, maxDepth: 64 }

interface Row {
  readonly text: string
  readonly version: string
}

/** A store over `rows`, each stream's text under its name. A test edits a row to tamper with it. */
export const textStore = (
  rows: Map<string, { text: string; version: string }> = new Map(),
): Journal.JournalStoreService => {
  let given = 0
  const put = (log: Journal.JournalLog): Effect.Effect<Journal.StreamSnapshot> => {
    const row: Row = { text: Journal.encode(log), version: `v${++given}` }
    rows.set(log.stream.name, { ...row })
    return Effect.succeed({ ...log, version: row.version })
  }
  const read = (stream: Journal.StreamId) =>
    Effect.gen(function* () {
      const row = rows.get(stream.name)
      if (row === undefined) return yield* new Journal.JournalNotFoundError({ stream: stream.name })
      const log = yield* Effect.mapError(
        Journal.restore(row.text, LIMITS),
        ({ detail }) =>
          new Journal.JournalStoreError({ operation: 'read', stream: stream.name, detail }),
      )
      return { ...log, version: row.version }
    })
  return {
    create: log =>
      Effect.suspend(() =>
        rows.has(log.stream.name)
          ? Effect.fail(
              new Journal.JournalConflictError({
                stream: log.stream.name,
                condition: { _tag: 'Exists' },
              }),
            )
          : put(log),
      ),
    read,
    commit: (stream, version, change) =>
      Effect.flatMap(read(stream), current =>
        current.version === version
          ? put(Journal.applyCommit(current, change))
          : Effect.fail(
              new Journal.JournalConflictError({
                stream: stream.name,
                condition: { _tag: 'Version' },
              }),
            ),
      ),
  }
}
