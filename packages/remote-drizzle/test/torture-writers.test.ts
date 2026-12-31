/**
 * Torture: random programs of declared writes over one Entity (sets,
 * increments, decrements, computed fields, links, `expect`, `when`,
 * `becomes`, invariants over the row and over the change, inserts and
 * deletes) sent to `RemoteServer.memoryWriter`, which is the reference, and
 * to this package's writer on SQLite, Postgres (PGlite) and D1. After each
 * write the answers and every row left are the same, and a refused one leaves
 * the whole store as it was, its ledger too. A write one of them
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
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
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
// Load the server barrel before its internal writer, which imports the server's error classes.
import { memoryWriterFor } from '../../remote-server/src/memoryWriter.js'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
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
import { liteD1 } from './support/liteD1.js'
import { gated, turnstile } from './support/turnstile.js'

postgres()

const asked = process.env['SQL_TORTURE_SEED']
const RACES = Math.round(120 * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))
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
type Any = ReturnType<typeof Reflect.get>
/** One writer over a store of its own. */
interface Backend {
  /** Which writes of the program it registers: the rest it refuses by name. */
  readonly takes: ReadonlySet<string>
  readonly refused: ReadonlyArray<string>
  /** Sends a write, of the row's revision as it is, or as `revision` says it was read. */
  readonly send: (
    sent: Sent,
    name: string,
    operation: string,
    revision?: unknown,
  ) => Promise<unknown>
  readonly rows: () => Promise<ReadonlyArray<Stored>>
  /** Everything the store holds, its ledger and the rows linked to among them. */
  readonly whole: () => Promise<string>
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

const heldRow = (row: Stored) => wellFormed(row) as Stored

const sorted = (rows: ReadonlyArray<Stored>): ReadonlyArray<Stored> =>
  rows.map(heldRow).sort((left, right) => (String(left['id']) < String(right['id']) ? -1 : 1))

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
      // Retry detection compares the write against the row the driver already stored.
      Item: program.rows.map(row => withRefs(heldRow(row))) as never,
    },
    mutations: store => {
      registered = registering(
        mutations,
        // Each first send has a distinct operation id. Only SQL handles the replay below.
        memoryWriterFor(
          store,
          domain.Item,
          mode.moves ? { revision: 'revision' } : {},
          mode.ledger ? 'fresh' : 'untracked',
        ),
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
    whole: async () => JSON.stringify(await rows()),
    send: async (sent, name, operation, revision) => {
      const row = backend.rows('Item').find(({ id }) => id === sent.id)
      return told(
        await Effect.runPromise(
          handlers
            .FoldkitRemoteMutate({
              requestId: operation,
              mutation: name,
              input: request(mutations, name, sent, revision ?? row?.['revision']),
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
  read: (statement: string) => Promise<ReadonlyArray<Stored>>,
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
      (await read('select * from items')).map(({ owner_id, shelf_id, ...row }) =>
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
    whole: async () =>
      JSON.stringify(
        await Promise.all(
          [
            'owners order by id',
            'items order by id',
            'write_ledger order by operation, target',
          ].map(each => read(`select * from ${each}`)),
        ),
      ),
    send: async (sent, name, operation, revision) => {
      const row = (await read('select * from items')).find(({ id }) => id === sent.id)
      return told(
        await Effect.runPromise(
          handlers
            .FoldkitRemoteMutate({
              requestId: operation,
              mutation: name,
              input: request(mutations, name, sent, revision ?? row?.['revision']),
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
    async statement => database.prepare(statement).all(),
  )
}

let pglite: PGlite
let miniflare: Miniflare
beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  })
  const d1 = await miniflare.getD1Database('DB')
  await d1.batch([
    ...schemaOf('integer', 'real', 'integer').map(statement => d1.prepare(statement)),
    ...ownerIds.map(id => d1.prepare('insert into owners values (?)').bind(id)),
  ])
  pglite = await PGlite.create()
  for (const statement of schemaOf('bigint', 'double precision', 'boolean')) {
    await pglite.exec(statement)
  }
  for (const id of ownerIds) await pglite.query('insert into owners values ($1)', [id])
}, 60_000)
afterAll(async () => {
  await pglite.close()
  await miniflare.dispose()
})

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
    async statement => (await pglite.query<Stored>(statement)).rows,
  )
}

/** D1, which lands a write's statements as one batch where the others run a transaction. */
const overD1 = async (
  domain: Domain,
  program: Program,
  mode: Mode,
  given?: Any,
): Promise<Backend> => {
  const d1 = given ?? (await miniflare.getD1Database('DB'))
  const insert = d1.prepare(`insert into items values (${columns.map(() => '?').join(', ')})`)
  await d1.batch([
    d1.prepare('delete from items'),
    d1.prepare('delete from write_ledger'),
    ...program.rows.map(row =>
      insert.bind(
        ...columns.map(key => {
          const value = row[key]
          return typeof value === 'string'
            ? heldText(value)
            : typeof value === 'boolean'
              ? Number(value)
              : value
        }),
      ),
    ),
  ])
  return connectedD1(domain, program, mode, d1)
}

/** The writer over `d1` as it stands, each round trip going `through` what is given. */
const connectedD1 = (
  domain: Domain,
  program: Program,
  mode: Mode,
  d1: Any,
  through: (d1: Any) => Any = d1 => d1,
): Backend =>
  overDrizzle(
    domain,
    program,
    mode,
    sqliteTables,
    databaseLayer(drizzleD1(through(d1))),
    async statement => (await d1.prepare(statement).all()).results,
  )

const given = (at: string): Said => ({ k: 'i', at })

/** `program` with its rows at `revision`. */
const atRevision = (revision: number, program: Program): Program => ({
  ...program,
  rows: program.rows.map(row => ({ ...row, revision })),
})

// Seed 176912480, program 117. The row already holds flag, but both checks fail.
const competing = oneWrite(
  {
    sets: ['flag'],
    expect: false,
    becomes: Option.some({
      k: 'op',
      op: 'eq',
      args: [
        { k: 'r', at: 'shelf' },
        { k: 'lit', value: 'o1' },
      ],
    }),
  },
  { flag: false },
  [
    {
      before: true,
      holds: {
        k: 'op',
        op: 'isNull',
        args: [
          {
            k: 'op',
            op: 'add',
            args: [
              { k: 'b', at: 'held' },
              { k: 'r', at: 'qty' },
            ],
          },
        ],
      },
    },
  ],
)
const competingRefusals = {
  ...competing,
  rows: competing.rows.map(row => ({ ...row, shelfId: 'o:2' })),
}

// Seed 49902620, program 108. The precondition is false, so only a retry can succeed.
const retryText = oneWrite(
  { sets: ['name'], when: Option.some({ k: 'r', at: 'flag' }), expect: false },
  { name: '\ud800' },
)

/**
 * The smallest programs of the faults these walks found, repaired since, and
 * asked by name so that one that comes back says which it is.
 */
const repaired: ReadonlyArray<{
  readonly id: string
  readonly program: Program
  readonly moves?: true
  readonly ledger?: true
}> = [
  {
    id: 'a retry compares text as the store held it from the start',
    program: { ...retryText, rows: retryText.rows.map(row => ({ ...row, name: '\ud800' })) },
  },
  {
    id: 'a change rule competes with becomes on an unchanged flag with a ledger',
    moves: true,
    ledger: true,
    program: competingRefusals,
  },
  {
    id: 'a change rule competes with becomes on an unchanged flag without a ledger',
    moves: true,
    program: competingRefusals,
  },
  {
    id: 'a write to a row at the last revision there is, judged as new under a ledger',
    moves: true,
    ledger: true,
    program: atRevision(
      Number.MAX_SAFE_INTEGER,
      oneWrite({ sets: ['flag'], expect: false }, { flag: false }),
    ),
  },
  {
    id: 'an increment of a real past ±(2^53−1) is refused',
    program: oneWrite({ increments: ['weight'] }, { by_weight: 1e300 }),
  },
  {
    id: 'a value the write alone refuses is answered after the row is asked for',
    program: oneWrite(
      { computes: [['held', { k: 'op', op: 'add', args: [given('n'), given('n')] }]] },
      { n: Number.MAX_SAFE_INTEGER },
      [],
      'gone',
    ),
  },
  {
    id: 'a delete whose precondition evaluation refuses answers as memory does',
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
  },
  {
    id: 'a precondition over an integer field and a fraction is judged or refused where it is registered',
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
  },
  {
    id: 'a write the row already holds is judged as a row, though a rule over the change is refused',
    program: oneWrite({ sets: ['flag', 'weight'], expect: false }, { flag: false, weight: 3 }, [
      {
        before: true,
        holds: {
          k: 'op',
          op: 'eq',
          args: [
            { k: 'r', at: 'weight' },
            {
              k: 'op',
              op: 'add',
              args: [
                { k: 'b', at: 'weight' },
                { k: 'lit', value: 1e21 },
              ],
            },
          ],
        },
      },
    ]),
  },
  {
    id: 'a write the row already holds is answered at the last revision there is',
    moves: true,
    program: atRevision(
      Number.MAX_SAFE_INTEGER,
      oneWrite({ sets: ['flag'], expect: false }, { flag: false }),
    ),
  },
  {
    id: 'and one that changes the row there is answered alike',
    moves: true,
    program: atRevision(
      Number.MAX_SAFE_INTEGER,
      oneWrite({ sets: ['flag'], expect: false }, { flag: true }),
    ),
  },
  {
    id: 'a write the row already holds, whose precondition evaluation refuses',
    program: oneWrite(
      {
        sets: ['flag'],
        expect: false,
        when: Option.some({
          k: 'op',
          op: 'isNull',
          args: [{ k: 'op', op: 'add', args: [given('n'), { k: 'r', at: 'qty' }] }],
        }),
      },
      { flag: false, n: Number.MAX_SAFE_INTEGER },
    ),
  },
  {
    id: 'a fraction set in a real field an invariant compares with an integer field lands',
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
  },
]

const databases = [
  ['SQLite', overSqlite],
  ['Postgres', overPostgres],
  ['D1', overD1],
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
    const whole = await database.whole()
    logged = ''
    const want = await memory.send(sent, name, `op${at}`)
    const memoryLog = logged
    logged = ''
    const got = await database.send(sent, name, `op${at}`)
    const left = JSON.stringify(await memory.rows())
    const held = JSON.stringify(await database.rows())
    if (counting) count(`${name === 'Insert' ? name : 'Write'} ${tagOf(want)}`)
    if (tagOf(got) !== 'Success' && (await database.whole()) !== whole) {
      return `write ${at} (${name}) was refused and left something\n  ${short(got)}\n  before ${short(whole)}\n  after  ${short(await database.whole())}`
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
    // Each of D1's statements is a round trip.
    const programs = dialect === 'D1' ? Math.ceil(PROGRAMS / 15) : PROGRAMS
    counts.clear()
    const walk = walkUntil(programs, () =>
      Object.fromEntries(
        [
          'Insert Success',
          'Insert Taken',
          'Write Success',
          'Write Conflict',
          'Write Unmet',
          'Write Invalid',
        ].map(outcome => [outcome, [counts.get(outcome) ?? 0, dialect === 'D1' ? 1 : 6]]),
      ),
    )
    for (const n of walk) {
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
        `${JSON.stringify({ file: 'writers', dialect, seed: SEED, ...Object.fromEntries([...counts].sort(([, a], [, b]) => b - a)) })}\n`,
      )
    }
    expect(found.length === 0 ? '' : `${found.length} faults\n${found.join('\n')}`).toBe('')
    expect(walk.short()).toEqual([])
  }, 600_000)

  it.each(repaired)('$id', async ({ program, moves = false, ledger = false }) => {
    expect(await parting(program, { moves, ledger }, open, false)).toBeUndefined()
  })
})

const written = (answer: unknown) => JSON.stringify(answer).includes('"_tag":"Success"')

/** D1's interface over `node:sqlite`, with the tables made: what a race is cheap on. */
const liteBinding = async () => {
  const database = new DatabaseSync(':memory:')
  for (const statement of schemaOf('integer', 'real', 'integer')) database.exec(statement)
  for (const id of ownerIds) database.prepare('insert into owners values (?)').run(id)
  return liteD1(database)
}

it.each([
  ['node:sqlite as D1', RACES, liteBinding],
  ['D1', Math.ceil(RACES / 24), () => miniflare.getD1Database('DB')],
] as ReadonlyArray<readonly [string, number, () => Promise<Any>]>)(
  '%s: two writes of one row sent at once, or one sent twice, end as one after the other does',
  async (binding, races, open) => {
    const db = await open()
    const seen = new Map<string, number>()
    const see = (key: string) => seen.set(key, (seen.get(key) ?? 0) + 1)
    const found: Array<string> = []
    const walk = walkUntil(races, () =>
      Object.fromEntries(
        (binding === 'D1' ? [] : ['twice', 'first', 'second']).map(kind => [
          kind,
          [seen.get(kind) ?? 0, races / 20],
        ]),
      ),
    )
    const rounds = walk[Symbol.iterator]()
    for (let round = rounds.next(), tries = 0; !round.done && tries < races * 120; tries++) {
      const draw = drawer(SEED + tries * 104_729)
      const program = drawProgram(draw, 2)
      const twice = draw.next() < 0.3
      const mode: Mode = { moves: draw.next() < 0.5, ledger: twice || draw.next() < 0.6 }
      const one = program.sends[0]!
      const two = twice ? one : { ...program.sends[1]!, id: one.id }
      const sends = [one, two].map((sent, at) => ({
        sent,
        name: sent.by === 'Insert' ? 'Insert' : `Write${sent.by}`,
        operation: twice ? 'op' : `op${at}`,
      }))
      // Both were read from the row as it was before either.
      const revision = program.rows.find(({ id }) => id === one.id)?.['revision'] ?? 0
      /** One after the other on SQLite, which the walk above holds to the memory writer. */
      const inOrder = async (order: ReadonlyArray<number>) => {
        const store = overSqlite(domainOf(program), program, mode)
        if (!sends.every(({ name }) => store.takes.has(name))) return undefined
        const answers: Array<unknown> = []
        for (const at of order) {
          const { sent, name, operation } = sends[at]!
          answers[at] = await store.send(sent, name, operation, revision)
        }
        return { answers, left: await store.rows() }
      }
      type Ended = Awaited<ReturnType<typeof inOrder>>
      let ends: ReadonlyArray<Ended>
      try {
        const first = await inOrder([0, 1])
        // Sent twice, a write that is refused is refused twice: only one that is written can go wrong.
        if (first === undefined || (twice && !written(first.answers[0]))) continue
        ends = [first, await inOrder([1, 0])]
      } catch (error) {
        if (error instanceof Error && error.name === 'QueryCompileError') continue
        throw error
      }
      const orders = ends.map(end => JSON.stringify([end!.answers, end!.left]))
      if (!twice && orders[0] === orders[1] && draw.next() < 0.95) continue
      round = rounds.next()
      const { through, both, order } = turnstile(draw.next)
      // The first fills the store; the second is the same store by another connection.
      const store = await overD1(domainOf(program), program, mode, db)
      const backends = [0, 1].map(lane =>
        connectedD1(domainOf(program), program, mode, db, d1 => gated(d1, through(lane))),
      )
      const answers = await both(
        sends.map(
          ({ sent, name, operation }, lane) =>
            () =>
              backends[lane]!.send(sent, name, operation, revision),
        ),
      )
      const left = await store.rows()
      const got = JSON.stringify([answers, left])
      // Or one says the row moved under it, and then all is as the other alone leaves it.
      const moved = answers.findIndex(answer =>
        JSON.stringify(answer).includes('"_tag":"Conflict"'),
      )
      if (moved >= 0 && !orders.includes(got)) {
        const alone = await inOrder([1 - moved])
        if (
          JSON.stringify([alone!.answers[1 - moved], alone!.left]) ===
          JSON.stringify([answers[1 - moved], left])
        ) {
          see('one moved under the other, and wrote nothing')
          continue
        }
      }
      see(
        twice
          ? 'twice'
          : orders[0] === orders[1]
            ? 'either order'
            : got === orders[0]
              ? 'first'
              : 'second',
      )
      if (orders.includes(got)) continue
      found.push(
        `seed ${SEED} race ${tries}${twice ? ', one write sent twice' : ''}${mode.moves ? ', the writer moving the revision' : ''}${mode.ledger ? ', with a ledger' : ''}, turns ${order.join('')}\n  ${shown({ ...program, sends: [one, two] })}\n  got   ${got}\n  first ${orders[0]}\n  other ${orders[1]}`,
      )
    }
    const file = process.env['SQL_TORTURE_REPORT']
    if (file !== undefined)
      appendFileSync(
        file,
        `${JSON.stringify({ file: `races of writers, ${binding}`, seed: SEED, ...Object.fromEntries(seen) })}\n`,
      )
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 5).join('\n')}`,
    ).toBe('')
    expect(walk.short()).toEqual([])
  },
  600_000,
)
