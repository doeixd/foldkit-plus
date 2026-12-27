/**
 * What a write's statement makes of a value is what the memory writer makes of
 * it: a sum past the safe range is refused by an increment as by a computed
 * assignment, and a value keeps the type its field states where the column it
 * meets has another (a fraction beside an integer, a null alone, an enum). Each
 * case is sent to both databases and to the memory writer.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import {
  bigint as pgBigint,
  doublePrecision,
  integer as pgInteger,
  numeric as pgNumeric,
  pgEnum,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, numeric, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Logger, Schema, type Layer } from 'effect'
import { Entity, Expr, Write } from 'foldkit-entity'
import { Mutation, Remote } from 'foldkit-remote'
import { RemoteServer, type EntityWriter } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from '../src/index.js'

postgres()

const Stage = Schema.Literals(['draft', 'live'])
const Item = Entity.define(
  'Item',
  Schema.Struct({
    id: Schema.String,
    qty: Schema.Int,
    spare: Schema.NullOr(Schema.Finite),
    weight: Schema.Finite,
    price: Schema.Finite,
    stage: Schema.NullOr(Stage),
    note: Schema.NullOr(Schema.String),
    revision: Schema.Int,
  }),
)
/** The same Entity under rules a write can break by a value alone. */
const Ruled = Entity.define(
  'Item',
  Schema.Struct({
    id: Schema.String,
    qty: Schema.Int,
    spare: Schema.NullOr(Schema.Finite),
    weight: Schema.Finite,
    price: Schema.Finite,
    stage: Schema.NullOr(Stage),
    note: Schema.NullOr(Schema.String),
    revision: Schema.Int,
  }),
).pipe(
  Entity.invariant('carried', ({ after }) => Expr.lte(after.qty, after.weight), {
    message: 'Lighter than it counts',
  }),
  Entity.invariant(
    'priced',
    ({ after }) => Expr.lte(after.weight, Expr.add(after.price, after.qty)),
    { message: 'Too heavy for its price' },
  ),
  Entity.invariant(
    'noted',
    ({ after }) => Expr.or(Expr.isNull(after.note), Expr.eq(after.stage, 'live')),
    { message: 'Only what is live has a note' },
  ),
)
type Row = typeof Item.schema.Type
const row: Row = {
  id: 'i1',
  qty: 2,
  spare: 1.5,
  weight: 3,
  price: 9.25,
  stage: 'live',
  note: 'kept',
  revision: 1,
}

const dear = Entity.refine(Item, 'dear', ({ row }) => Expr.gte(row.price, 1e20))

const MAX = Number.MAX_SAFE_INTEGER
const keyed = { id: Schema.String, revision: Schema.Int }
const by = Entity.input(Item, Schema.Struct({ ...keyed, by: Schema.Finite }), {
  by: Entity.unmapped,
})
const add = Mutation.write(
  'Add',
  Write.update(by, { id: 'id', expect: 'revision', increment: { weight: 'by' } }),
)
const take = Mutation.write(
  'Take',
  Write.update(by, { id: 'id', expect: 'revision', decrement: { weight: 'by' } }),
)
const computeSpare = Mutation.write(
  'ComputeSpare',
  Write.update(by, {
    id: 'id',
    expect: 'revision',
    compute: { spare: ({ row, input }) => Expr.add(row.spare, input.by) },
  }),
)
const double = Mutation.write(
  'Double',
  Write.update(by, {
    id: 'id',
    expect: 'revision',
    compute: { weight: ({ input }) => Expr.add(input.by, input.by) },
  }),
)
const weigh = Mutation.write(
  'Weigh',
  Write.update(Entity.input(Ruled, Schema.Struct({ ...keyed, weight: Schema.Finite })), {
    id: 'id',
    expect: 'revision',
  }),
)
const reweigh = Mutation.write(
  'Reweigh',
  Write.update(Entity.input(Item, Schema.Struct({ ...keyed, weight: Schema.Finite })), {
    id: 'id',
    expect: 'revision',
  }),
)
const reprice = Mutation.write(
  'Reprice',
  Write.update(Entity.input(Item, Schema.Struct({ ...keyed, price: Schema.Finite })), {
    id: 'id',
    expect: 'revision',
    becomes: dear,
  }),
)
const annotate = Mutation.write(
  'Annotate',
  Write.update(
    Entity.input(
      Ruled,
      Schema.Struct({
        ...keyed,
        note: Schema.NullOr(Schema.String),
        stage: Schema.NullOr(Stage),
      }),
    ),
    { id: 'id', expect: 'revision' },
  ),
)
const stock = Entity.input(Item, Schema.Struct({ ...keyed, qty: Schema.Int }))
const under = Mutation.write(
  'Under',
  Write.update(stock, {
    id: 'id',
    expect: 'revision',
    when: ({ row }) => Expr.lte(row.qty, 2.5),
  }),
)
const among = Mutation.write(
  'Among',
  Write.update(stock, {
    id: 'id',
    expect: 'revision',
    when: ({ row }) => Expr.in(row.qty, [0.5, 2]),
  }),
)
const asked = Entity.input(Item, Schema.Struct({ ...keyed, qty: Schema.Int, at: Schema.Finite }), {
  at: Entity.unmapped,
})
const upTo = Mutation.write(
  'UpTo',
  Write.update(asked, {
    id: 'id',
    expect: 'revision',
    when: ({ row, input }) => Expr.lte(row.qty, input.at),
  }),
)
const spareOver = Mutation.write(
  'SpareOver',
  Write.update(
    Entity.input(
      Item,
      Schema.Struct({
        ...keyed,
        qty: Schema.Int,
        a: Schema.NullOr(Schema.Finite),
        b: Schema.NullOr(Schema.Finite),
      }),
      { a: Entity.unmapped, b: Entity.unmapped },
    ),
    {
      id: 'id',
      expect: 'revision',
      when: ({ row, input }) => Expr.gt(row.weight, Expr.add(input.a, input.b)),
    },
  ),
)
const exactly = Mutation.write(
  'Exactly',
  Write.update(asked, {
    id: 'id',
    expect: 'revision',
    when: ({ row, input }) => Expr.not(Expr.eq(row.qty, input.at)),
  }),
)
const listed = Entity.input(
  Item,
  Schema.Struct({ ...keyed, qty: Schema.Int, of: Schema.Array(Schema.Finite) }),
  { of: Entity.unmapped },
)
const oneOf = Mutation.write(
  'OneOf',
  Write.update(listed, {
    id: 'id',
    expect: 'revision',
    when: ({ row, input }) => Expr.in(row.qty, input.of),
  }),
)
const words = Entity.input(
  Item,
  Schema.Struct({ ...keyed, qty: Schema.Int, word: Schema.String }),
  { word: Entity.unmapped },
)
const either = Mutation.write(
  'Either',
  Write.update(words, {
    id: 'id',
    expect: 'revision',
    when: ({ row, input }) =>
      Expr.or(Expr.eq(row.note, input.word), Expr.lt(row.id, input.word), Expr.lte(row.qty, 0.5)),
  }),
)
const dropDouble = Mutation.write(
  'DropDouble',
  Write.delete(by, {
    id: 'id',
    expect: 'revision',
    when: ({ row, input }) => Expr.lte(row.qty, Expr.add(input.by, input.by)),
  }),
)
const drop = Mutation.write(
  'Drop',
  Write.delete(by, {
    id: 'id',
    expect: 'revision',
    when: ({ row, input }) => Expr.lte(Expr.add(row.qty, input.by), 5),
  }),
)

type AnyWriteOf = Parameters<typeof RemoteServer.write>[0]
interface Case {
  readonly says: string
  readonly mutation: AnyWriteOf
  readonly input: Readonly<Record<string, unknown>>
  readonly answers: string
  readonly held?: Partial<Row>
  readonly leaves?: Partial<Row>
  readonly rules?: true
}
const cases: ReadonlyArray<Case> = [
  {
    says: 'a write to the last revision there is',
    mutation: reweigh,
    held: { revision: MAX - 1 },
    input: { weight: 2, revision: MAX - 1 },
    answers: 'Success',
    leaves: { weight: 2, revision: MAX },
  },
  {
    says: 'a write past the last revision there is',
    mutation: reweigh,
    held: { revision: MAX },
    input: { weight: 2, revision: MAX },
    answers: 'Invalid',
  },
  {
    says: 'an increment past the safe range',
    mutation: add,
    input: { by: 1e300 },
    answers: 'Invalid',
  },
  {
    says: 'a decrement past the safe range',
    mutation: take,
    input: { by: 1e300 },
    answers: 'Invalid',
  },
  {
    says: 'an increment of a value already past it',
    mutation: add,
    held: { weight: 1e300 },
    input: { by: 1 },
    answers: 'Invalid',
  },
  {
    says: 'an increment by a fraction',
    mutation: add,
    input: { by: 0.5 },
    answers: 'Success',
    leaves: { weight: 3.5, revision: 2 },
  },
  {
    says: 'a computed sum past the range, of a field that may be null',
    mutation: computeSpare,
    input: { by: MAX },
    answers: 'Invalid',
  },
  {
    says: 'a computed sum of a null',
    mutation: computeSpare,
    held: { spare: null },
    input: { by: 2 },
    answers: 'Success',
    leaves: { spare: null },
  },
  {
    says: 'a value the input alone makes evaluation refuse, over a stale row',
    mutation: double,
    input: { by: MAX, revision: 7 },
    answers: 'Conflict',
  },
  {
    says: 'the same over the row',
    mutation: double,
    input: { by: MAX },
    answers: 'Invalid',
  },
  {
    says: 'a fraction set where a rule compares it with an integer',
    mutation: weigh,
    rules: true,
    input: { weight: 2.5 },
    answers: 'Success',
    leaves: { weight: 2.5 },
  },
  {
    says: 'a fraction set that breaks such a rule',
    mutation: weigh,
    rules: true,
    input: { weight: 1.5 },
    answers: 'Invalid',
  },
  {
    says: 'a fraction beside a decimal and an integer',
    mutation: weigh,
    rules: true,
    input: { weight: 11.25 },
    answers: 'Success',
    leaves: { weight: 11.25 },
  },
  {
    says: 'a number past the range set in a decimal column',
    mutation: reprice,
    input: { price: 1e21 },
    answers: 'Success',
    leaves: { price: 1e21 },
  },
  {
    says: 'a precondition over the sum of two nulls',
    mutation: spareOver,
    input: { qty: 5, a: null, b: null },
    answers: 'Unmet',
  },
  {
    says: 'a null set where a rule asks whether it is one',
    mutation: annotate,
    rules: true,
    input: { note: null, stage: null },
    answers: 'Success',
    leaves: { note: null, stage: null },
  },
  {
    says: 'one of an enum set where a rule compares it',
    mutation: annotate,
    rules: true,
    input: { note: 'a', stage: 'draft' },
    answers: 'Invalid',
  },
  {
    says: 'a precondition holding an integer to a fraction',
    mutation: under,
    input: { qty: 5 },
    answers: 'Success',
    leaves: { qty: 5 },
  },
  {
    says: 'the same, not held',
    mutation: under,
    held: { qty: 3 },
    input: { qty: 5 },
    answers: 'Unmet',
  },
  {
    says: 'a precondition over a list with a fraction',
    mutation: among,
    input: { qty: 5 },
    answers: 'Success',
    leaves: { qty: 5 },
  },
  {
    says: 'the same, not held',
    mutation: among,
    held: { qty: 1 },
    input: { qty: 5 },
    answers: 'Unmet',
  },
  {
    says: 'a fraction given to a precondition over an integer',
    mutation: upTo,
    input: { qty: 5, at: 1.5 },
    answers: 'Unmet',
  },
  {
    says: 'a number past the range given to one',
    mutation: upTo,
    input: { qty: 5, at: 1e300 },
    answers: 'Success',
    leaves: { qty: 5 },
  },
  {
    says: 'a fraction no integer equals',
    mutation: exactly,
    input: { qty: 5, at: 2.5 },
    answers: 'Success',
    leaves: { qty: 5 },
  },
  {
    says: 'a list with a fraction given to one',
    mutation: oneOf,
    input: { qty: 5, of: [0.5, 2] },
    answers: 'Success',
    leaves: { qty: 5 },
  },
  {
    says: 'a list with a number past the range given to one',
    mutation: oneOf,
    input: { qty: 5, of: [1e300, 2] },
    answers: 'Success',
    leaves: { qty: 5 },
  },
  {
    says: 'a list of fractions alone',
    mutation: oneOf,
    input: { qty: 5, of: [0.5] },
    answers: 'Unmet',
  },
  {
    says: 'one of several, a text comparison and a fraction among them',
    mutation: either,
    held: { note: null },
    input: { qty: 5, word: 'j' },
    answers: 'Success',
    leaves: { qty: 5 },
  },
  {
    says: 'none of several, over a null',
    mutation: either,
    held: { note: null },
    input: { qty: 5, word: 'a' },
    answers: 'Unmet',
  },
  {
    says: 'a delete whose input alone makes evaluation refuse, over a stale row',
    mutation: dropDouble,
    input: { by: MAX, revision: 7 },
    answers: 'Conflict',
  },
  {
    says: 'the same over the row',
    mutation: dropDouble,
    input: { by: MAX },
    answers: 'Internal',
  },
  {
    says: 'a delete whose precondition evaluation refuses',
    mutation: drop,
    input: { by: MAX },
    answers: 'Internal',
  },
  { says: 'a delete not held', mutation: drop, input: { by: 4 }, answers: 'Unmet' },
]

const lite = sqliteTable('items', {
  id: text('id').primaryKey(),
  qty: integer('qty').notNull(),
  spare: real('spare'),
  weight: real('weight').notNull(),
  price: numeric('price', { mode: 'number' }).notNull(),
  stage: text('stage'),
  note: text('note'),
  revision: integer('revision').notNull(),
})
const stage = pgEnum('Stage Of', ['draft', 'live'])
const pg = pgTable('items', {
  id: pgText('id').primaryKey(),
  qty: pgInteger('qty').notNull(),
  spare: doublePrecision('spare'),
  weight: doublePrecision('weight').notNull(),
  price: pgNumeric('price', { mode: 'number' }).notNull(),
  stage: stage('stage'),
  note: pgText('note'),
  revision: pgBigint('revision', { mode: 'number' }).notNull(),
})
const fields = ['id', 'qty', 'spare', 'weight', 'price', 'stage', 'note', 'revision'] as const

interface Outcome {
  readonly said: string
  readonly left: ReadonlyArray<unknown>
}
const tagOf = (answer: unknown): string => {
  const text = JSON.stringify(answer)
  return (
    ['Success', 'Conflict', 'Unmet', 'Invalid'].find(tag => text.includes(`"${tag}"`)) ?? 'Internal'
  )
}
const quiet = Logger.layer([])
const heldOf = ({ held }: Case): Row => ({ ...row, ...held })
const payload = ({ mutation, input }: Case) => ({
  requestId: 'r1',
  operation: 'op1',
  mutation: mutation.name,
  input: { id: 'i1', revision: 1, ...input },
})

const inMemory = async (each: Case): Promise<Outcome> => {
  const entity = each.rules ? Ruled : Item
  const backend = RemoteServer.memory({
    domain: Remote.define({ entities: [entity], mutations: [each.mutation] }),
    rows: { Item: [heldOf(each)] },
    mutations: store => [
      RemoteServer.write(each.mutation, RemoteServer.memoryWriter(store, entity)),
    ],
  })
  const answer = await Effect.runPromise(
    RemoteServer.handlers(backend.server, undefined)
      .FoldkitRemoteMutate(payload(each))
      .pipe(Effect.result, Effect.provide(quiet)),
  )
  return { said: tagOf(answer), left: backend.rows('Item') }
}

const overDrizzle = async (
  each: Case,
  through: EntityWriter<undefined, DrizzleDatabase>,
  binding: Parameters<typeof source>[0],
  layer: Layer.Layer<DrizzleDatabase>,
  read: () => Promise<ReadonlyArray<unknown>>,
): Promise<Outcome> => {
  const server = RemoteServer.make({
    entities: [source<undefined>(binding)],
    mutations: [RemoteServer.write(each.mutation, through)],
  })
  const answer = await Effect.runPromise(
    RemoteServer.handlers(server, undefined)
      .FoldkitRemoteMutate(payload(each))
      .pipe(Effect.result, Effect.provide(layer), Effect.provide(quiet)),
  )
  return { said: tagOf(answer), left: await read() }
}

const overSqlite = (each: Case): Promise<Outcome> => {
  const client = new DatabaseSync(':memory:')
  client.exec(`create table items (id text primary key, qty integer not null, spare real,
    weight real not null, price numeric not null, stage text, note text, revision integer not null)`)
  const held = heldOf(each)
  client
    .prepare('insert into items values (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(...fields.map(field => held[field]))
  const binding = bind({ Item: each.rules ? Ruled : Item }, { Item: { table: lite } }).Item
  return overDrizzle(
    each,
    writer<undefined>(binding),
    binding,
    databaseLayer(drizzle({ client })),
    async () => client.prepare('select * from items').all(),
  )
}

let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  await pglite.exec(`create type "Stage Of" as enum ('draft', 'live');
    create table items (id text primary key, qty integer not null, spare double precision,
      weight double precision not null, price numeric not null, stage "Stage Of", note text,
      revision bigint not null)`)
}, 60_000)
afterAll(() => pglite.close())

const overPostgres = async (each: Case): Promise<Outcome> => {
  await pglite.exec('delete from items')
  const held = heldOf(each)
  await pglite.query(
    'insert into items values ($1, $2, $3, $4, $5, $6, $7, $8)',
    fields.map(field => held[field]),
  )
  const binding = bind({ Item: each.rules ? Ruled : Item }, { Item: { table: pg } }).Item
  return overDrizzle(
    each,
    writer<undefined>(binding),
    binding,
    databaseLayer(drizzlePg({ client: pglite })),
    async () =>
      (await pglite.query<{ price: string }>('select * from items')).rows.map(held => ({
        ...held,
        price: Number(held.price),
      })),
  )
}

describe.each([
  ['the memory writer', inMemory],
  ['SQLite', overSqlite],
  ['Postgres', overPostgres],
])('%s', (_, run) => {
  it.each(cases)('answers $answers to $says', async each => {
    const { said, left } = await run(each)
    expect(said).toBe(each.answers)
    const after =
      each.mutation === drop && each.answers === 'Success'
        ? []
        : [
            {
              ...heldOf(each),
              ...(each.answers === 'Success' ? { revision: 2 } : {}),
              ...each.leaves,
            },
          ]
    expect(left).toEqual(after)
  })
})

describe('a precondition SQL cannot state', () => {
  it('is refused where the write is registered', () => {
    const past = Mutation.write(
      'Past',
      Write.update(stock, {
        id: 'id',
        expect: 'revision',
        when: ({ row }) => Expr.eq(row.note, 'a\u0000'),
      }),
    )
    const binding = bind({ Item }, { Item: { table: lite } }).Item
    expect(() => RemoteServer.write(past, writer(binding))).toThrow('its precondition')
  })
})
