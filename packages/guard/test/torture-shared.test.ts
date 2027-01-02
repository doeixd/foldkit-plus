// @vitest-environment node
/**
 * Torture: a value with two names, under drawn rules, is written and read only
 * as the rules of both names let it be. Each round draws which names share a
 * column (two fields; a field and a relation, of text and of numbers; the id
 * and a relation), a rule for some of them, and rows; then who asks, what they
 * read, and what they write and by which name. `Model` reads the same rules
 * over one value a column, and the server and the guarded writer are held to it.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * rounds. Broken in turn: `pnpm mutate packages/guard/test/sharedColumn.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Cause, Effect, Exit, Option, Schema, type Layer } from 'effect'
import { Entity, Expr, Relation } from 'foldkit-entity'
import { REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'
import { pgliteOnDemand } from '../../../test-support/pglite.mjs'

const postgresOnDemand = pgliteOnDemand(PGlite)

postgres()

const asked = process.env['SQL_TORTURE_SEED']
const SEED =
  asked === undefined
    ? 20261227
    : asked === 'random'
      ? Math.floor(Math.random() * 2 ** 31)
      : Number(asked)
const TIMES = Number(process.env['SQL_TORTURE_TIMES'] ?? '1')

/** A value whose type is drawn, so known only at run time. */
type Any = ReturnType<typeof Reflect.get>

const drawer = (seed: number) => {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
  return { next, pick: <A>(from: ReadonlyArray<A>): A => from[Math.floor(next() * from.length)]! }
}
type Draw = ReturnType<typeof drawer>

// Each pair of names that a round may store in one column: the first is the column's own.
const pairs = [
  ['code', 'label'],
  ['placeId', 'place'],
  ['binId', 'bin'],
  ['id', 'home'],
] as const
type Name = (typeof pairs)[number][number]
const names = pairs.flat()
const links = { place: 'Place', bin: 'Bin', home: 'Place' } as const
type Link = keyof typeof links
const isLink = (name: Name): name is Link => Object.hasOwn(links, name)
const isNumber = (name: Name) => name === 'binId' || name === 'bin'

const Place = Entity.define('Place', Schema.Struct({ id: Schema.String }))
const Bin = Entity.define('Bin', Schema.Struct({ id: Schema.Int }))
const Thing = Entity.relate(
  {
    Place,
    Bin,
    Thing: Entity.define(
      'Thing',
      Schema.Struct({
        id: Schema.String,
        revision: Schema.Int,
        code: Schema.String,
        label: Schema.String,
        placeId: Schema.NullOr(Schema.String),
        binId: Schema.Int,
      }),
    ),
  },
  {
    Thing: {
      place: Relation.one(Place, { optional: true }),
      bin: Relation.one(Bin),
      home: Relation.one(Place),
    },
  },
).Thing

/** A rule: anybody, one person, or whoever, of a row whose value is this one, by one of its names. */
type Rule =
  | { readonly k: 'boss' }
  | { readonly k: 'is'; readonly name: Name; readonly value: string | number }
type Rules = ReadonlyArray<Rule>
interface Plan {
  /** Which pairs have one column. */
  readonly shared: ReadonlySet<Name>
  readonly row: { readonly Update?: Rules; readonly Create?: Rules }
  readonly of: Readonly<Partial<Record<Name, Readonly<Record<string, Rules>>>>>
}
/** A row by column: each name's, or the first of its pair's where they share one. */
type Row = Readonly<Partial<Record<Name, string | number | null>>>
type Write =
  | {
      readonly k: 'set'
      readonly id: string
      readonly name: Name
      readonly to: string | number | null
    }
  | { readonly k: 'add'; readonly id: string; readonly name: Name; readonly to: number }
  | { readonly k: 'insert'; readonly row: Row }

const valuesOf = (name: Name): ReadonlyArray<string | number> =>
  isNumber(name)
    ? [1, 2, 3]
    : name === 'id' || name === 'home'
      ? ['t0', 't1', 't2', 't9']
      : ['x', 'y']
const drawRules = ({ next, pick }: Draw): Rules =>
  Array.from({ length: pick([1, 2, 2]) }, (): Rule => {
    if (next() < 0.25) return { k: 'boss' }
    const name = pick(names)
    return { k: 'is', name, value: pick(valuesOf(name)) }
  })
const drawPlan = (draw: Draw): Plan => {
  const { next } = draw
  const some = (chance: number, key: string) => (next() < chance ? { [key]: drawRules(draw) } : {})
  return {
    shared: new Set(pairs.flatMap(pair => (next() < 0.75 ? pair : []))),
    row: { ...some(0.3, 'Update'), ...some(0.2, 'Create') },
    of: Object.fromEntries(
      names.map(name => [
        name,
        {
          ...some(name === 'id' ? 0 : 0.3, 'Read'),
          ...(isLink(name)
            ? { ...some(0.4, 'Link'), ...some(0.3, 'Unlink') }
            : { ...some(0.3, 'Update'), ...some(0.2, 'Create') }),
        },
      ]),
    ),
  }
}
const columnOf = (plan: Plan, name: Name): Name =>
  plan.shared.has(name) ? pairs.find(pair => pair.some(each => each === name))![0] : name
/** Every name of the value `name` is a name of. */
const namesOf = (plan: Plan, name: Name): ReadonlyArray<Name> =>
  names.filter(other => columnOf(plan, other) === columnOf(plan, name))
const drawRow = ({ next, pick }: Draw, plan: Plan, id: string): Row => ({
  ...Object.fromEntries(
    names.map(name => [
      columnOf(plan, name),
      name.startsWith('place') && next() < 0.3 ? null : pick(valuesOf(name)),
    ]),
  ),
  id,
})

/** What the rules say of one asker, over one value a column. */
const Model = (plan: Plan, boss: boolean) => {
  const at = (row: Row, name: Name) => row[columnOf(plan, name)] ?? null
  const holds = (rules: Rules | undefined, row: Row) =>
    rules === undefined ||
    rules.some(rule => (rule.k === 'boss' ? boss : at(row, rule.name) === rule.value))
  const ruled = (name: Name, does: string) => plan.of[name]?.[does]
  return {
    at,
    shows: (row: Row, name: Name) =>
      namesOf(plan, name).every(each => holds(ruled(each, 'Read'), row)),
    updates: (before: Row, name: Name, after: Row) => {
      // Of one value written, each rule is asked of the row before, and of the row after with it undone.
      const both = (rules: Rules | undefined) => holds(rules, before)
      return (
        holds(plan.row.Update, before) &&
        holds(plan.row.Update, after) &&
        namesOf(plan, name).every(each =>
          !isLink(each)
            ? both(ruled(each, 'Update'))
            : at(before, each) === at(after, each) ||
              ((at(before, each) === null || holds(ruled(each, 'Unlink'), before)) &&
                (at(after, each) === null || both(ruled(each, 'Link')))),
        )
      )
    },
    creates: (row: Row) =>
      holds(plan.row.Create, row) &&
      names.every(name =>
        isLink(name)
          ? at(row, name) === null || holds(ruled(name, 'Link'), row)
          : // A create without a rule of its own is held to the member's Update rule.
            holds(ruled(name, 'Create') ?? ruled(name, 'Update'), row),
      ),
  }
}

const User = Schema.Struct({ id: Schema.String })
const declare = (plan: Plan, tables: Any) => {
  const literals = new Map<string, Extract<Rule, { k: 'is' }>>()
  const keyOf = (rule: Rule) =>
    rule.k === 'boss' ? 'boss' : `is_${rule.name}_${rule.value}`.replaceAll(/\W/g, '_')
  const note = (rules: Rules) =>
    rules.forEach(rule => rule.k === 'is' && literals.set(keyOf(rule), rule))
  Object.values(plan.row).forEach(note)
  Object.values(plan.of).forEach(each => Object.values(each).forEach(note))
  const members = { ...Thing.fields, ...Thing.relations } as Any
  const G: Any = Guards.declare(
    'Drawn',
    User,
    guard => ({
      boss: guard.principal(),
      ...Object.fromEntries(
        [...literals].map(([key, { name, value }]) => [
          key,
          guard.row(
            Thing,
            () => Expr.eq(members[name], isLink(name) ? String(value) : value) as Any,
          ),
        ]),
      ),
    }),
    { key: user => user.id, unguarded: 'allow' },
  )
  const Policy: Any = GuardPolicy.implement(G, {
    boss: (user: Any) => Option.exists(user, ({ id }: Any) => id === 'boss'),
  } as Any)
  const of = (each: Readonly<Record<string, Rules>>) =>
    Object.fromEntries(
      Object.entries(each).map(([does, rules]) => [does, rules.map(rule => G[keyOf(rule)])]),
    )
  const ruled = (which: (name: Name) => boolean) =>
    Object.fromEntries(names.filter(which).map(name => [name, of(plan.of[name] ?? {})]))
  const Ruled: Any = Thing.pipe(
    Guards.attach(G, {
      row: { Read: [Guards.anyone], ...of(plan.row) },
      members: ruled(name => !isLink(name)),
      relations: ruled(isLink),
    } as Any) as Any,
  )
  const column = (name: Name) => tables.Thing[columnOf(plan, name)]
  const Db: Any = bind(
    { Place, Bin, Thing: Ruled } as Any,
    {
      Place: { table: tables.Place },
      Bin: { table: tables.Bin },
      Thing: {
        table: tables.Thing,
        visible: (GuardDrizzle.visible(Policy, [Ruled]) as Any).Thing,
        fields: { label: column('label') },
        relations: Object.fromEntries(
          names.filter(isLink).map(name => [name, { field: column(name) }]),
        ),
      },
    } as Any,
  )
  const read = source(Db.Thing, { filter: GuardServer.filter(Ruled, Policy) as Any })
  return {
    Ruled,
    served: RemoteServer.make({ entities: [read] }) as Any,
    writes: GuardServer.writer(Ruled, Policy, writer(Db.Thing) as Any, {
      revision: 'revision',
    }) as Any,
  }
}

const columns = [...names, 'revision'] as const
const lite = {
  Place: sqliteTable('Place', { id: text('id').primaryKey() }),
  Bin: sqliteTable('Bin', { id: integer('id').primaryKey() }),
  Thing: sqliteTable('Thing', {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    label: text('label').notNull(),
    placeId: text('placeId'),
    place: text('place'),
    binId: integer('binId').notNull(),
    bin: integer('bin').notNull(),
    home: text('home').notNull(),
    revision: integer('revision').notNull(),
  }),
}
const pg = {
  Place: pgTable('Place', { id: pgText('id').primaryKey() }),
  Bin: pgTable('Bin', { id: pgInteger('id').primaryKey() }),
  Thing: pgTable('Thing', {
    id: pgText('id').primaryKey(),
    code: pgText('code').notNull(),
    label: pgText('label').notNull(),
    placeId: pgText('placeId'),
    place: pgText('place'),
    binId: pgInteger('binId').notNull(),
    bin: pgInteger('bin').notNull(),
    home: pgText('home').notNull(),
    revision: pgInteger('revision').notNull(),
  }),
}
interface Store {
  readonly tables: typeof lite | typeof pg
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly exec: (statement: string) => Promise<unknown>
  readonly rows: () => Promise<ReadonlyArray<Any>>
  readonly close: () => unknown
}
const stores: ReadonlyArray<readonly [string, number, () => Promise<Store>]> = [
  [
    'SQLite',
    250,
    async () => {
      const client = new DatabaseSync(':memory:')
      return {
        tables: lite,
        layer: databaseLayer(drizzle({ client })),
        exec: async statement => client.exec(statement),
        rows: async () => client.prepare('select * from "Thing" order by "id"').all(),
        close: () => client.close(),
      }
    },
  ],
  [
    'Postgres',
    60,
    async () => {
      const client = await postgresOnDemand()
      return {
        tables: pg,
        layer: databaseLayer(drizzlePg({ client })),
        exec: statement => client.exec(statement),
        rows: async () =>
          (await client.query<Any>('select * from "Thing" order by "id" collate "C"')).rows,
        close: () => client.close(),
      }
    },
  ],
]
const quoted = (value: Any) =>
  value === null || value === undefined ? 'null' : typeof value === 'number' ? value : `'${value}'`

describe.each(stores)('%s', (_, rounds, open) => {
  let store: Store
  beforeAll(async () => {
    store = await open()
    await store.exec(`create table "Place" ("id" text primary key);
      create table "Bin" ("id" integer primary key);
      create table "Thing" ("id" text primary key, "code" text, "label" text, "placeId" text,
        "place" text, "binId" integer, "bin" integer, "home" text, "revision" integer not null);
      insert into "Place" values ('x'), ('y'), ('t0'), ('t1'), ('t2'), ('t9');
      insert into "Bin" values (1), (2), (3), (4)`)
  }, 60_000)
  afterAll(() => store.close())

  const settled = (effect: Any): Promise<Exit.Exit<Any, Any>> =>
    Effect.runPromise(
      Effect.exit(effect as Effect.Effect<Any, Any, DrizzleDatabase>).pipe(
        Effect.provide(store.layer),
      ),
    )

  it('lets a value be read and written as the rules of each of its names say', async () => {
    const wrong: Array<string> = []
    const counts: Record<string, number> = {}
    const tally = (what: string) => (counts[what] = (counts[what] ?? 0) + 1)
    for (let round = 0; round < rounds * TIMES; round++) {
      const draw = drawer(SEED + round * 7919)
      const { next, pick } = draw
      const plan = drawPlan(draw)
      const { Ruled, served, writes } = declare(plan, store.tables)
      const rows = ['t0', 't1', 't2'].map(id => drawRow(draw, plan, id))
      const fill = async () => {
        await store.exec('delete from "Thing"')
        for (const row of rows)
          await store.exec(
            `insert into "Thing" (${columns.map(name => `"${name}"`).join(', ')}) values (${columns.map(name => quoted(name === 'revision' ? 1 : row[name])).join(', ')})`,
          )
      }
      await fill()
      for (const who of ['ann', 'boss']) {
        const model = Model(plan, who === 'boss')
        const principal = Option.some({ id: who })
        const say = (what: string) =>
          wrong.push(
            `round ${round}, ${who}: ${what}\n  ${JSON.stringify({ ...plan, shared: [...plan.shared], rows })}`,
          )

        const fields = names.filter(() => next() < 0.5)
        const read = await settled(
          RemoteServer.handlers(served, principal).FoldkitRemoteRead({
            version: REMOTE_PROTOCOL_VERSION,
            requests: rows.map(({ id }) => ({
              entity: 'Thing',
              id: String(id),
              fields: ['revision', ...fields],
            })),
          }),
        )
        if (Exit.isFailure(read)) say(`a read failed: ${Cause.pretty(read.cause)}`)
        else
          for (const { id, values } of read.value.entities) {
            const row = rows.find(each => each.id === id)!
            for (const name of fields) {
              const shown = model.shows(row, name)
              tally(shown ? 'shown' : 'hidden')
              const held = model.at(row, name)
              const right = !shown
                ? undefined
                : isLink(name) && held !== null
                  ? `${links[name]}:${held}`
                  : held
              if (values[name] !== right)
                say(`${id}'s ${name} read as ${values[name]}, not ${right}`)
            }
          }

        for (let turn = 0; turn < 3; turn++) {
          const id = pick(['t0', 't1', 't2'])
          const name = pick(names.filter(each => each !== 'id' && columnOf(plan, each) !== 'id'))
          const write: Write =
            next() < 0.25
              ? { k: 'insert', row: drawRow(draw, plan, 't9') }
              : name === 'binId' && next() < 0.5
                ? { k: 'add', id, name, to: 1 }
                : {
                    k: 'set',
                    id,
                    name,
                    to: name.startsWith('place') && next() < 0.3 ? null : pick(valuesOf(name)),
                  }
          const context = {
            id: write.k === 'insert' ? 't9' : write.id,
            entity: Ruled,
            operation: Option.none(),
            request: 'torture',
            expect: Option.none(),
            when: Option.none(),
            principal,
            increments: write.k === 'add' ? { [write.name]: write.to } : {},
            assignments: {},
          }
          const given: ReadonlyArray<readonly [Name, Any]> =
            write.k === 'add'
              ? []
              : write.k === 'set'
                ? [[write.name, write.to]]
                : // Each value by one of its names, whichever is drawn.
                  [...new Set(names.map(each => columnOf(plan, each)))]
                    .filter(each => each !== 'id')
                    .map(each => {
                      const by = pick(namesOf(plan, each))
                      return [by, model.at(write.row, by)] as const
                    })
          const linkOf = (by: Link, to: Any) =>
            Option.map(Option.fromNullOr(to), value => ({ entity: links[by], id: String(value) }))
          const sent = {
            ...context,
            values: {
              ...Object.fromEntries(given.filter(([by]) => !isLink(by))),
              ...(write.k === 'insert' ? { revision: 1 } : {}),
            },
            links: Object.fromEntries(
              given.flatMap(([by, to]) => (isLink(by) ? [[by, linkOf(by, to)]] : [])),
            ),
          }
          const exit = await settled(
            write.k === 'insert' ? writes.insert(sent) : writes.update(sent),
          )
          const before = rows.find(row => row.id === id)!
          const column = write.k === 'insert' ? 'id' : columnOf(plan, write.name)
          const after: Row =
            write.k === 'insert'
              ? write.row
              : { ...before, [column]: write.k === 'add' ? Number(before[column]) + 1 : write.to }
          const lets =
            write.k === 'insert'
              ? model.creates(write.row)
              : model.updates(before, write.name, after)
          tally(`${write.k} ${lets ? 'let' : 'refused'}`)
          const told = Exit.isSuccess(exit)
            ? 'landed'
            : String((Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as Any)?._tag)
          if (told !== (lets ? 'landed' : 'Forbidden'))
            say(
              `${JSON.stringify(write)} ${told}, and the rules ${lets ? 'let' : 'refuse'} it: ${Exit.isFailure(exit) ? Cause.pretty(exit.cause).slice(0, 200) : ''}`,
            )
          const stored = (await store.rows()).find(row => row.id === context.id)
          const holds = lets ? after : write.k === 'insert' ? undefined : before
          if (
            holds === undefined
              ? stored !== undefined
              : names.some(
                  each =>
                    (stored?.[columnOf(plan, each)] ?? null) !==
                    (holds[columnOf(plan, each)] ?? null),
                )
          )
            say(`${JSON.stringify(write)} left ${JSON.stringify(stored)}`)
          await fill()
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([])
    // Each answer is met often enough to have been compared.
    for (const what of [
      'shown',
      'hidden',
      'set let',
      'set refused',
      'add let',
      'add refused',
      'insert let',
      'insert refused',
    ])
      expect(counts[what] ?? 0, what).toBeGreaterThan(5)
  }, 120_000)
})
