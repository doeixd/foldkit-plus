/**
 * Torture: random programs of declared writes over one Entity (sets,
 * increments, decrements, computed fields, links, `expect`, `when`,
 * `becomes`, invariants over the row and over the change, inserts and
 * deletes) sent to `RemoteServer.memoryWriter`, which is the reference, and
 * to this package's writer on SQLite and on Postgres (PGlite). After each
 * write the answers and every row left are the same. A write one of them
 * refuses where it is registered is left out for all, and counted.
 *
 * A write is then sent again under its operation id: a writer with a ledger
 * answers as it did, and changes nothing.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * programs. Broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/torture-writers.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { appendFileSync } from 'node:fs'
import { inspect } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import {
  bigint as pgBigint,
  boolean as pgBoolean,
  doublePrecision,
  pgTable,
  primaryKey as pgPrimaryKey,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Cause, Effect, Logger, Option, type Layer } from 'effect'
import { Remote } from 'foldkit-remote'
import { RemoteServer, type EntityWriter } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from '../src/index.js'
import {
  domainOf,
  drawProgram,
  drawer,
  insertOf,
  mutationOf,
  oneWrite,
  ownerIds,
  smallerProgram,
  type Domain,
  type Program,
  type Said,
  type Sent,
} from './support/tortureWrites.js'

postgres()

const asked = process.env['SQL_TORTURE_SEED']
const SEED =
  asked === undefined
    ? 20261225
    : asked === 'random'
      ? Math.floor(Math.random() * 2 ** 31)
      : Number(asked)
const PROGRAMS = Math.round(60 * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))
const LENGTH = 20

/** How the writers are made: whether each moves the revision on itself, and whether SQL's keeps a ledger. */
interface Mode {
  readonly moves: boolean
  readonly ledger: boolean
}

type Stored = Readonly<Record<string, unknown>>
/** One writer over a store of its own. */
interface Backend {
  /** Which writes of the program it registers: the rest it refuses by name. */
  readonly takes: ReadonlySet<string>
  readonly refused: ReadonlyArray<string>
  readonly send: (sent: Sent, name: string, operation: string) => Promise<unknown>
  readonly rows: () => Promise<ReadonlyArray<Stored>>
}
interface Mutations {
  readonly [name: string]: {
    readonly mutation: Parameters<typeof RemoteServer.write>[0]
    readonly keys: ReadonlyArray<string>
  }
}

const bytes = new TextEncoder()
const read = new TextDecoder()
/** Text as a database holds it: a lone surrogate is U+FFFD. */
const heldText = (text: string) => read.decode(bytes.encode(text))

const wellFormed = (value: unknown): unknown =>
  typeof value === 'string'
    ? heldText(value)
    : Object.is(value, -0)
      ? 0
      : Array.isArray(value)
        ? value.map(wellFormed)
        : typeof value === 'object' && value !== null
          ? Object.fromEntries(
              Object.entries(value)
                .sort(([left], [right]) => (left < right ? -1 : 1))
                // An incident names one failure in one server's log.
                .map(([key, each]) => [key, key === 'incident' ? 'logged' : wellFormed(each)]),
            )
          : value

const sorted = (rows: ReadonlyArray<Stored>): ReadonlyArray<Stored> =>
  rows
    .map(row => wellFormed(row) as Stored)
    .sort((left, right) => (String(left['id']) < String(right['id']) ? -1 : 1))

/** What the client is told, as the wire carries it; a server's own failure says nothing of why. */
const told = (answer: unknown): unknown => wellFormed(JSON.parse(JSON.stringify(answer)))

/** What the servers logged of the last write: its incident's cause, for a report. */
let logged = ''
const quiet = Logger.layer([
  Logger.make(({ message, cause }) => {
    logged = `${inspect(message, { depth: 6 })} ${Cause.pretty(cause)}`
  }),
])

const mutationsOf = (domain: Domain, program: Program): Mutations => {
  const made: Record<string, Mutations[string]> = { Insert: insertOf(domain) as never }
  program.writes.forEach((write, at) => {
    try {
      made[`Write${at}`] = mutationOf(domain, write, at) as never
    } catch {
      // A builder refuses it where it is declared: no writer is asked.
    }
  })
  return made
}

const registering = <P, R>(mutations: Mutations, through: EntityWriter<P, R>) => {
  const refused: Array<string> = []
  const sources = Object.entries(mutations).flatMap(([name, { mutation }]) => {
    try {
      return [[name, RemoteServer.write(mutation, through as never)] as const]
    } catch (error) {
      refused.push(String(error))
      return []
    }
  })
  return {
    refused,
    takes: new Set(sources.map(([name]) => name)),
    sources: sources.map(([, source]) => source),
  }
}

const request = (mutations: Mutations, name: string, sent: Sent, revision: unknown) => {
  const given: Stored = {
    ...sent.input,
    id: sent.id,
    revision: sent.by === 'Insert' ? 1 : (typeof revision === 'number' ? revision : 0) + sent.stale,
  }
  return Object.fromEntries(mutations[name]!.keys.map(key => [key, given[key]]))
}

const withRefs = ({ ownerId, shelfId, ...row }: Stored): Stored => ({
  ...row,
  owner: `Owner:${String(ownerId)}`,
  shelf: shelfId === null ? null : `Owner:${String(shelfId)}`,
})

const inMemory = (domain: Domain, program: Program, mode: Mode): Backend => {
  const mutations = mutationsOf(domain, program)
  let registered: ReturnType<typeof registering> | undefined
  const backend = RemoteServer.memory({
    domain: Remote.define({
      entities: [domain.Owner, domain.Item],
      mutations: Object.values(mutations).map(({ mutation }) => mutation) as never,
    }),
    rows: {
      Owner: ownerIds.map(id => ({ id })),
      Item: program.rows.map(withRefs) as never,
    },
    mutations: store => {
      registered = registering(
        mutations,
        RemoteServer.memoryWriter(store, domain.Item, mode.moves ? { revision: 'revision' } : {}),
      )
      return registered.sources as never
    },
  })
  const handlers = RemoteServer.handlers(backend.server, undefined)
  const rows = async () => sorted(backend.rows('Item'))
  return {
    takes: registered!.takes,
    refused: registered!.refused,
    rows,
    send: async (sent, name, operation) => {
      const row = backend.rows('Item').find(({ id }) => id === sent.id)
      return told(
        await Effect.runPromise(
          handlers
            .FoldkitRemoteMutate({
              requestId: operation,
              mutation: name,
              input: request(mutations, name, sent, row?.['revision']),
              operation,
            })
            .pipe(Effect.result, Effect.provide(quiet)),
        ),
      )
    },
  }
}

const sqliteTables = {
  owners: sqliteTable('owners', { id: text('id').primaryKey() }),
  items: sqliteTable('items', {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    label: text('label').notNull(),
    note: text('note'),
    status: text('status').notNull(),
    qty: integer('qty').notNull(),
    held: integer('held').notNull(),
    weight: real('weight').notNull(),
    flag: integer('flag', { mode: 'boolean' }).notNull(),
    revision: integer('revision').notNull(),
    ownerId: text('owner_id').notNull(),
    shelfId: text('shelf_id'),
  }),
  ledger: sqliteTable(
    'write_ledger',
    {
      scope: text('scope').notNull(),
      operation: text('operation').notNull(),
      target: text('target').notNull(),
      answer: text('answer').notNull(),
      at: integer('at').notNull(),
      request: text('request'),
    },
    table => [primaryKey({ columns: [table.scope, table.operation, table.target] })],
  ),
}
const pgTables = {
  owners: pgTable('owners', { id: pgText('id').primaryKey() }),
  items: pgTable('items', {
    id: pgText('id').primaryKey(),
    name: pgText('name').notNull(),
    label: pgText('label').notNull(),
    note: pgText('note'),
    status: pgText('status').notNull(),
    qty: pgBigint('qty', { mode: 'number' }).notNull(),
    held: pgBigint('held', { mode: 'number' }).notNull(),
    weight: doublePrecision('weight').notNull(),
    flag: pgBoolean('flag').notNull(),
    revision: pgBigint('revision', { mode: 'number' }).notNull(),
    ownerId: pgText('owner_id').notNull(),
    shelfId: pgText('shelf_id'),
  }),
  ledger: pgTable(
    'write_ledger',
    {
      scope: pgText('scope').notNull(),
      operation: pgText('operation').notNull(),
      target: pgText('target').notNull(),
      answer: pgText('answer').notNull(),
      at: pgBigint('at', { mode: 'number' }).notNull(),
      request: pgText('request'),
    },
    table => [pgPrimaryKey({ columns: [table.scope, table.operation, table.target] })],
  ),
}
const schemaOf = (int: string, float: string, bool: string) => [
  'create table owners (id text primary key)',
  `create table items (id text primary key, name text not null, label text not null, note text,
    status text not null, qty ${int} not null, held ${int} not null, weight ${float} not null,
    flag ${bool} not null, revision ${int} not null, owner_id text not null references owners(id),
    shelf_id text references owners(id))`,
  `create table write_ledger (scope text not null, operation text not null, target text not null,
    answer text not null, at bigint not null, request text, primary key (scope, operation, target))`,
]
const columns = [
  'id',
  'name',
  'label',
  'note',
  'status',
  'qty',
  'held',
  'weight',
  'flag',
  'revision',
  'ownerId',
  'shelfId',
]

const overDrizzle = (
  domain: Domain,
  program: Program,
  mode: Mode,
  tables: typeof sqliteTables | typeof pgTables,
  layer: Layer.Layer<DrizzleDatabase>,
  read: () => Promise<ReadonlyArray<Stored>>,
): Backend => {
  const mutations = mutationsOf(domain, program)
  const { owners, items, ledger } = tables
  const Db = bind(
    { Owner: domain.Owner, Item: domain.Item },
    {
      Owner: { table: owners },
      Item: {
        table: items,
        relations: {
          owner: { field: items.ownerId },
          shelf: { field: items.shelfId, optional: true },
        },
      },
    },
  )
  const registered = registering(
    mutations,
    writer<undefined>(Db.Item, {
      ...(mode.ledger ? { ledger: { table: ledger, scope: () => 'all' } } : {}),
      ...(mode.moves ? { revision: 'revision' } : {}),
    }),
  )
  const server = RemoteServer.make<undefined, DrizzleDatabase>({
    entities: [source(Db.Owner), source(Db.Item)],
    mutations: registered.sources as never,
  })
  const handlers = RemoteServer.handlers(server, undefined)
  const rows = async () =>
    sorted(
      (await read()).map(({ owner_id, shelf_id, ...row }) =>
        withRefs({
          ...row,
          flag: row['flag'] === 1 || row['flag'] === true,
          ownerId: owner_id,
          shelfId: shelf_id,
        }),
      ),
    )
  return {
    takes: registered.takes,
    refused: registered.refused,
    rows,
    send: async (sent, name, operation) => {
      const row = (await read()).find(({ id }) => id === sent.id)
      return told(
        await Effect.runPromise(
          handlers
            .FoldkitRemoteMutate({
              requestId: operation,
              mutation: name,
              input: request(mutations, name, sent, row?.['revision']),
              operation,
            })
            .pipe(Effect.result, Effect.provide(layer), Effect.provide(quiet)),
        ),
      )
    },
  }
}

const overSqlite = (domain: Domain, program: Program, mode: Mode): Backend => {
  const database = new DatabaseSync(':memory:')
  for (const statement of schemaOf('integer', 'real', 'integer')) database.exec(statement)
  for (const id of ownerIds) database.prepare('insert into owners values (?)').run(id)
  const insert = database.prepare(`insert into items values (${columns.map(() => '?').join(', ')})`)
  for (const row of program.rows) {
    insert.run(
      ...columns.map(key => {
        const value = row[key]
        return typeof value === 'boolean' ? Number(value) : (value as string | number | null)
      }),
    )
  }
  return overDrizzle(
    domain,
    program,
    mode,
    sqliteTables,
    databaseLayer(drizzle({ client: database })),
    async () => database.prepare('select * from items').all(),
  )
}

let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  for (const statement of schemaOf('bigint', 'double precision', 'boolean')) {
    await pglite.exec(statement)
  }
  for (const id of ownerIds) await pglite.query('insert into owners values ($1)', [id])
}, 60_000)
afterAll(() => pglite.close())

const overPostgres = async (domain: Domain, program: Program, mode: Mode): Promise<Backend> => {
  await pglite.exec('delete from items; delete from write_ledger')
  for (const row of program.rows) {
    await pglite.query(
      `insert into items values (${columns.map((_, at) => `$${at + 1}`).join(', ')})`,
      columns.map(key => (typeof row[key] === 'string' ? heldText(row[key]) : row[key])),
    )
  }
  return overDrizzle(
    domain,
    program,
    mode,
    pgTables,
    databaseLayer(drizzlePg({ client: pglite })),
    async () => (await pglite.query<Stored>('select * from items')).rows,
  )
}

/** One write sent, with what the memory writer and the database's writer said of it. */
interface Answered {
  readonly program: Program
  readonly sent: Sent
  readonly row: Stored | undefined
  readonly want: string
  readonly got: string
  /** What each side logged of a failure of its own. */
  readonly memoryLog: string
  readonly databaseLog: string
}
const given = (at: string): Said => ({ k: 'i', at })
const past = (value: unknown) => Math.abs(Number(value)) > Number.MAX_SAFE_INTEGER

/**
 * Faults found here that are not repaired yet, each the exact shape left out
 * of the comparison. When a fault is repaired its own
 * `it.fails` below goes red: remove the entry.
 */
const openFaults: ReadonlyArray<{
  readonly id: string
  readonly owner: string
  readonly is: (answered: Answered) => boolean
  /** Its smallest program. */
  readonly program: Program
}> = [
  {
    id: 'W1: an increment of a real past ±(2^53−1) is refused in memory and stored by SQL',
    program: oneWrite({ increments: ['weight'] }, { by_weight: 1e300 }),
    owner: 'packages/remote-drizzle/src/index.ts, incrementsOf and movedOf',
    is: ({ program, sent, row, want, got }) => {
      if (sent.by === 'Insert' || row === undefined || !want.includes('"incident"')) return false
      const { increments, decrements } = program.writes[sent.by]!
      if (![...increments, ...decrements].includes('weight')) return false
      const by = Number(sent.input['by_weight'])
      return got.includes('"Success"') && [row['weight'], by, Number(row['weight']) + by].some(past)
    },
  },
  {
    id: 'W2: a value the write alone refuses is a server failure before the row is asked whether it is there, moved on or unmet',
    program: oneWrite(
      { computes: [['held', { k: 'op', op: 'add', args: [given('n'), given('n')] }]] },
      { n: Number.MAX_SAFE_INTEGER },
      [],
      'gone',
    ),
    owner: 'packages/remote-drizzle/src/index.ts, update',
    is: ({ want, databaseLog }) =>
      databaseLog.includes('QueryCompileError') &&
      ['"Conflict"', '"No Item', '"Unmet"'].some(each => want.includes(each)),
  },
  {
    id: 'W3: a delete whose precondition evaluation refuses is a server failure in memory and Unmet from SQL',
    program: oneWrite(
      {
        kind: 'Delete',
        when: Option.some({
          k: 'op',
          op: 'isNull',
          args: [{ k: 'op', op: 'add', args: [given('n'), { k: 'r', at: 'qty' }] }],
        }),
      },
      { n: Number.MAX_SAFE_INTEGER },
    ),
    owner: 'packages/remote-drizzle/src/index.ts, delete',
    is: ({ program, sent, got, memoryLog }) =>
      sent.by !== 'Insert' &&
      program.writes[sent.by]!.kind === 'Delete' &&
      memoryLog.includes('precondition could not be judged') &&
      got.includes('"Unmet"'),
  },
  {
    id: 'W4: a precondition SQL cannot state is taken where the write is registered and fails when it is sent',
    program: oneWrite(
      {
        sets: ['flag'],
        when: Option.some({
          k: 'op',
          op: 'lte',
          args: [
            { k: 'r', at: 'held' },
            { k: 'lit', value: 1.5 },
          ],
        }),
      },
      { flag: true },
    ),
    owner: 'packages/remote-drizzle/src/index.ts, refuses',
    is: ({ databaseLog }) =>
      databaseLog.includes('QueryCompileError') &&
      databaseLog.includes("Item's write precondition"),
  },
  {
    id: 'W5: a fraction set in a real field an invariant compares with an integer field always fails',
    program: oneWrite({ sets: ['weight'] }, { weight: 2.5 }, [
      {
        before: false,
        holds: {
          k: 'op',
          op: 'lte',
          args: [
            { k: 'r', at: 'qty' },
            { k: 'r', at: 'weight' },
          ],
        },
      },
    ]),
    owner: 'packages/remote-drizzle/src/index.ts, holdingInvariants',
    is: ({ databaseLog }) =>
      databaseLog.includes('a fraction beside an integer column') &&
      /Item's (invariant|becomes)/.test(databaseLog),
  },
]

/**
 * With no ledger a row already holding what a write sets is taken for its
 * retry, whatever its `when` or an invariant over the change says. A ledger
 * knows the operation is new, so SQL judges it: the one answer the two may
 * differ in.
 */
const guessed = ({ program, sent, row, want, got }: Answered): boolean => {
  if (sent.by === 'Insert' || row === undefined || !want.includes('"Success"')) return false
  const { sets, links, increments, decrements, computes } = program.writes[sent.by]!
  const given = withRefs(sent.input)
  return (
    increments.length + decrements.length + computes.length === 0 &&
    [...sets, ...links].every(
      name => JSON.stringify(wellFormed(given[name])) === JSON.stringify(row[name]),
    ) &&
    ['"Unmet"', '"Invalid"'].some(each => got.includes(each))
  )
}

const databases = [
  ['SQLite', overSqlite],
  ['Postgres', overPostgres],
] as const

const counts = new Map<string, number>()
const count = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1)

/** The tag a refusal or an answer goes by, to count what was drawn. */
const tagOf = (answer: unknown): string => {
  const { _tag, failure } = answer as {
    _tag: string
    failure?: { _tag?: string; refusal?: { _tag?: string } }
  }
  return _tag === 'Success' ? _tag : (failure?.refusal?._tag ?? failure?._tag ?? _tag)
}

/** The first write the two answer apart on, or leave other rows after; none where they agree. */
const parting = async (
  program: Program,
  mode: Mode,
  open: (domain: Domain, program: Program, mode: Mode) => Backend | Promise<Backend>,
  counting: boolean,
  faults = openFaults,
): Promise<string | undefined> => {
  const memory = inMemory(domainOf(program), program, mode)
  let database: Backend
  try {
    database = await open(domainOf(program), program, mode)
  } catch (error) {
    // A writer is not made over an invariant its database cannot judge, and says which.
    if (!(error instanceof Error) || error.name !== 'QueryCompileError') throw error
    if (counting) count(`no writer: ${error.message.replace(/"[^"]*"/g, '…').slice(0, 160)}`)
    return undefined
  }
  if (counting) {
    for (const refused of [...memory.refused, ...database.refused]) {
      count(`refused: ${refused.replace(/"[^"]*"|Write\d/g, '…').slice(0, 160)}`)
    }
  }
  for (const [at, sent] of program.sends.entries()) {
    const name = sent.by === 'Insert' ? 'Insert' : `Write${sent.by}`
    if (!memory.takes.has(name) || !database.takes.has(name)) continue
    const row = (await memory.rows()).find(({ id }) => id === sent.id)
    logged = ''
    const want = await memory.send(sent, name, `op${at}`)
    const memoryLog = logged
    logged = ''
    const got = await database.send(sent, name, `op${at}`)
    const left = JSON.stringify(await memory.rows())
    const held = JSON.stringify(await database.rows())
    if (counting) count(`${name === 'Insert' ? name : 'Write'} ${tagOf(want)}`)
    const answered: Answered = {
      program,
      sent,
      row,
      want: JSON.stringify(want),
      got: JSON.stringify(got),
      memoryLog,
      databaseLog: logged,
    }
    if (mode.ledger && guessed(answered)) {
      if (counting) count('answered as a retry in memory, judged with a ledger')
      if (left !== held) return undefined
      continue
    }
    const open = faults.find(({ is }) => is(answered))
    if (open !== undefined && (left !== held || JSON.stringify(want) !== JSON.stringify(got))) {
      if (counting) count(open.id)
      // The two parted, so the rest of the program would be over other rows.
      if (left !== held) return undefined
      continue
    }
    const say = (what: string, wanted: unknown, given: unknown) =>
      `write ${at} (${name}), ${what}\n  memory   ${short(wanted)}\n  database ${short(given)}\n  logged   ${[...`${memoryLog} ${logged}`.matchAll(/\w*Error: .*/g)].map(([line]) => line.slice(0, 300)).join(' | ')}`
    if (JSON.stringify(want) !== JSON.stringify(got)) return say('its answer', want, got)
    if (left !== held) return say('the rows left', JSON.parse(left), JSON.parse(held))
    if (tagOf(got) !== 'Success' || !mode.ledger) continue
    const again = await database.send(sent, name, `op${at}`)
    const after = JSON.stringify(await database.rows())
    // A stale revision is worked out from the row, which the write moved: that is another request.
    const same =
      name === 'Insert' || !mutationsOf(domainOf(program), program)[name]!.keys.includes('revision')
    if (after !== held) return say('the rows after a retry', JSON.parse(held), JSON.parse(after))
    if (same && JSON.stringify(again) !== JSON.stringify(got)) return say('a retry', got, again)
  }
  return undefined
}

const short = (value: unknown) => JSON.stringify(value).replace(/n{100,}/g, 'n…n')

const shown = (program: Program): string => {
  const used = new Set(program.sends.map(({ by }) => by))
  return JSON.stringify(
    { ...program, writes: program.writes.map((write, at) => (used.has(at) ? write : at)) },
    (_, value: unknown) =>
      typeof value === 'object' && value !== null && '_tag' in value && value._tag === 'None'
        ? undefined
        : Object.is(value, -0)
          ? '-0'
          : typeof value === 'string' && value.length > 50
            ? `${value.slice(0, 5)}…${value.length}`
            : value,
  )
}

describe.each(databases)('%s', (dialect, open) => {
  it('answers and leaves what the memory writer does, write after write', async () => {
    const found: Array<string> = []
    for (let n = 0; n < PROGRAMS; n++) {
      const draw = drawer(SEED + n * 7919)
      let program = drawProgram(draw, LENGTH)
      const mode = { moves: draw.next() < 0.5, ledger: draw.next() < 0.6 }
      if ((await parting(program, mode, open, true)) === undefined) continue
      const failing = async (each: Program) => {
        try {
          return (await parting(each, mode, open, false)) !== undefined
        } catch {
          return false
        }
      }
      let small: Program | undefined = program
      for (let round = 0; small !== undefined && round < 400; round++) {
        program = small
        small = undefined
        for (const each of smallerProgram(program)) {
          if (!(await failing(each))) continue
          small = each
          break
        }
      }
      found.push(
        `seed ${SEED} ${dialect} program ${n}${mode.moves ? ', the writer moving the revision' : ''}${mode.ledger ? ', with a ledger' : ''}\n  ${shown(program)}\n  ${await parting(program, mode, open, false)}`,
      )
      if (found.length >= 12) break
    }
    const file = process.env['SQL_TORTURE_REPORT']
    if (file !== undefined) {
      appendFileSync(
        file,
        `${JSON.stringify({ file: 'writers', seed: SEED, ...Object.fromEntries([...counts].sort(([, a], [, b]) => b - a)) })}\n`,
      )
    }
    expect(found.length === 0 ? '' : `${found.length} faults\n${found.join('\n')}`).toBe('')
    for (const outcome of [
      'Insert Success',
      'Insert Taken',
      'Write Success',
      'Write Conflict',
      'Write Unmet',
      'Write Invalid',
    ]) {
      expect(counts.get(outcome) ?? 0, outcome).toBeGreaterThan(5)
    }
  }, 600_000)

  // Each reaches its fault, whichever way the program stops: see `openFaults`.
  it.fails.each(openFaults)('$id', async ({ program }) => {
    expect(await parting(program, { moves: false, ledger: false }, open, false, [])).toBeUndefined()
  })
})
