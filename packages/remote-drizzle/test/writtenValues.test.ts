// @vitest-environment node
/**
 * A written value is judged by its Entity field's Schema, however it is
 * written and whatever the binding says of the field (#942): each way a write
 * changes a field, for an update and an insert, under a rule SQL states and
 * one only memory judges, through a binding `bind` made, one `entity` made,
 * and one whose `fields` leave the field out, on SQLite, on Postgres and in
 * the memory writer. Refused, the answer names the field and the row stays as
 * it was; under a field with no rule the same write lands, so what is refused
 * is the value.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Clock, Effect, Schema } from 'effect'
import { Entity, Expr, Relation, Write, type AnyWrite } from 'foldkit-entity'
import { Mutation, Remote } from 'foldkit-remote'
import { RemoteServer, type EntityWriter } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  bind,
  databaseLayer,
  entity,
  one,
  source,
  writer,
  type AnyEntityBinding,
  type DrizzleDatabase,
} from '../src/index.js'
import { postgres } from '../src/pg.js'

postgres()

type Num = ReturnType<typeof Schema.Int.check>
type Text = ReturnType<typeof Schema.String.check>
interface Rules {
  readonly id: Text
  readonly score: Num
  readonly stamped: Num
  readonly ownerId: Text
  readonly revision: Num
}
type Ruled = keyof Rules

const none: Rules = {
  id: Schema.String,
  score: Schema.Int,
  stamped: Schema.Int,
  ownerId: Schema.String,
  revision: Schema.Int,
}

/** The Entity under `rules`: made for each case, so none is known to a writer before it. */
const domainOf = (rules: Rules) => {
  const Fields = {
    Owner: Entity.define('Owner', Schema.Struct({ id: Schema.String })),
    Part: Entity.define('Part', Schema.Struct({ ...rules, other: Schema.Int })),
  }
  const { Owner, Part } = Entity.relate(Fields, {
    // Stored in the column the field `ownerId` is.
    Part: { owner: Relation.one(Fields.Owner) },
  })
  return { Owner, Part: Part.pipe(Entity.sets({ stamped: Expr.now }, { on: 'write' })) }
}
type Domain = ReturnType<typeof domainOf>
type PartEntity = Domain['Part']

/** The one number and the one text the rules refuse; the rows start beside them. */
const REFUSED = 5
const REFUSED_TEXT = 'o-long'
const start = { id: 'p1', score: 4, other: REFUSED, stamped: 4, ownerId: 'o1', revision: 4 }
type Row = typeof start

const below = Schema.Int.check(Schema.isLessThan(REFUSED))
const above = Schema.Int.check(Schema.isGreaterThan(REFUSED))
const even = Schema.Int.check(Schema.isMultipleOf(2))
const short = Schema.String.check(Schema.isMaxCodePoints(3))
const allowed = Schema.String.check(Schema.makeFilter(value => value !== REFUSED_TEXT))

/** One write that leaves a refused value in a field, by one way of writing it. */
interface Case {
  readonly name: string
  /** The Entity under its rule: one SQL states, and one it does not. */
  readonly sql: Partial<Rules>
  readonly memory: Partial<Rules>
  readonly field: Ruled
  readonly row?: Row
  readonly serve: <P, R>(
    Part: PartEntity,
    through: EntityWriter<P, R>,
  ) => ReturnType<typeof RemoteServer.write<P, R>>
  readonly input: Readonly<Record<string, unknown>>
  /** What the write's clock reads. */
  readonly at?: number
  /** Whether the writer moves the revision itself. */
  readonly revision?: true
  /** The row it makes, for an insert. */
  readonly inserts?: true
  /** Why the memory writer has no such write. */
  readonly notInMemory?: string
}

const key = { id: Schema.String, revision: Schema.Int }
const by = { id: Schema.String, revision: Schema.Int, by: Schema.Int }
const amount = (Part: PartEntity) => Entity.input(Part, Schema.Struct(by), { by: Entity.unmapped })
const pinned = { id: 'id', expect: 'revision' } as const
const whole = {
  id: Schema.String,
  score: Schema.Int,
  other: Schema.Int,
  ownerId: Schema.String,
  revision: Schema.Int,
}
const made = { id: 'p2', score: 4, other: 4, ownerId: 'o1', revision: 4 }
const insert = <P, R>(Part: PartEntity, through: EntityWriter<P, R>) =>
  RemoteServer.write(
    Mutation.write('Go', Write.insert(Entity.input(Part, Schema.Struct(whole)), { id: 'id' })),
    through,
  )

type Names<Value> =
  Value extends ReadonlyArray<infer One>
    ? Names<One>
    : Value extends
          | { readonly field: unknown }
          | { readonly relation: unknown }
          | { readonly member: unknown }
      ? true
      : false
/** Each part of a declared write that names a member it writes, found from its type. */
type Way = {
  [K in keyof AnyWrite]-?: true extends Names<AnyWrite[K]> ? K : never
}[keyof AnyWrite]

// A way added to `Write` has no entry here, which is a type error.
const ways: Readonly<Record<Way, ReadonlyArray<Case>>> = {
  id: [
    {
      name: 'an insert names its id',
      field: 'id',
      sql: { id: short },
      memory: { id: allowed },
      serve: insert,
      input: { ...made, id: REFUSED_TEXT },
      inserts: true,
    },
  ],
  sets: [
    {
      name: 'an update sets it',
      field: 'score',
      sql: { score: below },
      memory: { score: even },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(Entity.input(Part, Schema.Struct({ ...key, score: Schema.Int })), pinned),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4, score: REFUSED },
    },
    {
      name: 'an insert sets it',
      field: 'score',
      sql: { score: below },
      memory: { score: even },
      serve: insert,
      input: { ...made, score: REFUSED },
      inserts: true,
    },
  ],
  increments: [
    {
      name: 'an update moves it up',
      field: 'score',
      sql: { score: below },
      memory: { score: even },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(amount(Part), { ...pinned, increment: { score: 'by' } }),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4, by: 1 },
    },
    {
      name: 'an update moves it down',
      field: 'score',
      sql: { score: above },
      memory: { score: even },
      row: { ...start, score: 6 },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(amount(Part), { ...pinned, decrement: { score: 'by' } }),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4, by: 1 },
    },
  ],
  assignments: [
    {
      name: 'an update copies another field to it',
      field: 'score',
      sql: { score: below },
      memory: { score: even },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(Entity.input(Part, Schema.Struct(key)), {
              ...pinned,
              compute: { score: ({ row }) => row.other },
            }),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4 },
    },
    {
      name: 'an update computes it from its input',
      field: 'score',
      sql: { score: below },
      memory: { score: even },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(amount(Part), {
              ...pinned,
              compute: { score: ({ input }) => Expr.add(input.by, 1) },
            }),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4, by: 4 },
    },
    {
      name: 'an update computes it from itself and its input',
      field: 'score',
      sql: { score: below },
      memory: { score: even },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(amount(Part), {
              ...pinned,
              compute: { score: ({ row, input }) => Expr.add(row.score, input.by) },
            }),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4, by: 1 },
    },
  ],
  links: [
    {
      name: 'an update points a link stored in its column',
      field: 'ownerId',
      sql: { ownerId: short },
      memory: { ownerId: allowed },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(
              Entity.input(Part, Schema.Struct({ ...key, owner: Schema.String }), {
                owner: 'owner',
              }),
              pinned,
            ),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4, owner: REFUSED_TEXT },
      notInMemory: 'a memory row keeps a link under its own key, in no column a field shares',
    },
    {
      name: 'an insert points a link stored in its column',
      field: 'ownerId',
      sql: { ownerId: short },
      memory: { ownerId: allowed },
      serve: (Part, through) => {
        const { ownerId: _, ...rest } = whole
        return RemoteServer.write(
          Mutation.write(
            'Go',
            Write.insert(
              Entity.input(Part, Schema.Struct({ ...rest, owner: Schema.String }), {
                owner: 'owner',
              }),
              { id: 'id' },
            ),
          ),
          through,
        )
      },
      input: { id: 'p2', score: 4, other: 4, revision: 4, owner: REFUSED_TEXT },
      inserts: true,
      notInMemory: 'a memory row keeps a link under its own key, in no column a field shares',
    },
  ],
  context: [
    {
      name: 'an update stamps it from its clock',
      field: 'stamped',
      sql: { stamped: below },
      memory: { stamped: even },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(Entity.input(Part, Schema.Struct({ ...key, other: Schema.Int })), pinned),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4, other: 1 },
      at: REFUSED,
    },
    {
      name: 'an insert stamps it from its clock',
      field: 'stamped',
      sql: { stamped: below },
      memory: { stamped: even },
      serve: insert,
      input: made,
      at: REFUSED,
      inserts: true,
    },
  ],
  expect: [
    {
      name: 'an update moves on the revision it expects',
      field: 'revision',
      sql: { revision: below },
      memory: { revision: even },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(Entity.input(Part, Schema.Struct({ ...key, other: Schema.Int })), pinned),
          ),
          through,
        ),
      input: { id: 'p1', revision: 4, other: 1 },
    },
    {
      name: 'an update that expects none moves on the revision its writer keeps',
      field: 'revision',
      sql: { revision: below },
      memory: { revision: even },
      serve: (Part, through) =>
        RemoteServer.write(
          Mutation.write(
            'Go',
            Write.update(
              Entity.input(Part, Schema.Struct({ id: Schema.String, other: Schema.Int })),
              { id: 'id' },
            ),
          ),
          through,
        ),
      input: { id: 'p1', other: 1 },
      revision: true,
    },
  ],
}

const create =
  'create table parts (id text primary key, score integer not null, other integer not null, stamped integer not null, "ownerId" text not null, revision integer not null)'
const insertStart = 'insert into parts (id, score, other, stamped, "ownerId", revision) values '

const sqliteTables = {
  owners: sqliteTable('owners', { id: text('id').primaryKey() }),
  parts: sqliteTable('parts', {
    id: text('id').primaryKey(),
    score: integer('score').notNull(),
    other: integer('other').notNull(),
    stamped: integer('stamped').notNull(),
    ownerId: text('ownerId').notNull(),
    revision: integer('revision').notNull(),
  }),
}
const pgTables = {
  owners: pgTable('owners', { id: pgText('id').primaryKey() }),
  parts: pgTable('parts', {
    id: pgText('id').primaryKey(),
    score: pgInteger('score').notNull(),
    other: pgInteger('other').notNull(),
    stamped: pgInteger('stamped').notNull(),
    ownerId: pgText('ownerId').notNull(),
    revision: pgInteger('revision').notNull(),
  }),
}

type Made = 'bind' | 'entity' | 'entity, the field left out'
type Tables = typeof sqliteTables | typeof pgTables
const bindingOf = (
  made: Made,
  { Owner, Part }: Domain,
  { owners, parts }: Tables,
  field: Ruled,
): AnyEntityBinding => {
  if (made === 'bind')
    return bind(
      { Owner, Part },
      {
        Owner: { table: owners },
        Part: { table: parts, relations: { owner: { field: parts.ownerId } } },
      },
    ).Part
  const named = (['id', 'score', 'other', 'stamped', 'ownerId', 'revision'] as const).filter(
    name => made === 'entity' || name !== field,
  )
  return entity('Part', parts, {
    fields: Entity.fields(Part, ...named),
    relations: { owner: one(entity('Owner', owners), { field: parts.ownerId }) },
  })
}

/** A clock that reads `at`. */
const clockAt = (at: number): Clock.Clock => ({
  currentTimeMillisUnsafe: () => at,
  currentTimeMillis: Effect.succeed(at),
  currentTimeNanosUnsafe: () => BigInt(at) * 1_000_000n,
  currentTimeNanos: Effect.succeed(BigInt(at) * 1_000_000n),
  monotonicTimeNanosUnsafe: () => BigInt(at) * 1_000_000n,
  monotonicTimeNanos: Effect.succeed(BigInt(at) * 1_000_000n),
  sleep: () => Effect.void,
})

const refusal = (field: string) => ({
  _tag: 'Failure',
  failure: { refusal: { _tag: 'Invalid', path: [field] } },
})

/** The ways that write a value of the input as it is: naming its field tells the caller nothing. */
const given = new Set([...ways.id, ...ways.sets, ...ways.links])
/** Any other value, in a field the server does not serve, is refused with no word of either. */
const untold = {
  _tag: 'Failure',
  failure: {
    refusal: { _tag: 'Invalid', rule: null, message: 'The row would be invalid', path: [] },
  },
}

interface Store {
  readonly tables: Tables
  readonly layer: () => ReturnType<typeof databaseLayer>
  readonly reset: (row: Row) => Promise<void>
  readonly rows: () => Promise<ReadonlyArray<unknown>>
}

const cases = Object.values(ways).flat()
const ruleOf = (each: Case, by: 'sql' | 'memory'): Rules => ({ ...none, ...each[by] })
const landed = ({ field, inserts }: Case) =>
  expect.arrayContaining([
    expect.objectContaining({
      ...(inserts === true ? {} : { id: 'p1' }),
      [field]: field === 'id' || field === 'ownerId' ? REFUSED_TEXT : REFUSED,
    }),
  ])

const suite = (dialect: string, store: () => Store) =>
  describe(`on ${dialect}`, () => {
    const run = async (each: Case, made: Made, rules: Rules) => {
      const { tables, layer, reset, rows } = store()
      await reset(each.row ?? start)
      const domain = domainOf(rules)
      const binding = bindingOf(made, domain, tables, each.field)
      const through = writer<null>(binding, each.revision === true ? { revision: 'revision' } : {})
      const server = RemoteServer.make<null, DrizzleDatabase>({
        entities: [source(binding)],
        mutations: [each.serve(domain.Part, through)],
      })
      const answer = await Effect.runPromise(
        RemoteServer.handlers(server, null)
          .FoldkitRemoteMutate({ requestId: 'r', mutation: 'Go', input: each.input })
          .pipe(
            Effect.provide(layer()),
            Effect.provideService(Clock.Clock, clockAt(each.at ?? 4)),
            Effect.result,
          ),
      )
      return { answer, rows: await rows() }
    }

    describe.each(cases)('$name', each => {
      it.each<readonly [Made, 'sql' | 'memory']>([
        ['bind', 'sql'],
        ['bind', 'memory'],
        ['entity', 'sql'],
        ['entity', 'memory'],
        ['entity, the field left out', 'sql'],
        ['entity, the field left out', 'memory'],
      ])('is refused at the field: %s, a rule judged in %s', async (made, by) => {
        // Every binding names its id.
        if (each.field === 'id' && made === 'entity, the field left out') return
        const { answer, rows } = await run(each, made, ruleOf(each, by))
        expect(answer).toMatchObject(
          made !== 'entity, the field left out'
            ? refusal(each.field)
            : given.has(each)
              ? // A link's column, whose field the server does not serve: named as it was given.
                refusal(ways.links.includes(each) ? 'owner' : each.field)
              : untold,
        )
        expect(rows).toEqual([each.row ?? start])
      })
      it('lands under a field with no rule', async () => {
        const { answer, rows } = await run(each, 'bind', none)
        expect(answer).toMatchObject({ _tag: 'Success' })
        expect(rows).toEqual(landed(each))
      })
    })
  })

const client = new DatabaseSync(':memory:')
client.exec(create)
const valuesOf = (row: Row) => [
  row.id,
  row.score,
  row.other,
  row.stamped,
  row.ownerId,
  row.revision,
]
suite('SQLite', () => ({
  tables: sqliteTables,
  layer: () => databaseLayer(drizzleSqlite({ client })),
  reset: async row => {
    client.exec('delete from parts')
    client.prepare(`${insertStart}(?, ?, ?, ?, ?, ?)`).run(...valuesOf(row))
  },
  rows: async () =>
    client
      .prepare('select * from parts')
      .all()
      .map(row => ({ ...row })),
}))

let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  await pglite.exec(create)
}, 60_000)
afterAll(() => pglite.close())
suite('Postgres', () => ({
  tables: pgTables,
  layer: () => databaseLayer(drizzlePg({ client: pglite })),
  reset: async row => {
    await pglite.exec('delete from parts')
    await pglite.query(`${insertStart}($1, $2, $3, $4, $5, $6)`, valuesOf(row))
  },
  rows: async () => (await pglite.query('select * from parts')).rows,
}))

describe('in the memory writer', () => {
  const run = async (each: Case, rules: Rules) => {
    const { Owner, Part } = domainOf(rules)
    const backend = RemoteServer.memory({
      domain: Remote.define({ entities: [Owner, Part] }),
      rows: { Part: [each.row ?? start], Owner: [] },
      mutations: store => [
        each.serve(
          Part,
          RemoteServer.memoryWriter(
            store,
            Part,
            each.revision === true ? { revision: 'revision' } : {},
          ),
        ),
      ],
    })
    const answer = await Effect.runPromise(
      RemoteServer.handlers(backend.server, undefined)
        .FoldkitRemoteMutate({ requestId: 'r', mutation: 'Go', input: each.input })
        .pipe(Effect.provideService(Clock.Clock, clockAt(each.at ?? 4)), Effect.result),
    )
    return { answer, rows: backend.rows('Part') }
  }
  describe.each(cases.filter(each => each.notInMemory === undefined))('$name', each => {
    it.each(['sql', 'memory'] as const)(
      'is refused at the field: a rule judged in %s',
      async by => {
        const { answer, rows } = await run(each, ruleOf(each, by))
        expect(answer).toMatchObject(refusal(each.field))
        expect(rows).toEqual([each.row ?? start])
      },
    )
    it('lands under a field with no rule', async () => {
      const { answer, rows } = await run(each, none)
      expect(answer).toMatchObject({ _tag: 'Success' })
      expect(rows).toEqual(landed(each))
    })
  })
})
