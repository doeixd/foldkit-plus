// @vitest-environment node
/**
 * One column, whichever name writes it, is judged by every invariant that
 * reads it (#942): a link and a field stored in the same column (`owner`
 * beside `ownerId`), an invariant over one and a write of the other. The
 * revision a write moves on is judged the same way. Through a binding `bind`
 * made and one `entity` made, whose invariants are the Entity's too.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import {
  bind,
  databaseLayer,
  entity,
  one,
  source,
  writer,
  type DrizzleDatabase,
} from '../src/index.js'

const Fields = {
  Owner: Entity.define('Owner', Schema.Struct({ id: Schema.String })),
  Part: Entity.define(
    'Part',
    Schema.Struct({ id: Schema.String, ownerId: Schema.String, revision: Schema.Int }),
  ),
}
const Related = Entity.relate(Fields, { Part: { owner: Relation.one(Fields.Owner) } })
const { Owner } = Related
const Part = Related.Part.pipe(
  Entity.invariant('linkAllowed', ({ after }) => Expr.not(Expr.eq(after.owner, 'no-link')), {
    message: 'That owner is not allowed',
    path: ['owner'],
  }),
  Entity.invariant('fieldAllowed', ({ after }) => Expr.not(Expr.eq(after.ownerId, 'no-field')), {
    message: 'That owner is not allowed',
    path: ['ownerId'],
  }),
  Entity.invariant('oneChange', ({ after }) => Expr.lt(after.revision, 3), {
    message: 'A part changes once',
    path: ['revision'],
  }),
)
const owners = sqliteTable('owners', { id: text('id').primaryKey() })
const parts = sqliteTable('parts', {
  id: text('id').primaryKey(),
  ownerId: text('ownerId').notNull(),
  revision: integer('revision').notNull(),
})
const bindings = {
  bind: () =>
    bind(
      { Owner, Part },
      {
        Owner: { table: owners },
        Part: { table: parts, relations: { owner: { field: parts.ownerId } } },
      },
    ).Part,
  entity: () =>
    entity('Part', parts, {
      relations: { owner: one(entity('Owner', owners), { field: parts.ownerId }) },
    }),
}

const id = Schema.String
const revision = Schema.Int
const field = Entity.input(Part, Schema.Struct({ id, revision, ownerId: Schema.String }))
const link = Entity.input(Part, Schema.Struct({ id, revision, owner: Schema.String }), {
  owner: 'owner',
})
const other = Entity.input(Part, Schema.Struct({ id, revision, from: Schema.String }), {
  from: Entity.unmapped,
})
const pinned = { id: 'id', expect: 'revision' } as const
const SetField = Mutation.write('SetField', Write.update(field, pinned))
const Compute = Mutation.write(
  'Compute',
  Write.update(other, { ...pinned, compute: { ownerId: ({ input }) => input.from } }),
)
const SetLink = Mutation.write('SetLink', Write.update(link, pinned))
// An insert sets every member an invariant reads, so this one names the column twice.
const both = Entity.input(
  Part,
  Schema.Struct({ id, revision, ownerId: Schema.String, owner: Schema.String }),
  { owner: 'owner' },
)
const MakeBoth = Mutation.write('MakeBoth', Write.insert(both, { id: 'id' }))
const SetBoth = Mutation.write('SetBoth', Write.update(both, pinned))

describe.each(Object.entries(bindings))('through a binding %s made', (_, binding) => {
  const open = (at = 1) => {
    const client = new DatabaseSync(':memory:')
    client.exec(
      'create table parts (id text primary key, ownerId text not null, revision integer not null)',
    )
    client.prepare("insert into parts values ('p1', 'o1', ?)").run(at)
    const through = writer<null>(binding())
    const server = RemoteServer.make<null, DrizzleDatabase>({
      entities: [source(binding())],
      mutations: [
        RemoteServer.write(SetField, through),
        RemoteServer.write(Compute, through),
        RemoteServer.write(SetLink, through),
        RemoteServer.write(MakeBoth, through),
        RemoteServer.write(SetBoth, through),
      ],
    })
    return {
      send: (mutation: string, input: unknown) =>
        Effect.runPromise(
          RemoteServer.handlers(server, null)
            .FoldkitRemoteMutate({ requestId: 'r', mutation, input })
            .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
        ),
      rows: () =>
        client
          .prepare('select * from parts')
          .all()
          .map(row => ({ ...row })),
    }
  }
  const refusedBy = (rule: string) => ({
    _tag: 'Failure',
    failure: { refusal: { _tag: 'Invalid', rule } },
  })

  it.each([
    ['SetField', { id: 'p1', revision: 1, ownerId: 'no-link' }, 'linkAllowed'],
    ['Compute', { id: 'p1', revision: 1, from: 'no-link' }, 'linkAllowed'],
    ['SetLink', { id: 'p1', revision: 1, owner: 'no-field' }, 'fieldAllowed'],
    ['MakeBoth', { id: 'p2', revision: 1, owner: 'no-field', ownerId: 'no-field' }, 'fieldAllowed'],
  ])('%s of %o is refused by %s', async (mutation, input, rule) => {
    const { send, rows } = open()
    expect(await send(mutation, input)).toMatchObject(refusedBy(rule))
    expect(rows()).toEqual([{ id: 'p1', ownerId: 'o1', revision: 1 }])
  })

  it.each([
    ['MakeBoth', { id: 'p2', revision: 1, ownerId: 'o2', owner: 'o3' }],
    ['SetBoth', { id: 'p1', revision: 1, ownerId: 'o2', owner: 'o3' }],
  ])('refuses two values for one column: %s', async (mutation, input) => {
    const { send, rows } = open()
    expect(await send(mutation, input)).toMatchObject({
      _tag: 'Failure',
      failure: { refusal: { _tag: 'Invalid', path: ['ownerId'] } },
    })
    expect(rows()).toEqual([{ id: 'p1', ownerId: 'o1', revision: 1 }])
  })

  it('lands one value under both names', async () => {
    const { send, rows } = open()
    expect(
      await send('MakeBoth', { id: 'p2', revision: 1, ownerId: 'o2', owner: 'o2' }),
    ).toMatchObject({ _tag: 'Success' })
    expect(rows()).toEqual([
      { id: 'p1', ownerId: 'o1', revision: 1 },
      { id: 'p2', ownerId: 'o2', revision: 1 },
    ])
  })

  it('refuses a write that computes a column it also sets, where it is served', () => {
    const write = Write.update(link, {
      ...pinned,
      compute: { ownerId: ({ row }) => row.ownerId },
    })
    expect(() =>
      RemoteServer.write(Mutation.write('Both', write), writer<null>(binding())),
    ).toThrow('it writes "ownerId" and "owner", both stored on column "ownerId"')
  })

  it('judges the revision as the write leaves it', async () => {
    const { send, rows } = open(2)
    expect(await send('SetField', { id: 'p1', revision: 2, ownerId: 'o2' })).toMatchObject(
      refusedBy('oneChange'),
    )
    expect(rows()).toEqual([{ id: 'p1', ownerId: 'o1', revision: 2 }])
  })

  it('lands a write no invariant refuses', async () => {
    const { send, rows } = open()
    expect(await send('SetLink', { id: 'p1', revision: 1, owner: 'o2' })).toMatchObject({
      _tag: 'Success',
    })
    expect(rows()).toEqual([{ id: 'p1', ownerId: 'o2', revision: 2 }])
  })
})
