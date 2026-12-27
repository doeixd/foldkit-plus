/** Folders under a parent, with holds on them, and an update of one held to a rule before and after it. */
import { boolean, integer, pgTable, text } from 'drizzle-orm/pg-core'
import { Effect, Logger, Option, Result, Schema } from 'effect'
import { Entity, Expr, Query, Relation, type Predicate } from 'foldkit-entity'
import { RowRequirement } from 'foldkit-remote-server'
import { bind, databaseLayer, writer } from '../../src/index.js'
import { postgres } from '../../src/pg.js'

postgres()

const PlainFolder = Entity.define(
  'Folder',
  Schema.Struct({ id: Schema.String, m: Schema.NullOr(Schema.Int), said: Schema.String }),
)
const PlainHold = Entity.define('Hold', Schema.Struct({ id: Schema.String, open: Schema.Boolean }))
export const { Folder, Hold } = Entity.relate(
  { Folder: PlainFolder, Hold: PlainHold },
  {
    Folder: { parent: Relation.one(PlainFolder, { optional: true }) },
    Hold: { folder: Relation.one(PlainFolder) },
  },
)

export const parentM = Expr.path(Folder.relations.parent, Folder.fields.m)
export const grandM = Expr.path(Folder.relations.parent, parentM)
export const openHold = Expr.exists(Hold.relations.folder, Expr.eq(Hold.fields.open, true))
export const ruleOf = (...rules: ReadonlyArray<Predicate>) =>
  rules.reduce((query, rule) => query.pipe(Query.where(rule)), Query.from(Folder))

/** What a write is answered: that it landed, that no row was written, or the tag of its refusal. */
export type Answer = 'landed' | 'missed' | string

/** The two tables, named after `prefix` since test files share a database in CI, and an update of them. */
export const heldFolders = (prefix: string) => {
  const folders = pgTable(`${prefix}_folders`, {
    id: text('id').primaryKey(),
    m: integer('m'),
    said: text('said').notNull(),
    parent: text('parent'),
  })
  const holds = pgTable(`${prefix}_holds`, {
    id: text('id').primaryKey(),
    open: boolean('open').notNull(),
    folder: text('folder').notNull(),
  })
  const Db = bind(
    { Folder, Hold },
    {
      Folder: { table: folders, relations: { parent: { field: folders.parent } } },
      Hold: { table: holds, relations: { folder: { field: holds.folder } } },
    },
  )
  const writers = {
    'read committed': writer<undefined>(Db.Folder),
    serializable: writer<undefined>(Db.Folder, { isolation: 'serializable' }),
  }
  /** Sets `said`, and leads the folder to another parent, where `rule` holds before and after. */
  const update = (
    database: unknown,
    rule: Predicate,
    asked: {
      readonly id: string
      readonly parent?: string
      /** Whether the rule is asked only of what the update leaves. */
      readonly onlyAfter?: boolean
    },
    level: keyof typeof writers = 'read committed',
  ): Promise<Answer> => {
    const half = Option.some({
      holds: RowRequirement.Body({
        query: ruleOf(rule),
        input: {},
        context: { viewer: Option.none(), now: Option.none() },
      }),
      reason: Option.none<string>(),
    })
    return Effect.runPromise(
      writers[level]
        .update({
          entity: Folder,
          id: asked.id,
          values: { said: 'written' },
          increments: {},
          assignments: {},
          links:
            asked.parent === undefined
              ? {}
              : { parent: Option.some({ entity: 'Folder', id: asked.parent }) },
          expect: Option.none(),
          when: Option.none(),
          operation: Option.none(),
          request: '',
          principal: undefined,
          requires: { before: asked.onlyAfter === true ? Option.none() : half, after: half },
        })
        .pipe(
          Effect.result,
          Effect.map(
            Result.match({
              onSuccess: Option.match({ onNone: () => 'missed', onSome: () => 'landed' }),
              onFailure: error => error._tag,
            }),
          ),
          Effect.provide(databaseLayer(database)),
          Effect.provide(Logger.layer([])),
        ),
    )
  }
  return {
    update,
    drop: `drop table if exists ${prefix}_folders, ${prefix}_holds;`,
    create: `create table ${prefix}_folders (id text primary key, m integer, said text not null, parent text);
      create table ${prefix}_holds (id text primary key, open boolean not null, folder text not null);`,
    /** `kid` lies under `three`, which lies under `top`; `nine` is another folder, out of the rules. */
    fill: `delete from ${prefix}_holds; delete from ${prefix}_folders;
      insert into ${prefix}_folders values ('top', 3, '', null), ('three', 3, '', 'top'), ('nine', 9, '', 'top'), ('kid', 1, '', 'three');
      insert into ${prefix}_holds values ('h1', true, 'kid'), ('h2', false, 'kid'), ('h3', true, 'nine');`,
  }
}
