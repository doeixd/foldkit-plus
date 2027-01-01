/**
 * Rows related to a row reached through a link: users whose `org` is no org, an
 * org that is gone, or one with some, none or refusing documents, and every
 * question a fold asks of the documents of a user's org. MetaKit's own
 * renderer writes no such term, so this one does, as a package with links of
 * its own does (`foldkit-remote-drizzle`): the related rows' subquery inside a
 * select of the row reached, which gives null where there is none.
 */
import { Option, Result, Schema } from 'effect'
import { expect } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path } from '@doeixd/metakit'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import type { Dialect } from '../../../metakit/test/support/sqlStress.js'

const Org = Schema.Struct({ id: Schema.String })
const Doc = Schema.Struct({
  id: Schema.String,
  org: Schema.String,
  m: Schema.NullOr(Schema.Number),
  n: Schema.Number,
  k: Schema.Int,
})
type DocRow = typeof Doc.Type
const User = Schema.Struct({ id: Schema.String, org: Schema.NullOr(Org) })
const DocsOfOrg = Relation.define({
  name: 'Doc.org',
  from: Doc,
  by: doc => doc.org,
  to: Org,
  key: org => org.id,
})
const { row } = Path.forSchema(Schema.Struct({ row: User }))

/** `m - n` of these leaves the finite numbers, so evaluation refuses it. */
const past = { m: 1.7e308, n: -1.7e308 }
const bodies: ReadonlyArray<readonly [string, ReadonlyArray<Pick<DocRow, 'm' | 'n'>>]> = [
  ['none', []],
  ['over', [{ m: 3, n: 1 }]],
  ['under', [{ m: 1, n: 3 }]],
  [
    'mixed',
    [
      { m: 3, n: 1 },
      { m: 1, n: 3 },
    ],
  ],
  ['absent', [{ m: null, n: 1 }]],
  ['refused', [past]],
  ['refusedOver', [past, { m: 3, n: 1 }]],
  ['refusedUnder', [past, { m: 1, n: 3 }]],
]
const docs: ReadonlyArray<DocRow> = bodies.flatMap(([org, held]) =>
  held.map((each, at) => ({ id: `${org}${at}`, org, k: at + 2, ...each })),
)
/** Each user with the org its column names: `gone` names one that is not there. */
const users: ReadonlyArray<{ readonly id: string; readonly link: string | null }> = [
  { id: 'unlinked', link: null },
  { id: 'gone', link: 'gone' },
  ...bodies.map(([org]) => ({ id: org, link: org })),
]
export const userIds = users.map(({ id }) => id)

/** What evaluation is told of each user: the org it reaches, with that org's documents. */
export const envs = users.map(({ id, link }) => ({
  row: {
    id,
    org: bodies.some(([org]) => org === link)
      ? Relation.withRows(
          { id: String(link) },
          DocsOfOrg,
          docs.filter(doc => doc.org === link),
        )
      : null,
  },
}))
export type ReachedEnv = (typeof envs)[number]

const text = (value: string | null): string => (value === null ? 'NULL' : `'${value}'`)
const float: Readonly<Record<Dialect, string>> = { postgres: 'DOUBLE PRECISION', sqlite: 'REAL' }
export const reachedTables = (dialect: Dialect): string => `
  DROP TABLE IF EXISTS "users"; DROP TABLE IF EXISTS "orgs"; DROP TABLE IF EXISTS "docs";
  CREATE TABLE "users" ("id" TEXT PRIMARY KEY, "org" TEXT);
  CREATE TABLE "orgs" ("id" TEXT PRIMARY KEY);
  CREATE TABLE "docs" ("id" TEXT PRIMARY KEY, "org" TEXT NOT NULL,
    "m" ${float[dialect]}, "n" ${float[dialect]} NOT NULL, "k" INTEGER NOT NULL);
  INSERT INTO "users" VALUES ${users.map(({ id, link }) => `(${text(id)}, ${text(link)})`).join(', ')};
  INSERT INTO "orgs" VALUES ${bodies.map(([org]) => `(${text(org)})`).join(', ')};
  INSERT INTO "docs" VALUES ${docs
    .map(({ id, org, m, n, k }) => `(${text(id)}, ${text(org)}, ${m ?? 'NULL'}, ${n}, ${k})`)
    .join(', ')};`

type Asked = Expr.Expr<ReachedEnv, unknown>
type Flag = Expr.Expr<ReachedEnv, boolean | null>
type Count = Expr.Expr<ReachedEnv, number | null>
type Each = Arr.Each<DocRow>

const tests: Readonly<Record<string, (doc: Each) => Flag>> = {
  safe: doc => Ord.gt(doc.m, 2),
  refusing: doc => Ord.gt(Num.sub(doc.m, doc.n), 0),
}
const { org } = row

const flags: Readonly<Record<string, Flag>> = Object.fromEntries(
  Object.entries(tests).flatMap(([name, test]) => [
    [`any ${name}`, Relation.any(org, DocsOfOrg, test)],
    [`every ${name}`, Relation.every(org, DocsOfOrg, test)],
  ]),
)
const counts: Readonly<Record<string, Count>> = {
  count: Relation.count(org, DocsOfOrg),
  sum: Relation.sum(org, DocsOfOrg, doc => doc.k),
  min: Relation.min(org, DocsOfOrg, doc => doc.m),
  max: Relation.max(org, DocsOfOrg, doc => doc.m),
  'min refusing': Relation.min(org, DocsOfOrg, doc => Num.sub(doc.m, doc.n)),
  'max refusing': Relation.max(org, DocsOfOrg, doc => Num.sub(doc.m, doc.n)),
  the: Relation.the(org, DocsOfOrg, doc => doc.k),
  countDistinct: Relation.countDistinct(org, DocsOfOrg, doc => doc.k),
  ...Object.fromEntries(
    Object.entries(tests).flatMap(([name, test]) => [
      [`count where ${name}`, Relation.count(org, DocsOfOrg, test)],
      [`sum where ${name}`, Relation.sum(org, DocsOfOrg, doc => doc.k, test)],
      [`the where ${name}`, Relation.the(org, DocsOfOrg, doc => doc.k, test)],
      [`countDistinct where ${name}`, Relation.countDistinct(org, DocsOfOrg, doc => doc.k, test)],
    ]),
  ),
}

const ofFlag = (name: string, flag: Flag): ReadonlyArray<readonly [string, Asked]> => [
  [name, flag],
  [`not ${name}`, Bool.not(flag)],
  [`not not ${name}`, Bool.not(Bool.not(flag))],
  [`${name} is none`, Opt.isNone(flag)],
  [`${name} and true`, Bool.and(flag, true)],
  [`${name} or false`, Bool.or(flag, false)],
  [`${name}, else true`, Opt.getOrElse(flag, true)],
  [`${name}, else false`, Opt.getOrElse(flag, false)],
  [`if ${name}`, Expr.when(flag, { then: 'then', else: 'otherwise' })],
  [`if not ${name}`, Expr.when(Bool.not(flag), { then: 'then', else: 'otherwise' })],
  [`${name} is false`, Eq.equals(flag, false)],
]
const ofCount = (name: string, count: Count): ReadonlyArray<readonly [string, Asked]> => [
  [name, count],
  [`${name} is none`, Opt.isNone(count)],
  [`${name}, else -1`, Opt.getOrElse(count, -1)],
  [`${name} + 1`, Num.add(count, 1)],
  ...ofFlag(`${name} = 0`, Eq.equals(count, 0)),
  ...ofFlag(`${name} > 0`, Ord.gt(count, 0)),
  ...ofFlag(`${name} < 3`, Ord.lt(count, 3)),
]

/** Every question asked, each under its name. */
export const reachedTerms: ReadonlyArray<readonly [string, Asked]> = [
  ...Object.entries(flags).flatMap(([name, flag]) => ofFlag(name, flag)),
  ...Object.entries(counts).flatMap(([name, count]) => ofCount(name, count)),
]

const literal = (value: unknown, dialect: Dialect): string =>
  typeof value === 'string'
    ? text(value)
    : typeof value === 'boolean' && dialect === 'sqlite'
      ? String(Number(value))
      : String(value)

/** `lowered` as text, the documents asked of read under the org the user's link reaches. */
const written = (lowered: Sql.Sql, dialect: Dialect): string =>
  Sql.pieces(lowered)
    .map(piece =>
      Sql.SqlPiece.$match(piece, {
        Text: each => each.text,
        Value: ({ value }) => literal(value, dialect),
        Column: ({ segments }) => `"users"."${segments.join('_')}"`,
        Each: ({ segments }) => `"docs"."${segments.join('_')}"`,
        Among: () => expect.unreachable(),
        Foreign: () => expect.unreachable(),
        Rows: ({ fold, of, where, value }) => {
          expect(of).toEqual(['org'])
          const part = Option.map((each: Sql.Sql) => written(each, dialect))
          const asked = Result.getOrThrow(
            Sql.relatedSubquery<string>(
              fold,
              {
                dialect,
                from: '"docs"',
                matches: '"docs"."org" = "orgs"."id"',
                where: part(where),
                value: part(value),
              },
              each => each,
              parts => parts.join(''),
            ),
          )
          return `(SELECT ${asked} FROM "orgs" WHERE "orgs"."id" = "users"."org")`
        },
      }),
    )
    .join('')

/** `term` as SQL, or why it is not lowered. */
export const reachedSql = (
  term: Asked,
  dialect: Dialect,
  observe: 'value' | 'truth',
): Result.Result<string, string> =>
  Result.mapBoth(Sql.lowerNode(Path.nodeOf(term), { dialect, rowPrefix: row, observe }), {
    onFailure: ({ message }) => message,
    onSuccess: lowered => written(lowered, dialect),
  })
