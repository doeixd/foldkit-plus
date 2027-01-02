// @vitest-environment node
/**
 * A rule is judged over the row as stored, by every reader of it, whatever its
 * asker is shown: a doc's owner they may not see is still an owner. And what
 * they are told of it: a refused write says no more than that it was refused,
 * and `may` leaves out what would tell a hidden owner from none.
 * `pnpm mutate packages/guard/test/storedLink.mutations.ts`; drawn rules in
 * torture-rules.test.ts.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Cause, Effect, Exit, Option, Schema, type Layer } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation, Remote, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { RemoteServer, StoredRow, type EntitySource } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards, Interaction } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'
import { GuardSync } from '../src/sync.js'

const base = {
  /** Read by a boss alone. */
  User: Entity.define('User', Schema.Struct({ id: Schema.String })),
  /** Read by anyone. */
  Shelf: Entity.define('Shelf', Schema.Struct({ id: Schema.String })),
  Doc: Entity.define(
    'Doc',
    Schema.Struct({ id: Schema.String, title: Schema.String, note: Schema.String }),
  ),
  Memo: Entity.define('Memo', Schema.Struct({ id: Schema.String })),
}
const optional = { optional: true } as const
const E = Entity.relate(base, {
  Doc: {
    owner: Relation.one(base.User, optional),
    shelf: Relation.one(base.Shelf, optional),
  },
  Memo: { owner: Relation.one(base.User, optional) },
})
const G = Guards.declare(
  'Stored',
  Schema.Struct({ id: Schema.String }),
  guard => ({
    boss: guard.principal(),
    unowned: guard.row(E.Doc, () => Expr.isNull(E.Doc.relations.owner)),
    unshelved: guard.row(E.Doc, () => Expr.isNull(E.Doc.relations.shelf)),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  boss: user => Option.exists(user, ({ id }) => id === 'boss'),
})
const Archive = Interaction.make('Archive')
const User = E.User.pipe(Guards.attach(G, { row: { Read: [G.boss] } }))
const Doc = E.Doc.pipe(
  Guards.attach(G, {
    row: {
      Read: [Guards.anyone],
      Update: Guards.on([G.unowned], Guards.explain('Only a doc without an owner')),
      Delete: [G.unowned],
      [Archive.key]: [G.unshelved],
    },
    members: { note: { Read: [G.unowned] }, title: { Update: [G.unowned] } },
  }),
  Guards.may,
)
/** Anyone may change it, and a boss alone takes its owner off it. */
const Memo = E.Memo.pipe(
  Guards.attach(G, {
    relations: { owner: { Unlink: Guards.on([G.boss], Guards.explain('Ask a boss')) } },
  }),
)
const domain = Remote.define({ entities: [User, E.Shelf, Doc, Memo] })

const tables = {
  User: sqliteTable('users', { id: text('id').primaryKey() }),
  Shelf: sqliteTable('shelves', { id: text('id').primaryKey() }),
  Doc: sqliteTable('docs', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    note: text('note').notNull(),
    owner: text('owner'),
    shelf: text('shelf'),
  }),
  Memo: sqliteTable('memos', { id: text('id').primaryKey(), owner: text('owner') }),
}
const visible = GuardDrizzle.visible(Policy, [Doc, User, Memo])
const Db = bind(
  { User, Shelf: E.Shelf, Doc, Memo },
  {
    User: { table: tables.User, visible: visible.User },
    Shelf: { table: tables.Shelf },
    Doc: {
      table: tables.Doc,
      visible: visible.Doc,
      relations: { owner: { field: tables.Doc.owner }, shelf: { field: tables.Doc.shelf } },
      derived: { may: { supplied: true } },
    },
    Memo: {
      table: tables.Memo,
      visible: visible.Memo,
      relations: { owner: { field: tables.Memo.owner } },
    },
  },
)

type Who = Option.Option<{ readonly id: string }>
const eve: Who = Option.some({ id: 'eve' })
const boss: Who = Option.some({ id: 'boss' })
/** A doc somebody owns, one whose owner is gone, and one nobody owns. */
const docs = ['owned', 'orphan', 'free'] as const

const Rename = Mutation.write(
  'RenameDoc',
  Write.update(Entity.input(Doc, Schema.Struct({ id: Schema.String, title: Schema.String })), {
    id: 'id',
  }),
)
const Remove = Mutation.write(
  'RemoveDoc',
  Write.delete(Entity.input(Doc, Schema.Struct({ id: Schema.String })), { id: 'id' }),
)
const Touch = Mutation.make('TouchDoc', {
  Input: Schema.Struct({ id: Schema.String }),
  Output: {},
})
const Give = Mutation.write(
  'GiveMemo',
  Write.update(
    Entity.input(Memo, Schema.Struct({ id: Schema.String, owner: Schema.String }), {
      owner: Relation.input(Memo.relations.owner),
    }),
    { id: 'id' },
  ),
)

const rows = {
  User: [{ id: 'ann' }],
  Shelf: [{ id: 's1' }],
  Memo: [],
  Doc: [
    { id: 'owned', title: 'A', note: 'n', owner: 'User:ann', shelf: null },
    { id: 'orphan', title: 'B', note: 'n', owner: 'User:gone', shelf: null },
    // A store may leave out what is null, and a rule still finds it null.
    { id: 'free', title: 'C', note: 'n', owner: null },
  ],
}

/** One server over a new store: its handlers, and the rows it handed a handler of its own. */
const open = {
  sqlite: () => {
    const client = new DatabaseSync(':memory:')
    client.exec(`
      create table users (id text primary key); create table shelves (id text primary key);
      create table docs (id text primary key, title text not null, note text not null, owner text, shelf text);
      create table memos (id text primary key, owner text); insert into memos values ('owned', 'ann'), ('free', null);
      insert into users values ('ann'); insert into shelves values ('s1');
      insert into docs values ('owned', 'A', 'n', 'ann', null), ('orphan', 'B', 'n', 'gone', null), ('free', 'C', 'n', null, null)`)
    const handed: Array<unknown> = []
    const Docs = source(Db.Doc, { filter: GuardServer.filter(Doc, Policy) })
    const landing = GuardServer.writer(Doc, Policy, writer(Db.Doc))
    const server = RemoteServer.make<Who, DrizzleDatabase>({
      entities: [source(Db.User), source(Db.Shelf), source(Db.Memo), Docs],
      mutations: [
        RemoteServer.write(Rename, landing),
        RemoteServer.write(Remove, landing),
        RemoteServer.write(Give, GuardServer.writer(Memo, Policy, writer(Db.Memo))),
        GuardServer.mutation(
          Touch,
          {
            entity: Doc,
            policy: Policy,
            interaction: 'Update',
            id: input => input.id,
            source: Docs,
          },
          ({ row }) => Effect.sync(() => (handed.push(Option.getOrNull(row)), { output: {} })),
        ),
      ],
    })
    return { server, Docs, handed, layer: databaseLayer(drizzle({ client })) }
  },
  memory: () => {
    const handed: Array<unknown> = []
    const { server } = RemoteServer.memory<Who>({
      domain,
      rows,
      ...GuardServer.memory(Policy, [Doc, User, Memo]),
      principal: eve,
      mutations: () => [],
    })
    const Docs = server.entities.get('Doc') as EntitySource<Who, DrizzleDatabase>
    return {
      server: server as RemoteServerOf,
      Docs,
      handed,
      layer: databaseLayer(drizzle({ client: new DatabaseSync(':memory:') })),
    }
  },
}
type RemoteServerOf = ReturnType<typeof RemoteServer.make<Who, DrizzleDatabase>>

const run = <A, Err>(
  layer: Layer.Layer<DrizzleDatabase>,
  effect: Effect.Effect<A, Err, DrizzleDatabase>,
) => Effect.runPromise(Effect.exit(effect).pipe(Effect.provide(layer)))
const write = async (who: Who, mutation: string, input: object) => {
  const { server, handed, layer } = open.sqlite()
  const exit = await run(
    layer,
    RemoteServer.handlers(server, who).FoldkitRemoteMutate({ requestId: 'r', mutation, input }),
  )
  return {
    told: Exit.isSuccess(exit)
      ? 'done'
      : Option.getOrElse(Cause.findErrorOption(exit.cause), () => Cause.pretty(exit.cause)),
    handed,
  }
}
const read = async (at: keyof typeof open, who: Who, fields: ReadonlyArray<string>) => {
  const { server, layer } = open[at]()
  const exit = await run(
    layer,
    RemoteServer.handlers(server, who).FoldkitRemoteRead({
      version: REMOTE_PROTOCOL_VERSION,
      requests: docs.map(id => ({ entity: 'Doc', id, fields: [...fields] })),
    }),
  )
  if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
  return Object.fromEntries(exit.value.entities.map(({ id, values }) => [id, values]))
}

describe('a write ruled by a link its writer may not follow', () => {
  it.each([
    ['RenameDoc', { title: 'X' }],
    ['RemoveDoc', {}],
    ['TouchDoc', {}],
  ])('%s is taken of the doc nobody owns, and of no other', async (mutation, input) => {
    const told = await Promise.all(docs.map(id => write(eve, mutation, { id, ...input })))
    // Plain, though the rule has words: which rule it was would say there is an owner.
    const plain = RemoteServer.forbid()
    expect(told.map(each => each.told)).toEqual([plain, plain, 'done'])
  })

  it('is refused in the rule’s own words to who is shown the owner', async () => {
    expect((await write(boss, 'RenameDoc', { id: 'owned', title: 'X' })).told).toMatchObject({
      _tag: 'Forbidden',
      reason: 'Only a doc without an owner',
    })
  })

  it('taking the owner off is refused in its own words to who is shown there is one', async () => {
    const give = (who: Who, id: string) => write(who, 'GiveMemo', { id, owner: 'eve' })
    // A plain refusal does tell that there is an owner: the README says so.
    expect((await give(eve, 'owned')).told).toEqual(RemoteServer.forbid())
    expect((await give(eve, 'free')).told).toBe('done')
    expect((await give(boss, 'owned')).told).toBe('done')
  })

  it('hands a handler the row as its writer sees it', async () => {
    expect((await write(eve, 'TouchDoc', { id: 'free' })).handed).toEqual([
      { id: 'free', owner: null },
    ])
  })

  it('judges an edit of a synced cell the same, and says no more of it', async () => {
    const { Docs, layer } = open.sqlite()
    const admitted = (who: Who) => {
      const admit = GuardSync.admit(
        Policy,
        { entity: Doc, members: ['title'], readers: [] },
        {
          principal: who,
          source: Docs,
          changesOf: operation => [{ id: String(operation), member: 'title', value: 'X' }],
        },
      )
      return Promise.all(
        docs.map(async id => Exit.getSuccess(await run(layer, admit(id as never)))), // cast: `changesOf` reads the id alone
      )
    }
    const [no, yes] = [Option.some(false), Option.some(true)]
    expect(await admitted(eve)).toEqual([no, no, yes])
    const worded = Option.some({ allowed: false, reason: 'Only a doc without an owner' })
    expect(await admitted(boss)).toEqual([worded, worded, yes])
  })
})

describe.each(['sqlite', 'memory'] as const)('what a reader is told, from %s', at => {
  it('shows a member its rule allows of the row as stored', async () => {
    const shown = await read(at, eve, ['owner', 'note'])
    expect(shown).toEqual({
      owned: { owner: null },
      orphan: { owner: null },
      free: { owner: null, note: 'n' },
    })
  })

  it('leaves out of `may` what would tell a hidden owner from none', async () => {
    const shown = await read(at, eve, ['owner', 'may'])
    const { may } = shown['free'] as { readonly may: Readonly<Record<string, unknown>> }
    // A shelf is shown to anyone, so a doc without one is known to have none.
    expect(may).toMatchObject({ row: { Archive: true }, reasons: {}, members: {} })
    expect(shown['owned']).toEqual(shown['free'])
    expect(shown['orphan']).toEqual(shown['free'])
  })

  it('answers `may` where the owner is shown', async () => {
    const shown = await read(at, boss, ['may'])
    expect(
      docs.map(id => (shown[id] as { readonly may: { readonly row: object } }).may.row),
    ).toEqual([
      { Update: false, Delete: false, Archive: true },
      { Update: false, Delete: false, Archive: true },
      { Update: true, Delete: true, Archive: true },
    ])
  })

  it('answers no more than was asked', async () => {
    const { Docs, layer } = open[at]()
    const exit = await run(
      layer,
      Docs.read({ ids: ['owned'], fields: ['title'], judged: ['owner'], principal: eve }),
    )
    if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
    const [record] = exit.value
    expect(record!.values).not.toHaveProperty('owner')
    expect(record!.stored?.get('owner')).toBe('User:ann')
    expect(record!.stored?.unsure('owner')).toBe(true)
  })
})

describe('a source of one’s own that forgets to select what a rule reads', () => {
  const Docs: EntitySource<Who, DrizzleDatabase> = {
    ...source<Who, typeof Db.Doc>(Db.Doc, { filter: GuardServer.filter(Doc, Policy) }),
    // `owner` is asked for in `judged`, and is not in the row it read.
    read: ({ ids, judged }) =>
      Effect.succeed(
        ids.map(id => {
          const row = { id, title: 'A', note: 'n' }
          return { id, values: row, stored: StoredRow.read(row, judged ?? []) }
        }),
      ),
  }

  it('has the rule refuse, not find no owner', async () => {
    const { layer } = open.sqlite()
    const plan = await Effect.runPromise(GuardServer.filter(Doc, Policy)(eve, ['title', 'note']))
    const read = await run(layer, Docs.read({ ids: ['free'], ...plan, principal: eve }))
    const records = Option.getOrThrow(Exit.getSuccess(read))
    expect(records.map(plan.apply).map(({ values }) => values)).toEqual([
      { id: 'free', title: 'A' },
    ])
    const ran: Array<string> = []
    const touching = GuardServer.mutation(
      Touch,
      { entity: Doc, policy: Policy, interaction: 'Update', id: ({ id }) => id, source: Docs },
      ({ input }) => Effect.sync(() => (ran.push(input.id), { output: {} })),
    )
    const server = RemoteServer.make({ entities: [Docs], mutations: [touching] })
    const told = await run(
      layer,
      RemoteServer.handlers(server, eve).FoldkitRemoteMutate({
        requestId: 'r',
        mutation: 'TouchDoc',
        input: { id: 'free' },
      }),
    )
    expect(Exit.isFailure(told)).toBe(true)
    expect(ran).toEqual([])
  })
})

describe('a source that does not say what is stored', () => {
  const { judges: _judges, ...unsaid } = source<Who, typeof Db.Doc>(Db.Doc, {
    filter: GuardServer.filter(Doc, Policy),
  })

  it('is refused at startup', () => {
    const server = RemoteServer.make<Who, DrizzleDatabase>({
      entities: [source(Db.User), source(Db.Shelf), unsaid],
    })
    expect(() =>
      GuardServer.validate(Policy, { entities: [Doc, User, Memo], domain, server }),
    ).toThrow(/Doc's Source does not read a row as stored/)
  })

  it('carries no handler’s write', () => {
    expect(() =>
      GuardServer.mutation(
        Touch,
        {
          entity: Doc,
          policy: Policy,
          interaction: 'Update',
          id: input => input.id,
          source: unsaid,
        },
        () => Effect.succeed({ output: {} }),
      ),
    ).toThrow(/does not read Doc as stored/)
  })

  it('shows no member that has a rule', async () => {
    const plan = await Effect.runPromise(GuardServer.filter(Doc, Policy)(eve, ['title', 'note']))
    expect(plan.apply({ id: 'free', values: { title: 'C', note: 'n' } }).values).toEqual({
      title: 'C',
    })
  })
})
