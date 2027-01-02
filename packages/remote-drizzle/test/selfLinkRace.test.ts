// @vitest-environment node
/**
 * A delete beside another transaction that leads a link to the row it deletes, on a real Postgres
 * at read committed where a foreign key holds the link: the row's own link (a row that points at
 * itself), and the link of its neighbour in the same table. Each comes first once, and the second
 * waits for it. A delete that waited is told what is so once it goes on.
 *
 * Who waits is asked of the server, not told by time. It needs a server of many connections, which
 * PGlite (one) cannot be, and runs when `FOLDKIT_LOCALE_PG` names one, as CI does.
 */
import { foreignKey, pgTable, text } from 'drizzle-orm/pg-core'
import { Effect, Logger, Option, Result, Schema } from 'effect'
import { Entity, Relation, type OnDelete } from 'foldkit-entity'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bind, databaseLayer, writer } from '../src/index.js'
import { postgres } from '../src/pg.js'
import { ownConnections } from './support/ownConnection.js'

postgres()

const pg = process.env.FOLDKIT_LOCALE_PG
const says = { cascade: 'cascade', restrict: 'restrict', setNull: 'set null' } as const
const { database, run, connected } = ownConnections(pg)
afterAll(() => database.$client.end())

const folders = (onDelete: OnDelete) => {
  const name = `self_race_${onDelete.toLowerCase()}`
  const Plain = Entity.define('Folder', Schema.Struct({ id: Schema.String }))
  const { Folder } = Entity.relate(
    { Folder: Plain },
    { Folder: { parent: Relation.one(Plain, { optional: true, onDelete }) } },
  )
  const table = pgTable(name, { id: text('id').primaryKey(), parent: text('parent') }, own => [
    foreignKey({ columns: [own.parent], foreignColumns: [own.id] }).onDelete(says[onDelete]),
  ])
  const Db = bind({ Folder }, { Folder: { table, relations: { parent: { field: table.parent } } } })
  const to = writer<undefined>(Db.Folder)
  const asked = {
    entity: Folder,
    expect: Option.none(),
    when: Option.none(),
    operation: Option.none(),
    request: '',
    principal: undefined,
  }
  const answered = <A extends { readonly _tag: string }, E extends { readonly _tag: string }, R>(
    over: unknown,
    written: Effect.Effect<A, E, R>,
  ) =>
    Effect.runPromise(
      written.pipe(
        Effect.result,
        Effect.map(result => (Result.isSuccess(result) ? result.success : result.failure)._tag),
        Effect.provide(databaseLayer(over)),
        Effect.provide(Logger.layer([])),
      ) as Effect.Effect<string>,
    )
  return {
    name,
    create: `drop table if exists ${name};
      create table ${name} (id text primary key, parent text references ${name} (id) on delete ${says[onDelete]});`,
    remove: (over: unknown) => answered(over, to.delete({ ...asked, id: 'x' })),
    lead: (over: unknown, id: string) =>
      answered(
        over,
        to.update({
          ...asked,
          id,
          values: {},
          increments: {},
          assignments: {},
          links: { parent: Option.some({ entity: 'Folder', id: 'x' }) },
        }),
      ),
  }
}

/** What a delete and a link sent beside it are told, and the rows they leave. */
interface Case {
  /** The row whose link is led to the row deleted: `x`, itself, or `kid`, its neighbour. */
  readonly of: 'x' | 'kid'
  readonly onDelete: OnDelete
  /** The link is led first: what the delete that waited says, and what is left. */
  readonly linked: readonly [said: string, left: ReadonlyArray<object>]
  /** The row is deleted first: what the link that waited says. */
  readonly deleted: string
}
const kid = { id: 'kid', parent: null }
const cases: ReadonlyArray<Case> = [
  { of: 'x', onDelete: 'restrict', linked: ['Deleted', [kid]], deleted: 'None' },
  { of: 'x', onDelete: 'cascade', linked: ['Deleted', [kid]], deleted: 'None' },
  { of: 'x', onDelete: 'setNull', linked: ['Deleted', [kid]], deleted: 'None' },
  {
    of: 'kid',
    onDelete: 'restrict',
    linked: [
      'Referenced',
      [
        { id: 'kid', parent: 'x' },
        { id: 'x', parent: null },
      ],
    ],
    deleted: 'RemoteInvalid',
  },
  { of: 'kid', onDelete: 'cascade', linked: ['Deleted', []], deleted: 'RemoteInvalid' },
  { of: 'kid', onDelete: 'setNull', linked: ['Deleted', [kid]], deleted: 'RemoteInvalid' },
]

describe.skipIf(pg === undefined).each(cases)(
  '$onDelete, the link of $of',
  ({ of, onDelete, linked, deleted }) => {
    const store = folders(onDelete)
    const rows = () => run(`select id, parent from ${store.name} order by id`)
    beforeAll(async () => {
      await run(store.create)
    }, 60_000)
    afterAll(async () => {
      await run(`drop table ${store.name}`)
    })
    beforeEach(async () => {
      await run(
        `delete from ${store.name}; insert into ${store.name} values ('x', null), ('kid', null)`,
      )
    })

    /** `first` in a transaction still open when `second` is sent, and committed once that waits. */
    const beside = (
      first: (over: unknown) => Promise<string>,
      second: (over: unknown) => Promise<string>,
    ) =>
      connected(own =>
        connected(async other => {
          let waited: Promise<string> = Promise.resolve('')
          const said = await own.database.transaction(async tx => {
            const answer = await first(tx)
            waited = second(other.database)
            return [answer, await other.settles(waited)]
          })
          return [...said, await waited]
        }),
      )

    it('the delete, sent once the link is led there, answers for the link', async () => {
      const [said, left] = linked
      expect(await beside(over => store.lead(over, of), store.remove)).toEqual([
        'Some',
        'waits',
        said,
      ])
      expect(await rows()).toEqual(left)
    })

    it('the link, sent once the row is deleted, leads nowhere', async () => {
      expect(await beside(store.remove, over => store.lead(over, of))).toEqual([
        'Deleted',
        'waits',
        deleted,
      ])
      expect(await rows()).toEqual([kid])
    })
  },
)
