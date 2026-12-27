// @vitest-environment node
/**
 * An invariant that reads another row, held at every write of its own: an insert, an update of a
 * field or a link, one that sets nothing, and a delete that clears a link of it. The same writes
 * over each driver and a memory store, which must answer alike and leave the same rows (#962).
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle as drizzleSync } from 'drizzle-orm/node-sqlite'
import { nodeSQLiteCodecs } from 'drizzle-orm/node-sqlite/codecs'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { drizzle as drizzleAsync } from 'drizzle-orm/sqlite-proxy'
import { Schema } from 'effect'
import { Entity, Expr } from 'foldkit-entity'
import { refParts } from 'foldkit-remote'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  deletePerson,
  providing,
  sendCard,
  tablesSql,
  world,
  type Answer,
  type Attach,
  type CardWrite,
  type World,
} from './support/boards.js'
import { liteD1 } from './support/liteD1.js'
import { pgliteOnDemand } from '../../../test-support/pglite.mjs'

const postgresOnDemand = pgliteOnDemand(PGlite)
const sentences = tablesSql()
/** A value of whatever a proxied driver is given or gives. */
type Any = ReturnType<typeof Reflect.get>
type Row = Readonly<Record<string, unknown>>
interface Sql {
  readonly writers: (made: World) => ReturnType<World['lite']>
  readonly database: unknown
  readonly exec: (statement: string) => Promise<unknown>
  readonly rows: (statement: string) => Promise<ReadonlyArray<Row>>
  readonly close: () => unknown
}
const overSqlite = (of: (client: DatabaseSync) => unknown) => async (): Promise<Sql> => {
  const client = new DatabaseSync(':memory:')
  return {
    writers: made => made.lite(),
    database: of(client),
    exec: async statement => client.exec(statement),
    rows: async statement => client.prepare(statement).all(),
    close: () => client.close(),
  }
}
const overPostgres = (options?: Parameters<World['pg']>[0]) => async (): Promise<Sql> => {
  const client = await postgresOnDemand()
  return {
    writers: made => made.pg(options),
    database: drizzlePg({ client }),
    exec: statement => client.exec(statement),
    rows: async statement => (await client.query<Row>(statement)).rows,
    close: () => client.close(),
  }
}
const stores: Readonly<Record<string, () => Promise<Sql>>> = {
  'a synchronous SQLite driver': overSqlite(client => drizzleSync({ client })),
  'an asynchronous SQLite driver': overSqlite(client => {
    const all = async (statement: string, params: Array<Any>, mode?: string): Promise<Any> => {
      const prepared = client.prepare(statement)
      prepared.setReturnArrays(mode === 'array')
      return prepared.all(...params)
    }
    const get = async (statement: string, params: Array<Any>, mode?: string): Promise<Any> =>
      (await all(statement, params, mode))[0]
    // A proxied driver reads no column's type unless told how: `done` is stored as 0 or 1.
    return drizzleAsync({ all, get, run: all }, { codecs: nodeSQLiteCodecs })
  }),
  D1: overSqlite(client => drizzleD1(liteD1(client))),
  'Postgres at read committed': overPostgres(),
  'Postgres at serializable': overPostgres({ isolation: 'serializable' }),
}

const openBoard: Attach = ({ Card, Board }) =>
  Card.pipe(
    Entity.invariant(
      'openBoard',
      () => Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open'),
      { message: 'That board takes no cards' },
    ),
  )
const activeTeam: Attach = ({ Card, Board, Team }) =>
  Card.pipe(
    Entity.invariant(
      'activeTeam',
      () =>
        Expr.eq(
          Expr.path(Card.relations.board, Expr.path(Board.relations.team, Team.fields.active)),
          true,
        ),
      { message: 'That team is not active' },
    ),
  )
/** A card is done only once no card under it is open. */
const childrenDone: Attach = ({ Card }) =>
  Card.pipe(
    Entity.invariant(
      'childrenDone',
      ({ after }) =>
        Expr.implies(
          Expr.eq(after.done, true),
          Expr.not(Expr.exists(Card.relations.parent, Expr.eq(Card.fields.done, false))),
        ),
      { message: 'A card under it is open' },
    ),
  )
const hasChild: Attach = ({ Card }) =>
  Card.pipe(
    Entity.invariant(
      'hasChild',
      ({ after }) =>
        Expr.or(
          Expr.eq(after.done, false),
          Expr.exists(Card.relations.parent, Expr.gte(Card.fields.points, 1)),
        ),
      { message: 'Nothing is under it' },
    ),
  )
/** Points move only while the card's board is open: what was, and another row. */
const fixedWhenShut: Attach = ({ Card, Board }) =>
  Card.pipe(
    Entity.invariant(
      'fixedWhenShut',
      ({ before, after }) =>
        Expr.or(
          Expr.eq(before.points, after.points),
          Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open'),
        ),
      { message: 'Its points are fixed' },
    ),
  )
/** The card's parent, by the row that points back to itself. */
const parentSmall: Attach = ({ Card }) =>
  Card.pipe(
    Entity.invariant(
      'parentSmall',
      ({ after }) =>
        Expr.or(
          Expr.isNull(after.parent),
          Expr.lte(Expr.path(Card.relations.parent, Card.fields.points), 5),
        ),
      { message: 'Its parent is too large' },
    ),
  )
/** Moving from one board to another, only to an open one. */
const movesToOpen: Attach = ({ Card, Board }) =>
  Card.pipe(
    Entity.invariant(
      'movesToOpen',
      ({ before, after }) =>
        Expr.or(
          Expr.eq(before.board, after.board),
          Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open'),
        ),
      { message: 'It moves only to an open board' },
    ),
  )
/** Points only grow on a shut board: a rule that a row which has not changed breaks. */
const growsWhenShut: Attach = ({ Card, Board }) =>
  Card.pipe(
    Entity.invariant(
      'growsWhenShut',
      ({ before, after }) =>
        Expr.or(
          Expr.gt(after.points, before.points),
          Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open'),
        ),
      { message: 'Its points only grow' },
    ),
  )
/** A card leaves the board `open` only for an open one: an equality of the link as it was. */
const leavesOpen: Attach = ({ Card, Board }) =>
  Card.pipe(
    Entity.invariant(
      'leavesOpen',
      ({ before }) =>
        Expr.and(
          Expr.eq(before.board, 'open'),
          Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open'),
        ),
      { message: 'It leaves only the open board, for an open one' },
    ),
  )
/** One on the row alone and one on another's, so that either may be the one that fails. */
const twoRules: Attach = of =>
  openBoard(of).pipe(
    Entity.invariant('somePoints', ({ after }) => Expr.gte(after.points, 1), {
      message: 'A card has points',
    }),
  )
/** A card on a shut board keeps its holder. */
const heldWhenShut: Attach = ({ Card, Board }) =>
  Card.pipe(
    Entity.invariant(
      'heldWhenShut',
      ({ after }) =>
        Expr.or(
          Expr.not(Expr.isNull(after.holder)),
          Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open'),
        ),
      { message: 'It needs a holder' },
    ),
  )
/** A holder is let go only on an open board: what was, at a delete that clears the link. */
const keepsHolder: Attach = ({ Card, Board }) =>
  Card.pipe(
    Entity.invariant(
      'keepsHolder',
      ({ before, after }) =>
        Expr.or(
          Expr.isNull(before.holder),
          Expr.or(
            Expr.not(Expr.isNull(after.holder)),
            Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open'),
          ),
        ),
      { message: 'Its holder stays' },
    ),
  )

const adding = (id: string, board: string, values: Row = {}): CardWrite => ({
  id,
  insert: true,
  values: { title: id, points: 1, done: false, ...values },
  links: { board },
})
const no = (rule: string): Answer => ['RemoteInvalid', rule]

const table: ReadonlyArray<readonly [string, Attach, CardWrite, Answer]> = [
  ['an insert on an open board', openBoard, adding('new', 'open'), 'landed'],
  ['an insert on a shut board', openBoard, adding('new', 'shut'), no('openBoard')],
  ['an insert on a board that is not there', openBoard, adding('new', 'none'), no('openBoard')],
  ['a field set on an open board', openBoard, { id: 'epic', values: { title: 'x' } }, 'landed'],
  ['a field set on a shut one', openBoard, { id: 'late', values: { title: 'x' } }, no('openBoard')],
  [
    'a field set on a board that is not there',
    openBoard,
    { id: 'lost', values: { title: 'x' } },
    no('openBoard'),
  ],
  [
    'a link led to a shut board',
    openBoard,
    { id: 'epic', links: { board: 'shut' } },
    no('openBoard'),
  ],
  ['a link led away from one', openBoard, { id: 'late', links: { board: 'open' } }, 'landed'],
  ['nothing set on an open board', openBoard, { id: 'epic' }, 'landed'],
  ['nothing set on a shut one', openBoard, { id: 'late' }, no('openBoard')],
  ['a row that is not there', openBoard, { id: 'none', values: { title: 'x' } }, 'missed'],
  ['two steps away, active', activeTeam, { id: 'epic', values: { title: 'x' } }, 'landed'],
  ['two steps away, not', activeTeam, { id: 'epic', links: { board: 'idle' } }, no('activeTeam')],
  ['an insert, two steps away', activeTeam, adding('new', 'idle'), no('activeTeam')],
  [
    'done with one open under it',
    childrenDone,
    { id: 'epic', values: { done: true } },
    no('childrenDone'),
  ],
  ['done with none under it', childrenDone, { id: 'leaf', values: { done: true } }, 'landed'],
  ['done, under itself', childrenDone, { id: 'own', values: { done: true } }, 'landed'],
  ['an insert done, none under it', childrenDone, adding('new', 'open', { done: true }), 'landed'],
  ['done with one under it', hasChild, { id: 'epic', values: { done: true } }, 'landed'],
  ['done with nothing under it', hasChild, { id: 'leaf', values: { done: true } }, no('hasChild')],
  [
    'an insert done with nothing under it',
    hasChild,
    adding('new', 'open', { done: true }),
    no('hasChild'),
  ],
  ['points moved on an open board', fixedWhenShut, { id: 'epic', values: { points: 3 } }, 'landed'],
  [
    'points moved on a shut one',
    fixedWhenShut,
    { id: 'late', values: { points: 3 } },
    no('fixedWhenShut'),
  ],
  ['points set to what they were', fixedWhenShut, { id: 'late', values: { points: 1 } }, 'landed'],
  [
    'points and board at once',
    fixedWhenShut,
    { id: 'late', values: { points: 3 }, links: { board: 'open' } },
    'landed',
  ],
  ['nothing set, by what was', fixedWhenShut, { id: 'late' }, 'landed'],
  ['an insert, which has no row before', fixedWhenShut, adding('new', 'shut'), 'landed'],
  ['an insert, by a rule no unchanged row holds', growsWhenShut, adding('new', 'shut'), 'landed'],
  ['points grown', growsWhenShut, { id: 'late', values: { points: 2 } }, 'landed'],
  ['nothing set, where it must grow', growsWhenShut, { id: 'late' }, no('growsWhenShut')],
  [
    'the link as it was, moved from it',
    leavesOpen,
    { id: 'epic', links: { board: 'idle' } },
    'landed',
  ],
  [
    'the link as it was not, moved to it',
    leavesOpen,
    { id: 'late', links: { board: 'open' } },
    no('leavesOpen'),
  ],
  ['its own parent grown', parentSmall, { id: 'own', values: { points: 9 } }, no('parentSmall')],
  ['its own parent, small', parentSmall, { id: 'own', values: { points: 4 } }, 'landed'],
  [
    'led to itself, grown',
    parentSmall,
    { id: 'epic', values: { points: 9 }, links: { parent: 'epic' } },
    no('parentSmall'),
  ],
  [
    'its parent cleared',
    parentSmall,
    { id: 'leaf', values: { points: 9 }, links: { parent: null } },
    'landed',
  ],
  [
    'an insert under itself, grown',
    parentSmall,
    { ...adding('new', 'open', { points: 9 }), links: { board: 'open', parent: 'new' } },
    no('parentSmall'),
  ],
  [
    'moved to a shut board, by the link before',
    movesToOpen,
    { id: 'epic', links: { board: 'shut' } },
    no('movesToOpen'),
  ],
  ['moved to an open one', movesToOpen, { id: 'late', links: { board: 'idle' } }, 'landed'],
  ['led to the board it is on', movesToOpen, { id: 'late', links: { board: 'shut' } }, 'landed'],
  [
    'two rules, the row’s own fails',
    twoRules,
    { id: 'epic', values: { points: 0 } },
    no('somePoints'),
  ],
  [
    'two rules, the other row’s fails',
    twoRules,
    { id: 'late', values: { points: 2 } },
    no('openBoard'),
  ],
  ['two rules, both held', twoRules, { id: 'epic', values: { points: 2 } }, 'landed'],
]
const cleared: ReadonlyArray<readonly [string, Attach, string, Answer]> = [
  ['a holder deleted, on an open board', heldWhenShut, 'ada', 'Deleted'],
  ['a holder deleted, on a shut one', heldWhenShut, 'bob', 'Referenced'],
  ['the same by what was, on an open board', keepsHolder, 'ada', 'Deleted'],
  ['the same by what was, on a shut one', keepsHolder, 'bob', 'Referenced'],
]

const cardsOf = `select id, title, points, done, board, parent, holder from cards order by id`
const shown = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> =>
  rows.map(row => ({ ...row, done: Boolean(row['done']) }))

describe.each(Object.keys(stores))('an invariant that reads another row, on %s', name => {
  let store: Sql
  beforeAll(async () => {
    store = await stores[name]!()
    await store.exec(sentences.create)
  }, 60_000)
  afterAll(() => store.close())
  const over = async (attach: Attach) => {
    await store.exec(sentences.fill)
    const made = world(attach)
    return { made, to: store.writers(made) }
  }
  const cards = async () => shown(await store.rows(cardsOf))
  const records = async () => (await store.rows('select operation from ledger')).length

  it.each(table)('%s', async (_, attach, asked, answer) => {
    const { made, to } = await over(attach)
    const before = await cards()
    expect(await sendCard(made, to.card, asked, providing(store.database))).toEqual(answer)
    const after = await cards()
    if (answer !== 'landed') expect(after).toEqual(before)

    // The same with a ledger: a refused write leaves no record, so its retry is refused again.
    await store.exec(sentences.fill)
    const operation = { ...asked, operation: 'op' }
    expect(await sendCard(made, to.ledgered, operation, providing(store.database))).toEqual(answer)
    expect(await cards()).toEqual(after)
    // A write that sets nothing is judged each time it is asked, so it needs no record.
    const writes = asked.values !== undefined || asked.links !== undefined
    expect(await records()).toBe(answer === 'landed' && writes ? 1 : 0)
    if (answer !== 'missed')
      expect(await sendCard(made, to.ledgered, operation, providing(store.database))).toEqual(
        answer,
      )

    // A memory store answers alike, and is left holding the same rows.
    const memory = made.memory()
    expect(await sendCard(made, memory.card, asked, effect => effect)).toEqual(answer)
    const kept = memory.store.rows('Card').map(row => ({
      ...row,
      ...Object.fromEntries(
        ['board', 'parent', 'holder'].map(key => [
          key,
          typeof row[key] === 'string' ? refParts(row[key]).id : null,
        ]),
      ),
    }))
    expect([...shown(kept)].sort((a, b) => (String(a['id']) < String(b['id']) ? -1 : 1))).toEqual(
      after,
    )
  })

  it.each(cleared)('%s', async (_, attach, person, answer) => {
    const { to } = await over(attach)
    const before = await cards()
    expect(await deletePerson(to.person, person, providing(store.database))).toBe(answer)
    if (answer === 'Referenced') expect(await cards()).toEqual(before)
    else
      expect((await cards()).some(card => 'holder' in card && card['holder'] === person)).toBe(
        false,
      )
    expect((await store.rows(`select id from people where id = '${person}'`)).length).toBe(
      answer === 'Referenced' ? 1 : 0,
    )
  })

  it('answers a retry of a write that landed, whose change no longer holds', async () => {
    const { made, to } = await over(growsWhenShut)
    const asked: CardWrite = { id: 'late', values: { points: 2 } }
    const memory = made.memory().card
    for (const time of ['first', 'again']) {
      expect([time, await sendCard(made, to.card, asked, providing(store.database))]).toEqual([
        time,
        'landed',
      ])
      expect([time, await sendCard(made, memory, asked, effect => effect)]).toEqual([
        time,
        'landed',
      ])
    }
  })

  it('judges the row before as it is when it is written', async () => {
    const { made, to } = await over(fixedWhenShut)
    let moved = false
    // Another writer moves the points between the read of the row before and the update.
    const database = new Proxy(store.database as Any, {
      get: (target, key) => {
        const member = Reflect.get(target, key, target)
        if (typeof member !== 'function') return member
        if (key !== 'run' && key !== 'transaction' && key !== 'batch') return member.bind(target)
        return (...given: ReadonlyArray<unknown>) => {
          if (moved) return member.apply(target, given)
          moved = true
          const done = store.exec(`update cards set points = 2 where id = 'late'`)
          return key === 'run'
            ? member.apply(target, given)
            : done.then(() => member.apply(target, given))
        }
      },
    })
    expect(
      await sendCard(made, to.card, { id: 'late', values: { points: 1 } }, providing(database)),
    ).toEqual(no('fixedWhenShut'))
    expect(moved).toBe(true)
    expect(await store.rows(`select points from cards where id = 'late'`)).toEqual([{ points: 2 }])
  })
})

describe('what an invariant that reads another row says of itself', () => {
  it('names what it reads elsewhere, and what may stop it holding', () => {
    const { Card, pg } = world(openBoard)
    const [held] = Entity.invariants(Card)
    expect(held!.elsewhere.map(({ entity, key }) => `${entity}.${key}`)).toEqual(['Board.status'])
    expect(held!.after).toEqual(['board'])
    const { card } = pg()
    const lapses = (['insert', 'update', 'delete'] as const).map(
      write => (card.mayLapse?.(held!.body, write) ?? []).length > 0,
    )
    // A delete locks no row the rule of a row it unlinks reads.
    expect(lapses).toEqual([false, false, true])
  })

  it('refuses at its writer a rule the database cannot run', () => {
    const shout = Expr.operator('acme.shout', {
      input: [Schema.NullOr(Schema.String)],
      output: Schema.String,
    })
    const { lite } = world(({ Card, Board }) =>
      Card.pipe(
        Entity.invariant(
          'shouted',
          () => Expr.eq(shout(Expr.path(Card.relations.board, Board.fields.status)), 'OPEN'),
          { message: 'Say it louder' },
        ),
      ),
    )
    expect(() => lite()).toThrow(/acme\.shout/)
  })
})
