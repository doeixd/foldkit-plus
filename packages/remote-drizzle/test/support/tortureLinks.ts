/**
 * Random domains of four Entities linked by `cascade`, `restrict`, `setNull`
 * or nothing, the writes sent over them, and `Model`: the declarations read as
 * sentences over rows in memory, which decides what each write must do. Used by
 * `torture-links.test.ts` and `torture-races.test.ts`.
 */
import {
  foreignKey,
  integer as pgInteger,
  pgTable,
  text as pgText,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Logger, Schema, type Layer } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from '../../src/index.js'

/** A value whose type is drawn, so known only at run time. */
export type Any = ReturnType<typeof Reflect.get>

export const drawer = (seed: number) => {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
  return { next, pick: <A>(from: ReadonlyArray<A>): A => from[Math.floor(next() * from.length)]! }
}

export const names = ['Aa', 'Bb', 'Cc', 'Dd'] as const
export type Name = (typeof names)[number]
/** One Entity's ids are another's too, so a row taken for its id alone is the wrong one. */
export const ids = ['x0', 'x1', 'x2', 'x3', 'x4'] as const
const links = ['l0', 'l1'] as const
type Link = (typeof links)[number]
export type Policy = 'cascade' | 'restrict' | 'setNull' | 'none'

interface Edge {
  readonly from: Name
  readonly link: Link
  readonly to: Name
  readonly policy: Policy
  readonly optional: boolean
}
export interface Plan {
  readonly edges: ReadonlyArray<Edge>
  /** The Entities that hold "n is positive, or `l0` points somewhere". */
  readonly held: ReadonlyArray<Name>
}
export interface Row {
  readonly id: string
  readonly n: number
  readonly l0: string | null
  readonly l1: string | null
}
export type Rows = Readonly<Record<Name, ReadonlyArray<Row>>>

export const drawPlan = ({ pick, next }: ReturnType<typeof drawer>): Plan => {
  // A cascade may not reach an Entity something restricts or clears, so most domains keep them apart.
  const mix = pick<ReadonlyArray<Policy>>([
    ['cascade', 'cascade', 'none'],
    ['cascade', 'cascade', 'none'],
    ['restrict', 'setNull', 'setNull', 'none'],
    ['restrict', 'setNull', 'setNull', 'none'],
    ['cascade', 'cascade', 'restrict', 'setNull', 'none'],
  ])
  const edges = names.flatMap((from, at) =>
    links.flatMap((link): ReadonlyArray<Edge> => {
      if (next() < 0.3) return []
      const to = next() < 0.3 || at === 0 ? from : pick(names.slice(0, at))
      const policy = pick(mix)
      return [
        { from, link, to, policy, optional: policy === 'setNull' || to === from || next() < 0.6 },
      ]
    }),
  )
  return {
    edges,
    held: names.filter(
      name => edges.some(({ from, link }) => from === name && link === 'l0') && next() < 0.3,
    ),
  }
}

const whens = ['none', 'n', 'l0 is null', 'l0 is not null'] as const
export type When = (typeof whens)[number]
export type Sent =
  | { readonly does: 'insert'; readonly on: Name; readonly row: Row }
  | {
      readonly does: 'relink'
      readonly on: Name
      readonly id: string
      readonly link: Link
      readonly to: string | null
    }
  | { readonly does: 'number'; readonly on: Name; readonly id: string; readonly n: number }
  | {
      readonly does: 'delete'
      readonly on: Name
      readonly id: string
      readonly when: When
      readonly n: number
    }

export type Outcome =
  | {
      readonly tag: 'done'
      readonly rows: Rows
      readonly deleted: ReadonlyArray<string>
      readonly touched: ReadonlyArray<string>
    }
  | { readonly tag: 'refused'; readonly why: ReadonlyArray<string> }

/** What each declaration says of a write, over rows in memory. */
export const Model = ({ edges, held }: Plan) => {
  const holds = (name: Name, row: Row) => !held.includes(name) || row.n > 0 || row.l0 !== null
  const there = (rows: Rows, name: Name, id: string) => rows[name].some(row => row.id === id)
  const pointing = (rows: Rows, to: Name, id: string, policy: Policy) =>
    edges
      .filter(edge => edge.to === to && edge.policy === policy)
      .flatMap(edge =>
        rows[edge.from].filter(row => row[edge.link] === id).map(row => ({ edge, row })),
      )
  /** Whether each link of `row` that declares what a delete does points at a row; itself is there once written. */
  const gone = (rows: Rows, on: Name, row: Row, of: ReadonlyArray<Link>) =>
    edges.some(edge => {
      const to = row[edge.link]
      return (
        edge.from === on &&
        of.includes(edge.link) &&
        edge.policy !== 'none' &&
        to !== null &&
        !(edge.to === on && to === row.id) &&
        !there(rows, edge.to, to)
      )
    })
  const update = (rows: Rows, on: Name, id: string, change: Partial<Row>): Outcome => {
    const row = rows[on].find(each => each.id === id)
    if (row === undefined) return { tag: 'refused', why: ['absent'] }
    const after = { ...row, ...change }
    const why = [
      ...(holds(on, after) ? [] : ['invalid']),
      ...(gone(
        rows,
        on,
        after,
        links.filter(link => link in change),
      )
        ? ['invalid']
        : []),
    ]
    return why.length > 0
      ? { tag: 'refused', why }
      : {
          tag: 'done',
          rows: { ...rows, [on]: rows[on].map(each => (each === row ? after : each)) },
          deleted: [],
          touched: [`${on}:${id}`],
        }
  }
  return (rows: Rows, sent: Sent): Outcome => {
    switch (sent.does) {
      case 'insert': {
        const why = [
          ...(there(rows, sent.on, sent.row.id) ? ['taken'] : []),
          ...(holds(sent.on, sent.row) ? [] : ['invalid']),
          ...(gone(rows, sent.on, sent.row, links) ? ['invalid'] : []),
        ]
        return why.length > 0
          ? { tag: 'refused', why }
          : {
              tag: 'done',
              rows: { ...rows, [sent.on]: [...rows[sent.on], sent.row] },
              deleted: [],
              touched: [`${sent.on}:${sent.row.id}`],
            }
      }
      case 'relink':
        return update(rows, sent.on, sent.id, { [sent.link]: sent.to })
      case 'number':
        return update(rows, sent.on, sent.id, { n: sent.n })
      case 'delete': {
        const root = rows[sent.on].find(({ id }) => id === sent.id)
        // A row already gone is gone.
        if (root === undefined)
          return { tag: 'done', rows, deleted: [`${sent.on}:${sent.id}`], touched: [] }
        const met =
          sent.when === 'none' ||
          (sent.when === 'n'
            ? root.n === sent.n
            : (root.l0 === null) === (sent.when === 'l0 is null'))
        const removed = new Set([`${sent.on}:${sent.id}`])
        const reach = [{ name: sent.on, id: sent.id }]
        for (let at = reach.pop(); at !== undefined; at = reach.pop()) {
          for (const { edge, row } of pointing(rows, at.name, at.id, 'cascade')) {
            const key = `${edge.from}:${row.id}`
            if (removed.has(key)) continue
            removed.add(key)
            reach.push({ name: edge.from, id: row.id })
          }
        }
        // A cascade into an Entity something restricts or clears is refused where it is served, so
        // only the row named is pointed at so; what goes with it is not cleared first.
        const cleared = pointing(rows, sent.on, sent.id, 'setNull').filter(
          ({ edge, row }) => !removed.has(`${edge.from}:${row.id}`),
        )
        const keys = new Set(cleared.map(({ edge, row }) => `${edge.from}:${row.id}`))
        const after = (name: Name, row: Row): Row =>
          cleared.reduce(
            (each, { edge, row: from }) =>
              edge.from === name && from === row ? { ...each, [edge.link]: null } : each,
            row,
          )
        const why = [
          ...(met ? [] : ['unmet']),
          // The row named goes, and its own link with it.
          ...(pointing(rows, sent.on, sent.id, 'restrict').some(
            ({ edge, row }) => edge.from !== sent.on || row.id !== sent.id,
          )
            ? ['referenced']
            : []),
          ...(cleared.some(({ edge, row }) => !holds(edge.from, after(edge.from, row)))
            ? ['referenced']
            : []),
        ]
        if (why.length > 0) return { tag: 'refused', why }
        const left = (name: Name) =>
          rows[name].filter(({ id }) => !removed.has(`${name}:${id}`)).map(row => after(name, row))
        return {
          tag: 'done',
          rows: { Aa: left('Aa'), Bb: left('Bb'), Cc: left('Cc'), Dd: left('Dd') },
          deleted: [...removed].sort(),
          touched: [...removed, ...keys],
        }
      }
    }
  }
}

/** The domain a plan declares, with its writes by name; a delete refused where it is served has none. */
const domainOf = (plan: Plan) => {
  const base: Any = Object.fromEntries(
    names.map(name => [
      name,
      Entity.define(name, Schema.Struct({ id: Schema.String, n: Schema.Int }) as Any),
    ]),
  )
  const related: Any = Entity.relate(
    base,
    Object.fromEntries(
      names.flatMap(name => {
        const own = plan.edges.filter(({ from }) => from === name)
        return own.length === 0
          ? []
          : [
              [
                name,
                Object.fromEntries(
                  own.map(({ link, to, policy, optional }) => [
                    link,
                    Relation.one(base[to], {
                      ...(optional ? { optional: true } : {}),
                      ...(policy === 'none' ? {} : { onDelete: policy }),
                    } as Any),
                  ]),
                ),
              ] as const,
            ]
      }),
    ) as Any,
  )
  for (const name of plan.held) {
    related[name].pipe(
      Entity.invariant(
        `held${name}`,
        ({ after }: Any) => Expr.or(Expr.gt(after.n, 0), Expr.isNotNull(after.l0)),
        { message: 'n is positive, or l0 points somewhere' },
      ) as Any,
    )
  }
  const mutations = names.flatMap(name => {
    const entity = related[name]
    const own = plan.edges.filter(({ from }) => from === name)
    const linkInput = ({ link, optional }: Edge) =>
      [link, optional ? Schema.NullOr(Schema.String) : Schema.String] as const
    const id = Schema.String
    const n = Schema.Int
    const input = (fields: Any, of: ReadonlyArray<Edge>) =>
      Entity.input(
        entity,
        Schema.Struct(fields) as Any,
        Object.fromEntries(
          of.map(({ link }) => [link, Relation.input(entity.relations[link])]),
        ) as Any,
      )
    return [
      [
        `insert ${name}`,
        () =>
          Write.insert(
            input({ id, n, ...Object.fromEntries(own.map(linkInput)) }, own) as Any,
            { id: 'id' } as Any,
          ),
      ],
      [`number ${name}`, () => Write.update(input({ id, n }, []) as Any, { id: 'id' } as Any)],
      ...own.map(
        edge =>
          [
            `relink ${name} ${edge.link}`,
            () =>
              Write.update(
                input({ id, ...Object.fromEntries([linkInput(edge)]) }, [edge]) as Any,
                { id: 'id' } as Any,
              ),
          ] as const,
      ),
      ...whens
        .filter(when => !when.startsWith('l0') || own.some(({ link }) => link === 'l0'))
        .map(
          when =>
            [
              `delete ${name} ${when}`,
              () =>
                Write.delete(
                  Entity.input(entity, Schema.Struct({ id }) as Any) as Any,
                  {
                    id: 'id',
                    ...(when === 'none'
                      ? {}
                      : {
                          when: () =>
                            when === 'n'
                              ? Expr.eq(entity.fields.n, 1)
                              : when === 'l0 is null'
                                ? Expr.isNull(entity.relations.l0)
                                : Expr.isNotNull(entity.relations.l0),
                        }),
                  } as Any,
                ),
            ] as const,
        ),
    ].map(
      ([key, make]) =>
        [key, Mutation.write(String(key).replaceAll(' ', '_'), (make as Any)())] as const,
    )
  })
  return { related, mutations: new Map(mutations as Any) as ReadonlyMap<string, Any> }
}

type Keyed = Edge & { readonly policy: Exclude<Policy, 'none'> }
const keysOf = ({ edges }: Plan) => edges.filter((edge): edge is Keyed => edge.policy !== 'none')

/** What a foreign key on a link says of a delete, for each thing a relation may declare; a link that declares nothing has none. */
const onDelete = { cascade: 'cascade', restrict: 'restrict', setNull: 'set null' } as const

/**
 * Each Entity's table, a link that must point somewhere held in a column that
 * takes no null; `keyed`, with the foreign key of each link that declares what a delete does.
 */
const tablesOf = (plan: Plan, dialect: 'sqlite' | 'postgres', keyed: boolean): Any => {
  const needed = (from: Name, link: Link) =>
    plan.edges.some(edge => edge.from === from && edge.link === link && !edge.optional)
  const tables: Any = Object.fromEntries(
    names.map(name => {
      const lite = (link: Link) => (needed(name, link) ? text(link).notNull() : text(link))
      const pg = (link: Link) => (needed(name, link) ? pgText(link).notNull() : pgText(link))
      return [
        name,
        dialect === 'sqlite'
          ? sqliteTable(name, {
              id: text('id').primaryKey(),
              n: integer('n').notNull(),
              l0: lite('l0'),
              l1: lite('l1'),
            })
          : pgTable(
              name,
              {
                id: pgText('id').primaryKey(),
                n: pgInteger('n').notNull(),
                l0: pg('l0'),
                l1: pg('l1'),
              },
              table =>
                (keyed ? keysOf(plan) : [])
                  .filter(({ from }) => from === name)
                  .map(({ link, to, policy }) =>
                    foreignKey({
                      columns: [table[link]],
                      foreignColumns: [tables[to].id as AnyPgColumn],
                    }).onDelete(onDelete[policy]),
                  ),
            ),
      ]
    }),
  )
  return tables
}

export interface Store {
  readonly dialect: 'sqlite' | 'postgres'
  /** On Postgres, what holds a link: a database that runs serializable, or the foreign keys (README). */
  readonly holds?: 'serializable' | 'foreign keys'
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly exec: (statements: ReadonlyArray<string>) => Promise<void>
  readonly all: (statement: string) => Promise<ReadonlyArray<Any>>
  /** Makes a statement that touches the row fail, and gives back how to stop it. */
  readonly failing: (
    event: 'DELETE' | 'UPDATE',
    on: Name,
    id: string,
  ) => readonly [make: ReadonlyArray<string>, drop: ReadonlyArray<string>]
}
export const liteFailing: Store['failing'] = (event, on, id) => [
  [
    `CREATE TRIGGER fails BEFORE ${event} ON "${on}" WHEN OLD.id = '${id}' BEGIN SELECT RAISE(ABORT, 'the trigger'); END`,
  ],
  ['DROP TRIGGER fails'],
]

const quiet = Logger.layer([])
const text_ = (value: string | null) => (value === null ? 'NULL' : `'${value}'`)
export const flat = (rows: Rows) =>
  names.flatMap(name =>
    [...rows[name]]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map(({ id, n, l0, l1 }) => `${name}:${id} n=${n} l0=${l0} l1=${l1}`),
  )

const keyOf = (sent: Sent) =>
  sent.does === 'relink'
    ? `relink ${sent.on} ${sent.link}`
    : sent.does === 'delete'
      ? `delete ${sent.on} ${sent.when}`
      : `${sent.does} ${sent.on}`

/** A row whose links point at rows there are, where one is. */
export const drawRow = (
  plan: Plan,
  rows: Rows,
  on: Name,
  id: string,
  { pick, next }: ReturnType<typeof drawer>,
): Row => {
  const at = (link: Link): string | null => {
    const edge = plan.edges.find(each => each.from === on && each.link === link)
    if (edge === undefined || (edge.optional && next() < 0.15)) return null
    if (edge.to === on && next() < 0.1) return id
    const known = rows[edge.to].map(row => row.id)
    return known.length > 0 && next() < 0.93 ? pick(known) : edge.optional ? null : pick(ids)
  }
  return { id, n: pick([0, 1, 1, 2]), l0: at('l0'), l1: at('l1') }
}

export const drawSent = (
  plan: Plan,
  rows: Rows,
  { pick, next }: ReturnType<typeof drawer>,
): Sent => {
  const on = pick(names)
  const own = plan.edges.filter(({ from }) => from === on)
  const target = (edge: Edge): string | null => {
    if (edge.optional && next() < 0.25) return null
    const known = rows[edge.to].map(({ id }) => id)
    return next() < 0.8 && known.length > 0 ? pick(known) : pick(ids)
  }
  const id = rows[on].length > 0 && next() < 0.85 ? pick(rows[on]).id : pick(ids)
  const roll = next()
  if (roll < 0.35) {
    const free = ids.filter(each => rows[on].every(row => row.id !== each))
    return {
      does: 'insert',
      on,
      row: drawRow(plan, rows, on, free.length > 0 && next() < 0.9 ? pick(free) : pick(ids), {
        pick,
        next,
      }),
    }
  }
  if (roll < 0.55 && own.length > 0) {
    const edge = pick(own)
    return { does: 'relink', on, id, link: edge.link, to: target(edge) }
  }
  if (roll < 0.62) return { does: 'number', on, id, n: pick([0, 1, 2]) }
  return {
    does: 'delete',
    on,
    id,
    n: 1,
    when: pick(
      own.some(({ link }) => link === 'l0')
        ? (['none', 'none', ...whens] as const)
        : (['none', 'n'] as const),
    ),
  }
}

export interface Reply {
  readonly said: string
  readonly left: ReadonlyArray<string>
}

/** The plan's domain served over `store`, whose tables hold `rows`; `send` answers with what was said and left. */
export const serve = async (store: Store, plan: Plan, rows: Rows) => {
  const { related, mutations } = domainOf(plan)
  const keyed = store.holds === 'foreign keys'
  const tables = tablesOf(plan, store.dialect, keyed)
  const Db: Any = bind(
    related,
    Object.fromEntries(
      names.map(each => [
        each,
        {
          table: tables[each],
          relations: Object.fromEntries(
            plan.edges
              .filter(({ from }) => from === each)
              .map(({ link, optional }) => [
                link,
                { field: tables[each][link], ...(optional ? { optional: true } : {}) },
              ]),
          ),
        },
      ]),
    ) as Any,
  )
  const refused: Array<string> = []
  const served = new Map<string, Any>()
  for (const [key, mutation] of mutations) {
    try {
      const through = writer(
        Db[key.split(' ')[1]!],
        store.holds === 'serializable' ? { isolation: 'serializable' } : {},
      )
      served.set(key, RemoteServer.write(mutation, through as Any))
    } catch (error) {
      refused.push(String(error))
    }
  }
  const handlers = RemoteServer.handlers(
    RemoteServer.make<undefined, DrizzleDatabase>({
      entities: names.map(each => source(Db[each])) as Any,
      mutations: [...served.values()] as Any,
    }),
    undefined,
  )
  await store.exec([
    ...names.flatMap(each => [
      `DROP TABLE IF EXISTS "${each}"${store.dialect === 'postgres' ? ' CASCADE' : ''}`,
      `CREATE TABLE "${each}" (id text primary key, n integer not null, l0 text, l1 text)`,
      ...rows[each].map(
        ({ id, n, l0, l1 }) =>
          `INSERT INTO "${each}" VALUES ('${id}', ${n}, ${text_(l0)}, ${text_(l1)})`,
      ),
    ]),
    ...(keyed ? keysOf(plan) : []).map(
      ({ from, link, to, policy }) =>
        `ALTER TABLE "${from}" ADD FOREIGN KEY ("${link}") REFERENCES "${to}" (id) ON DELETE ${onDelete[policy]}`,
    ),
  ])
  let turn = 0
  return {
    refused,
    takes: (sent: Sent) => served.has(keyOf(sent)),
    rows: async (): Promise<ReadonlyArray<string>> => {
      const got: Any = {}
      for (const each of names) got[each] = await store.all(`SELECT id, n, l0, l1 FROM "${each}"`)
      return flat(got)
    },
    /** What the server says, over `layer` where another connection sends it. */
    say: async (sent: Sent, layer = store.layer): Promise<string> => {
      const own = plan.edges.filter(({ from }) => from === sent.on)
      const input =
        sent.does === 'insert'
          ? {
              id: sent.row.id,
              n: sent.row.n,
              ...Object.fromEntries(own.map(({ link }) => [link, sent.row[link]])),
            }
          : sent.does === 'relink'
            ? { id: sent.id, [sent.link]: sent.to }
            : sent.does === 'number'
              ? { id: sent.id, n: sent.n }
              : { id: sent.id }
      const answer: Any = await Effect.runPromise(
        handlers
          .FoldkitRemoteMutate({
            requestId: `r${turn++}`,
            mutation: keyOf(sent).replaceAll(' ', '_'),
            input,
          })
          .pipe(Effect.result, Effect.provide(layer), Effect.provide(quiet)) as Any,
      )
      return answer._tag === 'Success'
        ? `done ${(answer.success.deleted ?? []).map((ref: Any) => `${ref.entity}:${ref.id}`).sort()}`
        : `refused ${JSON.stringify(answer.failure)}`
    },
  }
}

export const isInternal = ({ said }: Reply) => said.includes('Internal error')
/** Whether `reply` is what the model says, over the rows it leaves. */
export const agrees = (want: Outcome, rows: Rows, reply: Reply) =>
  (want.tag === 'done'
    ? reply.said === `done ${want.deleted}`
    : reply.said.startsWith('refused') && !isInternal(reply)) &&
  JSON.stringify(reply.left) === JSON.stringify(flat(want.tag === 'done' ? want.rows : rows))

type D1 = Parameters<typeof drizzleD1>[0]
export const overD1 = (db: D1): Store => ({
  dialect: 'sqlite',
  layer: databaseLayer(drizzleD1(db)),
  exec: async statements => {
    await db.batch(statements.map(each => db.prepare(each)))
  },
  all: async statement => (await db.prepare(statement).all<Any>()).results,
  failing: liteFailing,
})
