// @vitest-environment node
/**
 * The Entity a write is declared on says what its fields accept, so a binding
 * that was given another Schema for one is refused where the write is served
 * (#942): never judged by a second rule, never left to the first request. A
 * binding given none is judged by the Entity alone.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema, SchemaTransformation } from 'effect'
import { Entity, Expr, Operators, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer, type EntityWriter } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import {
  DrizzleOperators,
  databaseLayer,
  entity,
  source,
  writer,
  type DrizzleDatabase,
} from '../src/index.js'

const items = sqliteTable('items', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  note: text('note').notNull(),
  stock: integer('stock').notNull(),
  other: integer('other').notNull(),
  revision: integer('revision').notNull(),
})
const start = { id: 'i1', name: 'plain', note: 'n', stock: 3, other: 4, revision: 1 }

const serve = (through: Parameters<typeof RemoteServer.make<null, DrizzleDatabase>>[0]) => {
  const client = new DatabaseSync(':memory:')
  client.exec(
    "create table items (id text primary key, name text not null, note text not null, stock integer not null, other integer not null, revision integer not null); insert into items values ('i1', 'plain', 'n', 3, 4, 1)",
  )
  const handlers = RemoteServer.handlers(RemoteServer.make(through), null)
  return {
    send: (mutation: string, input: unknown) =>
      Effect.runPromise(
        handlers
          .FoldkitRemoteMutate({ requestId: 'r', mutation, input })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
      ),
    row: () => ({ ...client.prepare('select * from items').get() }),
  }
}

const stock = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const itemOf = (name: Schema.Codec<unknown, string | number>) =>
  Entity.define(
    'Item',
    Schema.Struct({
      id: Schema.String,
      note: Schema.String,
      stock,
      other: Schema.Int,
      revision: Schema.Int,
      name,
    }),
  )
const bump = (Item: ReturnType<typeof itemOf>) =>
  Mutation.write(
    'Bump',
    Write.update(
      Entity.input(
        Item,
        Schema.Struct({ id: Schema.String, revision: Schema.Int, by: Schema.Int }),
        { by: Entity.unmapped },
      ),
      { id: 'id', expect: 'revision', increment: { stock: 'by' } },
    ),
  )

class Label extends Schema.Class<Label>('Label')({ value: Schema.String }) {}
const trimmed = Schema.String.pipe(Schema.decodeTo(Schema.String, SchemaTransformation.trim()))
const uppered = Schema.String.pipe(
  Schema.decodeTo(Schema.String, SchemaTransformation.toUpperCase()),
)
const kinds = {
  'a check': Schema.String.check(Schema.isMaxCodePoints(9)),
  'a filter of its own': Schema.String.check(Schema.makeFilter(value => value !== 'banned')),
  'a transformation': trimmed,
  'a class stored as text': Schema.fromJsonString(Label),
  'a suspended Schema': Schema.suspend(() => Schema.String),
}

describe('a binding given Schemas of its own', () => {
  it.each(Object.entries(kinds))(
    'is served when they are the Entity’s: %s',
    (_, name: Schema.Codec<unknown, string>) => {
      const Item = itemOf(name)
      // Taken from the Entity, and the same constant given to both.
      for (const fields of [Entity.fields(Item, 'id', 'name'), { id: Item.fields.id.schema, name }])
        expect(() =>
          RemoteServer.write(bump(Item), writer(entity('Item', items, { fields }))),
        ).not.toThrow()
    },
  )

  it.each<readonly [string, Schema.Codec<unknown, string>, Schema.Codec<unknown, string>]>([
    ['a rule only the binding has', Schema.String, Schema.String.check(Schema.isMaxCodePoints(9))],
    [
      'a rule of the value read, not the one stored',
      trimmed,
      trimmed.check(Schema.isMaxCodePoints(9)),
    ],
    ['two transformations between the same Schemas', trimmed, uppered],
    [
      'the same rule built twice',
      Schema.String.check(Schema.isMaxCodePoints(9)),
      Schema.String.check(Schema.isMaxCodePoints(9)),
    ],
  ])('is refused where the write is served: %s', (_, declared, given) => {
    const Item = itemOf(declared)
    for (const fields of [
      { ...Entity.fields(Item, 'id', 'note', 'stock', 'other', 'revision'), name: given },
      // Some columns named and the others left out.
      { id: Item.fields.id.schema, name: given },
    ])
      expect(() =>
        // A write that names neither the field nor its rule: the binding is wrong for every write.
        RemoteServer.write(bump(Item), writer(entity('Item', items, { fields }))),
      ).toThrow(
        'its binding was given a Schema for "name" that is not Item\'s own; take it from the Entity (Item.fields.name.schema) or leave "name" out',
      )
  })

  it('is refused for a column that cannot hold the Entity’s field', () => {
    const Item = itemOf(Schema.Number)
    expect(() => RemoteServer.write(bump(Item), writer(entity('Item', items)))).toThrow('"name"')
  })
})

describe('a binding given no Schema', () => {
  const Item = itemOf(Schema.String)
  it('is served, and the Entity judges what it writes', async () => {
    const { send, row } = serve({
      entities: [source(entity('Item', items))],
      mutations: [
        RemoteServer.write(bump(Item), writer(entity('Item', items), { revision: 'revision' })),
      ],
    })
    expect(await send('Bump', { id: 'i1', revision: 1, by: -4 })).toMatchObject({
      _tag: 'Failure',
      failure: { refusal: { _tag: 'Invalid', path: ['stock'] } },
    })
    expect(row()).toEqual(start)
    expect(await send('Bump', { id: 'i1', revision: 1, by: -3 })).toMatchObject({ _tag: 'Success' })
    expect(row()).toEqual({ ...start, stock: 0, revision: 2 })
  })
})

describe('an Entity of variants', () => {
  const price = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  const Domain = Entity.defineVariants('Domain', {
    Available: { id: Schema.String, revision: Schema.Int, price },
    Unconfirmed: { id: Schema.String, revision: Schema.Int },
  })
  const domains = sqliteTable('domains', {
    id: text('id').primaryKey(),
    _tag: text('_tag').notNull(),
    revision: integer('revision').notNull(),
    price: integer('price'),
  })
  const Reprice = Mutation.write(
    'Reprice',
    Write.update(
      Entity.input(Domain, Schema.Struct({ id: Schema.String, revision: Schema.Int, price })),
      { id: 'id', expect: 'revision' },
    ),
  )
  it('is served with a field’s Schema taken from the Entity', () => {
    const fields = Entity.fields(Domain, 'id', 'revision', 'price')
    expect(() =>
      RemoteServer.write(Reprice, writer(entity('Domain', domains, { fields }))),
    ).not.toThrow()
  })
  it('refuses the constant one case declares: the field may be absent in another', () => {
    const fields = { ...Entity.fields(Domain, 'id', 'revision'), price }
    expect(() =>
      RemoteServer.write(Reprice, writer(entity('Domain', domains, { fields }))),
    ).toThrow('take it from the Entity (Domain.fields.price.schema)')
  })
})

const concat = Expr.operator('acme.concat', {
  input: [Schema.String, Schema.String],
  output: Schema.String,
})
const operators = {
  memory: Operators.memory(Operators.implement(concat, (left, right) => `${left}${right}`)),
  sql: DrizzleOperators.make(
    DrizzleOperators.implement(concat, ({ args: [left, right] }) => sql`(${left} || ${right})`),
  ),
}

describe('a computation over columns the binding does not declare', () => {
  const Item = Entity.define(
    'Item',
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      note: Schema.String,
      stock,
      other: Schema.Int,
      revision: Schema.Int,
    }),
  )
  const input = Entity.input(
    Item,
    Schema.Struct({ id: Schema.String, revision: Schema.Int, by: Schema.Int }),
    { by: Entity.unmapped },
  )
  // `other`, `note` and the target `stock` are left out: the Entity says what each holds.
  const few = () =>
    entity('Item', items, { fields: Entity.fields(Item, 'id', 'name', 'revision'), operators })
  it('adds a column and an amount', async () => {
    const { send, row } = serve({
      entities: [],
      mutations: [
        RemoteServer.write(
          Mutation.write(
            'Sum',
            Write.update(input, {
              id: 'id',
              expect: 'revision',
              compute: { stock: ({ row, input }) => Expr.add(row.other, input.by) },
            }),
          ),
          writer(few()),
        ),
      ],
    })
    expect(await send('Sum', { id: 'i1', revision: 1, by: 2 })).toMatchObject({ _tag: 'Success' })
    expect(row()).toEqual({ ...start, stock: 6, revision: 2 })
  })
  it('joins two texts', async () => {
    const { send, row } = serve({
      entities: [],
      mutations: [
        RemoteServer.write(
          Mutation.write(
            'Join',
            Write.update(input, {
              id: 'id',
              expect: 'revision',
              compute: { name: ({ row }) => concat(row.note, row.name) },
            }),
          ),
          writer(few()),
        ),
      ],
    })
    expect(await send('Join', { id: 'i1', revision: 1, by: 0 })).toMatchObject({ _tag: 'Success' })
    expect(row()).toEqual({ ...start, name: 'nplain', revision: 2 })
  })
  it('is refused where it is served when the table has no column it reads', () => {
    const narrow = sqliteTable('items', {
      id: text('id').primaryKey(),
      name: text('name').notNull(),
      note: text('note').notNull(),
      stock: integer('stock').notNull(),
      revision: integer('revision').notNull(),
    })
    expect(() =>
      RemoteServer.write(
        Mutation.write(
          'Sum',
          Write.update(input, {
            id: 'id',
            expect: 'revision',
            compute: { stock: ({ row, input }) => Expr.add(row.other, input.by) },
          }),
        ),
        writer(entity('Item', narrow)),
      ),
    ).toThrow('its assignment to "stock"')
  })
})

describe('a wrapper that drops the Entity it was handed', () => {
  const Item = itemOf(Schema.String)
  const inner = writer<null>(entity('Item', items))
  it('is refused by name, and writes nothing', async () => {
    const told: Array<unknown> = []
    const dropping: EntityWriter<null, DrizzleDatabase> = {
      ...inner,
      update: context => {
        // What a wrapper written in JavaScript can do; TypeScript refuses the call.
        const { entity: _, ...rest } = context
        const written: ReturnType<typeof inner.update> = Reflect.apply(inner.update, inner, [rest])
        return Effect.tapError(written, error => Effect.sync(() => told.push(error)))
      },
    }
    const { send, row } = serve({
      entities: [],
      mutations: [RemoteServer.write(bump(Item), dropping)],
    })
    const answer = await send('Bump', { id: 'i1', revision: 1, by: 1 })
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { message: 'Internal error' } })
    expect(told).toEqual([
      expect.objectContaining({
        _tag: 'RemoteServerError',
        message: expect.stringContaining("Item i1: its writer was not handed the write's Entity"),
      }),
    ])
    expect(row()).toEqual(start)
  })
})
