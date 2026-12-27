// @vitest-environment node
/**
 * Drawn walks of a journal against a model of what `Journal` says of itself:
 * appends (new, sent again, reused with other data, refused by each rule),
 * batches, compactions, resets, and every read, by two journals over one
 * database whose snapshots are written at different intervals, so each meets
 * what the other wrote while it held an older state. What a refused step leaves
 * stored is, table by table, what was stored before it. Over `node:sqlite`, over
 * D1 (Miniflare), and over D1's interface on `node:sqlite`, whose round trips
 * are cheap: there two steps at once, their round trips let through in a drawn
 * order, end as one order of them does.
 *
 * `SQL_TORTURE_SEED` and `SQL_TORTURE_TIMES` make a longer run.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import * as D1Client from '@effect/sql-d1/D1Client'
import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient'
import { Effect, Exit, Layer, Result, Schema, Scope } from 'effect'
import { SqlClient } from 'effect/sql'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import { Journal } from '../src/core.js'
import { makeJournalOn } from '../src/journal.js'
import {
  actorId,
  cursor,
  documentId,
  InvalidOperationError,
  makeJournal,
  opId,
  sequence,
  type Journal as JournalShape,
} from '../src/index.js'
import { liteD1 } from '../../remote-drizzle/test/support/liteD1.js'
import { gated, turnstile } from '../../remote-drizzle/test/support/turnstile.js'

const SEED = Number(process.env['SQL_TORTURE_SEED'] ?? 20261225)
const TIMES = Number(process.env['SQL_TORTURE_TIMES'] ?? 1)

const drawer = (seed: number) => {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1))
  return {
    next,
    int,
    chance: (part: number) => next() < part,
    pick: <A>(from: ReadonlyArray<A>): A => from[int(0, from.length - 1)]!,
  }
}
type Drawer = ReturnType<typeof drawer>

const Op = Schema.Struct({
  id: Schema.String,
  replica: Schema.String,
  by: Schema.Int,
  text: Schema.String,
})
type Op = typeof Op.Type
const Held = Schema.Struct({
  total: Schema.Int.check(Schema.isGreaterThan(-99)),
  texts: Schema.Array(Schema.String),
})
type Held = typeof Held.Type

/** The changelog's query for a document an append gave back what a `reset` erased: none, of a sound history. */
const BROKEN =
  'SELECT key FROM operations GROUP BY key HAVING COUNT(*) < MAX(sequence) UNION SELECT key FROM documents AS d WHERE cursor > 0 AND NOT EXISTS (SELECT 1 FROM operations AS o WHERE o.key = d.key)'

/** And its query for a floor two compactions took back. */
const LOWERED =
  'SELECT DISTINCT o.key FROM operations AS o JOIN documents AS d ON d.key = o.key WHERE o.input IS NULL AND o.sequence > d.compact_before'

type Gate = <A>(run: () => Promise<A>) => Promise<A>

/** A total the snapshot's Schema refuses, though every rule allows it. */
const UNSTORABLE = -99
const CAP = 12
const empty: Held = { total: 0, texts: [] }
const reduce = (held: Held, op: Op): Held => ({
  total: held.total + op.by,
  texts: [...held.texts, op.text],
})
/** The three rules, each over what the document holds. */
const valid = (held: Held, op: Op) => op.by !== 0 && held.texts.length < 40
const allowed = (held: Held, op: Op, principal: string) =>
  principal !== 'guest' || held.total % 2 === 0
const lawful = (after: Held) => after.total <= CAP

const optionsWith = (snapshotEvery: number) => ({
  operation: Op,
  snapshot: Held,
  empty: () => empty,
  reduce,
  opId: (op: Op) => opId(op.id),
  actorId: (principal: string) => actorId(principal),
  replicaId: (op: Op) => op.replica,
  validate: ({ snapshot, operation }: { readonly snapshot: Held; readonly operation: Op }) => {
    if (!valid(snapshot, operation)) throw new InvalidOperationError({ message: 'not valid' })
  },
  authorize: (request: {
    readonly snapshot: Held
    readonly operation: Op
    readonly principal: string
  }) => allowed(request.snapshot, request.operation, request.principal),
  judge: ({ after }: { readonly after: Held }) =>
    lawful(after) ? (true as const) : { rule: 'cap', message: 'past the cap', path: ['total'] },
  snapshotEvery,
})

type Shape = JournalShape<Op, Held, string, Op>
interface Store {
  readonly journals: ReadonlyArray<Shape>
  readonly mode: Mode
  /** The rows a statement answers, asked past the journal. */
  readonly rows: (text: string, ...values: ReadonlyArray<string>) => Promise<ReadonlyArray<object>>
}
interface Mode {
  /** Whether a batch refused part way leaves nothing of itself: D1 commits each operation on its own (README). */
  readonly batches: boolean
}
const TRANSACTION: Mode = { batches: true }
const D1: Mode = { batches: false }

const tables = [
  'documents',
  'operations',
  'epochs',
  'replicas',
  'effects',
  'foldkit_durable_cursors',
  'foldkit_durable_parked',
]
/** Everything stored, a line a row. */
const stored = async (store: Store): Promise<string> => {
  const lines: Array<string> = []
  for (const table of tables)
    for (const row of await store.rows(`SELECT * FROM ${table} ORDER BY 1, 2`))
      lines.push(`${table} ${JSON.stringify(row)}`)
  return lines.join('\n')
}

type Append = { readonly _tag: 'append'; readonly op: Op; readonly principal: string }
type Step = { readonly at: number; readonly key: string } & (
  | Append
  | { readonly _tag: 'batch'; readonly ops: ReadonlyArray<Op>; readonly principal: string }
  | { readonly _tag: 'read'; readonly after: number; readonly limit: number | undefined }
  | {
      readonly _tag: 'replay'
      readonly after: number
      readonly limit: number | undefined
      readonly epoch: 'none' | 'now' | 'other'
    }
  | { readonly _tag: 'compact'; readonly through: number }
  | { readonly _tag: 'load' | 'reset' | 'keys' }
)

interface Row {
  readonly op: Op
  readonly actor: string
}
interface Document {
  rows: ReadonlyArray<Row>
  floor: number
  readonly bound: Map<string, string>
  /** Resets so far: the epoch changes with each. */
  resets: number
}
type Model = Map<string, Document>

const documentOf = (model: Model, key: string): Document => {
  const held = model.get(key)
  if (held !== undefined) return held
  const made: Document = { rows: [], floor: 0, bound: new Map(), resets: 0 }
  model.set(key, made)
  return made
}
const heldBy = (rows: ReadonlyArray<Row>) => rows.reduce((held, { op }) => reduce(held, op), empty)
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

const committed = (rows: ReadonlyArray<Row>, at: number) => ({
  op: rows[at]!.op,
  opId: rows[at]!.op.id,
  sequence: at + 1,
  actor: rows[at]!.actor,
})

/** One append to the model: what is answered, and the row and the binding it leaves. */
const append = (document: Document, op: Op, principal: string): unknown => {
  const prior = document.rows.findIndex(row => row.op.id === op.id)
  if (prior >= 0) {
    const row = document.rows[prior]!
    if (!same(row.op, op) || row.actor !== principal) return 'IdentityConflictError'
    return prior < document.floor
      ? { again: op.id, sequence: prior + 1, actor: principal }
      : committed(document.rows, prior)
  }
  const holder = document.bound.get(op.replica)
  if (holder !== undefined && holder !== principal) return 'OperationRejectedError'
  const held = heldBy(document.rows)
  if (!valid(held, op)) return 'InvalidOperationError'
  if (!allowed(held, op, principal)) return 'OperationRejectedError'
  if (!lawful(reduce(held, op))) return 'OperationRejectedError'
  // Only a commit binds a replica: a refused operation leaves nothing.
  document.bound.set(op.replica, principal)
  document.rows = [...document.rows, { op, actor: principal }]
  return committed(document.rows, document.rows.length - 1)
}

const paged = (document: Document, after: number, limit: number | undefined) =>
  document.rows
    .map((_, at) => committed(document.rows, at))
    .slice(after, limit === undefined ? undefined : after + limit)

const expected = (model: Model, step: Step, mode: Mode): unknown => {
  const document = documentOf(model, step.key)
  const end = document.rows.length
  switch (step._tag) {
    case 'append':
      return append(document, step.op, step.principal)
    case 'batch': {
      const before = { rows: document.rows, bound: new Map(document.bound) }
      const answers: Array<unknown> = []
      for (const op of step.ops) {
        const answer = append(document, op, step.principal)
        if (typeof answer === 'string') {
          if (mode.batches) {
            document.rows = before.rows
            document.bound.clear()
            for (const [replica, actor] of before.bound) document.bound.set(replica, actor)
          }
          return answer
        }
        answers.push(answer)
      }
      return answers
    }
    case 'read':
      return step.after > end
        ? 'InvalidCursorError'
        : step.after < document.floor
          ? 'CompactedCursorError'
          : paged(document, step.after, step.limit)
    case 'replay': {
      const reason =
        step.epoch === 'other'
          ? 'epoch-changed'
          : step.after > end
            ? 'cursor-ahead'
            : step.after < document.floor
              ? 'compacted'
              : undefined
      if (reason !== undefined) return { reason, cursor: end, held: heldBy(document.rows) }
      const operations = paged(document, step.after, step.limit)
      return {
        operations,
        cursor: step.after + operations.length,
        hasMore: step.after + operations.length < end,
      }
    }
    case 'compact':
      if (step.through < document.floor || step.through > end) return 'InvalidCompactionError'
      document.floor = step.through
      return 'done'
    case 'load':
      return { held: heldBy(document.rows), cursor: end, floor: document.floor, last: end }
    case 'reset':
      document.rows = []
      document.floor = 0
      document.resets++
      return 'done'
    case 'keys':
      return [...model].flatMap(([key, { rows }]) => (rows.length > 0 ? [key] : [])).sort()
  }
}

const plain = (each: {
  readonly operation: Op
  readonly opId: string
  readonly sequence: number
  readonly actorId: string
}) => ({ op: each.operation, opId: each.opId, sequence: each.sequence, actor: each.actorId })

const answered = (result: Effect.Success<ReturnType<Shape['append']>>): unknown =>
  result._tag === 'Committed'
    ? plain(result.committed)
    : { again: result.opId, sequence: result.sequence, actor: result.actorId }

/** `step` asked of the journal; `prefix` keeps one walk's documents from another's. */
const asked = (journal: Shape, step: Step, prefix: string): Promise<unknown> => {
  const key = documentId(prefix + step.key)
  const asking = (): Effect.Effect<unknown, { readonly _tag: string }> => {
    switch (step._tag) {
      case 'append':
        return Effect.map(journal.append(key, step.op, step.principal), answered)
      case 'batch':
        return Effect.map(journal.appendAll(key, step.ops, step.principal), all =>
          all.map(answered),
        )
      case 'read':
        return Effect.map(
          journal.read(
            key,
            cursor(step.after),
            step.limit === undefined ? undefined : { limit: step.limit },
          ),
          rows => rows.map(plain),
        )
      case 'replay':
        return Effect.gen(function* () {
          const now = yield* journal.epoch(key)
          const answer = yield* journal.replay(key, {
            after: cursor(step.after),
            limit: step.limit,
            epoch: step.epoch === 'none' ? undefined : step.epoch === 'now' ? now : `not ${now}`,
          })
          if (answer.epoch !== now) return `epoch ${answer.epoch}, not ${now}`
          return answer._tag === 'Snapshot'
            ? { reason: answer.reason, cursor: answer.cursor, held: answer.snapshot }
            : {
                operations: answer.operations.map(plain),
                cursor: answer.cursor,
                hasMore: answer.hasMore,
              }
        })
      case 'compact':
        return Effect.as(journal.compact(key, sequence(step.through)), 'done')
      case 'load':
        return Effect.gen(function* () {
          const loaded = yield* journal.load(key)
          return {
            held: loaded.snapshot,
            cursor: loaded.cursor,
            floor: yield* journal.floor(key),
            last: yield* journal.cursor(key),
          }
        })
      case 'reset':
        return Effect.as(journal.reset(key), 'done')
      case 'keys':
        return Effect.map(journal.keys(), keys =>
          keys
            .filter(each => each.startsWith(prefix))
            .map(each => each.slice(prefix.length))
            .sort(),
        )
    }
  }
  return Effect.runPromise(
    asking().pipe(
      Effect.result,
      Effect.map(result => (Result.isSuccess(result) ? result.success : result.failure._tag)),
    ),
  )
}

const keys = ['k', 'K', "it's %_", 'é']
const ids = ['a', 'A', 'b ', 'b', '1', '01', "q'q", 'é', 'e\u0301', '😀', 'x', 'y', 'z']
const drawOp = (draw: Drawer): Op => ({
  id: draw.pick(ids),
  replica: draw.pick(['r', 'R', 's']),
  by: draw.pick([1, 1, 2, 2, 3, -2, 0]),
  text: draw.pick(['', 'one', "o'ne", '😀', 'null']),
})
const drawStep = (draw: Drawer, model: Model): Step => {
  const at = draw.int(0, 1)
  const key = draw.pick([keys[0]!, keys[0]!, ...keys])
  const { rows } = documentOf(model, key)
  const principal = draw.pick(['ada', 'ada', 'Ada', 'guest'])
  // An operation already committed, as it was or with other content.
  const op = (): Op => {
    if (rows.length === 0 || draw.chance(0.75)) return drawOp(draw)
    const prior = draw.pick(rows).op
    return draw.chance(0.7) ? prior : { ...prior, text: `${prior.text}!` }
  }
  const near = () => draw.int(0, rows.length + (draw.chance(0.2) ? 2 : 0))
  const limit = draw.pick([undefined, 1, 2, 5])
  const kind = draw.int(0, 99)
  if (kind < 45) return { _tag: 'append', at, key, op: op(), principal }
  if (kind < 55)
    return {
      _tag: 'batch',
      at,
      key,
      ops: Array.from({ length: draw.int(0, 3) }, op),
      principal,
    }
  if (kind < 65) return { _tag: 'read', at, key, after: near(), limit }
  if (kind < 77)
    return {
      _tag: 'replay',
      at,
      key,
      after: near(),
      limit,
      epoch: draw.pick(['none', 'now', 'now', 'other']),
    }
  if (kind < 84) return { _tag: 'compact', at, key, through: near() }
  if (kind < 95) return { _tag: 'load', at, key }
  if (kind < 97) return { _tag: 'reset', at, key }
  return { _tag: 'keys', at, key }
}

/** The first step `store` answers otherwise than the model, with every step before it. */
const walk = async (
  store: Store,
  seed: number,
  prefix: string,
  count: (what: string) => void,
): Promise<string | undefined> => {
  const draw = drawer(seed)
  const model: Model = new Map()
  const steps: Array<string> = []
  const epochs = new Map<string, string>()
  for (let at = 0; at < 40; at++) {
    const step = drawStep(draw, model)
    steps.push(JSON.stringify(step))
    const want = expected(model, step, store.mode)
    // A batch D1 refuses part way keeps what it committed before.
    const kept =
      typeof want === 'string' && want !== 'done' && (step._tag !== 'batch' || store.mode.batches)
        ? await stored(store)
        : undefined
    const got = await asked(store.journals[step.at]!, step, prefix)
    if (kept !== undefined) {
      const left = await stored(store)
      if (left !== kept)
        return `seed ${seed}\n  ${steps.join('\n  ')}\n  refused, and left\n${left}\n  where there was\n${kept}`
    }
    count(`${step._tag} ${typeof want === 'string' ? want : 'answered'}`)
    if (!same(got, want))
      return `seed ${seed}\n  ${steps.join('\n  ')}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`
    // One epoch while a history is kept, and another after a reset.
    const epoch = await Effect.runPromise(
      store.journals[1 - step.at]!.epoch(documentId(prefix + step.key)),
    )
    const history = `${step.key} ${documentOf(model, step.key).resets}`
    const known = epochs.get(history)
    if (known === undefined ? [...epochs.values()].includes(epoch) : known !== epoch)
      return `seed ${seed}\n  ${steps.join('\n  ')}\n  epoch ${epoch} for ${history}`
    epochs.set(history, epoch)
  }
  return undefined
}

const walked = async (store: Store, times: number) => {
  const counted = new Map<string, number>()
  const found: Array<string> = []
  for (let at = 0; at < times; at++) {
    const broken = await walk(store, SEED + at, `w${at}/`, what =>
      counted.set(what, (counted.get(what) ?? 0) + 1),
    )
    if (broken !== undefined) found.push(broken)
  }
  expect(await store.rows(BROKEN)).toEqual([])
  expect(await store.rows(LOWERED)).toEqual([])
  expect(
    found.length === 0
      ? ''
      : `${found.length} of ${times}\n${[...found].sort((a, b) => a.length - b.length)[0]}`,
  ).toBe('')
  return counted
}

/** Every answer a step has, each drawn: a walk that never meets one says nothing of it. */
const every = [
  'append answered',
  'append IdentityConflictError',
  'append OperationRejectedError',
  'append InvalidOperationError',
  'batch answered',
  'batch OperationRejectedError',
  'read answered',
  'read InvalidCursorError',
  'read CompactedCursorError',
  'replay answered',
  'compact done',
  'compact InvalidCompactionError',
  'load answered',
  'reset done',
  'keys answered',
]

describe('a journal answers as its model does', () => {
  const scope = Effect.runSync(Scope.make())
  const open = async (layerOrMake: Effect.Effect<Shape, unknown, Scope.Scope>) =>
    Effect.runPromise(Effect.provideService(layerOrMake, Scope.Scope, scope))
  let folder: string
  let mf: Miniflare
  let sqlite: Store
  let d1: Store
  let asD1: Store
  const databases = new Set<DatabaseSync>()
  /** What each of `asD1`'s journals sends goes through its lane's gate. */
  const open_: Gate = run => run()
  const gates: [Gate, Gate] = [open_, open_]
  /** What each lane's round trips were, in the order they ended. */
  const trips: Array<{ readonly lane: number; readonly kind: 'read' | 'landed' | 'conflict' }> = []

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'torture-journal-'))
    const file = join(folder, 'journal.db')
    const rowsOf = (database: DatabaseSync): Store['rows'] => {
      databases.add(database)
      return async (text, ...values) => database.prepare(text).all(...values)
    }
    sqlite = {
      journals: [
        await open(makeJournal<Op, Held, string, Op, Held>({ file, ...optionsWith(1) })),
        await open(makeJournal<Op, Held, string, Op, Held>({ file, ...optionsWith(3) })),
      ],
      mode: TRANSACTION,
      rows: rowsOf(new DatabaseSync(file)),
    }
    mf = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response("ok") } }',
      d1Databases: ['DB'],
      host: '127.0.0.1',
      port: 0,
    })
    const db = await mf.getD1Database('DB')
    const over = (db: D1Client.D1ClientConfig['db'], name: string, snapshotEvery: number) => {
      const Defined = Journal.define<Op, Held, string, Op>(name)
      const live = Defined.layer({ ...optionsWith(snapshotEvery), d1: true }).pipe(
        Layer.provide(D1Client.layer({ db })),
      )
      return open(
        Effect.flatMap(Layer.build(live), context =>
          Effect.provide(
            Effect.gen(function* () {
              return yield* Defined.tag
            }),
            context,
          ),
        ),
      )
    }
    d1 = {
      journals: [await over(db, 'torture/One', 1), await over(db, 'torture/Other', 3)],
      mode: D1,
      rows: async (text, ...values) =>
        (
          await db
            .prepare(text)
            .bind(...values)
            .all<Record<string, unknown>>()
        ).results,
    }
    const lite = new DatabaseSync(':memory:')
    // Beneath the gate, so a trip is noted when it is let through.
    const noted = (at: 0 | 1) => {
      const db = liteD1(lite)
      return {
        prepare: (text: string) => db.prepare(text),
        batch: async (each: ReadonlyArray<object>) => {
          const changes = () => lite.prepare('SELECT total_changes() AS n').get()!['n']
          const before = changes()
          try {
            const answers = await db.batch(each)
            // A batch may only read: the journal asks all a decision reads in one.
            trips.push({ lane: at, kind: changes() === before ? 'read' : 'landed' })
            return answers
          } catch (error) {
            trips.push({ lane: at, kind: 'conflict' })
            throw error
          }
        },
      }
    }
    const lane = (at: 0 | 1) =>
      gated(noted(at), run =>
        gates[at](async () => {
          const before = trips.length
          const answer = await run()
          if (trips.length === before) trips.push({ lane: at, kind: 'read' })
          return answer
        }),
      )
    asD1 = {
      journals: [
        await over(lane(0), 'torture/OneAsD1', 1),
        await over(lane(1), 'torture/OtherAsD1', 3),
      ],
      mode: D1,
      rows: rowsOf(lite),
    }
  }, 120_000)

  afterAll(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    await mf.dispose()
    for (const database of databases) database.close()
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  })

  it('node:sqlite', async () => {
    const counted = await walked(sqlite, 30 * TIMES)
    expect(every.filter(what => !counted.has(what))).toEqual([])
  }, 600_000)

  // Seed 210790547: a retry can reuse every cache key of a rolled-back prefix.
  it.each([0, 1])(
    'SQLite journal %i judges a reused batch prefix from its new contents',
    async at => {
      const journal = sqlite.journals[at]!
      const key = documentId(`rollback/${at}`)
      const first = { id: 'a', replica: 'r', by: 3, text: 'discarded' }
      const next = { id: 'b', replica: 'r', by: 0, text: 'second' }
      // Both snapshot schedules write at sequence three.
      await Effect.runPromise(
        sqlite.journals[1]!.appendAll(
          key,
          ['x', 'y'].map(id => ({ id, replica: 'seed', by: 2, text: id })),
          'ada',
        ),
      )
      const refused = await Effect.runPromise(
        Effect.result(journal.appendAll(key, [first, next], 'ada')),
      )
      expect(refused).toMatchObject({ _tag: 'Failure', failure: { _tag: 'InvalidOperationError' } })
      await Effect.runPromise(
        sqlite.journals[1 - at]!.append(key, { ...first, by: -2, text: 'kept' }, 'guest'),
      )
      expect(await Effect.runPromise(journal.load(key))).toEqual({
        cursor: 3,
        snapshot: { total: 2, texts: ['x', 'y', 'kept'] },
      })
    },
  )

  it('SQLite discards every journal’s cached state when the outer transaction rolls back', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const journal = makeJournalOn<Op, Held, string, Op, Held>(optionsWith(3))
        const writer = yield* journal
        const reader = yield* journal
        const compactor = yield* journal
        const retry = yield* journal
        const key = documentId('savepoint')
        yield* writer.epoch(key)
        const first = { id: 'a', replica: 'r', by: 3, text: 'discarded' }
        const rolledBack = yield* Effect.result(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* writer.append(key, first, 'ada')
              yield* reader.load(key)
              yield* compactor.compact(key, sequence(1))
              return yield* Effect.fail('abort')
            }),
          ),
        )
        expect(rolledBack).toEqual(Result.fail('abort'))
        yield* retry.append(key, { ...first, by: -2, text: 'kept' }, 'ada')
        const expected = { cursor: 1, snapshot: { total: -2, texts: ['kept'] } }
        // Match the snapshot cursor each journal saw before the rollback.
        expect(yield* writer.load(key)).toEqual(expected)
        expect(yield* reader.load(key)).toEqual(expected)
        yield* retry.compact(key, sequence(1))
        expect(yield* compactor.load(key)).toEqual(expected)
      }).pipe(Effect.scoped, Effect.provide(SqliteClient.layer({ filename: ':memory:' }))),
    )
  })

  it('node:sqlite as D1', async () => {
    const counted = await walked(asD1, 30 * TIMES)
    expect(every.filter(what => !counted.has(what))).toEqual([])
  }, 600_000)

  it('D1', async () => {
    await walked(d1, 3 * TIMES)
  }, 600_000)

  it.each(['node:sqlite', 'node:sqlite as D1', 'D1'] as const)(
    '%s: a replica belongs to the first actor to commit from it, not to one refused before',
    async name => {
      const store = { 'node:sqlite': sqlite, 'node:sqlite as D1': asD1, D1: d1 }[name]
      const sent = (id: string, by: number, principal: string) =>
        asked(
          store.journals[0]!,
          { _tag: 'append', at: 0, key: 'k', op: { id, replica: 'r', by, text: '' }, principal },
          'first/',
        )
      expect(await sent('a', 0, 'guest')).toBe('InvalidOperationError')
      expect(await sent('b', 1, 'ada')).toMatchObject({ actor: 'ada' })
      expect(await sent('c', 2, 'guest')).toBe('OperationRejectedError')
    },
  )

  it.each(['node:sqlite', 'node:sqlite as D1', 'D1'] as const)(
    '%s: an operation whose snapshot will not encode leaves nothing',
    async name => {
      const store = { 'node:sqlite': sqlite, 'node:sqlite as D1': asD1, D1: d1 }[name]
      const before = await stored(store)
      const op = { id: 'a', replica: 'r', by: UNSTORABLE, text: '' }
      const step: Step = { _tag: 'append', at: 0, key: 'k', op, principal: 'ada' }
      expect(await asked(store.journals[0]!, step, 'snapshot/')).toBe('InvalidOperationError')
      expect(await stored(store)).toBe(before)
    },
  )

  it.each(['node:sqlite', 'node:sqlite as D1', 'D1'] as const)(
    '%s: a journal that held a state sees another history of the same length',
    async name => {
      const store = { 'node:sqlite': sqlite, 'node:sqlite as D1': asD1, D1: d1 }[name]
      const [one, other] = store.journals
      // Three: where both journals write their snapshot, so the two states differ in no number.
      const three = async (journal: Shape, text: string) => {
        for (const id of ['a', 'b', 'c'])
          await asked(
            journal,
            {
              _tag: 'append',
              at: 0,
              key: 'k',
              op: { id, replica: 'r', by: 1, text },
              principal: 'ada',
            },
            'again/',
          )
      }
      await three(one!, 'old')
      await asked(other!, { _tag: 'reset', at: 1, key: 'k' }, 'again/')
      await three(other!, 'new')
      expect(await asked(one!, { _tag: 'load', at: 0, key: 'k' }, 'again/')).toMatchObject({
        held: { total: 3, texts: ['new', 'new', 'new'] },
      })
    },
  )

  // The first is the walk's own find (seed 129777165): the snapshot stored is one operation behind,
  // so a reset between the read of it and of the operations since left a total of 1, which a guest
  // may not add to, where the document held 2 and then nothing.
  const op = (id: string, replica: string, by: number, text = ''): Op => ({ id, replica, by, text })
  const appends = (at: number, principal: string, sent: Op): Step => ({
    _tag: 'append',
    at,
    key: 'k',
    op: sent,
    principal,
  })
  const three: ReadonlyArray<Step> = [
    appends(1, 'ada', op('before 0', 's', 2, 'null')),
    appends(0, 'ada', op('before 1', 'r', -1, 'null')),
    appends(1, 'ada', op('before 2', 'r', 1)),
  ]
  const mine = appends(0, 'guest', op('m', 'R', 4, 'null'))
  const compaction = (at: number, through: number): Step => ({
    _tag: 'compact',
    at,
    key: 'k',
    through,
  })
  const reset: Step = { _tag: 'reset', at: 1, key: 'k' }
  const reading = (after: number): Step => ({ _tag: 'read', at: 0, key: 'k', after, limit: 9 })
  const again = appends(1, 'ada', op('z', 's', 2))
  /** A step, what another journal does before one of its round trips, and what the document held before both. */
  type Met = readonly [
    name: string,
    asked: Step,
    between: ReadonlyArray<Step>,
    before: ReadonlyArray<Step>,
  ]
  const loading: Step = { _tag: 'load', at: 0, key: 'k' }
  it.each<Met>([
    ['an append and a reset', mine, [reset], three],
    ['an append and a compaction', mine, [compaction(1, 3)], three],
    ['an append and itself, sent again', mine, [{ ...mine, at: 1 }], three],
    ['an append and another from its replica', mine, [appends(1, 'Ada', op('n', 'R', 1))], three],
    // The reset takes the epoch and the operations and keeps whose the replica is, so where the
    // document had no epoch to be read, the binding is all that is left to refuse the append.
    [
      'a first append and another from its replica, then a reset',
      mine,
      [appends(1, 'Ada', op('n', 'R', 1)), reset],
      [],
    ],
    ['a load and a reset', loading, [reset], three],
    ['a load and a compaction', loading, [compaction(1, 3)], three],
    ['a load and an append', loading, [again], three],
    ['a read and a reset', reading(2), [reset], three],
    ['a read and a compaction', reading(1), [compaction(1, 2)], three],
    ['a compaction and a reset with an append after it', compaction(0, 3), [reset, again], three],
  ])(
    'node:sqlite as D1: %s, met before each round trip, end as one order does',
    async (name, first, between, before) => {
      const last: ReadonlyArray<Step> = [
        { _tag: 'load', at: 1, key: 'k' },
        { _tag: 'load', at: 0, key: 'k' },
        { _tag: 'read', at: 0, key: 'k', after: 0, limit: undefined },
      ]
      // A load is asked with the floor and the last sequence after it: what the one call answers is compared.
      const one = (answer: unknown) =>
        first._tag === 'load' && typeof answer === 'object'
          ? { ...answer, floor: 0, last: 0 }
          : answer
      const inOrder = (steps: ReadonlyArray<Step>) => {
        const model: Model = new Map()
        for (const step of before) expected(model, step, D1)
        const said = new Map(steps.map(step => [step, expected(model, step, D1)]))
        return JSON.stringify([
          one(said.get(first)),
          ...last.map(step => expected(model, step, D1)),
        ])
      }
      const orders = between.flatMap((_, at) => [
        inOrder([...between.slice(0, at), first, ...between.slice(at)]),
      ])
      orders.push(inOrder([...between, first]))
      let met = true
      for (let trip = 0; met; trip++) {
        const prefix = `${name} ${trip}/`
        for (const step of before) await asked(asD1.journals[step.at]!, step, prefix)
        met = false
        let trips = 0
        gates[0] = async run => {
          if (trips++ === trip) {
            met = true
            for (const step of between) await asked(asD1.journals[1]!, step, prefix)
          }
          return run()
        }
        const said = await asked(asD1.journals[0]!, first, prefix)
        gates[0] = open_
        if (!met) for (const step of between) await asked(asD1.journals[1]!, step, prefix)
        const read: Array<unknown> = [one(said)]
        for (const step of last) read.push(await asked(asD1.journals[step.at]!, step, prefix))
        expect(orders, `before round trip ${trip}`).toContain(JSON.stringify(read))
        expect(trip).toBeLessThan(20)
      }
    },
  )

  it('node:sqlite as D1: a replay met by a reset before each round trip gives the snapshot of the epoch it names', async () => {
    const key = documentId('replayed/k')
    const [one, other] = asD1.journals
    const textOf = new Map<string, string>()
    const begin = async (text: string) => {
      await Effect.runPromise(other!.reset(key))
      await Effect.runPromise(other!.append(key, op(text, 'r', 1, text), 'ada'))
      textOf.set(await Effect.runPromise(other!.epoch(key)), text)
    }
    await begin('first')
    let histories = 0
    gates[0] = async run => {
      if (histories < 60) await begin(`history ${histories++}`)
      return run()
    }
    const answer = await Effect.runPromise(one!.replay(key, { after: cursor(0), epoch: 'gone' }))
    gates[0] = open_
    expect(histories).toBeGreaterThan(1)
    expect(answer).toMatchObject({
      _tag: 'Snapshot',
      snapshot: { texts: [textOf.get(answer.epoch)] },
    })
  })

  /** Two steps at once on `store`, against both orders of them. */
  const raced = async (
    store: Store,
    times: number,
    together: (
      draw: Drawer,
      steps: ReadonlyArray<() => Promise<unknown>>,
    ) => Promise<ReadonlyArray<unknown>>,
    least: Readonly<Record<string, number>> = {},
  ) => {
    const draw = drawer(SEED + 500)
    const found: Array<string> = []
    const counted = {
      'both landed': 0,
      'one replica, two actors': 0,
      met: 0,
      'a batch refused': 0,
      'sent twice, and met': 0,
    }
    const walk = walkUntil(times, () =>
      Object.fromEntries(
        Object.entries(counted).map(([name, met]) => [name, [met, least[name] ?? 0]]),
      ),
    )
    for (const at of walk) {
      const prefix = `r${at}/`
      const before: ReadonlyArray<Step> = Array.from({ length: draw.int(0, 5) }, (_, each) => ({
        _tag: 'append',
        at: draw.int(0, 1),
        key: 'k',
        op: { ...drawOp(draw), id: `before ${each}`, by: draw.int(-1, 2) || 1 },
        principal: 'ada',
      }))
      const race = [0, 1].map(lane => ({
        _tag: 'append' as const,
        at: lane,
        key: 'k',
        op: { ...drawOp(draw), id: draw.pick(['m', 'n']), by: draw.int(0, 6) },
        principal: draw.pick(['ada', 'Ada', 'guest']),
      }))
      const [left, right] = race
      const other = draw.int(0, 11)
      // One operation, sent again before its first sending was answered.
      const twice = other > 9
      const compact = (at: number): Step => ({
        _tag: 'compact',
        at,
        key: 'k',
        through: draw.int(0, before.length),
      })
      const steps: ReadonlyArray<Step> =
        other < 6
          ? race
          : other < 8
            ? [left!, { _tag: 'reset', at: 1, key: 'k' }]
            : twice
              ? [left!, { ...left!, at: 1 }]
              : [draw.chance(0.4) ? compact(0) : left!, compact(1)]
      if (
        steps === race &&
        left!.op.replica === right!.op.replica &&
        left!.principal !== right!.principal
      )
        counted['one replica, two actors']++
      const last: ReadonlyArray<Step> = [
        { _tag: 'load', at: 0, key: 'k' },
        { _tag: 'read', at: 0, key: 'k', after: 0, limit: undefined },
        { _tag: 'keys', at: 0, key: 'k' },
      ]
      const inOrder = (order: ReadonlyArray<number>) => {
        const model: Model = new Map()
        for (const step of before) expected(model, step, D1)
        const said: Array<unknown> = []
        for (const lane of order) said[lane] = expected(model, steps[lane]!, D1)
        const bound = [...documentOf(model, 'k').bound].sort(([a], [b]) => (a < b ? -1 : 1))
        return JSON.stringify([said, bound, ...last.map(step => expected(model, step, D1))])
      }
      const orders = [inOrder([0, 1]), inOrder([1, 0])]
      for (const step of before) await asked(store.journals[step.at]!, step, prefix)
      trips.length = 0
      const said = await together(
        draw,
        steps.map(step => () => asked(store.journals[step.at]!, step, prefix)),
      )
      // Met: one lane's write landed after the other had read, and before it wrote or was refused.
      const met = [0, 1].some(lane => {
        const from = trips.findIndex(trip => trip.lane === lane)
        const write = trips.findIndex(trip => trip.lane === lane && trip.kind !== 'read')
        const to = write < 0 ? trips.map(trip => trip.lane).lastIndexOf(lane) : write
        return trips.slice(from, to).some(trip => trip.lane !== lane && trip.kind === 'landed')
      })
      if (met) counted[twice ? 'sent twice, and met' : 'met']++
      if (!twice && trips.some(({ kind }) => kind === 'conflict')) counted['a batch refused']++
      const broken = [...(await store.rows(BROKEN)), ...(await store.rows(LOWERED))]
      if (broken.length > 0)
        found.push(
          `${JSON.stringify(steps)}\n  a history with a gap, or a floor below what is gone`,
        )
      const bound = (
        await store.rows(
          'SELECT replica_id, actor_id FROM replicas WHERE key = ? ORDER BY replica_id',
          `${prefix}k`,
        )
      ).map(row => Object.values(row))
      for (const reader of [0, 1]) {
        const read: Array<unknown> = []
        for (const step of last) read.push(await asked(store.journals[reader]!, step, prefix))
        const got = JSON.stringify([said, bound, ...read])
        // A loser may meet the winner's replica before its id: either refusal says it was refused.
        const refusals = (text: string) =>
          text.replace(/"IdentityConflictError"/g, '"OperationRejectedError"')
        if (orders.map(refusals).includes(refusals(got))) continue
        found.push(
          `${JSON.stringify(before)}\n  ${JSON.stringify(steps)}\n  got   ${got}\n  first ${orders[0]}\n  other ${orders[1]}`,
        )
      }
      if (!twice && said.every(answer => typeof answer !== 'string')) counted['both landed']++
    }
    expect(found.length === 0 ? '' : `${found.length} faults\n${found[0]}`).toBe('')
    expect(walk.short()).toEqual([])
  }

  it('node:sqlite as D1: two at once, of appends, resets and compactions, end as one order of them does', async () => {
    await raced(
      asD1,
      1_200 * TIMES,
      async (draw, steps) => {
        const { through, both } = turnstile(draw.next)
        gates[0] = through(0)
        gates[1] = through(1)
        try {
          return await both(steps)
        } finally {
          gates.fill(open_)
        }
      },
      {
        met: 201,
        'a batch refused': 101,
        'both landed': 31,
        'one replica, two actors': 61,
        'sent twice, and met': 41,
      },
    )
  }, 600_000)

  it('D1: two at once, of appends, resets and compactions, end as one order of them does', async () => {
    await raced(d1, 8 * TIMES, (_, steps) => Promise.all(steps.map(step => step())))
  }, 600_000)
})
