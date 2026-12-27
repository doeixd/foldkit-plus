// @vitest-environment node
/**
 * A value no two readers agree on (an infinity, NaN, text holding a NUL) in
 * what a rule or a query is given: every door answers as Guard's judge does. A
 * part that reads the request alone is decided before SQL is written, so a
 * check of what is written misses it. A field that is not read refuses nothing.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Logger, Option, Result, Schema, Stream, type Layer } from 'effect'
import {
  Entity,
  Expr,
  Order,
  Query,
  Relation,
  Write,
  evaluate,
  type InputExpr,
  type OrderTerm,
  type Predicate,
} from 'foldkit-entity'
import { Mutation, Query as Remote, REMOTE_PROTOCOL_VERSION, type LiveChange } from 'foldkit-remote'
import {
  bind,
  databaseLayer,
  pollLive,
  query,
  source,
  writer,
  type DrizzleDatabase,
} from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

postgres()

const NUL = String.fromCharCode(0)
const id = Schema.String
const Doc = Entity.define('Doc', Schema.Struct({ id, n: Schema.Int }))
const { n } = Doc.fields

const Asker = Schema.Struct({
  id,
  level: Schema.Number,
  limit: Schema.NullOr(Schema.Int),
  org: Schema.NullOr(Schema.String),
  names: Schema.Array(Schema.String),
})
type Asker = typeof Asker.Type
const G = Guards.declare(
  'Docs',
  Asker,
  guard => ({
    'level > 3': guard.row(Doc, p => Expr.gt(p.level, 3)),
    'not level < 3': guard.row(Doc, p => Expr.not(Expr.lt(p.level, 3))),
    'level is there': guard.row(Doc, p => Expr.isNotNull(p.level)),
    'n >= 1 and level > 3': guard.row(Doc, p => Expr.and(Expr.gte(n, 1), Expr.gt(p.level, 3))),
    'level >= limit is null': guard.row(Doc, p => Expr.isNull(Expr.gte(p.level, p.limit))),
    'n < level': guard.row(Doc, p => Expr.lt(n, p.level)),
    'n >= 0 or n < level': guard.row(Doc, p => Expr.or(Expr.gte(n, 0), Expr.lt(n, p.level))),
    'org is there': guard.row(Doc, p => Expr.isNotNull(p.org)),
    'org in names': guard.row(Doc, p => Expr.in(p.org, p.names)),
    'not org in names': guard.row(Doc, p => Expr.not(Expr.in(p.org, p.names))),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {})
/** A guard by its name: each is a rule in words, so has a space in it. */
type Rule = Extract<keyof typeof G, `${string} ${string}`>

const plain: Asker = { id: 'ada', level: 5, limit: null, org: 'x', names: [] }
/** Each asker, with the fields no two readers agree on. */
const askers: ReadonlyArray<readonly [string, Asker, ReadonlyArray<keyof Asker>]> = [
  ['plain', plain, []],
  ['an infinite level', { ...plain, level: Infinity }, ['level']],
  ['a level below every number', { ...plain, level: -Infinity }, ['level']],
  ['no number', { ...plain, level: Number.NaN }, ['level']],
  ['a NUL in org', { ...plain, org: `x${NUL}` }, ['org']],
  ['a NUL in names', { ...plain, names: ['x', NUL] }, ['names']],
]

/** Each rule: the fields it reads, and the docs `plain` meets it for, written out by hand. */
const rules: ReadonlyArray<readonly [Rule, ReadonlyArray<keyof Asker>, ReadonlyArray<string>]> = [
  ['level > 3', ['level'], ['d0', 'd1']],
  ['not level < 3', ['level'], ['d0', 'd1']],
  ['level is there', ['level'], ['d0', 'd1']],
  ['n >= 1 and level > 3', ['level'], ['d1']],
  ['level >= limit is null', ['level', 'limit'], ['d0', 'd1']],
  ['n < level', ['level'], ['d0', 'd1']],
  ['n >= 0 or n < level', ['level'], ['d0', 'd1']],
  ['org is there', ['org'], ['d0', 'd1']],
  ['org in names', ['org', 'names'], []],
  ['not org in names', ['org', 'names'], ['d0', 'd1']],
]

const Input = Schema.Struct({ id, n: Schema.Int })
const All = Remote.define('all', {}, () =>
  Query.from(Doc).pipe(Query.orderBy(Order.asc(Doc.fields.id))),
)

const tables = {
  SQLite: sqliteTable('docs', { id: text('id').primaryKey(), n: integer('n').notNull() }),
  Postgres: pgTable('docs', { id: pgText('id').primaryKey(), n: pgInteger('n').notNull() }),
}
const ruled = (rule: Rule) => {
  const only = [G[rule]]
  const Ruled = Doc.pipe(
    Guards.attach(G, { row: { Read: only, Update: only, Delete: only, Create: only } }),
  )
  const Open = Doc.pipe(Guards.attach(G, { row: { Update: only, Delete: only, Create: only } }))
  return { Ruled, Open }
}
type Dialect = keyof typeof tables

const rows = [
  { id: 'd0', n: 0 },
  { id: 'd1', n: 1 },
]
let client: PGlite
beforeAll(async () => {
  client = await PGlite.create()
}, 60_000)
afterAll(() => client.close())

const SCHEMA = `drop table if exists docs; create table docs (id text primary key, n integer not null); insert into docs values ('d0', 0), ('d1', 1);
  drop table if exists notes; create table notes (id text primary key, doc text not null, said text not null); insert into notes values ('k0', 'd0', 'a'), ('k1', 'd1', 'a')`
const said = "update notes set said = said || '.'"
/** Changes what is said on every note of the database opened last. */
let say: () => unknown = () => undefined
const opened = async (dialect: Dialect): Promise<Layer.Layer<DrizzleDatabase>> => {
  if (dialect === 'Postgres') {
    await client.exec(SCHEMA)
    say = () => client.exec(said)
    return databaseLayer(drizzlePg({ client }))
  }
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(SCHEMA)
  say = () => sqlite.exec(said)
  return databaseLayer(drizzle({ client: sqlite }))
}

/** Notes of a doc: one shown by a rule over the doc its link reaches, one by the doc's own rule. */
const Linked = Entity.relate(
  {
    Doc,
    Path: Entity.define('Path', Schema.Struct({ id, said: Schema.String })),
    Heir: Entity.define('Heir', Schema.Struct({ id, said: Schema.String })),
  },
  { Path: { doc: Relation.one(Doc) }, Heir: { doc: Relation.one(Doc) } },
)
const N = Guards.declare(
  'Notes',
  Asker,
  guard => ({
    'level > 3': guard.row(Linked.Doc, p => Expr.gt(p.level, 3)),
    'its doc is numbered and level > 3': guard.row(Linked.Path, p =>
      Expr.and(Expr.gte(Expr.path(Linked.Path.relations.doc, n), 0), Expr.gt(p.level, 3)),
    ),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const NotePolicy = GuardPolicy.implement(N, {})
const Notes = {
  Doc: Linked.Doc.pipe(Guards.attach(N, { row: { Read: [N['level > 3']] } })),
  Path: Linked.Path.pipe(
    Guards.attach(N, { row: { Read: [N['its doc is numbered and level > 3']] } }),
  ),
  Heir: Linked.Heir.pipe(Guards.attach(N, { row: { Read: [Guards.inherit('doc')] } })),
}
const notes = {
  SQLite: sqliteTable('notes', {
    id: text('id').primaryKey(),
    doc: text('doc').notNull(),
    said: text('said').notNull(),
  }),
  Postgres: pgTable('notes', {
    id: pgText('id').primaryKey(),
    doc: pgText('doc').notNull(),
    said: pgText('said').notNull(),
  }),
}

/** What an answer that is refused, or a list without the rows, comes to: nothing shown. */
const nothing: ReadonlyArray<string> = []
const quiet = Logger.layer([])

describe.each(['SQLite', 'Postgres'] as const)('on %s', dialect => {
  it.each(rules)('a rule %s is one answer at every door', async (rule, reads, holding) => {
    const { Ruled, Open } = ruled(rule)
    const Db = bind(
      { Doc: Ruled },
      { Doc: { table: tables[dialect], visible: GuardDrizzle.visible(Policy, [Ruled]).Doc } },
    ).Doc
    const Writes = bind(
      { Doc: Open },
      { Doc: { table: tables[dialect], visible: GuardDrizzle.visible(Policy, [Open]).Doc } },
    ).Doc
    const memory = GuardServer.memory(Policy, [Ruled])
    const mutations = {
      update: Mutation.write('Update', Write.update(Entity.input(Open, Input), { id: 'id' })),
      drop: Mutation.write(
        'Drop',
        Write.delete(Entity.input(Open, Schema.Struct({ id })), { id: 'id' }),
      ),
      add: Mutation.write('Add', Write.insert(Entity.input(Open, Input), { id: 'id' })),
    }
    const guarded = GuardServer.writer(Open, Policy, writer(Writes))
    const writes = RemoteServer.make<Option.Option<Asker>, DrizzleDatabase>({
      entities: [],
      mutations: Object.values(mutations).map(each => RemoteServer.write(each, guarded)),
    })
    const reading = RemoteServer.make<Option.Option<Asker>, DrizzleDatabase>({
      entities: [source(Db)],
      mutations: [],
    })

    const answered: Record<string, unknown> = {}
    const meant: Record<string, unknown> = {}
    for (const [who, asker, faulty] of askers) {
      const principal = Option.some(asker)
      const readable = await Effect.runPromise(memory.readable(principal, () => Option.none()))
      const judged = rows.filter(row => readable('Doc', row)).map(each => each.id)
      // A field the rule does not read refuses nothing.
      expect(judged, who).toEqual(faulty.some(field => reads.includes(field)) ? [] : holding)

      const run = async <A, B, E>(
        effect: Effect.Effect<A, E, DrizzleDatabase>,
        shown: (answer: A) => B,
      ) =>
        Effect.runPromise(
          effect.pipe(
            Effect.match({ onSuccess: shown, onFailure: () => nothing }),
            Effect.provide(await opened(dialect)),
            Effect.provide(quiet),
          ),
        )
      const list = await run(
        query(All, { entity: Db }).run({ input: {}, window: { first: 9 }, principal }),
        page => page.edges.map(edge => edge.id),
      )
      const detail = await run(
        RemoteServer.handlers(reading, principal).FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests: rows.map(row => ({ entity: 'Doc', id: row.id, fields: ['n'] })),
        }),
        batch => batch.entities.map(each => each.id),
      )
      const written = async (mutation: string, input: Schema.Json): Promise<boolean> =>
        run(
          RemoteServer.handlers(writes, principal).FoldkitRemoteMutate({
            requestId: `${who} ${mutation}`,
            mutation,
            input,
          }),
          () => true,
        ).then(answer => answer === true)
      answered[who] = {
        list,
        detail,
        update: await written('Update', { id: 'd1', n: 1 }),
        drop: await written('Drop', { id: 'd1' }),
        add: await written('Add', { id: 'd2', n: 1 }),
      }
      const lets = judged.includes('d1')
      meant[who] = { list: judged, detail: judged, update: lets, drop: lets, add: lets }
    }
    expect(answered).toEqual(meant)
  })

  it.each(askers)(
    '%s is told alike by a link path, an inherited rule and a live read',
    async (_, asker, faulty) => {
      const principal = Option.some(asker)
      const refused = faulty.includes('level')
      const told = refused ? [] : ['k0', 'k1']
      const visible = GuardDrizzle.visible(NotePolicy, [Notes.Doc, Notes.Path, Notes.Heir])
      const Db = bind(Notes, {
        Doc: { table: tables[dialect], visible: visible.Doc },
        Path: {
          table: notes[dialect],
          relations: { doc: { field: notes[dialect].doc } },
          visible: visible.Path,
        },
        Heir: {
          table: notes[dialect],
          relations: { doc: { field: notes[dialect].doc } },
          visible: visible.Heir,
        },
      })
      const server = RemoteServer.make<Option.Option<Asker>, DrizzleDatabase>({
        entities: [source(Db.Path), source(Db.Heir)],
        mutations: [],
        live: [pollLive(source(Db.Path), { every: 1 }), pollLive(source(Db.Heir), { every: 1 })],
      })
      const handlers = RemoteServer.handlers(server, principal)
      const ids = ['k0', 'k1']
      const from = async (entity: 'Path' | 'Heir') => {
        const layer = await opened(dialect)
        const read = handlers
          .FoldkitRemoteRead({
            version: REMOTE_PROTOCOL_VERSION,
            requests: ids.map(id => ({ entity, id, fields: ['said'] })),
          })
          .pipe(Effect.map(batch => batch.entities.map(each => each.id)))
        const live = Effect.gen(function* () {
          const heard: Array<typeof LiveChange.Type> = []
          yield* handlers
            .FoldkitRemoteLive({
              version: REMOTE_PROTOCOL_VERSION,
              requirements: ids.map(id => ({ entity, id, fields: ['said'] })),
              after: 0,
            })
            .pipe(
              Stream.runForEach(event => Effect.sync(() => heard.push(event))),
              Effect.ignore,
              Effect.forkScoped,
            )
          // A row not there to the asker is told of as gone, which says no more than nothing.
          const shown = JSON.stringify
          const told = () =>
            ids.filter(id =>
              heard.some(event => event._tag === 'EntityPatched' && shown(event).includes(id)),
            )
          // Changed until it is heard. What is refused is given ten.
          for (let turn = 0; turn < (refused ? 10 : 400) && told().length < ids.length; turn++) {
            yield* Effect.promise(async () => say())
            yield* Effect.sleep('25 millis')
          }
          return told()
        }).pipe(Effect.scoped)
        const shown = <E>(asked: Effect.Effect<ReadonlyArray<string>, E, DrizzleDatabase>) =>
          Effect.runPromise(
            asked.pipe(
              Effect.match({ onSuccess: shown => shown, onFailure: () => nothing }),
              Effect.provide(layer),
              Effect.provide(quiet),
            ),
          )
        return [await shown(read), await shown(live)]
      }
      expect({ path: await from('Path'), heir: await from('Heir') }).toEqual({
        path: [told, told],
        heir: [told, told],
      })
    },
  )

  /** A query whose filter, or whose order, reads one input: run here and sent as JSON, given `fine` and then `given`. */
  const asksOf = async <A extends number | string>(
    schema: Schema.Codec<A>,
    where: (given: InputExpr<A>) => Predicate,
    fine: A,
    given: A,
    order: (given: InputExpr<A>) => OrderTerm = () => Order.asc(Doc.fields.id),
  ) => {
    const input = Expr.input('given', schema)
    const body = Query.from(Doc).pipe(Query.where(where(input)), Query.orderBy(order(input)))
    const Input = Schema.Struct({ given: schema })
    const asked = Remote.define('asked', Input.fields, () => body)
    const Db = bind({ Doc }, { Doc: { table: tables[dialect] } }).Doc
    const served = query(asked, { entity: Db })
    const layer = await opened(dialect)
    const wire = Schema.toCodecJson(Input)
    const handlers = RemoteServer.handlers(
      RemoteServer.make<Option.Option<Asker>, DrizzleDatabase>({
        entities: [source(Db)],
        mutations: [],
        queries: [served],
      }),
      Option.none(),
    )
    const ask = async (value: A) => {
      const [here, sent] = await Effect.runPromise(
        Effect.all([
          Effect.result(
            served.run({
              input: { given: value },
              window: { first: 9 },
              principal: Option.none(),
            }),
          ),
          Effect.result(
            handlers.FoldkitRemoteQuery({
              query: 'asked',
              input: JSON.parse(JSON.stringify(Schema.encodeSync(wire)({ given: value }))),
              window: { first: 9 },
            }),
          ),
        ]).pipe(Effect.provide(layer), Effect.provide(quiet)),
      )
      return { here: Result.isSuccess(here), sent: Result.isSuccess(sent) }
    }
    expect(evaluate(body, { given: fine }, rows)).toHaveLength(2)
    expect(await ask(fine)).toEqual({ here: true, sent: true })
    expect(() => evaluate(body, { given }, rows)).toThrow('input "given" holds a NUL character')
    expect(await ask(given)).toEqual({ here: false, sent: false })
  }
  it.each([Infinity, -Infinity, Number.NaN])(
    'a query given %s is refused as `evaluate` refuses it, sent as JSON too',
    async given => {
      await asksOf(Schema.Number, each => Expr.gt(each, 3), 5, given)
      await asksOf(Schema.Number, Expr.isNotNull, 5, given)
      await asksOf(
        Schema.Number,
        () => Expr.gte(n, 0),
        5,
        given,
        each => Order.asc(Expr.add(n, each)),
      )
    },
  )
  it('and one given text holding a NUL', () =>
    asksOf(Schema.String, Expr.isNotNull, 'x', `x${NUL}`))
})

it('the developer is told which field and why, and the caller is not', async () => {
  const { Ruled } = ruled('level > 3')
  const Db = bind(
    { Doc: Ruled },
    { Doc: { table: tables.SQLite, visible: GuardDrizzle.visible(Policy, [Ruled]).Doc } },
  ).Doc
  const reading = RemoteServer.make<Option.Option<Asker>, DrizzleDatabase>({
    entities: [source(Db)],
    mutations: [],
  })
  const logged: Array<string> = []
  const log = Logger.layer([
    Logger.make(({ message }) => {
      logged.push(String(message))
    }),
  ])
  const answer = await Effect.runPromise(
    RemoteServer.handlers(reading, Option.some({ ...plain, level: Infinity }))
      .FoldkitRemoteRead({
        version: REMOTE_PROTOCOL_VERSION,
        requests: [{ entity: 'Doc', id: 'd1', fields: ['n'] }],
      })
      .pipe(Effect.result, Effect.provide(await opened('SQLite')), Effect.provide(log)),
  )
  expect(logged.join('\n')).toContain(
    `[foldkit-guard] Docs: Doc's level > 3 is refused: input "principal.level" holds a NUL character, NaN or an infinity`,
  )
  expect(JSON.stringify(answer)).not.toContain('level')
})
