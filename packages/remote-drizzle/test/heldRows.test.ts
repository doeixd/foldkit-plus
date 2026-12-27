// @vitest-environment node
/**
 * Which rules locks on rows can hold until a write commits, and which rows an update locks for
 * its rule on Postgres at read committed. That another writer then waits is `heldRowsRace.test.ts`,
 * which needs a server of many connections.
 * `pnpm mutate packages/remote-drizzle/test/heldRows.mutations.ts`.
 */
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Option } from 'effect'
import { Expr, type Predicate } from 'foldkit-entity'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { restsOnMissing } from '../src/heldRows.js'
import { Folder, heldFolders, openHold, ruleOf } from './support/heldFolders.js'

const parentM = Expr.path(Folder.relations.parent, Folder.fields.m)
const grandM = Expr.path(Folder.relations.parent, parentM)

const noHold = 'it can hold because no Hold points at a row by "folder"'
const nullField = 'it can hold because a field of another row is null, as it is of no row'

describe('whether a rule can hold because a row is missing', () => {
  it.each<readonly [string, Predicate, string | undefined]>([
    ['its own fields', Expr.isNull(Folder.fields.m), undefined],
    ['a path', Expr.eq(parentM, 3), undefined],
    ['a path of two', Expr.gt(grandM, 3), undefined],
    ['not a path', Expr.not(Expr.eq(parentM, 3)), undefined],
    ['an exists', openHold, undefined],
    ['either', Expr.or(Expr.eq(parentM, 3), openHold), undefined],
    ['both', Expr.and(Expr.eq(parentM, 3), openHold), undefined],
    ['a path that gives a value', Expr.isNotNull(parentM), undefined],
    ['not an exists', Expr.not(openHold), noHold],
    [
      'not an exists, under one that holds',
      Expr.or(Expr.eq(parentM, 3), Expr.not(openHold)),
      noHold,
    ],
    ['not both', Expr.not(Expr.and(Expr.eq(parentM, 3), openHold)), noHold],
    [
      'an exists asked of its own null',
      Expr.or(Expr.isNull(Folder.fields.m), Expr.not(openHold)),
      noHold,
    ],
    ['a path that gives none', Expr.isNull(parentM), nullField],
    ['not one that gives a value', Expr.not(Expr.isNotNull(parentM)), nullField],
  ])('%s', (_, rule, why) => {
    expect(restsOnMissing(ruleOf(rule))).toEqual(Option.fromUndefinedOr(why))
  })

  it('asks every rule of the body', () => {
    expect(restsOnMissing(ruleOf(Expr.eq(parentM, 3), Expr.not(openHold)))).toEqual(
      Option.some(noHold),
    )
  })
})

describe('the rows an update locks for its rule', () => {
  const store = heldFolders('held')
  let client: PGlite
  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(store.create)
  }, 60_000)
  afterAll(() => client.close())
  beforeEach(() => client.exec(store.fill))

  /** The answer, and each row locked beside the one written, in the transaction still open. */
  const locking = async (
    rule: Predicate,
    asked: { readonly id: string; readonly parent?: string },
    level?: 'serializable',
  ) => {
    const database = drizzle({ client })
    return database.transaction(
      async tx => {
        const answer = await store.update(tx, rule, asked, level)
        // A lock writes itself into the row: `xmax` is zero in one nobody locked, changed or deleted.
        const { rows } = await tx.execute<{ id: string }>(
          `select id from held_folders where xmax <> 0 and said = '' union all select id from held_holds where xmax <> 0 order by id`,
        )
        return [answer, rows.map(({ id }) => id)]
      },
      level === undefined ? undefined : { isolationLevel: level },
    )
  }

  it.each<
    readonly [
      string,
      Predicate,
      { readonly id: string; readonly parent?: string },
      string,
      ReadonlyArray<string>,
    ]
  >([
    ['the row a path reaches', Expr.eq(parentM, 3), { id: 'kid' }, 'landed', ['three']],
    [
      'each row on the way of a path',
      Expr.eq(grandM, 3),
      { id: 'kid' },
      'landed',
      ['three', 'top'],
    ],
    ['only the rows an exists asks for', openHold, { id: 'kid' }, 'landed', ['h1']],
    [
      'what either branch reads, whichever holds',
      Expr.or(Expr.eq(parentM, 3), openHold),
      { id: 'kid' },
      'landed',
      ['h1', 'three'],
    ],
    [
      'the row it was judged by before, and the one after',
      Expr.gt(parentM, 2),
      { id: 'kid', parent: 'nine' },
      'landed',
      ['nine', 'three'],
    ],
    [
      'none, of a rule a new row can break',
      Expr.and(Expr.eq(parentM, 3), Expr.not(openHold)),
      { id: 'three' },
      'landed',
      [],
    ],
    ['only itself, of a row it refuses', Expr.eq(parentM, 3), { id: 'top' }, 'Forbidden', ['top']],
  ])('%s', async (_, rule, asked, answer, locked) => {
    const [said, rows] = await locking(rule, asked)
    expect(said).toBe(answer)
    expect(rows).toEqual(locked)
  })

  it('locks nothing where the writer runs serializable', async () => {
    expect(await locking(Expr.eq(parentM, 3), { id: 'kid' }, 'serializable')).toEqual([
      'landed',
      [],
    ])
  })
})
