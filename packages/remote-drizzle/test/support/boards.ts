/**
 * Cards on boards of teams, each card held by a person who may be deleted, with the invariants a
 * test attaches to a card: one set of Entities over SQLite's tables, Postgres's and a memory store,
 * and the writes of a card sent to each.
 */
import {
  bigint as pgBigint,
  boolean as pgBoolean,
  integer as pgInteger,
  pgTable,
  primaryKey as pgKey,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Logger, Option, Result, Schema } from 'effect'
import { Entity, Relation } from 'foldkit-entity'
import { RemoteServer, type EntityWriter, type MemoryStore } from 'foldkit-remote-server'
import { bind, databaseLayer, writer } from '../../src/index.js'
import { postgres } from '../../src/pg.js'

postgres()

const entities = () => {
  const TeamFields = Entity.define(
    'Team',
    Schema.Struct({ id: Schema.String, active: Schema.Boolean }),
  )
  const BoardFields = Entity.define(
    'Board',
    Schema.Struct({ id: Schema.String, status: Schema.String }),
  )
  const PersonFields = Entity.define('Person', Schema.Struct({ id: Schema.String }))
  const CardFields = Entity.define(
    'Card',
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      points: Schema.Int,
      done: Schema.Boolean,
    }),
  )
  return Entity.relate(
    { Team: TeamFields, Board: BoardFields, Person: PersonFields, Card: CardFields },
    {
      Board: { team: Relation.one(TeamFields) },
      Card: {
        board: Relation.one(BoardFields),
        parent: Relation.one(CardFields, { optional: true }),
        holder: Relation.one(PersonFields, { optional: true, onDelete: 'setNull' }),
      },
    },
  )
}
export type Entities = ReturnType<typeof entities>
interface Isolation {
  readonly isolation?: 'serializable'
}
/** Attaches a test's invariants to a card. */
export type Attach = (of: Entities) => Entities['Card']

const liteTables = () => ({
  teams: sqliteTable('teams', {
    id: text('id').primaryKey(),
    active: integer('active', { mode: 'boolean' }).notNull(),
  }),
  boards: sqliteTable('boards', {
    id: text('id').primaryKey(),
    status: text('status').notNull(),
    team: text('team').notNull(),
  }),
  people: sqliteTable('people', { id: text('id').primaryKey() }),
  cards: sqliteTable('cards', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    points: integer('points').notNull(),
    done: integer('done', { mode: 'boolean' }).notNull(),
    board: text('board').notNull(),
    parent: text('parent'),
    holder: text('holder'),
  }),
  ledger: sqliteTable(
    'ledger',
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
})
/** `prefix` keeps a file's tables its own, since test files share a database in CI. */
const pgTables = (prefix: string) => ({
  teams: pgTable(`${prefix}teams`, {
    id: pgText('id').primaryKey(),
    active: pgBoolean('active').notNull(),
  }),
  boards: pgTable(`${prefix}boards`, {
    id: pgText('id').primaryKey(),
    status: pgText('status').notNull(),
    team: pgText('team').notNull(),
  }),
  people: pgTable(`${prefix}people`, { id: pgText('id').primaryKey() }),
  cards: pgTable(`${prefix}cards`, {
    id: pgText('id').primaryKey(),
    title: pgText('title').notNull(),
    points: pgInteger('points').notNull(),
    done: pgBoolean('done').notNull(),
    board: pgText('board').notNull(),
    parent: pgText('parent'),
    holder: pgText('holder'),
  }),
  ledger: pgTable(
    `${prefix}ledger`,
    {
      scope: pgText('scope').notNull(),
      operation: pgText('operation').notNull(),
      target: pgText('target').notNull(),
      answer: pgText('answer').notNull(),
      at: pgBigint('at', { mode: 'number' }).notNull(),
      request: pgText('request'),
    },
    table => [pgKey({ columns: [table.scope, table.operation, table.target] })],
  ),
})

export const tablesSql = (prefix = '') => ({
  create: `create table ${prefix}teams (id text primary key, active boolean not null);
    create table ${prefix}boards (id text primary key, status text not null, team text not null);
    create table ${prefix}people (id text primary key);
    create table ${prefix}cards (id text primary key, title text not null, points integer not null, done boolean not null, board text not null, parent text, holder text);
    create table ${prefix}ledger (scope text not null, operation text not null, target text not null, answer text not null, at bigint not null, request text, primary key (scope, operation, target));`,
  drop: `drop table if exists ${prefix}teams, ${prefix}boards, ${prefix}people, ${prefix}cards, ${prefix}ledger;`,
  /** `leaf` is under `epic`, `own` is its own parent, `lost` is on a board that is not there. */
  fill: `delete from ${prefix}ledger; delete from ${prefix}cards; delete from ${prefix}people; delete from ${prefix}boards; delete from ${prefix}teams;
    insert into ${prefix}teams values ('on', true), ('off', false);
    insert into ${prefix}people values ('ada'), ('bob');
    insert into ${prefix}boards values ('open', 'open', 'on'), ('idle', 'open', 'off'), ('shut', 'shut', 'on');
    insert into ${prefix}cards values
      ('epic', 'epic', 1, false, 'open', null, null), ('leaf', 'leaf', 1, false, 'open', 'epic', 'ada'),
      ('own', 'own', 1, false, 'open', 'own', null), ('late', 'late', 1, false, 'shut', null, 'bob'),
      ('lost', 'lost', 1, false, 'gone', null, null), ('still', 'still', 1, false, 'idle', null, null);`,
})

const row = (values: Readonly<Record<string, unknown>>) => values
/** The rows of `tablesSql().fill`, as a memory store holds them. */
const memoryRows = () => ({
  Team: [row({ id: 'on', active: true }), row({ id: 'off', active: false })],
  Person: [row({ id: 'ada' }), row({ id: 'bob' })],
  Board: [
    row({ id: 'open', status: 'open', team: 'Team:on' }),
    row({ id: 'idle', status: 'open', team: 'Team:off' }),
    row({ id: 'shut', status: 'shut', team: 'Team:on' }),
  ],
  Card: [
    ['epic', 'open', null, null],
    ['leaf', 'open', 'epic', 'ada'],
    ['own', 'open', 'own', null],
    ['late', 'shut', null, 'bob'],
    ['lost', 'gone', null, null],
    ['still', 'idle', null, null],
  ].map(([id, board, parent, holder]) =>
    row({
      id,
      title: id,
      points: 1,
      done: false,
      board: `Board:${board}`,
      parent: parent === null ? null : `Card:${parent}`,
      holder: holder === null ? null : `Person:${holder}`,
    }),
  ),
})
const memoryStore = (): MemoryStore => {
  const tables: Record<string, Array<Readonly<Record<string, unknown>>>> = memoryRows()
  const at = (entity: string, id: string) =>
    tables[entity]!.findIndex(each => String(each['id']) === id)
  return {
    rows: entity => tables[entity] ?? [],
    write: (entity, id, values) => {
      const index = at(entity, id)
      if (index === -1) tables[entity]!.push({ id, ...values })
      else tables[entity]![index] = { ...tables[entity]![index], ...values }
    },
    remove: (entity, id) => void tables[entity]!.splice(at(entity, id), 1),
  }
}

/** The Entities with a test's invariants, and the writers of a card and of a person. */
export const world = (attach: Attach, prefix = '') => {
  const of = entities()
  const Card = attach(of)
  const domain = { Team: of.Team, Board: of.Board, Person: of.Person, Card }
  type Tables = ReturnType<typeof liteTables> | ReturnType<typeof pgTables>
  const over = ({ teams, boards, people, cards, ledger }: Tables, options: Isolation = {}) => {
    const Db = bind(domain, {
      Team: { table: teams },
      Board: { table: boards, relations: { team: { field: boards.team } } },
      Person: { table: people },
      Card: {
        table: cards,
        relations: {
          board: { field: cards.board },
          parent: { field: cards.parent },
          holder: { field: cards.holder },
        },
      },
    })
    return {
      card: writer<undefined>(Db.Card, options),
      ledgered: writer<undefined>(Db.Card, {
        ...options,
        ledger: { table: ledger, scope: () => 'all' },
      }),
      person: writer<undefined>(Db.Person, options),
    }
  }
  return {
    ...domain,
    lite: () => over(liteTables()),
    pg: (options?: Isolation) => over(pgTables(prefix), options),
    memory: () => {
      const store = memoryStore()
      return { store, card: RemoteServer.memoryWriter<undefined>(store, Card) }
    },
  }
}
export type World = ReturnType<typeof world>

/** What a write of a card asks: `null` clears a link. */
export interface CardWrite {
  readonly id: string
  readonly insert?: true
  readonly values?: Readonly<Record<string, unknown>>
  readonly increments?: Readonly<Record<string, number>>
  readonly links?: Readonly<Record<string, string | null>>
  readonly operation?: string
}

const targets: Readonly<Record<string, string>> = {
  board: 'Board',
  parent: 'Card',
  holder: 'Person',
}

/** What a write is answered: that it landed, that no row was written, or its refusal's tag and rule. */
export type Answer = 'landed' | 'missed' | string | readonly [string, string]

const answered = <A, E extends { readonly _tag: string; readonly message: string }>(
  asked: Effect.Effect<A, E>,
  said: (value: A) => Answer,
): Promise<Answer> =>
  Effect.runPromise(
    asked.pipe(
      Effect.result,
      Effect.map(
        Result.match({
          onSuccess: said,
          onFailure: (error): Answer =>
            'rule' in error && Option.isOption(error.rule) && Option.isSome(error.rule)
              ? [error._tag, String(error.rule.value)]
              : `${error._tag}: ${error.message}`,
        }),
      ),
      Effect.provide(Logger.layer([])),
    ),
  )

export const sendCard = <R>(
  { Card }: World,
  to: EntityWriter<undefined, R>,
  { id, insert, values = {}, increments = {}, links = {}, operation }: CardWrite,
  provided: <A, E>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E>,
): Promise<Answer> => {
  const shared = {
    entity: Card,
    id,
    values,
    links: Object.fromEntries(
      Object.entries(links).map(([key, target]) => [
        key,
        Option.map(Option.fromNullOr(target), id => ({ entity: targets[key]!, id })),
      ]),
    ),
    operation: Option.fromUndefinedOr(operation),
    request: JSON.stringify([id, values, increments, links]),
    principal: undefined,
  }
  return insert === true
    ? answered(provided(to.insert(shared)), () => 'landed')
    : answered(
        provided(
          to.update({
            ...shared,
            increments,
            assignments: {},
            expect: Option.none(),
            when: Option.none(),
          }),
        ),
        Option.match({ onNone: () => 'missed', onSome: () => 'landed' }),
      )
}

export const deletePerson = <R>(
  to: EntityWriter<undefined, R>,
  id: string,
  provided: <A, E>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E>,
): Promise<Answer> =>
  answered(
    provided(to.delete({ id, expect: Option.none(), when: Option.none(), principal: undefined })),
    outcome => outcome._tag,
  )

export const providing = (database: unknown) => Effect.provide(databaseLayer(database))
