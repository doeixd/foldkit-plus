// @vitest-environment node
/**
 * An invariant that reads another row, beside a writer who changes that row, on a real Postgres:
 * at read committed the row it read is locked until the write commits, and one it waited for is
 * judged as it then is; at serializable, of two writes that would break each other's rule one is
 * undone. Runs when `FOLDKIT_LOCALE_PG` names a server, as CI does (`heldRowsRace.test.ts` has the
 * same of a guard's rule).
 */
import { Entity, Expr } from 'foldkit-entity'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  providing,
  sendCard,
  tablesSql,
  world,
  type Answer,
  type CardWrite,
} from './support/boards.js'
import { ownConnections } from './support/ownConnection.js'

const pg = process.env.FOLDKIT_LOCALE_PG
const prefix = 'invariant_race_'
const sentences = tablesSql(prefix)

const boards = world(
  ({ Card, Board }) =>
    Card.pipe(
      Entity.invariant(
        'openBoard',
        () => Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open'),
        { message: 'That board takes no cards' },
      ),
    ),
  prefix,
)
/** Two rules, each broken by the write the other lets through. */
const families = world(
  ({ Card }) =>
    Card.pipe(
      Entity.invariant(
        'childrenDone',
        ({ after }) =>
          Expr.or(
            Expr.eq(after.done, false),
            Expr.not(Expr.exists(Card.relations.parent, Expr.eq(Card.fields.done, false))),
          ),
        { message: 'A card under it is open' },
      ),
      Entity.invariant(
        'parentOpen',
        ({ after }) =>
          Expr.or(
            Expr.isNull(after.parent),
            Expr.eq(after.done, true),
            Expr.eq(Expr.path(Card.relations.parent, Card.fields.done), false),
          ),
        { message: 'The card above it is done' },
      ),
    ),
  prefix,
)

describe.skipIf(pg === undefined)('an invariant over another row, beside another writer', () => {
  const { database, run, connected } = ownConnections(pg)
  beforeAll(async () => {
    await run(sentences.drop)
    await run(sentences.create)
  }, 60_000)
  afterAll(async () => {
    await run(sentences.drop)
    await database.$client.end()
  })
  beforeEach(() => run(sentences.fill))

  const writers = boards.pg()
  const send = (over: unknown, asked: CardWrite): Promise<Answer> =>
    sendCard(boards, writers.card, asked, providing(over))
  const shut = `update ${prefix}boards set status = 'shut' where id = 'open'`
  const writes: ReadonlyArray<readonly [string, CardWrite]> = [
    ['an update', { id: 'epic', values: { title: 'x' } }],
    [
      'an insert',
      {
        id: 'new',
        insert: true,
        values: { title: 'new', points: 1, done: false },
        links: { board: 'open' },
      },
    ],
  ]

  /** The board shut by another connection once `asked` is written and its transaction still open. */
  const beside = (asked: CardWrite, locks: boolean) =>
    connected(
      own =>
        connected(async other => {
          let sent: Promise<unknown> = Promise.resolve()
          const said = await own.database.transaction(async tx => {
            const answer = await send(tx, asked)
            sent = other.query(shut)
            return [answer, await other.settles(sent)]
          })
          await sent
          return said
        }),
      locks,
    )
  it.each(writes)('makes who would shut the board wait for %s', async (_, asked) => {
    expect(await beside(asked, true)).toEqual(['landed', 'waits'])
    await run(sentences.fill)
    expect(await beside(asked, false)).toEqual(['landed', 'over'])
  })

  /** `asked` sent while the board is shut and not yet committed by another, who commits once it waits. */
  const behind = (asked: CardWrite, locks: boolean) =>
    connected(neighbour =>
      connected(async own => {
        await neighbour.query('begin')
        await neighbour.query(shut)
        const answered = send(own.database, asked)
        const settled = await own.settles(answered)
        await neighbour.query('commit')
        return [settled, await answered] as const
      }, locks),
    )
  it.each(writes)('judges the board it waited for as it then is: %s', async (_, asked) => {
    expect(await behind(asked, true)).toEqual(['waits', ['RemoteInvalid', 'openBoard']])
    await run(sentences.fill)
    expect(await behind(asked, false)).toEqual(['over', 'landed'])
  })

  it('lets one of two writes land that would break each other’s rule, at serializable', async () => {
    const { card } = families.pg({ isolation: 'serializable' })
    const asked = (write: CardWrite) => sendCard(families, card, write, providing(database))
    for (let round = 0; round < 20; round++) {
      await run(sentences.fill)
      const answers = await Promise.all([
        asked({ id: 'late', values: { done: true } }),
        asked({
          id: 'under',
          insert: true,
          values: { title: 'under', points: 1, done: false },
          links: { board: 'open', parent: 'late' },
        }),
      ])
      expect(answers.filter(answer => answer === 'landed')).toHaveLength(1)
    }
  }, 60_000)
})
