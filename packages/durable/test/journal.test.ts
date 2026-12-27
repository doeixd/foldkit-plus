import { mkdtemp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { Config, Deferred, Effect, Fiber, Metric, Option, Schema, Stream, type Scope } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  ActorId,
  Codec,
  Cursor,
  InvalidOperationError,
  Journal,
  JournalError,
  JournalService,
  actorId,
  cursor,
  documentId,
  journalMetrics,
  makeJournal,
  makeJournalLayer,
  opId,
  sequence,
  type AppendResult,
  type Committed,
  type JournalOptions,
} from '../src/index.js'

interface Operation {
  readonly opId: string
  readonly kind: 'add' | 'remove'
  readonly id: string
}

interface Snapshot {
  readonly ids: ReadonlyArray<string>
}

interface Principal {
  readonly actorId: string
  readonly canWrite: boolean
}

const operation: Codec<Operation> = {
  encode: value => value,
  decode: value => {
    if (typeof value !== 'object' || value === null) throw new Error('invalid operation')
    const { opId, kind, id } = value as Record<string, unknown>
    if (typeof opId !== 'string' || (kind !== 'add' && kind !== 'remove') || typeof id !== 'string')
      throw new Error('invalid operation')
    return { opId, kind, id }
  },
}

const snapshot: Codec<Snapshot> = {
  encode: value => value,
  decode: value => {
    if (typeof value !== 'object' || value === null) throw new Error('invalid snapshot')
    const ids = (value as { ids?: unknown }).ids
    if (!Array.isArray(ids)) throw new Error('invalid snapshot')
    return { ids: ids.map(String) }
  },
}

const add = (sequence: number, id = String(sequence)): Operation => ({
  opId: `a:${sequence}`,
  kind: 'add',
  id,
})

const remove = (sequence: number, id: string): Operation => ({
  opId: `a:${sequence}`,
  kind: 'remove',
  id,
})

const reduce = (state: Snapshot, op: Operation): Snapshot =>
  op.kind === 'add'
    ? { ids: state.ids.includes(op.id) ? state.ids : [...state.ids, op.id] }
    : { ids: state.ids.filter(id => id !== op.id) }

const principal: Principal = { actorId: 'owner', canWrite: true }

const todos = documentId('todos')
const docA = documentId('a')
const docB = documentId('b')
const missing = documentId('missing')

type Hooks = Partial<
  Pick<
    JournalOptions<Operation, Snapshot, Principal>,
    | 'validate'
    | 'authorize'
    | 'reduce'
    | 'snapshotEvery'
    | 'replicaId'
    | 'legacyReplicaId'
    | 'operation'
    | 'stamp'
    | 'judge'
  >
>

const base = {
  operation,
  snapshot,
  empty: (): Snapshot => ({ ids: [] }),
  reduce,
  opId: (value: Operation) => opId(value.opId),
  actorId: (value: Principal) => actorId(value.actorId),
}

const withJournal = <A>(
  body: (
    journal: Journal<Operation, Snapshot, Principal>,
  ) => Generator<Effect.Effect<unknown, unknown, Scope.Scope>, A, unknown>,
  hooks: Hooks = {},
  file = ':memory:',
): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const journal = yield* makeJournal<Operation, Snapshot, Principal>({
          file,
          ...base,
          ...hooks,
        })
        return yield* Effect.gen(() => body(journal))
      }),
    ),
  )

/** Narrows an append result that must carry the committed operation. */
const appendCommitted = <Operation>(result: AppendResult<Operation>): Committed<Operation> => {
  if (result._tag !== 'Committed') throw new Error('Expected a committed operation')
  return result.committed
}

describe('a text the driver of Node 22 and 24 reads back cut short', () => {
  it.each([
    ['a document key', documentId],
    ['an operation id', opId],
    ['an actor id', actorId],
  ])('is no %s', (_, make) => {
    expect(make('alice')).toBe('alice')
    for (const id of ['alice\0x', 'alice\0', '\0'])
      expect(() => make(id)).toThrow('an id without a NUL')
  })

  it('is no actor an operation commits as, so no other actor is credited with it', () =>
    withJournal(function* (journal) {
      const refused = yield* Effect.result(
        journal.append(todos, add(1), { actorId: 'owner\0x', canWrite: true }),
      )
      expect(refused).toMatchObject({ failure: { _tag: 'InvalidOperationError' } })
      expect(yield* journal.read(todos, cursor(0))).toEqual([])
    }))

  // Only a file written before ids refused a NUL holds one: put there by SQLite itself.
  it('fails what reads it from an older file, on every Node, and is named by its bytes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-nul-'))
    const file = join(directory, 'journal.sqlite')
    const hooks = { replicaId: (op: Operation) => op.opId.split(':')[0]! }
    const parked = { opId: opId('a:1'), sequence: sequence(1), input: {}, error: 'failed' }
    const failure = (effect: Effect.Effect<unknown, unknown>) =>
      Effect.map(Effect.flip(effect), error => {
        expect(error).toBeInstanceOf(JournalError)
        return /in hex (\w+)/.exec(inspect(error, { depth: 9 }))?.[1]
      })
    const hex = (id: string) => Buffer.from(id).toString('hex').toUpperCase()
    try {
      await withJournal(
        function* (journal) {
          yield* journal.append(todos, add(1), principal)
          yield* journal.runEffect('send', Effect.fail('no')).pipe(Effect.ignore)
          const epoch = yield* journal.epoch(todos)
          yield* journal.cursors.park(todos, { ...parked, name: 'mail', epoch })
        },
        hooks,
        file,
      )
      const holding = async (
        table: string,
        column: string,
        id: string,
        ask: (journal: Journal<Operation, Snapshot, Principal>) => Effect.Effect<unknown, unknown>,
      ) => {
        const set = (value: string, was: string) => {
          const database = new DatabaseSync(file)
          database.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(value, was)
          database.close()
        }
        set(`${id}\0x`, id)
        try {
          await withJournal(
            function* (journal) {
              expect([table, column, yield* failure(ask(journal))]).toEqual([
                table,
                column,
                hex(`${id}\0x`),
              ])
            },
            hooks,
            file,
          )
        } finally {
          set(id, `${id}\0x`)
        }
      }
      const read = (journal: Journal<Operation, Snapshot, Principal>) =>
        journal.read(todos, cursor(0))
      await holding('operations', 'actor_id', 'owner', read)
      await holding('operations', 'op_id', 'a:1', read)
      await holding('operations', 'actor_id', 'owner', journal =>
        journal.append(todos, add(1), principal),
      )
      await holding('replicas', 'actor_id', 'owner', journal =>
        journal.append(todos, add(2), principal),
      )
      await holding('documents', 'key', 'todos', journal => journal.keys())
      await holding('effects', 'key', 'send', journal => journal.unfinished())
      await holding('foldkit_durable_parked', 'name', 'mail', journal =>
        journal.cursors.parked(todos),
      )
      await holding('foldkit_durable_parked', 'op_id', 'a:1', journal =>
        journal.cursors.parked(todos),
      )
      // Each was put back: the journal reads as it did.
      await withJournal(
        function* (journal) {
          expect(yield* read(journal)).toMatchObject([{ opId: 'a:1', actorId: 'owner' }])
        },
        hooks,
        file,
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('is no effect key and no cursor name', () =>
    withJournal(function* (journal) {
      let ran = 0
      const run = Effect.sync(() => ran++)
      const epoch = yield* journal.epoch(todos)
      const parked = {
        name: 'mail\0x',
        opId: opId('a:1'),
        epoch,
        sequence: sequence(1),
        input: {},
        error: 'failed',
      }
      const refusals = [
        yield* Effect.flip(journal.runEffect('send\0x', run)),
        yield* Effect.flip(journal.cursors.track(todos, 'mail\0x')),
        yield* Effect.flip(journal.cursors.park(todos, parked)),
      ]
      expect(refusals.map(refusal => refusal.message)).toEqual([
        'An effect key holds a NUL: "send\\u0000x"',
        'A cursor name holds a NUL: "mail\\u0000x"',
        'A cursor name holds a NUL: "mail\\u0000x"',
      ])
      expect(ran).toBe(0)
      expect(yield* journal.unfinished()).toEqual([])
    }))
})

it('fails as a JournalError where the file cannot be opened', async () => {
  const file = join(tmpdir(), `foldkit-missing-${process.pid}`, 'nested', 'journal.db')
  const opened = await Effect.runPromise(
    Effect.scoped(Effect.result(makeJournal<Operation, Snapshot, Principal>({ file, ...base }))),
  )
  expect(opened).toMatchObject({
    _tag: 'Failure',
    failure: { _tag: 'JournalError', message: `Could not open ${file}` },
  })
})

describe('the stored snapshot', () => {
  /** Runs `body` against a journal file in a fresh directory, then removes it. */
  const inFile = async (body: (path: string) => Promise<void>) => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-snapshot-'))
    try {
      await body(join(directory, 'journal.sqlite'))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
  /** The stored row, read with SQLite itself. */
  const row = (path: string) => {
    const database = new DatabaseSync(path)
    try {
      return database
        .prepare('SELECT cursor, snapshot, snapshot_cursor FROM documents WHERE key = ?')
        .get('todos')
    } finally {
      database.close()
    }
  }
  // Order matters to these, so replaying an operation twice or skipping one shows.
  const edits = [add(1, 'a'), add(2, 'b'), remove(3, 'a'), add(4, 'a'), add(5, 'c')]
  const after = { snapshot: { ids: ['b', 'a', 'c'] }, cursor: 5 }

  it('writes it every so many commits, and replays the rest on load', () =>
    inFile(async path => {
      await withJournal(
        function* (journal) {
          for (const edit of edits) yield* journal.append(todos, edit, principal)
          expect(yield* journal.load(todos)).toEqual(after)
        },
        { snapshotEvery: 3 },
        path,
      )
      expect(row(path)).toMatchObject({
        cursor: 5,
        snapshot_cursor: 3,
        snapshot: JSON.stringify({ ids: ['b'] }),
      })
      // A journal that never saw these commits rebuilds the state from the stored rows.
      await withJournal(
        function* (journal) {
          expect(yield* journal.load(todos)).toEqual(after)
        },
        { snapshotEvery: 3 },
        path,
      )
    }))

  it('writes a lagging snapshot before compacting what it has not folded in', () =>
    inFile(async path => {
      await withJournal(
        function* (journal) {
          for (const edit of edits) yield* journal.append(todos, edit, principal)
          yield* journal.compact(todos, sequence(5))
        },
        { snapshotEvery: 3 },
        path,
      )
      expect(row(path)).toMatchObject({ snapshot_cursor: 5 })
      await withJournal(
        function* (journal) {
          expect(yield* journal.load(todos)).toEqual(after)
        },
        { snapshotEvery: 3 },
        path,
      )
    }))

  it('sees a commit made through another connection', () =>
    inFile(async path => {
      const open = Effect.gen(function* () {
        return yield* makeJournal<Operation, Snapshot, Principal>({ file: path, ...base })
      })
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const first = yield* open
            const second = yield* open
            yield* first.append(todos, add(1, 'a'), principal)
            yield* second.append(todos, remove(2, 'a'), principal)
            // The first journal's remembered state is behind the file: its next commit
            // must build on the second's, not on what it remembers.
            yield* first.append(todos, add(3, 'b'), principal)
            expect(yield* first.load(todos)).toEqual({ snapshot: { ids: ['b'] }, cursor: 3 })
          }),
        ),
      )
    }))

  it('forgets a batch that did not commit', () =>
    withJournal(
      function* (journal) {
        yield* journal.append(todos, add(1, 'a'), principal)
        const refused = yield* Effect.result(
          journal.appendAll(todos, [add(2, 'b'), add(3, 'refused')], principal),
        )
        expect(refused).toMatchObject({ _tag: 'Failure' })
        yield* journal.append(todos, add(4, 'c'), principal)
        expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a', 'c'] }, cursor: 2 })
      },
      { authorize: ({ operation }) => operation.id !== 'refused' },
    ))

  it('notices a snapshot another connection wrote at the same cursor', () =>
    inFile(async path => {
      const open = makeJournal<Operation, Snapshot, Principal>({
        file: path,
        ...base,
        snapshotEvery: 3,
      })
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const first = yield* open
            const second = yield* open
            for (const edit of edits) yield* first.append(todos, edit, principal)
            // The second writes the snapshot at 5 to compact; the first still remembers
            // it at 3, which would have its next commit write another at once.
            yield* second.compact(todos, sequence(5))
            yield* first.append(todos, add(6, 'd'), principal)
          }),
        ),
      )
      expect(row(path)).toMatchObject({ cursor: 6, snapshot_cursor: 5 })
    }))

  it('reads at most a page of operations after a cursor', () =>
    withJournal(function* (journal) {
      for (const edit of edits) yield* journal.append(todos, edit, principal)
      const page = yield* journal.read(todos, cursor(1), { limit: 2 })
      expect(page.map(committed => committed.sequence)).toEqual([2, 3])
      const rest = yield* journal.read(todos, cursor(3), { limit: 2 })
      expect(rest.map(committed => committed.sequence)).toEqual([4, 5])
      expect(yield* Effect.exit(journal.read(todos, cursor(0), { limit: 0 }))).toMatchObject({
        _tag: 'Failure',
      })
    }))

  it('gives back the space compaction freed when vacuumed', () =>
    inFile(async path => {
      const { statSync } = await import('node:fs')
      await withJournal(
        function* (journal) {
          // Large payloads that leave the snapshot small, so the file is mostly payload; few, since each
          // is a write to disk, and over 4 MB in all, since SQLite moves its log into the file only then.
          for (let index = 1; index <= 40; index++)
            yield* journal.append(todos, remove(index, 'x'.repeat(200_000) + index), principal)
          yield* journal.compact(todos, sequence(40))
          const compacted = statSync(path).size
          yield* journal.vacuum()
          expect(statSync(path).size).toBeLessThan(compacted / 2)
        },
        {},
        path,
      )
    }))

  it('forgets a document it reset, though another connection takes it to the same cursor', () =>
    inFile(async path => {
      const open = makeJournal<Operation, Snapshot, Principal>({ file: path, ...base })
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const first = yield* open
            const second = yield* open
            yield* first.append(todos, add(1, 'a'), principal)
            yield* first.reset(todos)
            yield* second.append(todos, add(1, 'b'), principal)
            expect(yield* first.load(todos)).toEqual({ snapshot: { ids: ['b'] }, cursor: 1 })
          }),
        ),
      )
    }))

  it('notices another connection reset a document and committed back to the same cursor', () =>
    inFile(async path => {
      const open = makeJournal<Operation, Snapshot, Principal>({ file: path, ...base })
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const first = yield* open
            const second = yield* open
            yield* first.append(todos, add(1, 'a'), principal)
            yield* second.reset(todos)
            yield* second.append(todos, { opId: 'b:1', kind: 'add', id: 'b' }, principal)
            expect(yield* first.load(todos)).toEqual({ snapshot: { ids: ['b'] }, cursor: 1 })
          }),
        ),
      )
    }))

  it('fails an append whose stored state does not load as its own failure, not the operation’s', () =>
    inFile(async path => {
      await withJournal(
        function* (journal) {
          yield* journal.append(todos, add(1, 'a'), principal)
        },
        {},
        path,
      )
      const database = new DatabaseSync(path)
      database.prepare(`UPDATE documents SET snapshot = '"not a snapshot"'`).run()
      database.close()
      await withJournal(
        function* (journal) {
          const result = yield* Effect.result(journal.append(todos, add(2, 'b'), principal))
          expect(result).toMatchObject({ _tag: 'Failure', failure: { _tag: 'JournalError' } })
        },
        {},
        path,
      )
    }))

  it('takes a snapshot written before it could lag as current, and replays nothing onto it', () =>
    inFile(async path => {
      // Version 3's layout, whose snapshot was always written at the cursor.
      const legacy = new DatabaseSync(path)
      legacy.exec(`
        CREATE TABLE documents (
          key TEXT PRIMARY KEY, cursor INTEGER NOT NULL, snapshot TEXT NOT NULL,
          compact_before INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE operations (
          key TEXT NOT NULL, op_id TEXT NOT NULL, sequence INTEGER NOT NULL,
          actor_id TEXT NOT NULL, input TEXT, payload_hash TEXT,
          PRIMARY KEY (key, op_id), UNIQUE (key, sequence)
        );
        CREATE TABLE effects (
          key TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT, error TEXT
        );
        INSERT INTO operations (key, op_id, sequence, actor_id, input)
          VALUES ('todos', 'a:1', 1, 'owner', '{"opId":"a:1","kind":"add","id":"a"}');
        INSERT INTO documents (key, cursor, snapshot) VALUES ('todos', 1, '{"ids":["a"]}');
        PRAGMA user_version = 3;
      `)
      legacy.close()
      await withJournal(
        function* (journal) {
          expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
        },
        // Not idempotent, so an operation replayed onto a snapshot that already has it shows.
        { reduce: (state, op) => ({ ids: [...state.ids, op.id] }) },
        path,
      )
    }))
})

/**
 * A codec whose payload carries a note the decoded operation drops: what is
 * stored and reduced is the decoded form, but a retransmission is compared by
 * the payload as it was sent, its note in lower case.
 */
const comparing: Codec<Operation> = {
  ...operation,
  compared: value => ({
    ...(value as object),
    note: String((value as { readonly note?: unknown }).note).toLowerCase(),
  }),
}
const noted = (note: string) => ({ ...add(1, 'a'), note })

describe('the compared form', () => {
  it('compares a retransmission by the codec’s compared form, not by what is stored', () =>
    withJournal(
      function* (journal) {
        yield* journal.append(todos, noted('first'), principal)
        const again = yield* journal.append(todos, noted('first'), principal)
        expect(appendCommitted(again).operation).toEqual(add(1, 'a'))
        const other = yield* Effect.result(journal.append(todos, noted('second'), principal))
        expect(other).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'IdentityConflictError' },
        })
      },
      { operation: comparing },
    ))

  it('compares by encode(decode(input)) when the codec names no compared form', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, noted('first'), principal)
      expect(
        appendCommitted(yield* journal.append(todos, noted('second'), principal)),
      ).toMatchObject({ sequence: 1 })
    }))

  it('compares a row stored with no hash by the compared form of both', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-compared-'))
    const path = join(directory, 'journal.sqlite')
    try {
      await withJournal(
        function* (journal) {
          yield* journal.append(todos, noted('first'), principal)
        },
        { operation: comparing },
        path,
      )
      // As a row written before payload hashes were kept, holding the payload as sent.
      const database = new DatabaseSync(path)
      database
        .prepare('UPDATE operations SET payload_hash = NULL, input = ? WHERE op_id = ?')
        .run(JSON.stringify(noted('First')), 'a:1')
      database.close()
      await withJournal(
        function* (journal) {
          expect(
            // Equal once both are compared, though the stored text is not what is sent.
            appendCommitted(yield* journal.append(todos, noted('first'), principal)),
          ).toMatchObject({ sequence: 1 })
          const other = yield* Effect.result(journal.append(todos, noted('second'), principal))
          expect(other).toMatchObject({
            _tag: 'Failure',
            failure: { _tag: 'IdentityConflictError' },
          })
        },
        { operation: comparing },
        path,
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('reports a committed row that will not read as the server’s failure, not the sender’s', () => {
    // The stamped form is stored; a decode that refuses it cannot read the row back.
    const unread = new Error('stored row refused')
    const refusingStamped: Codec<Operation> = {
      ...operation,
      decode: value => {
        if (typeof value === 'object' && value !== null && 'stamped' in value) throw unread
        return operation.decode(value)
      },
    }
    return withJournal(
      function* (journal) {
        yield* journal.append(todos, add(1, 'a'), principal)
        const again = yield* Effect.result(journal.append(todos, add(1, 'a'), principal))
        expect(again).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'JournalError', cause: unread },
        })
      },
      {
        operation: refusingStamped,
        stamp: value => ({ ...value, stamped: true }) as Operation,
      },
    )
  })
})

describe('a durable journal', () => {
  it('orders appends and reads them after a cursor', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.append(todos, add(2, 'b'), principal)

      const all = yield* journal.read(todos, cursor(0))
      expect(all.map(committed => [committed.operation.opId, committed.sequence])).toEqual([
        ['a:1', 1],
        ['a:2', 2],
      ])
      const tail = yield* journal.read(todos, cursor(1))
      expect(tail.map(committed => committed.operation.opId)).toEqual(['a:2'])
      expect(yield* journal.load(todos)).toEqual({
        snapshot: { ids: ['a', 'b'] },
        cursor: 2,
      })
    }))

  it('keeps keys independent', () =>
    withJournal(function* (journal) {
      yield* journal.append(docA, add(1, 'a'), principal)
      yield* journal.append(docB, add(1, 'b'), principal)

      expect((yield* journal.load(docA)).snapshot).toEqual({ ids: ['a'] })
      expect((yield* journal.load(docB)).snapshot).toEqual({ ids: ['b'] })
    }))

  it('treats an unknown key as empty and reads nothing at the cursor', () =>
    withJournal(function* (journal) {
      const first = yield* journal.load(missing)
      const second = yield* journal.load(missing)
      expect(first).toEqual({ snapshot: { ids: [] }, cursor: 0 })
      // `empty` runs per read, so callers cannot mutate a shared default.
      expect(first.snapshot).not.toBe(second.snapshot)

      yield* journal.append(todos, add(1, 'a'), principal)
      expect(yield* journal.read(todos, cursor(1))).toEqual([])
    }))

  it('is idempotent by operation identity and rejects a conflicting reuse', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      const again = appendCommitted(yield* journal.append(todos, add(1, 'a'), principal))
      expect(again.sequence).toBe(1)
      expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })

      const payload = yield* Effect.result(
        journal.append(todos, { ...add(1), id: 'different' }, principal),
      )
      expect(payload).toMatchObject({ _tag: 'Failure', failure: { _tag: 'IdentityConflictError' } })

      const actor = yield* Effect.result(
        journal.append(todos, add(1, 'a'), { actorId: 'other', canWrite: true }),
      )
      expect(actor).toMatchObject({ _tag: 'Failure', failure: { _tag: 'IdentityConflictError' } })
      expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
    }))

  it('records the actor from the principal, never the operation', () =>
    withJournal(function* (journal) {
      const result = yield* journal.append(todos, add(1), {
        actorId: 'alice',
        canWrite: true,
      })
      expect(appendCommitted(result).actorId).toBe('alice')
    }))

  it('rejects invalid input before committing', () =>
    withJournal(function* (journal) {
      const result = yield* Effect.result(
        journal.append(todos, { opId: 'a:1', kind: 'nope', id: 'a' }, principal),
      )
      expect(result).toMatchObject({ _tag: 'Failure', failure: { _tag: 'InvalidOperationError' } })
      expect((yield* journal.load(todos)).cursor).toBe(0)
    }))

  it('refuses through validate without committing', () =>
    withJournal(
      function* (journal) {
        yield* journal.append(todos, add(1), principal)
        const result = yield* Effect.result(journal.append(todos, add(2), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'InvalidOperationError' },
        })
        expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['1'] }, cursor: 1 })
      },
      {
        validate: ({ cursor }) => {
          if (cursor > 0) throw new Error('must be empty')
        },
      },
    ))

  it('refuses through authorize and consumes no operation identity', () =>
    withJournal(
      function* (journal) {
        yield* journal.append(todos, add(1, 'a'), principal)
        const result = yield* Effect.result(journal.append(todos, remove(2, 'a'), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'OperationRejectedError' },
        })
        expect((yield* journal.load(todos)).cursor).toBe(1)

        yield* journal.append(todos, add(2, 'b'), principal)
        expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a', 'b'] }, cursor: 2 })
      },
      { authorize: ({ operation }) => operation.kind === 'add' },
    ))

  it('maps a throwing authorization policy to a typed refusal', () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, add(1, 'a'), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'InvalidOperationError' },
        })
        expect((yield* journal.load(todos)).cursor).toBe(0)
      },
      {
        authorize: () => {
          throw new Error('policy exploded')
        },
      },
    ))

  it('maps a throwing reducer to a typed failure without committing', () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, add(1, 'a'), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'InvalidOperationError' },
        })
        expect((yield* journal.load(todos)).cursor).toBe(0)
      },
      {
        reduce: () => {
          throw new Error('reduce exploded')
        },
      },
    ))

  it('reads the cursor without a snapshot', () =>
    withJournal(function* (journal) {
      expect(yield* journal.cursor(todos)).toBe(0)
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.append(todos, add(2, 'b'), principal)
      expect(yield* journal.cursor(todos)).toBe(2)
    }))

  it('compacts payloads while keeping identity and the snapshot', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.append(todos, add(2, 'b'), principal)
      yield* journal.append(todos, add(3, 'c'), principal)
      const before = yield* journal.load(todos)
      expect(yield* journal.floor(todos)).toBe(0)

      yield* journal.compact(todos, sequence(2))
      expect(yield* journal.floor(todos)).toBe(2)
      // `read` fails closed below the floor instead of returning a late tail.
      expect(yield* Effect.result(journal.read(todos, cursor(0)))).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'CompactedCursorError', after: 0, floor: 2, cursor: 3 },
      })
      expect(yield* Effect.result(journal.read(todos, cursor(1)))).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'CompactedCursorError' },
      })
      expect(
        (yield* journal.read(todos, cursor(2))).map(committed => committed.operation.opId),
      ).toEqual(['a:3'])
      expect(yield* journal.read(todos, cursor(3))).toEqual([])
      expect(yield* journal.load(todos)).toEqual(before)

      // A retransmission of a compacted operation is answered from its identity,
      // but the compacted payload is not returned.
      expect(yield* journal.append(todos, add(1, 'a'), principal)).toMatchObject({
        _tag: 'AlreadyCommitted',
        opId: 'a:1',
        sequence: 1,
      })
      expect(yield* journal.load(todos)).toEqual(before)
    }))

  it('refuses a compacted identity reused with different data or actor', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.compact(todos, sequence(1))

      // Same opId, different payload: before the payload hash this was accepted
      // as an idempotent repeat and returned the uncommitted payload.
      const payload = yield* Effect.result(journal.append(todos, remove(1, 'a'), principal))
      expect(payload).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'IdentityConflictError' },
      })

      const actor = yield* Effect.result(
        journal.append(todos, add(1, 'a'), { actorId: 'mallory', canWrite: true }),
      )
      expect(actor).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'IdentityConflictError' },
      })
      expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
    }))

  it('clears the payload at the compaction floor', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.compact(todos, sequence(1))

      // The payload through the floor is gone, so a retransmission is answered
      // only from its identity.
      expect(yield* journal.append(todos, add(1, 'a'), principal)).toMatchObject({
        _tag: 'AlreadyCommitted',
        opId: 'a:1',
        sequence: 1,
      })
    }))

  it('allows compacting to the current floor again', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1), principal)
      yield* journal.compact(todos, sequence(1))

      // Re-compacting at the same floor is an idempotent retry.
      yield* journal.compact(todos, sequence(1))
      expect(yield* journal.floor(todos)).toBe(1)
    }))

  it('refuses a compaction cursor that moves backwards or past the snapshot', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1), principal)
      const past = yield* Effect.result(journal.compact(todos, sequence(2)))
      expect(past).toMatchObject({ _tag: 'Failure', failure: { _tag: 'InvalidCompactionError' } })
      yield* journal.compact(todos, sequence(1))
      const backwards = yield* Effect.result(journal.compact(todos, sequence(0)))
      expect(backwards).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'InvalidCompactionError' },
      })
    }))

  it('refuses a read cursor past the snapshot', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1), principal)
      const result = yield* Effect.result(journal.read(todos, cursor(2)))
      expect(result).toMatchObject({ _tag: 'Failure', failure: { _tag: 'InvalidCursorError' } })
    }))

  it('refuses a read cursor that is not a safe non-negative integer', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1), principal)

      // `cursor` refuses such a number, and `read` checks for a caller that did not ask it.
      expect(
        yield* Effect.result(journal.read(todos, Cursor.make(NaN, { disableChecks: true }))),
      ).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'InvalidCursorError' },
      })
      expect(
        yield* Effect.result(journal.read(todos, Cursor.make(-1, { disableChecks: true }))),
      ).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'InvalidCursorError' },
      })
    }))

  it('canonicalizes a null-prototype encoded payload by sorted keys', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-canonical-'))
    const path = join(directory, 'journal.sqlite')
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const journal = yield* makeJournal<Record<string, unknown>, Snapshot, Principal>({
              file: path,
              operation: {
                encode: () => Object.assign(Object.create(null), { z: 1, a: 2 }),
                decode: value => value as Record<string, unknown>,
              },
              snapshot,
              empty: () => ({ ids: [] }),
              reduce: state => state,
              opId: () => opId('a:1'),
              actorId: value => actorId(value.actorId),
            })
            yield* journal.append(todos, {}, principal)
          }),
        ),
      )

      const db = new DatabaseSync(path)
      try {
        expect(db.prepare('SELECT input FROM operations').get()).toMatchObject({
          input: '{"a":2,"z":1}',
        })
      } finally {
        db.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it.each(['__proto__', 'constructor', 'toString'])(
    'keeps a payload key named %s, so a reuse differing only there conflicts',
    key =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const journal = yield* makeJournal<Record<string, unknown>, Snapshot, Principal>({
              file: ':memory:',
              operation: {
                encode: value => value,
                decode: value => value as Record<string, unknown>,
              },
              snapshot,
              empty: () => ({ ids: [] }),
              reduce: state => state,
              opId: () => opId('a:1'),
              actorId: value => actorId(value.actorId),
            })
            // As the wire delivers it: `JSON.parse` makes `__proto__` a key of its own.
            const sent = (value: string) => JSON.parse(`{"${key}":{"v":"${value}"},"a":1}`)
            const first = appendCommitted(yield* journal.append(todos, sent('x'), principal))
            expect(Object.hasOwn(first.operation, key)).toBe(true)
            expect(first.operation[key]).toEqual({ v: 'x' })
            const [stored] = yield* journal.read(todos, cursor(0))
            expect(Object.hasOwn(stored!.operation, key)).toBe(true)
            const reuse = yield* Effect.result(journal.append(todos, sent('y'), principal))
            expect(reuse).toMatchObject({
              _tag: 'Failure',
              failure: { _tag: 'IdentityConflictError' },
            })
          }),
        ),
      ),
  )

  it('upgrades a database written before version tracking, keeping its data', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-migrate-'))
    const path = join(directory, 'journal.sqlite')
    try {
      // A database from before the `user_version` migration: the tables exist
      // and hold data, but no version is recorded.
      const legacy = new DatabaseSync(path)
      legacy.exec(`
        CREATE TABLE documents (
          key TEXT PRIMARY KEY, cursor INTEGER NOT NULL, snapshot TEXT NOT NULL,
          compact_before INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE operations (
          key TEXT NOT NULL, op_id TEXT NOT NULL, sequence INTEGER NOT NULL,
          actor_id TEXT NOT NULL, input TEXT,
          PRIMARY KEY (key, op_id), UNIQUE (key, sequence)
        );
        CREATE TABLE effects (
          key TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT, error TEXT
        );
        INSERT INTO operations (key, op_id, sequence, actor_id, input)
          VALUES ('todos', 'a:1', 1, 'owner', '{"opId":"a:1","kind":"add","id":"a"}');
        INSERT INTO documents (key, cursor, snapshot)
          VALUES ('todos', 1, '{"ids":["a"]}');
      `)
      legacy.close()

      await withJournal(
        function* (journal) {
          expect(
            (yield* journal.read(todos, cursor(0))).map(committed => [
              committed.operation.opId,
              committed.sequence,
            ]),
          ).toEqual([['a:1', 1]])
          expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
          // The log continues from the legacy cursor rather than restarting.
          expect(
            appendCommitted(yield* journal.append(todos, add(2, 'b'), principal)).sequence,
          ).toBe(2)
        },
        {},
        path,
      )

      const migrated = new DatabaseSync(path)
      try {
        expect(migrated.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 7 })
        // The payload identity is recomputed canonically, so a later retransmission
        // with a different key order still proves its payload.
        expect(
          migrated.prepare('SELECT payload_hash FROM operations WHERE op_id = ?').get('a:1'),
        ).toMatchObject({
          payload_hash: createHash('sha256')
            .update('{"id":"a","kind":"add","opId":"a:1"}')
            .digest('hex'),
        })
      } finally {
        migrated.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('completes a migration that did not finish, without losing existing data', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-resume-'))
    const path = join(directory, 'journal.sqlite')
    try {
      // What a non-transactional migration would leave: version 0, the
      // documents table, and no operations or effects tables.
      const partial = new DatabaseSync(path)
      partial.exec(`
        CREATE TABLE documents (
          key TEXT PRIMARY KEY, cursor INTEGER NOT NULL, snapshot TEXT NOT NULL,
          compact_before INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO documents (key, cursor, snapshot) VALUES ('todos', 0, '{"ids":[]}');
      `)
      partial.close()

      await withJournal(
        function* (journal) {
          expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: [] }, cursor: 0 })
          yield* journal.append(todos, add(1, 'a'), principal)
          expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
        },
        {},
        path,
      )

      const migrated = new DatabaseSync(path)
      try {
        expect(migrated.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 7 })
      } finally {
        migrated.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('binds a retained replica from a version 4 database to its original actor', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-v4-'))
    const path = join(directory, 'journal.sqlite')
    try {
      const older = new DatabaseSync(path)
      older.exec(`
        CREATE TABLE documents (
          key TEXT PRIMARY KEY, cursor INTEGER NOT NULL, snapshot TEXT NOT NULL,
          compact_before INTEGER NOT NULL DEFAULT 0, snapshot_cursor INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE operations (
          key TEXT NOT NULL, op_id TEXT NOT NULL, sequence INTEGER NOT NULL,
          actor_id TEXT NOT NULL, input TEXT, payload_hash TEXT,
          PRIMARY KEY (key, op_id), UNIQUE (key, sequence)
        );
        CREATE TABLE effects (
          key TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT, error TEXT
        );
        INSERT INTO operations (key, op_id, sequence, actor_id, input)
          VALUES ('todos', 'a:1', 1, 'owner', '{"opId":"a:1","kind":"add","id":"before-upgrade"}');
        INSERT INTO documents (key, cursor, snapshot, snapshot_cursor)
          VALUES ('todos', 1, '{"ids":["before-upgrade"]}', 1);
        PRAGMA user_version = 4;
      `)
      older.close()
      const intruder: Principal = { actorId: 'intruder', canWrite: true }
      await withJournal(
        function* (journal) {
          expect(yield* journal.epoch(todos)).toBe(yield* journal.epoch(todos))
          const refused = yield* Effect.result(journal.append(todos, add(2, 'b'), intruder))
          expect(refused).toMatchObject({
            _tag: 'Failure',
            failure: { _tag: 'OperationRejectedError' },
          })
          yield* journal.append(todos, add(2, 'after-upgrade'), principal)
          expect((yield* journal.load(todos)).snapshot.ids).toEqual([
            'before-upgrade',
            'after-upgrade',
          ])
        },
        { replicaId: value => value.opId.split(':')[0]! },
        path,
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('requires a replica identity for compacted history before binding new commits', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-v5-compacted-'))
    const path = join(directory, 'journal.sqlite')
    try {
      const older = new DatabaseSync(path)
      older.exec(`
        CREATE TABLE documents (key TEXT PRIMARY KEY, cursor INTEGER NOT NULL, snapshot TEXT NOT NULL, compact_before INTEGER NOT NULL DEFAULT 0, snapshot_cursor INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE operations (key TEXT NOT NULL, op_id TEXT NOT NULL, sequence INTEGER NOT NULL, actor_id TEXT NOT NULL, input TEXT, payload_hash TEXT, PRIMARY KEY (key, op_id), UNIQUE (key, sequence));
        CREATE TABLE effects (key TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT, error TEXT);
        CREATE TABLE epochs (key TEXT PRIMARY KEY, epoch TEXT NOT NULL);
        CREATE TABLE replicas (key TEXT NOT NULL, replica_id TEXT NOT NULL, actor_id TEXT NOT NULL, PRIMARY KEY (key, replica_id));
        INSERT INTO documents VALUES ('todos', 1, '{"ids":["before-upgrade"]}', 1, 1);
        INSERT INTO operations VALUES ('todos', 'a:1', 1, 'owner', NULL, NULL);
        PRAGMA user_version = 5;
      `)
      older.close()
      const byReplica: Hooks = { replicaId: value => value.opId.split(':')[0]! }
      const unavailable = await Effect.runPromise(
        Effect.scoped(
          Effect.result(
            makeJournal<Operation, Snapshot, Principal>({ file: path, ...base, ...byReplica }),
          ),
        ),
      )
      expect(unavailable).toMatchObject({ _tag: 'Failure', failure: { _tag: 'JournalError' } })
      await withJournal(
        function* (journal) {
          const intruder: Principal = { actorId: 'intruder', canWrite: true }
          expect(yield* Effect.result(journal.append(todos, add(2), intruder))).toMatchObject({
            _tag: 'Failure',
            failure: { _tag: 'OperationRejectedError' },
          })
          yield* journal.append(todos, add(2, 'after-upgrade'), principal)
          expect((yield* journal.load(todos)).snapshot.ids).toEqual([
            'before-upgrade',
            'after-upgrade',
          ])
        },
        { ...byReplica, legacyReplicaId: id => id.split(':')[0]! },
        path,
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('refuses a database written by a newer schema version without touching it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-newer-'))
    const path = join(directory, 'journal.sqlite')
    try {
      const newer = new DatabaseSync(path)
      newer.exec(`
        CREATE TABLE documents (
          key TEXT PRIMARY KEY, cursor INTEGER NOT NULL, snapshot TEXT NOT NULL,
          compact_before INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE operations (
          key TEXT NOT NULL, op_id TEXT NOT NULL, sequence INTEGER NOT NULL,
          actor_id TEXT NOT NULL, input TEXT, payload_hash TEXT,
          PRIMARY KEY (key, op_id), UNIQUE (key, sequence)
        );
        CREATE TABLE effects (
          key TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT, error TEXT
        );
        PRAGMA user_version = 8;
      `)
      newer.close()

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.result(makeJournal<Operation, Snapshot, Principal>({ file: path, ...base })),
        ),
      )
      expect(result).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'UnsupportedJournalVersionError', found: 8, supported: 7 },
      })

      const after = new DatabaseSync(path)
      try {
        expect(after.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 8 })
      } finally {
        after.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('notifies subscribers after a commit and stops after unsubscribe', () =>
    withJournal(function* (journal) {
      const seen: string[] = []
      const subscriber = yield* Effect.forkScoped(
        Stream.runForEach(journal.subscribe, key => Effect.sync(() => seen.push(key))),
      )
      yield* Effect.yieldNow

      yield* journal.append(todos, add(1), principal)
      yield* Effect.yieldNow
      expect(seen).toEqual(['todos'])

      yield* Fiber.interrupt(subscriber)
      yield* journal.append(todos, add(2), principal)
      yield* Effect.yieldNow
      expect(seen).toEqual(['todos'])
    }))

  it('does not notify subscribers for an idempotent repeat', () =>
    withJournal(function* (journal) {
      const seen: string[] = []
      yield* Effect.forkScoped(
        Stream.runForEach(journal.subscribe, key => Effect.sync(() => seen.push(key))),
      )
      yield* Effect.yieldNow

      yield* journal.append(todos, add(1), principal)
      yield* Effect.yieldNow
      // A repeat is not a change, so it must not wake subscribers again.
      yield* journal.append(todos, add(1), principal)
      yield* Effect.yieldNow
      expect(seen).toEqual(['todos'])
    }))

  it('keeps committing when a subscriber throws', () =>
    withJournal(function* (journal) {
      const seen: string[] = []
      yield* Effect.forkScoped(
        Stream.runForEach(journal.subscribe, () =>
          Effect.sync(() => {
            throw new Error('subscriber failed')
          }).pipe(Effect.catchCause(() => Effect.void)),
        ),
      )
      yield* Effect.forkScoped(
        Stream.runForEach(journal.subscribe, key => Effect.sync(() => seen.push(key))),
      )
      yield* Effect.yieldNow

      yield* journal.append(todos, add(1), principal)
      yield* Effect.yieldNow
      // A failing subscriber is isolated: the commit lands and every other
      // subscriber still sees it.
      expect(seen).toEqual(['todos'])
      expect((yield* journal.load(todos)).cursor).toBe(1)
    }))
})

describe('a replica bound to its actor', () => {
  // An operation's replica is its opId up to the colon: `a:1` is replica `a`'s.
  const byReplica: Hooks = { replicaId: value => value.opId.split(':')[0]! }
  const intruder: Principal = { actorId: 'intruder', canWrite: true }
  const refused = { _tag: 'Failure', failure: { _tag: 'OperationRejectedError' } }

  it('refuses another actor an operation from a replica the first commit bound', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      expect(yield* Effect.result(journal.append(todos, add(2, 'b'), intruder))).toMatchObject(
        refused,
      )
      // The owner goes on, and the other actor's own replica is its own.
      yield* journal.append(todos, add(2, 'b'), principal)
      yield* journal.append(todos, { opId: 'b:1', kind: 'add', id: 'c' }, intruder)
      expect((yield* journal.load(todos)).snapshot.ids).toEqual(['a', 'b', 'c'])
    }, byReplica))

  it('binds nothing when the first commit is refused', () =>
    withJournal(
      function* (journal) {
        yield* Effect.result(journal.append(todos, add(1, 'refused'), principal))
        yield* journal.append(todos, add(2, 'b'), intruder)
        expect((yield* journal.load(todos)).snapshot.ids).toEqual(['b'])
      },
      {
        ...byReplica,
        validate: ({ operation }) => {
          if (operation.id === 'refused') throw new Error('refused')
        },
      },
    ))

  it('binds per document, and keeps the binding through a reset', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.append(docA, add(1, 'a'), intruder)
      yield* journal.reset(todos)
      expect(yield* Effect.result(journal.append(todos, add(1, 'a'), intruder))).toMatchObject(
        refused,
      )
    }, byReplica))

  it('lets anyone use any replica when operations name none', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.append(todos, add(2, 'b'), intruder)
      expect((yield* journal.load(todos)).cursor).toBe(2)
    }))
})

describe('a document’s epoch', () => {
  it('stays while its history is kept, and is new after a reset, for that document only', () =>
    withJournal(function* (journal) {
      const first = yield* journal.epoch(todos)
      yield* journal.append(todos, add(1, 'a'), principal)
      expect(yield* journal.epoch(todos)).toBe(first)
      const other = yield* journal.epoch(docA)
      expect(other).not.toBe(first)
      yield* journal.reset(todos)
      expect(yield* journal.epoch(todos)).not.toBe(first)
      expect(yield* journal.epoch(docA)).toBe(other)
    }))

  it('survives reopening the file, and is new in another file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-epoch-'))
    try {
      const path = join(directory, 'journal.sqlite')
      const read = (file: string) =>
        withJournal(
          journal =>
            (function* () {
              return yield* journal.epoch(todos)
            })(),
          {},
          file,
        )
      const first = await read(path)
      expect(await read(path)).toBe(first)
      expect(await read(join(directory, 'other.sqlite'))).not.toBe(first)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('reloads another handle after a reset reuses the cursor and operation id', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-cache-reset-'))
    try {
      const file = join(directory, 'journal.sqlite')
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const first = yield* makeJournal<Operation, Snapshot, Principal>({ file, ...base })
            const second = yield* makeJournal<Operation, Snapshot, Principal>({ file, ...base })
            yield* first.append(todos, add(1, 'old'), principal)
            expect((yield* first.load(todos)).snapshot.ids).toEqual(['old'])
            yield* second.reset(todos)
            yield* second.append(todos, add(1, 'new'), principal)
            expect((yield* first.load(todos)).snapshot.ids).toEqual(['new'])
            yield* first.append(todos, add(2, 'later'), principal)
            expect((yield* second.load(todos)).snapshot.ids).toEqual(['new', 'later'])
          }),
        ),
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

describe('named cursors', () => {
  const at = (journal: Journal<Operation, Snapshot, Principal>, name = 'mail') =>
    Effect.map(journal.cursors.settled(todos, name), found =>
      Option.map(found, ({ cursor, attempts }) => ({ cursor: Number(cursor), attempts })),
    )

  it('starts at the document’s cursor when tracked, and tracking again moves nothing', () =>
    withJournal(function* (journal) {
      expect(yield* at(journal)).toEqual(Option.none())
      yield* journal.append(todos, add(1), principal)
      yield* journal.append(todos, add(2), principal)
      yield* journal.cursors.track(todos, 'mail')
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 2, attempts: 0 }))
      yield* journal.append(todos, add(3), principal)
      yield* journal.cursors.track(todos, 'mail')
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 2, attempts: 0 }))
      // Another name, another document: each its own.
      expect(yield* at(journal, 'other')).toEqual(Option.none())
      expect(yield* journal.cursors.settled(docA, 'mail')).toEqual(Option.none())
    }))

  it('starts at the compaction floor when asked', () =>
    withJournal(function* (journal) {
      for (const n of [1, 2, 3]) yield* journal.append(todos, add(n), principal)
      yield* journal.compact(todos, sequence(1))
      yield* journal.cursors.track(todos, 'mail', { from: 'floor' })
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 1, attempts: 0 }))
    }))

  it('only moves forward, and counts failures until it moves', () =>
    withJournal(function* (journal) {
      for (const n of [1, 2, 3]) yield* journal.append(todos, add(n), principal)
      yield* journal.cursors.track(todos, 'mail', { from: 'floor' })
      const epoch = yield* journal.epoch(todos)
      yield* journal.cursors.advance(todos, 'mail', epoch, cursor(2))
      yield* journal.cursors.advance(todos, 'mail', epoch, cursor(1))
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 2, attempts: 0 }))
      yield* journal.cursors.stalled(todos, 'mail', epoch, 1_000)
      yield* journal.cursors.stalled(todos, 'mail', epoch, 5_000)
      const stalled = Option.getOrThrow(yield* journal.cursors.settled(todos, 'mail'))
      expect(stalled).toMatchObject({
        attempts: 2,
        firstFailedAt: Option.some(1_000),
        failedAt: Option.some(5_000),
      })
      // An advance that moves nothing keeps the count: the same run is still failing.
      yield* journal.cursors.advance(todos, 'mail', epoch, cursor(2))
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 2, attempts: 2 }))
      yield* journal.cursors.advance(todos, 'mail', epoch, cursor(3))
      expect(Option.getOrThrow(yield* journal.cursors.settled(todos, 'mail'))).toMatchObject({
        cursor: 3,
        attempts: 0,
        firstFailedAt: Option.none(),
        failedAt: Option.none(),
      })
    }))

  it('reads 0 after a reset, and ignores a write that names the old epoch', () =>
    withJournal(function* (journal) {
      for (const n of [1, 2]) yield* journal.append(todos, add(n), principal)
      yield* journal.cursors.track(todos, 'mail')
      const old = yield* journal.epoch(todos)
      yield* journal.cursors.stalled(todos, 'mail', old, 1)
      yield* journal.reset(todos)
      const fresh = Option.getOrThrow(yield* journal.cursors.settled(todos, 'mail'))
      expect(fresh).toMatchObject({ cursor: 0, attempts: 0 })
      expect(fresh.epoch).not.toBe(old)
      // A runner still holding the old epoch writes nothing over the new one.
      yield* journal.append(todos, add(1), principal)
      yield* journal.cursors.advance(todos, 'mail', old, cursor(1))
      yield* journal.cursors.stalled(todos, 'mail', old, 2)
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 0, attempts: 0 }))
      // One naming the new epoch takes the row over.
      yield* journal.cursors.stalled(todos, 'mail', fresh.epoch, 3)
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 0, attempts: 1 }))
      yield* journal.cursors.advance(todos, 'mail', fresh.epoch, cursor(1))
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 1, attempts: 0 }))
      // Nor over the new one's progress once it has some.
      yield* journal.cursors.advance(todos, 'mail', old, cursor(1))
      yield* journal.cursors.stalled(todos, 'mail', old, 4)
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 1, attempts: 0 }))
    }))

  it('tracks again from 0 after a reset, though the new history has commits', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1), principal)
      yield* journal.cursors.track(todos, 'mail')
      yield* journal.reset(todos)
      for (const n of [1, 2]) yield* journal.append(todos, add(n), principal)
      yield* journal.cursors.track(todos, 'mail')
      expect(yield* at(journal)).toEqual(Option.some({ cursor: 0, attempts: 0 }))
    }))

  it('parks a run once per epoch, lists it, and forgets it', () =>
    withJournal(function* (journal) {
      const epoch = yield* journal.epoch(todos)
      const run = {
        name: 'mail',
        opId: opId('a:1'),
        epoch,
        sequence: sequence(1),
        input: { operation: { b: 1, a: [2] } },
        error: 'refused',
      }
      yield* journal.cursors.park(todos, run)
      yield* journal.cursors.park(todos, { ...run, error: 'again' })
      yield* journal.cursors.park(todos, { ...run, name: 'other' })
      yield* journal.cursors.park(docA, { ...run, epoch: yield* journal.epoch(docA) })
      expect(yield* journal.cursors.parked(todos)).toEqual([run, { ...run, name: 'other' }])
      yield* journal.cursors.unpark(todos, 'mail', opId('a:1'))
      expect((yield* journal.cursors.parked(todos)).map(parked => parked.name)).toEqual(['other'])
      expect(yield* journal.cursors.parked(docA)).toHaveLength(1)
    }))

  it('parks only in the current epoch, replacing a stale row and never the new one', () =>
    withJournal(function* (journal) {
      const old = yield* journal.epoch(todos)
      const run = {
        name: 'mail',
        opId: opId('a:1'),
        epoch: old,
        sequence: sequence(1),
        input: {},
        error: 'refused',
      }
      yield* journal.cursors.park(todos, run)
      yield* journal.reset(todos)
      const fresh = yield* journal.epoch(todos)
      // Parked again in the new history: the stale row is replaced.
      yield* journal.cursors.park(todos, { ...run, epoch: fresh, sequence: sequence(4) })
      expect(yield* journal.cursors.parked(todos)).toEqual([{ ...run, epoch: fresh, sequence: 4 }])
      // A pass still running from before the reset writes nothing, over the row or beside it.
      yield* journal.cursors.park(todos, { ...run, error: 'late' })
      yield* journal.cursors.park(todos, { ...run, opId: opId('a:2') })
      expect(yield* journal.cursors.parked(todos)).toEqual([{ ...run, epoch: fresh, sequence: 4 }])
    }))

  it('keeps cursors and parked runs across reopening the file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-cursors-'))
    try {
      const file = join(directory, 'journal.sqlite')
      await withJournal(
        journal =>
          (function* () {
            yield* journal.append(todos, add(1), principal)
            yield* journal.cursors.track(todos, 'mail', { from: 'floor' })
            yield* journal.cursors.advance(todos, 'mail', yield* journal.epoch(todos), cursor(1))
          })(),
        {},
        file,
      )
      const reopened = await withJournal(
        journal =>
          (function* () {
            return yield* at(journal)
          })(),
        {},
        file,
      )
      expect(reopened).toEqual(Option.some({ cursor: 1, attempts: 0 }))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

describe('the journal surface', () => {
  it('reports the committed opId', () =>
    withJournal(function* (journal) {
      const committed = appendCommitted(yield* journal.append(todos, add(1, 'a'), principal))
      expect(committed.opId).toBe('a:1')
      expect((yield* journal.read(todos, cursor(0)))[0]?.opId).toBe('a:1')
    }))

  it('appends a batch in order in one transaction', () =>
    withJournal(function* (journal) {
      const results = yield* journal.appendAll(todos, [add(1, 'a'), add(2, 'b')], principal)
      expect(results.map(result => result._tag)).toEqual(['Committed', 'Committed'])
      expect((yield* journal.read(todos, cursor(0))).map(row => row.sequence)).toEqual([1, 2])
      expect((yield* journal.load(todos)).snapshot).toEqual({ ids: ['a', 'b'] })
    }))

  it('rolls back the whole batch when one operation is refused', () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(
          journal.appendAll(todos, [add(1, 'a'), add(2, 'b'), add(3, 'c')], principal),
        )
        expect(result._tag).toBe('Failure')
        expect((yield* journal.load(todos)).cursor).toBe(0)
        expect(yield* journal.read(todos, cursor(0))).toEqual([])
      },
      {
        validate: ({ operation }) => {
          if (operation.id === 'b') throw new Error('refused')
        },
      },
    ))

  it('treats a reordered but logically equal payload as the same operation', () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const journal = yield* makeJournal<Record<string, unknown>, Snapshot, Principal>({
            file: ':memory:',
            operation: {
              encode: value => value,
              decode: value => value as Record<string, unknown>,
            },
            snapshot,
            empty: () => ({ ids: [] }),
            reduce: (state, op) => ({ ids: [...state.ids, String(op.id)] }),
            opId: op => opId(String(op.opId)),
            actorId: (value: Principal) => actorId(value.actorId),
          })
          yield* journal.append(todos, { opId: 'a:1', id: 'a' }, principal)
          const again = yield* journal.append(todos, { id: 'a', opId: 'a:1' }, principal)
          if (again._tag !== 'Committed') throw new Error('Expected a committed operation')
          expect(again.committed.sequence).toBe(1)
          expect((yield* journal.load(todos)).snapshot).toEqual({ ids: ['a'] })
        }),
      ),
    ))

  it('lists document keys and resets one without touching the others', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.append(docA, add(1, 'b'), principal)

      expect(yield* journal.keys()).toEqual(['a', 'todos'])
      yield* journal.reset(docA)
      expect(yield* journal.keys()).toEqual(['todos'])
      expect(yield* journal.load(docA)).toEqual({ snapshot: { ids: [] }, cursor: 0 })
      expect((yield* journal.load(todos)).cursor).toBe(1)
    }))

  it('lists unfinished effects and clears one', () =>
    withJournal(function* (journal) {
      yield* Effect.result(journal.runEffect('k', Effect.fail(new Error('down'))))
      yield* journal.runEffect('ok', Effect.succeed('done'))

      expect((yield* journal.unfinished()).map(record => record.key)).toEqual(['k'])
      yield* journal.clearEffect('k')
      expect(yield* journal.unfinished()).toEqual([])
      expect(Option.isNone(yield* journal.effect('k'))).toBe(true)
    }))

  it('supports an Effect-returning authorization policy', () =>
    withJournal(
      function* (journal) {
        expect((yield* Effect.result(journal.append(todos, add(1, 'a'), principal)))._tag).toBe(
          'Failure',
        )
      },
      { authorize: () => Effect.succeed(false) },
    ))

  it('allows when the Effect authorization policy allows', () =>
    withJournal(
      function* (journal) {
        const committed = appendCommitted(yield* journal.append(todos, add(1, 'a'), principal))
        expect(committed.sequence).toBe(1)
      },
      { authorize: () => Effect.succeed(true) },
    ))

  it('does not retry a failed effect when asked', () =>
    withJournal(function* (journal) {
      let runs = 0
      const failing = Effect.gen(function* () {
        runs += 1
        return yield* Effect.fail(new Error('down'))
      })
      yield* Effect.result(journal.runEffect('k', failing))

      const blocked = yield* Effect.result(
        journal.runEffect('k', Effect.succeed('retry'), { retryFailed: false }),
      )
      expect(blocked._tag).toBe('Failure')
      if (blocked._tag === 'Failure') {
        expect(blocked.failure).toMatchObject({ _tag: 'EffectFailedError' })
      }
      expect(runs).toBe(1)

      // The default still retries a pending/failed record.
      expect(yield* journal.runEffect('k', Effect.succeed('retry'))).toBe('retry')
      expect(runs).toBe(1)
    }))
})

describe('the recovery worker', () => {
  it("runs each operation's intents once and advances the cursor", () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      let runs = 0
      const options = {
        key: todos,
        from: cursor(0),
        intents: () => [
          {
            key: 'effect-1',
            run: Effect.sync(() => {
              runs += 1
            }),
          },
        ],
      }
      expect(yield* journal.recover(options)).toBe(1)
      expect(runs).toBe(1)
      // A second pass reuses the recorded success rather than re-running.
      expect(yield* journal.recover(options)).toBe(1)
      expect(runs).toBe(1)
    }))

  it('stops before a failed intent and retries it on a later pass', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      let runs = 0
      const failing = () => [
        {
          key: 'effect-1',
          run: Effect.flatMap(
            Effect.sync(() => {
              runs += 1
            }),
            () => Effect.fail(new Error('down')),
          ),
        },
      ]
      expect(yield* journal.recover({ key: todos, from: cursor(0), intents: failing })).toBe(0)
      expect(runs).toBe(1)
      expect(
        yield* journal.recover({
          key: todos,
          from: cursor(0),
          intents: () => [{ key: 'effect-1', run: Effect.succeed('ok') }],
        }),
      ).toBe(1)
      expect(runs).toBe(1)
    }))

  it('does not advance past an intent the caller is not ready to retry', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      let runs = 0
      expect(
        yield* journal.recover({
          key: todos,
          from: cursor(0),
          intents: () => [
            {
              key: 'effect-1',
              run: Effect.sync(() => {
                runs += 1
              }),
            },
          ],
          onUnresolved: () => 'skip',
        }),
      ).toBe(0)
      expect(runs).toBe(0)
    }))

  it('does not run a later operation after an earlier one freezes recovery', () =>
    withJournal(function* (journal) {
      yield* journal.append(todos, add(1, 'a'), principal)
      yield* journal.append(todos, add(2, 'b'), principal)
      const ran: string[] = []

      const settled = yield* journal.recover({
        key: todos,
        from: cursor(0),
        intents: (operation: Operation) => [
          {
            key: `effect-${operation.id}`,
            run: Effect.sync(() => {
              ran.push(operation.id)
            }),
          },
        ],
        // Only the first operation is frozen; a second operation's intent must
        // still not run once recovery has stopped advancing.
        onUnresolved: (intent: { readonly key: string }): 'retry' | 'skip' =>
          intent.key === 'effect-a' ? 'skip' : 'retry',
      })

      expect(settled).toBe(0)
      expect(ran).toEqual([])
    }))
})

describe('the effect ledger', () => {
  it('runs an effect once per key and returns the recorded result', () =>
    withJournal(function* (journal) {
      let runs = 0
      const first = yield* journal.runEffect(
        'a:1/command/0',
        Effect.sync(() => {
          runs += 1
          return { sent: true }
        }),
      )
      expect(first).toEqual({ sent: true })

      const second = yield* journal.runEffect(
        'a:1/command/0',
        Effect.sync(() => {
          runs += 1
          return { sent: false }
        }),
      )
      expect(second).toEqual({ sent: true })
      expect(runs).toBe(1)
      expect(Option.getOrElse(yield* journal.effect('a:1/command/0'), () => undefined)).toEqual({
        key: 'a:1/command/0',
        status: 'succeeded',
        result: { sent: true },
      })
    }))

  it('shares one run between concurrent calls', () =>
    withJournal(function* (journal) {
      let runs = 0
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const run = (value: number) =>
        journal.runEffect(
          'k',
          Effect.gen(function* () {
            runs += 1
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)
            return value
          }),
        )

      const first = yield* Effect.forkScoped(run(1))
      yield* Deferred.await(started)
      const second = yield* Effect.forkScoped(run(2))
      // Let the second call reach the ledger while the first is still running,
      // so this asserts sharing rather than the recorded-result short-circuit.
      yield* Effect.yieldNow
      yield* Effect.yieldNow
      expect(runs).toBe(1)

      yield* Deferred.succeed(release, undefined)
      const [a, b] = yield* Effect.all([Fiber.join(first), Fiber.join(second)])
      expect(runs).toBe(1)
      expect([a, b]).toEqual([1, 1])
    }))

  it('records a failure and allows a retry', () =>
    withJournal(function* (journal) {
      const failed = yield* Effect.result(
        journal.runEffect('k', Effect.fail(new Error('service down'))),
      )
      expect(failed._tag).toBe('Failure')
      expect(Option.getOrElse(yield* journal.effect('k'), () => undefined)).toMatchObject({
        status: 'failed',
        error: 'service down',
      })

      expect(yield* journal.runEffect('k', Effect.succeed('recovered'))).toBe('recovered')
      expect(Option.getOrElse(yield* journal.effect('k'), () => undefined)).toMatchObject({
        status: 'succeeded',
        result: 'recovered',
      })
    }))

  it('shares one failure between concurrent calls', () =>
    withJournal(function* (journal) {
      let runs = 0
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const run = () =>
        journal.runEffect(
          'k',
          Effect.gen(function* () {
            runs += 1
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)
            return yield* Effect.fail(new Error('down'))
          }),
        )

      const first = yield* Effect.forkScoped(run())
      yield* Deferred.await(started)
      const second = yield* Effect.forkScoped(run())
      yield* Effect.yieldNow
      yield* Effect.yieldNow
      expect(runs).toBe(1)

      yield* Deferred.succeed(release, undefined)
      const [a, b] = yield* Effect.all([
        Effect.result(Fiber.join(first)),
        Effect.result(Fiber.join(second)),
      ])
      expect(runs).toBe(1)
      expect([a._tag, b._tag]).toEqual(['Failure', 'Failure'])
      expect(Option.getOrElse(yield* journal.effect('k'), () => undefined)).toMatchObject({
        status: 'failed',
        error: 'down',
      })
    }))

  it('reports no record for an unrun key and keeps keys independent', () =>
    withJournal(function* (journal) {
      expect(Option.isNone(yield* journal.effect('missing'))).toBe(true)
      yield* journal.runEffect('a', Effect.succeed('a'))
      yield* journal.runEffect('b', Effect.succeed('b'))
      expect(Option.getOrElse(yield* journal.effect('a'), () => undefined)).toMatchObject({
        result: 'a',
      })
      expect(Option.getOrElse(yield* journal.effect('b'), () => undefined)).toMatchObject({
        result: 'b',
      })
    }))

  it('keeps a recorded effect across a reopen', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'foldkit-effects-'))
    const path = join(directory, 'journal.sqlite')
    let runs = 0
    try {
      await withJournal(
        function* (journal) {
          yield* journal.runEffect(
            'k',
            Effect.sync(() => {
              runs += 1
              return 'recorded'
            }),
          )
        },
        {},
        path,
      )
      await withJournal(
        function* (journal) {
          const result = yield* journal.runEffect(
            'k',
            Effect.sync(() => {
              runs += 1
              return 'again'
            }),
          )
          expect(result).toBe('recorded')
          expect(runs).toBe(1)
        },
        {},
        path,
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('counts a coalesced run once', () =>
    withJournal(function* (journal) {
      const runsBefore = yield* Metric.value(journalMetrics.effectRuns)
      const coalescedBefore = yield* Metric.value(journalMetrics.effectRunsCoalesced)
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let executions = 0
      const run = () =>
        journal.runEffect(
          'shared',
          Effect.gen(function* () {
            executions += 1
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)
            return 'done'
          }),
        )

      const first = yield* Effect.forkScoped(run())
      yield* Deferred.await(started)
      const second = yield* Effect.forkScoped(run())
      yield* Effect.yieldNow
      yield* Effect.yieldNow
      yield* Deferred.succeed(release, undefined)
      yield* Effect.all([Fiber.join(first), Fiber.join(second)])

      expect(executions).toBe(1)
      // The owner run is counted once and the joined call as coalesced, never
      // as a second execution.
      expect((yield* Metric.value(journalMetrics.effectRuns)).count - runsBefore.count).toBe(1)
      expect(
        (yield* Metric.value(journalMetrics.effectRunsCoalesced)).count - coalescedBefore.count,
      ).toBe(1)
    }))
})

// `makeJournal`, `makeJournalLayer`, and `JournalService` are the original
// spellings the `Journal` namespace delegates to; every test above builds
// through `makeJournal`, and this one keeps the layer and its tag exercised.
describe('the journal layer', () => {
  it('provides the journal as a scoped service with a Config file', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const journal = yield* JournalService<Operation, Snapshot, Principal>()
        yield* journal.append(todos, add(1, 'a'), principal)
        return yield* journal.load(todos)
      }).pipe(
        Effect.provide(
          makeJournalLayer<Operation, Snapshot, Principal>({
            file: Config.succeed(':memory:'),
            ...base,
          }),
        ),
      ),
    )

    expect(result).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
  })
})

describe('the Journal namespace', () => {
  it('opens a journal through Journal.make and counts the append', () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const before = yield* Metric.value(Journal.metrics.appends)
          const journal = yield* Journal.make<Operation, Snapshot, Principal>({
            file: ':memory:',
            ...base,
          })
          yield* journal.append(todos, add(1, 'a'), principal)

          expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
          expect((yield* Metric.value(Journal.metrics.appends)).count - before.count).toBe(1)
          // The namespace delegates; it does not register a second set of counters.
          expect(Journal.metrics).toBe(journalMetrics)
        }),
      ),
    ))

  it('provides the journal through Journal.layer under the default key', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const journal = yield* JournalService<Operation, Snapshot, Principal>()
        yield* journal.append(todos, add(1, 'a'), principal)
        return yield* journal.load(todos)
      }).pipe(
        Effect.provide(
          Journal.layer<Operation, Snapshot, Principal>({ file: ':memory:', ...base }),
        ),
      ),
    )

    expect(result).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
  })

  it("ties a definition's tag and layer to one key", async () => {
    const Todos = Journal.define<Operation, Snapshot, Principal>('app/TodoJournal')
    expect(Todos.key).toBe('app/TodoJournal')

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const journal = yield* Todos.tag
        yield* journal.append(todos, add(1, 'a'), principal)
        return yield* journal.load(todos)
      }).pipe(Effect.provide(Todos.layer({ file: ':memory:', ...base }))),
    )

    expect(result).toEqual({ snapshot: { ids: ['a'] }, cursor: 1 })
  })

  it('keeps two definitions on separate databases', async () => {
    const First = Journal.define<Operation, Snapshot, Principal>('app/first')
    const Second = Journal.define<Operation, Snapshot, Principal>('app/second')

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* First.tag
        const second = yield* Second.tag
        yield* first.append(todos, add(1, 'a'), principal)
        return [(yield* first.load(todos)).cursor, (yield* second.load(todos)).cursor]
      }).pipe(
        Effect.provide(First.layer({ file: ':memory:', ...base })),
        Effect.provide(Second.layer({ file: ':memory:', ...base })),
      ),
    )

    expect(result).toEqual([1, 0])
  })
})

const Amount = Schema.Struct({ opId: Schema.String, amount: Schema.FiniteFromString })
const Total = Schema.Struct({ total: Schema.Number })
type Amount = typeof Amount.Type
type AmountEncoded = typeof Amount.Encoded
type Total = typeof Total.Type

const amountOptions = {
  file: ':memory:' as const,
  operation: Amount,
  snapshot: Total,
  empty: (): Total => ({ total: 0 }),
  reduce: (state: Total, op: Amount): Total => ({ total: state.total + op.amount }),
  opId: (op: Amount) => opId(op.opId),
  actorId: (value: Principal) => actorId(value.actorId),
}

const withAmounts = <A>(
  body: (
    journal: Journal<Amount, Total, Principal, AmountEncoded>,
  ) => Generator<Effect.Effect<unknown, unknown, Scope.Scope>, A, unknown>,
): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const journal = yield* makeJournal(amountOptions)
        return yield* Effect.gen(() => body(journal))
      }),
    ),
  )

describe('a Schema codec', () => {
  it('decodes the encoded side on append and reads it back decoded', () =>
    withAmounts(function* (journal) {
      const committed = appendCommitted(
        yield* journal.append(todos, { opId: 'a:1', amount: '5' }, principal),
      )
      expect(committed.operation).toEqual({ opId: 'a:1', amount: 5 })

      // The snapshot round-trips through the schema's encoded form in SQLite.
      expect(yield* journal.load(todos)).toEqual({ snapshot: { total: 5 }, cursor: 1 })
      expect((yield* journal.read(todos, cursor(0))).map(entry => entry.operation)).toEqual([
        { opId: 'a:1', amount: 5 },
      ])
    }))

  it('reports a schema validation failure as a typed InvalidOperationError', () =>
    withAmounts(function* (journal) {
      const result = yield* Effect.result(
        journal.append(todos, { opId: 'a:1', amount: 'not-a-number' }, principal),
      )
      expect(result).toMatchObject({ _tag: 'Failure', failure: { _tag: 'InvalidOperationError' } })
      expect((yield* journal.load(todos)).cursor).toBe(0)
    }))

  it('stores the schema-encoded payload, so a retransmission is idempotent', () =>
    withAmounts(function* (journal) {
      yield* journal.append(todos, { opId: 'a:1', amount: '5' }, principal)
      const again = appendCommitted(
        yield* journal.append(todos, { amount: '5', opId: 'a:1' }, principal),
      )
      expect(again.sequence).toBe(1)
      expect((yield* journal.load(todos)).snapshot).toEqual({ total: 5 })
    }))

  it('accepts the same schema converted with Codec.fromSchema', () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const journal = yield* makeJournal({
            ...amountOptions,
            operation: Codec.fromSchema(Amount),
            snapshot: Codec.fromSchema(Total),
          })
          yield* journal.append(todos, { opId: 'a:1', amount: '5' }, principal)
          expect(yield* journal.load(todos)).toEqual({ snapshot: { total: 5 }, cursor: 1 })
        }),
      ),
    ))
})

describe('an authorization refusal', () => {
  it("carries the rule's reason on the error and in its message", () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, remove(1, 'a'), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: {
            _tag: 'OperationRejectedError',
            reason: 'only additions are allowed here',
            message:
              'Operation "a:1" was refused by authorization: only additions are allowed here',
          },
        })
      },
      {
        authorize: ({ operation }) =>
          operation.kind === 'add' || { allowed: false, reason: 'only additions are allowed here' },
      },
    ))

  it('carries a reason refused from an Effect', () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, add(1, 'a'), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'OperationRejectedError', reason: 'quota exhausted' },
        })
      },
      { authorize: () => Effect.succeed({ allowed: false as const, reason: 'quota exhausted' }) },
    ))

  it('leaves the reason absent and the message unchanged for a plain false', () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, add(1, 'a'), principal))
        expect(result._tag).toBe('Failure')
        if (result._tag !== 'Failure') return
        const failure = result.failure
        expect(failure).toMatchObject({
          _tag: 'OperationRejectedError',
          message: 'Operation "a:1" was refused by authorization',
        })
        expect((failure as { readonly reason?: string }).reason).toBeUndefined()
      },
      { authorize: () => false },
    ))
})

describe('an Effect-returning validate', () => {
  it('refuses with the InvalidOperationError it fails with', () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, add(1, 'a'), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'InvalidOperationError', message: 'title is empty' },
        })
        expect((yield* journal.load(todos)).cursor).toBe(0)
      },
      {
        validate: () => Effect.fail(new InvalidOperationError({ message: 'title is empty' })),
      },
    ))

  it('commits when it succeeds', () =>
    withJournal(
      function* (journal) {
        const committed = appendCommitted(yield* journal.append(todos, add(1, 'a'), principal))
        expect(committed.sequence).toBe(1)
      },
      { validate: () => Effect.void },
    ))
})

describe('a retryFailed predicate', () => {
  it('decides per record from the recorded failure', () =>
    withJournal(function* (journal) {
      yield* Effect.result(journal.runEffect('transient', Effect.fail(new Error('timeout'))))
      yield* Effect.result(journal.runEffect('permanent', Effect.fail(new Error('declined'))))

      const retryTransient = (record: { readonly error?: string }) =>
        record.error?.includes('timeout') === true

      expect(
        yield* journal.runEffect('transient', Effect.succeed('retried'), {
          retryFailed: retryTransient,
        }),
      ).toBe('retried')

      const blocked = yield* Effect.result(
        journal.runEffect('permanent', Effect.succeed('retried'), {
          retryFailed: retryTransient,
        }),
      )
      expect(blocked).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'EffectFailedError', message: 'declined' },
      })
    }))

  it('applies only to failed records, so a pending one is still retried', () =>
    withJournal(function* (journal) {
      const started = yield* Deferred.make<void>()
      const abandoned = yield* Effect.forkScoped(
        journal.runEffect(
          'k',
          Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            return yield* Effect.never
          }),
        ),
      )
      yield* Deferred.await(started)
      // Interrupting leaves the record `pending`: the run neither settled nor
      // failed, which is the state a crash mid-run leaves behind.
      yield* Fiber.interrupt(abandoned)
      expect(Option.map(yield* journal.effect('k'), record => record.status)).toEqual(
        Option.some('pending'),
      )

      expect(yield* journal.runEffect('k', Effect.succeed('retried'), { retryFailed: false })).toBe(
        'retried',
      )
    }))
})

describe('a commit stamp', () => {
  // An edit whose sequence and author the journal writes in as it commits.
  interface Edit {
    readonly opId: string
    readonly value: string
    readonly at?: number
    readonly by?: string
  }
  const edit: Codec<Edit> = {
    encode: value => value,
    decode: value => {
      const { opId, value: text, at, by } = value as Record<string, unknown>
      if (typeof opId !== 'string' || typeof text !== 'string') throw new Error('invalid edit')
      return {
        opId,
        value: text,
        ...(typeof at === 'number' ? { at } : {}),
        ...(typeof by === 'string' ? { by } : {}),
      }
    },
  }
  type Stamped = ReadonlyArray<Edit>
  const stamped: Codec<Stamped> = {
    encode: value => value,
    decode: value => (value as ReadonlyArray<unknown>).map(entry => edit.decode(entry)),
  }
  const withStamped = <A>(
    body: (
      journal: Journal<Edit, Stamped, Principal>,
    ) => Generator<Effect.Effect<unknown, unknown, Scope.Scope>, A, unknown>,
    hooks: Partial<JournalOptions<Edit, Stamped, Principal>> = {},
  ): Promise<A> =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const journal = yield* makeJournal<Edit, Stamped, Principal>({
            file: ':memory:',
            operation: edit,
            snapshot: stamped,
            empty: () => [],
            reduce: (state, value) => [...state, value],
            opId: value => opId(value.opId),
            actorId: value => actorId(value.actorId),
            stamp: (value, commit) => ({ ...value, at: commit.sequence, by: commit.actorId }),
            ...hooks,
          })
          return yield* Effect.gen(() => body(journal))
        }),
      ),
    )
  const sent = (n: number): Edit => ({ opId: `e:${n}`, value: `v${n}` })
  const stampedAs = (n: number): Edit => ({ ...sent(n), at: n, by: 'owner' })

  it('is what is stored, reduced, read, loaded and recovered', () =>
    withStamped(function* (journal) {
      yield* journal.append(todos, sent(1), principal)
      const second = appendCommitted(yield* journal.append(todos, sent(2), principal))
      expect(second.operation).toEqual(stampedAs(2))
      expect((yield* journal.read(todos, cursor(0))).map(entry => entry.operation)).toEqual([
        stampedAs(1),
        stampedAs(2),
      ])
      expect(yield* journal.load(todos)).toEqual({
        snapshot: [stampedAs(1), stampedAs(2)],
        cursor: 2,
      })
      const seen: Array<Edit> = []
      yield* journal.recover({
        key: todos,
        from: cursor(0),
        intents: value => {
          seen.push(value)
          return []
        },
      })
      expect(seen).toEqual([stampedAs(1), stampedAs(2)])
    }))

  it('recognizes a retry by what was sent, and still refuses other data under its id', () =>
    withStamped(function* (journal) {
      yield* journal.append(todos, sent(1), principal)
      const again = appendCommitted(yield* journal.append(todos, sent(1), principal))
      expect(again).toMatchObject({ sequence: 1, operation: stampedAs(1) })
      expect(yield* journal.cursor(todos)).toBe(1)
      const other = yield* Effect.result(
        journal.append(todos, { ...sent(1), value: 'other' }, principal),
      )
      expect(other).toMatchObject({ _tag: 'Failure', failure: { _tag: 'IdentityConflictError' } })
      // The stamped form is not what was sent, so it is not a retry either.
      const claimed = yield* Effect.result(journal.append(todos, stampedAs(1), principal))
      expect(claimed).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'IdentityConflictError' },
      })
    }))

  it('runs after validate and authorize, which see the operation as sent', () => {
    const checked: Array<Edit> = []
    return withStamped(
      function* (journal) {
        yield* journal.append(todos, sent(1), principal)
        expect(checked).toEqual([sent(1), sent(1)])
      },
      {
        validate: ({ operation: value }) => {
          checked.push(value)
        },
        authorize: ({ operation: value }) => {
          checked.push(value)
          return true
        },
      },
    )
  })

  it('refuses a stamp that changes the identity, committing nothing', () =>
    withStamped(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, sent(1), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: { _tag: 'InvalidOperationError' },
        })
        expect(yield* journal.cursor(todos)).toBe(0)
      },
      { stamp: value => ({ ...value, opId: 'elsewhere' }) },
    ))
})

describe('judge', () => {
  /** At most `cap()` ids: read when judged, so a test can tighten a law over a live document. */
  const capped =
    (cap: () => number): NonNullable<Hooks['judge']> =>
    ({ after }) =>
      after.ids.length <= cap() || {
        rule: 'capped',
        message: `A list holds ${cap()} ids`,
        path: ['ids'],
      }

  it('refuses the operation whose snapshot breaks a law, committing nothing', () =>
    withJournal(
      function* (journal) {
        yield* journal.append(todos, add(1, 'a'), principal)
        yield* journal.append(todos, add(2, 'b'), principal)
        const result = yield* Effect.result(journal.append(todos, add(3, 'c'), principal))
        expect(result).toMatchObject({
          _tag: 'Failure',
          failure: {
            _tag: 'OperationRejectedError',
            opId: 'a:3',
            rule: 'capped',
            reason: 'A list holds 2 ids',
            path: ['ids'],
            message: 'Operation "a:3" breaks the law "capped": A list holds 2 ids',
          },
        })
        expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['a', 'b'] }, cursor: 2 })
        // The refused id was not consumed.
        yield* journal.append(todos, remove(3, 'a'), principal)
        expect((yield* journal.load(todos)).cursor).toBe(3)
      },
      { judge: capped(() => 2) },
    ))

  it('judges the snapshot the operation leaves against the one before it', () => {
    const seen: Array<{
      readonly before: Snapshot
      readonly after: Snapshot
      readonly id: string
    }> = []
    return withJournal(
      function* (journal) {
        yield* journal.append(todos, add(1, 'a'), principal)
        yield* journal.append(todos, add(2, 'b'), principal)
        const result = yield* Effect.result(journal.append(todos, remove(3, 'a'), principal))
        expect(result).toMatchObject({ failure: { rule: 'neverShrinks' } })
        expect(seen).toEqual([
          { before: { ids: [] }, after: { ids: ['a'] }, id: 'a' },
          { before: { ids: ['a'] }, after: { ids: ['a', 'b'] }, id: 'b' },
          { before: { ids: ['a', 'b'] }, after: { ids: ['b'] }, id: 'a' },
        ])
      },
      {
        judge: ({ before, after, operation }) => {
          seen.push({ before, after, id: operation.id })
          return (
            after.ids.length >= before.ids.length || {
              rule: 'neverShrinks',
              message: 'Nothing is removed',
              path: [],
            }
          )
        },
      },
    )
  })

  it('judges the operation as stamped', () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, add(1, 'a'), principal))
        expect(result).toMatchObject({ failure: { rule: 'stamped' } })
      },
      {
        stamp: value => ({ ...value, id: 'stamped' }),
        judge: ({ operation }) =>
          operation.id !== 'stamped' || { rule: 'stamped', message: 'Saw the stamp', path: [] },
      },
    ))

  it('maps a throwing law to an InvalidOperationError without committing', () =>
    withJournal(
      function* (journal) {
        const result = yield* Effect.result(journal.append(todos, add(1, 'a'), principal))
        expect(result).toMatchObject({ failure: { _tag: 'InvalidOperationError' } })
        expect((yield* journal.load(todos)).cursor).toBe(0)
      },
      {
        judge: () => {
          throw new Error('law exploded')
        },
      },
    ))

  it('takes the operation that repairs a document already breaking a law, and refuses one that does not', () => {
    let cap = 3
    return withJournal(
      function* (journal) {
        yield* journal.append(todos, add(1, 'a'), principal)
        yield* journal.append(todos, add(2, 'b'), principal)
        yield* journal.append(todos, add(3, 'c'), principal)
        // The law tightens over a document that now breaks it.
        cap = 1
        const partial = yield* Effect.result(journal.append(todos, remove(4, 'a'), principal))
        expect(partial).toMatchObject({ failure: { rule: 'capped' } })
        const grows = yield* Effect.result(journal.append(todos, add(4, 'd'), principal))
        expect(grows).toMatchObject({ failure: { rule: 'capped' } })
        yield* journal.appendAll(todos, [remove(4, 'a'), remove(5, 'b')], principal).pipe(
          Effect.flip,
          Effect.map(error => expect(error).toMatchObject({ rule: 'capped' })),
        )
        // A batch is judged per operation, so its first, still breaking, refuses it whole.
        expect((yield* journal.load(todos)).cursor).toBe(3)
        cap = 2
        yield* journal.append(todos, remove(4, 'a'), principal)
        expect(yield* journal.load(todos)).toEqual({ snapshot: { ids: ['b', 'c'] }, cursor: 4 })
      },
      { judge: capped(() => cap) },
    )
  })
})
