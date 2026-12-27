// @vitest-environment node
/**
 * The value a write is judged by is the value it stores (#942), where a field
 * and a link are one column: a link's id is text, which a number column reads
 * its own way; and one of the two may be given as nothing while the other is
 * left out. A write's Entity is known to its writer by name, so another copy
 * of it judges its own writes.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { bigint, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity, Relation, Write } from 'foldkit-entity'
import { Mutation, Remote } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseLayer, entity, one, source, writer, type DrizzleDatabase } from '../src/index.js'
import { postgres } from '../src/pg.js'

postgres()

type Mutations = NonNullable<
  Parameters<typeof RemoteServer.make<null, DrizzleDatabase>>[0]['mutations']
>
const id = Schema.String
const Owner = Entity.define('Owner', Schema.Struct({ id }))
const invalid = (path: string) => ({
  _tag: 'Failure',
  failure: { refusal: { _tag: 'Invalid', path: [path] } },
})

/** One table of parts whose `ownerId` column is as `column` says, holding `held`. */
const open = (column: string, held: string | number | null, mutations: Mutations) => {
  const client = new DatabaseSync(':memory:')
  client.exec(`create table parts (id text primary key, "ownerId" ${column})`)
  client.prepare('insert into parts values (?, ?)').run('p1', held)
  const handlers = RemoteServer.handlers(RemoteServer.make({ entities: [], mutations }), null)
  return {
    send: (mutation: string, input: unknown, keys?: ReadonlyArray<string>) =>
      Effect.runPromise(
        handlers
          .FoldkitRemoteMutate({
            requestId: 'r',
            mutation,
            input,
            ...(keys === undefined ? {} : { keys }),
          })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
      ),
    owners: () =>
      client
        .prepare('select "ownerId" from parts order by id')
        .all()
        .map(row => row['ownerId']),
  }
}

describe('a link’s text id in a number column', () => {
  const owners = sqliteTable('owners', { id: integer('id').primaryKey() })
  const parts = sqliteTable('parts', {
    id: text('id').primaryKey(),
    ownerId: integer('ownerId').notNull(),
  })
  const { Part } = Entity.relate(
    { Owner, Part: Entity.define('Part', Schema.Struct({ id, ownerId: Schema.Int })) },
    { Part: { owner: Relation.one(Owner) } },
  )
  const input = Entity.input(Part, Schema.Struct({ id, owner: Schema.String }), { owner: 'owner' })
  const through = writer<null>(
    entity('Part', parts, {
      relations: { owner: one(entity('Owner', owners), { field: parts.ownerId }) },
    }),
  )
  const served = () =>
    open('integer not null', 1, [
      RemoteServer.write(Mutation.write('Set', Write.update(input, { id: 'id' })), through),
      RemoteServer.write(Mutation.write('Make', Write.insert(input, { id: 'id' })), through),
    ])

  // No number; one a double rounds; and forms a database reads as a number of its own.
  it.each(['abc', '9007199254740993', '1e3', ' 7', '007', '', 'NaN', 'Infinity'])(
    'is refused when it is not the number it reads as: "%s"',
    async owner => {
      const { send, owners: stored } = served()
      expect(await send('Set', { id: 'p1', owner })).toMatchObject(invalid('owner'))
      expect(await send('Make', { id: 'p2', owner })).toMatchObject(invalid('owner'))
      expect(stored()).toEqual([1])
    },
  )
  it('is stored as the number judged', async () => {
    const { send, owners: stored } = served()
    expect(await send('Set', { id: 'p1', owner: '-7' })).toMatchObject({ _tag: 'Success' })
    expect(await send('Make', { id: 'p2', owner: '42' })).toMatchObject({ _tag: 'Success' })
    expect(stored()).toEqual([-7, 42])
  })
  /** Parts whose column is the link's alone: no field's Schema judges what is written to it. */
  const linkAlone = () => {
    const clearable = sqliteTable('parts', {
      id: text('id').primaryKey(),
      ownerId: integer('ownerId'),
    })
    const { Part } = Entity.relate(
      { Owner, Part: Entity.define('Part', Schema.Struct({ id })) },
      { Part: { owner: Relation.one(Owner, { optional: true }) } },
    )
    const input = Entity.input(Part, Schema.Struct({ id, owner: Schema.NullOr(Schema.String) }), {
      owner: 'owner',
    })
    const through = writer<null>(
      entity('Part', clearable, {
        relations: {
          owner: one(entity('Owner', owners), { field: clearable.ownerId, nullable: true }),
        },
      }),
    )
    return open('integer', 1, [
      RemoteServer.write(Mutation.write('Set', Write.update(input, { id: 'id' })), through),
      RemoteServer.write(Mutation.write('Make', Write.insert(input, { id: 'id' })), through),
    ])
  }
  it.each(['1e3', 'NaN', 'Infinity', '-Infinity'])(
    'is refused by the column where no field shares it: "%s"',
    async owner => {
      const { send, owners: stored } = linkAlone()
      expect(await send('Set', { id: 'p1', owner })).toMatchObject(invalid('owner'))
      expect(await send('Make', { id: 'p2', owner })).toMatchObject(invalid('owner'))
      expect(stored()).toEqual([1])
    },
  )
  it('is cleared by a link to nothing', async () => {
    const { send, owners: stored } = linkAlone()
    expect(await send('Set', { id: 'p1', owner: null })).toMatchObject({ _tag: 'Success' })
    expect(await send('Make', { id: 'p2', owner: null })).toMatchObject({ _tag: 'Success' })
    expect(stored()).toEqual([null, null])
  })
})

describe('a link’s text id in a Postgres bigint column', () => {
  const PAST = '9007199254740993'
  let client: PGlite
  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec('create table parts (id text primary key, "ownerId" bigint not null)')
  }, 60_000)
  afterAll(() => client.close())

  describe.each(['bigint', 'string', 'number'] as const)('in mode %s', mode => {
    const column = () => bigint('ownerId', { mode }).notNull()
    const parts = pgTable('parts', { id: pgText('id').primaryKey(), ownerId: column() })
    const owners = pgTable('owners', { id: bigint('id', { mode }).primaryKey() })
    const { Part } = Entity.relate(
      { Owner, Part: Entity.define('Part', Schema.Struct({ id })) },
      { Part: { owner: Relation.one(Owner) } },
    )
    const input = Entity.input(Part, Schema.Struct({ id, owner: Schema.String }), {
      owner: 'owner',
    })
    const binding = entity('Part', parts, {
      relations: { owner: one(entity('Owner', owners), { field: parts.ownerId }) },
    })
    const through = writer<null>(binding)
    const handlers = RemoteServer.handlers(
      RemoteServer.make<null, DrizzleDatabase>({
        entities: [source(binding)],
        mutations: [
          RemoteServer.write(Mutation.write('Set', Write.update(input, { id: 'id' })), through),
          RemoteServer.write(Mutation.write('Make', Write.insert(input, { id: 'id' })), through),
        ],
      }),
      null,
    )
    const send = async (mutation: string, input: unknown) => {
      await client.exec(`delete from parts; insert into parts values ('p1', 1)`)
      const answer = await Effect.runPromise(
        handlers
          .FoldkitRemoteMutate({ requestId: 'r', mutation, input })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzlePg({ client })))),
      )
      const { rows } = await client.query('select "ownerId"::text as owner from parts order by id')
      return { answer, rows }
    }
    const landing = { Set: ['p1', []], Make: ['p2', [{ owner: '1' }]] } as const

    it.each(['Set', 'Make'] as const)(
      '%s stores an id past a double’s range whole, or refuses it',
      async write => {
        const [row, others] = landing[write]
        const { answer, rows } = await send(write, { id: row, owner: PAST })
        expect(answer).toMatchObject(
          mode === 'number'
            ? invalid('owner')
            : {
                _tag: 'Success',
                success: { entities: [{ id: row, values: { owner: `Owner:${PAST}` } }] },
              },
        )
        expect(rows).toEqual(mode === 'number' ? [{ owner: '1' }] : [...others, { owner: PAST }])
      },
    )
    it.each(['abc', '1e3', ' 7', '007', '-0', ''])(
      'refuses an id it would store as another: "%s"',
      async owner => {
        for (const write of ['Set', 'Make'] as const) {
          const { answer, rows } = await send(write, { id: landing[write][0], owner })
          expect(answer).toMatchObject(invalid('owner'))
          expect(rows).toEqual([{ owner: '1' }])
        }
      },
    )
  })
})

describe('a field and its link, one given as nothing', () => {
  const owners = sqliteTable('owners', { id: text('id').primaryKey() })
  const serving = (ownerId: Schema.Codec<string | null>, notNull: boolean) => {
    const column = text('ownerId')
    const parts = sqliteTable('parts', {
      id: text('id').primaryKey(),
      ownerId: notNull ? column.notNull() : column,
    })
    const { Part } = Entity.relate(
      { Owner, Part: Entity.define('Part', Schema.Struct({ id, ownerId })) },
      { Part: { owner: Relation.one(Owner, { optional: true }) } },
    )
    const input = Entity.input(
      Part,
      Schema.Struct({
        id,
        ownerId: Schema.optionalKey(Schema.NullOr(Schema.String)),
        owner: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
      { owner: 'owner' },
    )
    const through = writer<null>(
      entity('Part', parts, {
        relations: {
          owner: notNull
            ? one(entity('Owner', owners), { field: parts.ownerId })
            : one(entity('Owner', owners), { field: parts.ownerId, nullable: true }),
        },
      }),
    )
    return open(notNull ? 'text not null' : 'text', 'o1', [
      RemoteServer.write(Mutation.write('Set', Write.update(input, { id: 'id' })), through),
      RemoteServer.write(Mutation.write('Make', Write.insert(input, { id: 'id' })), through),
    ])
  }

  it.each([{ owner: null }, { ownerId: null }, { owner: null, ownerId: null }])(
    'stores nothing under both, where the field admits it: %o',
    async given => {
      const { send, owners: stored } = serving(Schema.NullOr(Schema.String), false)
      expect(await send('Set', { id: 'p1', ...given })).toMatchObject({ _tag: 'Success' })
      expect(await send('Make', { id: 'p2', ...given })).toMatchObject({ _tag: 'Success' })
      expect(stored()).toEqual([null, null])
    },
  )
  it('is refused where the field does not, at the link given: the field is not served', async () => {
    const { send, owners: stored } = serving(
      Schema.NullOr(Schema.String).check(Schema.makeFilter(value => value !== null)),
      true,
    )
    expect(await send('Set', { id: 'p1', owner: null })).toMatchObject(invalid('owner'))
    expect(await send('Make', { id: 'p2', owner: null })).toMatchObject(invalid('owner'))
    expect(stored()).toEqual(['o1'])
  })
  // A link the input leaves out points at nothing (`Write.bind`): the other value for the column.
  it('is refused beside a field that holds a value, unless the write names its keys', async () => {
    const { send, owners: stored } = serving(Schema.NullOr(Schema.String), false)
    expect(await send('Set', { id: 'p1', ownerId: 'o2' })).toMatchObject(invalid('ownerId'))
    expect(await send('Make', { id: 'p2', ownerId: 'o2' })).toMatchObject(invalid('ownerId'))
    expect(stored()).toEqual(['o1'])
    expect(await send('Set', { id: 'p1', ownerId: 'o2' }, ['ownerId'])).toMatchObject({
      _tag: 'Success',
    })
    expect(stored()).toEqual(['o2'])
  })
})

describe('a write of another copy of the writer’s Entity', () => {
  const revision = Schema.Int
  const Loose = Entity.define('Part', Schema.Struct({ id, revision, ownerId: Schema.String }))
  const Strict = Entity.define(
    'Part',
    Schema.Struct({ id, revision, ownerId: Schema.String.check(Schema.isMaxCodePoints(3)) }),
  )
  const Set = Mutation.write(
    'Set',
    Write.update(Entity.input(Strict, Schema.Struct({ id, ownerId: Schema.String })), { id: 'id' }),
  )
  it('is judged by the copy the write is declared on', async () => {
    const backend = RemoteServer.memory({
      domain: Remote.define({ entities: [Loose] }),
      rows: { Part: [{ id: 'p1', revision: 1, ownerId: 'o1' }] },
      mutations: store => [
        RemoteServer.write(
          Mutation.write(
            'Copy',
            Write.update(
              Entity.input(Strict, Schema.Struct({ id, revision, from: Schema.String }), {
                from: Entity.unmapped,
              }),
              {
                id: 'id',
                expect: 'revision',
                compute: { ownerId: ({ input }) => input.from },
              },
            ),
          ),
          RemoteServer.memoryWriter(store, Loose),
        ),
        RemoteServer.write(Set, RemoteServer.memoryWriter(store, Loose)),
      ],
    })
    const send = (mutation: string, input: unknown) =>
      Effect.runPromise(
        RemoteServer.handlers(backend.server, undefined)
          .FoldkitRemoteMutate({ requestId: 'r', operation: mutation, mutation, input })
          .pipe(Effect.result),
      )
    expect(await send('Copy', { id: 'p1', revision: 1, from: 'o-long' })).toMatchObject(
      invalid('ownerId'),
    )
    expect(backend.rows('Part')).toEqual([{ id: 'p1', revision: 1, ownerId: 'o1' }])
    expect(await send('Set', { id: 'p1', ownerId: 'o2' })).toMatchObject({ _tag: 'Success' })
  })
})
