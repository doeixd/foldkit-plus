/**
 * Rows joined on a Postgres text column declared with an enum
 * (`text({ enum: […] })`, `varchar({ enum: […] })`), whose key and foreign key
 * hold different collations. Drizzle gives such a column the kind `string
 * enum`, as it gives a `pgEnum`, though the database holds text: Postgres
 * finds no one collation to compare the two under unless the join names it.
 *
 * Broken in turn: `pnpm mutate packages/metakit/test/sql-text-enum-key.mutations.ts`.
 */
import { pgSchema, pgTable, text, varchar } from 'drizzle-orm/pg-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Expr, Path } from '@doeixd/metakit'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Relation from '@doeixd/metakit/relation'
import { drizzleQuery, open, type Database } from './support/sqlStress.js'

const Kinds = ['a', 'A', 'b'] as const
const Owner = Schema.Struct({ id: Schema.Literals(Kinds) })
const Line = Schema.Struct({ id: Schema.String, owner: Schema.Literals(Kinds) })
const Lines = Relation.make('Line.owner', Line)
const { row } = Path.forEnv({ row: Owner })

const owners = {
  text: pgTable('owners', { id: text('id', { enum: Kinds }) }),
  varchar: pgTable('owners', { id: varchar('id', { enum: Kinds }) }),
}
const lines = {
  text: pgTable('lines', { id: text('id'), owner: text('owner', { enum: Kinds }) }),
  varchar: pgTable('lines', { id: text('id'), owner: varchar('owner', { enum: Kinds }) }),
}

describe('a join on Postgres text columns declared with an enum', () => {
  let db: Database
  beforeAll(async () => {
    db = await open('postgres')
    await db.exec(`CREATE TABLE "owners" ("id" text COLLATE "unicode" NOT NULL);
      CREATE TABLE "lines" ("id" text NOT NULL, "owner" text COLLATE "und-x-icu" NOT NULL);
      INSERT INTO "owners" VALUES ('a'), ('A'), ('b');
      INSERT INTO "lines" VALUES ('1', 'a'), ('2', 'a'), ('3', 'A')`)
  }, 60_000)
  afterAll(() => db.close())

  it.each(['text', 'varchar'] as const)(
    'today, Postgres raises on a %s key: it finds no one collation for the two columns',
    async kind => {
      const options = {
        relations: [[Lines, { table: lines[kind], foreignKey: lines[kind].owner }]],
      } as const
      const kept = async (
        predicate: Expr.Expr<{ readonly row: typeof Owner.Type }, boolean | null>,
      ) => {
        const where = Result.getOrThrow(Drizzle.toWhere(predicate, owners[kind], options))
        const { text, params } = drizzleQuery('postgres', where)
        const read = await db.run(`SELECT "id" FROM "owners" WHERE ${text}`, params)
        return Result.map(read, rows => rows.map(each => String(each['id'])).sort())
      }
      const raised = Result.fail(expect.stringContaining('could not determine which collation'))
      expect(await kept(Eq.equals(Relation.count(row, Lines), 2))).toEqual(raised)
      expect(await kept(Relation.any(row, Lines, line => Eq.is(line.id, '3')))).toEqual(raised)
    },
  )
})

const Member = Schema.Struct({ id: Schema.String, name: Schema.String })
const Profile = Schema.Struct({ id: Schema.String, member: Schema.String, name: Schema.String })
const Profiles = Relation.make('Profile.member', Profile)
const member = Path.forEnv({ row: Member }).row

const members = pgSchema('a').table('users', { id: text('id'), name: text('name') })
const profiles = pgSchema('b').table('users', {
  id: text('id'),
  member: text('member'),
  name: text('full_name'),
})

/** `b.users` holds a column `name` too, which its Drizzle table does not declare. */
describe('a join of two tables of one name in two Postgres schemas', () => {
  let db: Database
  beforeAll(async () => {
    db = await open('postgres')
    await db.exec(`CREATE SCHEMA "a"; CREATE SCHEMA "b";
      CREATE TABLE "a"."users" ("id" text, "name" text);
      CREATE TABLE "b"."users" ("id" text, "member" text, "full_name" text, "name" text);
      INSERT INTO "a"."users" VALUES ('1', 'Ann'), ('2', 'Bo');
      INSERT INTO "b"."users" VALUES ('1', '2', 'Bo', 'Ann'), ('2', '1', 'Cy', 'Bo')`)
  }, 60_000)
  afterAll(() => db.close())

  const where = (predicate: Expr.Expr<{ readonly row: typeof Member.Type }, boolean | null>) =>
    Drizzle.toWhere(predicate, members, {
      relations: [[Profiles, { table: profiles, foreignKey: profiles.member }]],
    })

  it('reads a column both declare from its own table', async () => {
    const { text, params } = drizzleQuery(
      'postgres',
      Result.getOrThrow(
        where(Relation.any(member, Profiles, each => Eq.is(each.name, member.name))),
      ),
    )
    expect(await db.run(`SELECT "id" FROM "a"."users" WHERE ${text}`, params)).toEqual(
      Result.succeed([{ id: '2' }]),
    )
  })

  it('today, refuses a column only the related table declares: it looks in the other one', () => {
    const refused = where(Relation.any(member, Profiles, each => Eq.is(each.member, '2')))
    expect(Option.map(Result.getFailure(refused), error => error.message)).toEqual(
      Option.some(expect.stringContaining('table has no column "member"')),
    )
  })
})
