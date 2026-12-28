// @vitest-environment node
/**
 * Torture: a drawn guard set, asked of a drawn database, shows each asker the
 * rows its rules say and no other. Each round draws rules over four Entities
 * that point at each other (one of them at itself): row guards over the row,
 * the principal, the viewer, paths and exists; principal guards; `all`,
 * `always`, inherited Reads and Entities left without a rule. `Model` below
 * reads the same rules over the rows as plain data, and says what must come of
 * them; the readers held to it are
 *
 * - `GuardDrizzle.visible`, in a list of each Entity and in queries that reach
 *   a guarded row through another (SQLite, and Postgres as PGlite);
 * - `GuardServer.memory`, where it takes the rules;
 * - `GuardServer.writer`, whose updates and deletes land where the rules let
 *   them and nowhere else, and `GuardServer.mutation`, whose handler runs there;
 * - `GuardServer.filter`: a member with a rule of its own, and `may`.
 *
 * A rule is judged over the row as stored, whatever its asker is shown of it: a
 * link to a row hidden from them, or to one that is gone, is still a link. An
 * update's rule holds over the rows as they were and over the rows as it leaves
 * them, also where the rule comes back to the row written: through its link to
 * itself, a circle of parents, or a list of the rows that point at it.
 *
 * Every table has the same column names, so a name left unqualified inside a
 * subquery reads the wrong row and shows.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * rounds. Broken in turn:
 * `pnpm mutate packages/guard/test/torture-rules.mutations.ts`.
 */
import { appendFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle as drizzleServer } from 'drizzle-orm/node-postgres'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { bigint as pgBigint, pgSchema, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Cause, Effect, Exit, Logger, Option, Result, Schema, type Layer } from 'effect'
import { Entity, Expr, Order, Relation, type AnyEntity } from 'foldkit-entity'
import { Mutation, Query, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import {
  bind,
  databaseLayer,
  query,
  source,
  writer,
  type AnyEntityBinding,
  type DrizzleDatabase,
} from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import { liteD1 } from '../../remote-drizzle/test/support/liteD1.js'
import { pgliteOnDemand } from '../../../test-support/pglite.mjs'

const postgresOnDemand = pgliteOnDemand(PGlite)

postgres()

const asked = process.env['SQL_TORTURE_SEED']
const SEED =
  asked === undefined
    ? 20261226
    : asked === 'random'
      ? Math.floor(Math.random() * 2 ** 31)
      : Number(asked)
const ROUNDS = Math.round(120 * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))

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

// The domain: each Entity's links, the first stored in column `a`, then `b`, `c`.
const names = ['Org', 'User', 'Doc', 'Note'] as const
type Name = (typeof names)[number]
const linksOf: Readonly<Record<Name, ReadonlyArray<readonly [string, Name]>>> = {
  Org: [],
  User: [['org', 'Org']],
  Doc: [
    ['org', 'Org'],
    ['owner', 'User'],
    ['parent', 'Doc'],
  ],
  Note: [
    ['doc', 'Doc'],
    ['author', 'User'],
  ],
}
const Fields = {
  id: Schema.String,
  n: Schema.Int,
  m: Schema.NullOr(Schema.Int),
  t: Schema.NullOr(Schema.String),
}
/** The Entities with no link yet: `relate` adds to those it is given, so each domain has its own. */
const unlinked = () => ({
  Org: Entity.define('Org', Schema.Struct(Fields)),
  User: Entity.define('User', Schema.Struct(Fields)),
  Doc: Entity.define('Doc', Schema.Struct(Fields)),
  Note: Entity.define('Note', Schema.Struct(Fields)),
})
const base = unlinked()
const optional = { optional: true } as const
const Domain = Entity.relate(base, {
  User: { org: Relation.one(base.Org, optional) },
  Doc: {
    org: Relation.one(base.Org, optional),
    owner: Relation.one(base.User, optional),
    parent: Relation.one(base.Doc, optional),
  },
  Note: { doc: Relation.one(base.Doc, optional), author: Relation.one(base.User, optional) },
})
type Domain = typeof Domain
/** Whose rules let a delete of a doc clear a link to it: those of the row linked from, or the doc's. */
type ClearedBy = 'child' | 'parent'
type Clearing = { readonly parent: ClearedBy; readonly doc: ClearedBy }
/** The same domain, a delete of a doc clearing the links to it: a doc's `parent`, and a note's `doc`. */
const clearing = (by: Clearing) => {
  const base = unlinked()
  const clears = (authorizedBy: ClearedBy) =>
    Relation.one(base.Doc, { optional: true, onDelete: 'setNull', authorizedBy })
  return Entity.relate(base, {
    User: { org: Relation.one(base.Org, optional) },
    Doc: {
      org: Relation.one(base.Org, optional),
      owner: Relation.one(base.User, optional),
      parent: clears(by.parent),
    },
    Note: { doc: clears(by.doc), author: Relation.one(base.User, optional) },
  }) as unknown as Domain // cast: the same members, and the walks read them by name
}
const targetOf = (entity: Name, link: string): Name =>
  linksOf[entity].find(([name]) => name === link)![1]

const Principal = Schema.Struct({
  id: Schema.String,
  n: Schema.Int,
  m: Schema.NullOr(Schema.Int),
  t: Schema.NullOr(Schema.String),
  level: Schema.Number,
  /** A null among them is a name the asker's own record leaves unknown: no match is null, not false. */
  names: Schema.Array(Schema.NullOr(Schema.String)),
})
type Principal = typeof Principal.Type
type Asker = Option.Option<Principal>

/** A term of a guard's body, as data: over the row judged unless it says otherwise. */
type Term =
  | { readonly k: 'row'; readonly via: ReadonlyArray<string>; readonly at: string }
  | { readonly k: 'viewer'; readonly via: ReadonlyArray<string>; readonly at: string }
  | { readonly k: 'asker'; readonly at: keyof Principal }
  | { readonly k: 'lit'; readonly value: Any }
  | { readonly k: 'mine'; readonly link: string }
  /** Whether the row holds the link, wherever it leads. */
  | { readonly k: 'linked'; readonly link: string }
  | {
      readonly k: 'exists'
      readonly via: ReadonlyArray<string>
      readonly from: Name
      readonly link: string
      readonly where: ReadonlyArray<Term>
    }
  | { readonly k: 'op'; readonly op: string; readonly args: ReadonlyArray<Term> }

const comparisons = ['eq', 'lt', 'lte', 'gt', 'gte'] as const
const integers = [-4, 0, 1, 3, 7, 2 ** 52]
const texts = ['', 'a', 'A', 'ab', 'b', 'é', '%', "o'x"]

/** Every way a row of `entity` is pointed at. */
const pointing = (entity: Name) =>
  names.flatMap(from =>
    linksOf[from].flatMap(([link, to]) => (to === entity ? [{ from, link }] : [])),
  )

/** A boolean over a row of `entity`; `reach` lets it read past that row. */
const drawBody = (draw: Draw, entity: Name, depth: number, reach: boolean): Term => {
  const { next, pick } = draw
  const via = (from: Name): ReadonlyArray<string> => {
    const links = linksOf[from]
    if (!reach || links.length === 0 || next() < 0.6) return []
    const [link, to] = pick(links)
    return next() < 0.4 ? [link, ...via(to).slice(0, 2)] : [link]
  }
  const read = (at: ReadonlyArray<string>): Term =>
    reach && next() < 0.15
      ? { k: 'viewer', via: next() < 0.5 ? ['org'] : [], at: pick(at) }
      : { k: 'row', via: via(entity), at: pick(at) }
  const number = (left: number): Term => {
    const roll = next()
    if (left > 0 && roll < 0.2) {
      return { k: 'op', op: pick(['add', 'sub']), args: [number(left - 1), number(left - 1)] }
    }
    if (roll < 0.7) return read(['n', 'm'])
    if (roll < 0.85) return { k: 'asker', at: pick(['n', 'm', 'level'] as const) }
    return { k: 'lit', value: pick(integers) }
  }
  const go = (left: number): Term => {
    if (left > 0 && next() < 0.6) {
      const op = pick(['and', 'or', 'not', 'isNull'])
      return {
        k: 'op',
        op,
        args: op === 'and' || op === 'or' ? [go(left - 1), go(left - 1)] : [go(left - 1)],
      }
    }
    switch (pick(['number', 'number', 'text', 'in', 'contains', 'null', 'mine', 'exists'])) {
      case 'text':
        return {
          k: 'op',
          op: 'eq',
          args: [
            read(['t', 'id']),
            next() < 0.5
              ? { k: 'asker', at: pick(['id', 't'] as const) }
              : { k: 'lit', value: pick(texts) },
          ],
        }
      case 'in':
        return {
          k: 'op',
          op: 'in',
          args: [
            next() < 0.2 ? { k: 'asker', at: 't' } : read(['t', 'id']),
            next() < 0.5
              ? { k: 'asker', at: 'names' }
              : { k: 'lit', value: [...texts, null].filter(() => next() < 0.3) },
          ],
        }
      case 'contains':
        return {
          k: 'op',
          op: 'contains',
          args: [
            read(['t']),
            next() < 0.5 ? { k: 'asker', at: 't' } : { k: 'lit', value: pick(texts) },
          ],
        }
      case 'null': {
        const links = linksOf[entity]
        if (links.length > 0 && next() < 0.5) {
          const linked: Term = { k: 'linked', link: pick(links)[0] }
          return next() < 0.5 ? linked : { k: 'op', op: 'not', args: [linked] }
        }
        return {
          k: 'op',
          op: pick(['isNull', 'isNotNull']),
          args: [
            next() < 0.3
              ? { k: 'asker', at: pick(['m', 't', 'level'] as const) }
              : read(['m', 't']),
          ],
        }
      }
      case 'mine': {
        const links = linksOf[entity].filter(([, to]) => to === 'User')
        if (links.length > 0) return { k: 'mine', link: pick(links)[0] }
        break
      }
      case 'exists': {
        if (!reach) break
        const from = via(entity)
        const ways = pointing(from.reduce(targetOf, entity))
        if (ways.length === 0) break
        const way = pick(ways)
        return {
          k: 'exists',
          via: from,
          ...way,
          where: next() < 0.2 ? [] : [drawBody(draw, way.from, 1, false)],
        }
      }
    }
    return { k: 'op', op: pick(comparisons), args: [number(1), number(1)] }
  }
  return go(depth)
}

/** `term` as the package's expression over `domain`; `asker` is the set's placeholders. */
const build = (domain: Domain, entity: Name, term: Term, asker: Any): Any => {
  const fieldOf = (from: Name, at: string): Any => (domain[from].fields as Any)[at]
  const linkOf = (from: Name, at: string): Any => (domain[from].relations as Any)[at]
  const path = (from: Name, via: ReadonlyArray<string>, end: (at: Name) => Any): Any => {
    const [link, ...rest] = via
    return link === undefined
      ? end(from)
      : Expr.path(linkOf(from, link), path(targetOf(from, link), rest, end))
  }
  switch (term.k) {
    case 'row':
      return path(entity, term.via, at => fieldOf(at, term.at))
    case 'viewer':
      return Expr.path(
        Expr.viewer(domain.User),
        path('User', term.via, at => fieldOf(at, term.at)),
      )
    case 'asker':
      return asker[term.at]
    case 'lit':
      return Array.isArray(term.value) || typeof term.value === 'string'
        ? term.value
        : Expr.literal(term.value)
    case 'mine':
      return Expr.eq(linkOf(entity, term.link), Expr.viewer(domain.User) as Any)
    case 'linked':
      return Expr.isNotNull(linkOf(entity, term.link))
    case 'exists':
      return path(entity, term.via, () =>
        Expr.exists(
          linkOf(term.from, term.link),
          ...(term.where.map(each => build(domain, term.from, each, asker)) as [Any]),
        ),
      )
    case 'op': {
      const args = term.args.map(each => build(domain, entity, each, asker))
      return (Expr as Any)[term.op](...args)
    }
  }
}

const within = (term: Term): ReadonlyArray<Term> =>
  term.k === 'op'
    ? [term, ...term.args.flatMap(within)]
    : term.k === 'exists'
      ? [term, ...term.where.flatMap(within)]
      : [term]
/** The terms read off the row judged itself: an exists' filter is over another's. */
const ownTerms = (term: Term): ReadonlyArray<Term> =>
  term.k === 'op' ? [term, ...term.args.flatMap(ownTerms)] : [term]
const inputsOf = (term: Term) => within(term).flatMap(each => (each.k === 'asker' ? [each.at] : []))
const reaches = (term: Term) =>
  within(term).some(
    each => each.k === 'viewer' || each.k === 'exists' || (each.k === 'row' && each.via.length > 0),
  )

/** Whether a path or an exists of `term` meets one table twice, as the compiler counts them. */
const meetsTwice = (entity: Name, term: Term): boolean =>
  within(term).some(each => {
    if (each.k !== 'row' && each.k !== 'viewer' && each.k !== 'exists') return false
    const start = each.k === 'viewer' ? 'User' : entity
    const met = each.via.reduce<ReadonlyArray<Name>>(
      (names, link) => [...names, targetOf(names.at(-1)!, link)],
      [start],
    )
    const all = each.k === 'exists' ? [...met, each.from] : met
    return new Set(all).size < all.length
  })

interface Row {
  readonly id: string
  readonly n: number
  readonly m: number | null
  readonly t: string | null
  readonly links: Readonly<Record<string, string | null>>
}
type World = Readonly<Record<Name, ReadonlyArray<Row>>>

/** A rule of a surface, as data. */
type Rule =
  | { readonly k: 'row'; readonly body: Term }
  | { readonly k: 'principal'; readonly name: 'isRoot' | 'isSomeone' }
  | { readonly k: 'all'; readonly rules: ReadonlyArray<Rule> }
  | { readonly k: 'inherit'; readonly link: string }
interface Ruled {
  /** None of its own: the set's `unguarded` decides. */
  readonly read: Option.Option<ReadonlyArray<Rule>>
  readonly write: ReadonlyArray<Rule>
  /** Of a delete, where `write` is of an update alone. */
  readonly remove?: ReadonlyArray<Rule>
  readonly create?: ReadonlyArray<Rule>
  /** Of the member `t`: who is shown it. */
  readonly text: Option.Option<ReadonlyArray<Rule>>
  readonly always: ReadonlyArray<Rule>
}
interface Plan {
  readonly unguarded: 'allow' | 'deny'
  readonly rules: Readonly<Record<Name, Ruled>>
}

const drawRule = (
  draw: Draw,
  entity: Name,
  reach: boolean,
  inherits: boolean,
  twice: boolean,
): Rule => {
  const { next, pick } = draw
  const roll = next()
  // A loop of inherited Reads is refused, so none follows an Entity's link to itself.
  const links = linksOf[entity].filter(([, to]) => to !== entity)
  if (inherits && roll < 0.3 && links.length > 0) return { k: 'inherit', link: pick(links)[0] }
  if (roll < 0.4) return { k: 'principal', name: pick(['isRoot', 'isSomeone'] as const) }
  if (roll < 0.55) {
    return {
      k: 'all',
      rules: [
        drawRule(draw, entity, reach, false, twice),
        drawRule(draw, entity, reach, false, twice),
      ],
    }
  }
  for (;;) {
    const body = drawBody(draw, entity, 2, reach)
    if (twice || !meetsTwice(entity, body)) return { k: 'row', body }
  }
}
const drawPlan = (draw: Draw, twice: boolean): Plan => {
  const { next, pick } = draw
  // Memory judges no rule that reads another row: some rounds have none, so it is compared too.
  const reach = next() < 0.65
  const list = (entity: Name, inherits: boolean) =>
    Array.from({ length: pick([1, 1, 2, 3]) }, () => drawRule(draw, entity, reach, inherits, twice))
  const rules = Object.fromEntries(
    names.map((entity): readonly [Name, Ruled] => [
      entity,
      {
        read: next() < 0.12 ? Option.none() : Option.some(list(entity, true)),
        write: list(entity, false),
        // A member's rule is judged over the row alone too.
        text:
          next() < 0.5
            ? Option.none()
            : Option.some([
                drawRule(draw, entity, false, false, twice),
                ...(next() < 0.3 ? [drawRule(draw, entity, false, false, twice)] : []),
              ]),
        // `always` and `Create` are judged over the row alone, so no such rule is taken there.
        always: next() < 0.2 ? [drawRule(draw, entity, false, false, twice)] : [],
      },
    ]),
  ) as Record<Name, Ruled> // cast: every name is an entry
  // An Entity whose Read is inherited must have one.
  const inherited = names.flatMap(entity =>
    Option.getOrElse(rules[entity].read, (): ReadonlyArray<Rule> => []).flatMap(rule =>
      rule.k === 'inherit' ? [targetOf(entity, rule.link)] : [],
    ),
  )
  for (const entity of inherited) {
    if (Option.isNone(rules[entity].read)) {
      rules[entity] = {
        ...rules[entity],
        read: Option.some([drawRule(draw, entity, reach, false, twice)]),
      }
    }
  }
  return { unguarded: pick(['allow', 'deny'] as const), rules }
}

const idOf = (entity: Name, index: number) => `${entity[0]!.toLowerCase()}${index}`
const drawWorld = ({ next, pick }: Draw): World =>
  Object.fromEntries(
    names.map(entity => [
      entity,
      [0, 1, 2, 3, 4].flatMap((index): ReadonlyArray<Row> =>
        next() < 0.1
          ? []
          : [
              {
                id: idOf(entity, index),
                n: pick(integers),
                m: pick([null, ...integers]),
                t: pick([null, ...texts]),
                // Some lead to no row: a link is stored as it is written.
                links: Object.fromEntries(
                  linksOf[entity].map(([link, to]) => [
                    link,
                    next() < 0.2 ? null : idOf(to, pick([0, 1, 2, 3, 4])),
                  ]),
                ),
              },
            ],
      ),
    ]),
  ) as Any // cast: every name is an entry

const drawAsker = ({ next, pick }: Draw): Asker =>
  next() < 0.15
    ? Option.none()
    : Option.some({
        id: pick(['u0', 'u1', 'u2', 'root', 'nobody']),
        n: pick([...integers, Number.MAX_SAFE_INTEGER]),
        m: pick([null, ...integers, Number.MIN_SAFE_INTEGER]),
        t: pick([null, ...texts, ...(next() < 0.2 ? ['a\u0000'] : [])]),
        level: pick([
          0.5,
          2.5,
          3,
          -1,
          2 ** 60,
          ...(next() < 0.2 ? [NaN, Infinity, -Infinity] : []),
        ]),
        names: [
          'a',
          'A',
          'd0',
          'n1',
          'o2',
          'u1',
          '',
          null,
          ...(next() < 0.05 ? ['\u0000'] : []),
        ].filter(() => next() < 0.5),
      })

/** A guard whose sum passes the safe range has no answer: that rule does not hold, and one beside it may. */
class Refused extends Error {}

const unportable = (value: unknown): boolean =>
  typeof value === 'number'
    ? !Number.isFinite(value)
    : typeof value === 'string'
      ? value.includes('\u0000')
      : Array.isArray(value) && value.some(unportable)

/** What the rules say, read over plain rows. */
const Model = (plan: Plan, world: World, asker: Asker) => {
  const find = (entity: Name, id: string | null | undefined): Row | undefined =>
    world[entity].find(row => row.id === id)
  const follow = (entity: Name, row: Row | undefined, via: ReadonlyArray<string>) =>
    via.reduce<{ readonly entity: Name; readonly row: Row | undefined }>(
      (at, link) => {
        const to = targetOf(at.entity, link)
        return { entity: to, row: find(to, at.row?.links[link]) }
      },
      { entity, row },
    )
  const value = (entity: Name, row: Row, term: Term): Any => {
    const of = (each: Term) => value(entity, row, each)
    switch (term.k) {
      case 'row':
        return (follow(entity, row, term.via).row as Any)?.[term.at] ?? null
      case 'viewer': {
        const me = Option.flatMap(asker, ({ id }) => Option.fromUndefinedOr(find('User', id)))
        return (follow('User', Option.getOrUndefined(me), term.via).row as Any)?.[term.at] ?? null
      }
      case 'asker':
        return Option.getOrThrow(asker)[term.at]
      case 'lit':
        return term.value
      case 'mine': {
        const link = row.links[term.link] ?? null
        return link === null || Option.isNone(asker) ? null : link === asker.value.id
      }
      case 'linked':
        return (row.links[term.link] ?? null) !== null
      case 'exists': {
        const target = follow(entity, row, term.via)
        if (target.row === undefined) return null
        // One row that counts settles it, whichever other is refused (semantics.md §1, "The list folds").
        let refused: Option.Option<Refused> = Option.none()
        for (const each of world[term.from]) {
          if (each.links[term.link] !== target.row.id) continue
          try {
            if (term.where.every(where => value(term.from, each, where) === true)) return true
          } catch (error) {
            if (!(error instanceof Refused)) throw error
            refused = Option.some(error)
          }
        }
        if (Option.isSome(refused)) throw refused.value
        return false
      }
      case 'op': {
        const args = term.args.map(of)
        const [left, right] = args
        if (term.op === 'isNull') return left === null
        if (term.op === 'isNotNull') return left !== null
        if (term.op === 'not') return left === null ? null : !left
        if (term.op === 'and')
          return args.includes(false) ? false : args.includes(null) ? null : true
        if (term.op === 'or') return args.includes(true) ? true : args.includes(null) ? null : false
        // As SQL answers it (`Eq.among`): nothing is in an empty list, null neither.
        if (term.op === 'in' && right?.length === 0) return false
        if (left === null || right === null) return null
        switch (term.op) {
          case 'add':
          case 'sub': {
            const sum = term.op === 'add' ? left + right : left - right
            if ([left, right, sum].every(each => Math.abs(each) <= Number.MAX_SAFE_INTEGER))
              return sum
            throw new Refused()
          }
          case 'eq':
            return left === right
          case 'lt':
            return left < right
          case 'lte':
            return left <= right
          case 'gt':
            return left > right
          case 'gte':
            return left >= right
          case 'in':
            return right.includes(left) ? true : right.includes(null) ? null : false
          case 'contains': {
            const fold = (each: string) => each.replace(/[A-Z]/g, letter => letter.toLowerCase())
            return fold(left).includes(fold(right))
          }
        }
        throw new Error(term.op)
      }
    }
  }

  /** A rule once its principal guards are decided: a part no longer asked is not read. */
  type Left =
    | boolean
    | { readonly k: 'row'; readonly body: Term }
    | { readonly k: 'inherit'; readonly link: string }
    | { readonly k: 'and' | 'or'; readonly parts: ReadonlyArray<Left> }
  const join = (k: 'and' | 'or', parts: ReadonlyArray<Left>): Left => {
    const settles = k === 'or'
    if (parts.includes(settles)) return settles
    const left = parts.filter(part => part !== !settles)
    return left.length === 0 ? !settles : { k, parts: left }
  }
  const settle = (rule: Rule): Left => {
    switch (rule.k) {
      case 'principal':
        return Option.exists(asker, ({ id }) => rule.name === 'isSomeone' || id === 'root')
      case 'all':
        return join('and', rule.rules.map(settle))
      case 'inherit':
        return rule
      case 'row':
        // A visitor has no fields, so passes no rule that reads one.
        if (Option.isNone(asker) && inputsOf(rule.body).length > 0) return false
        // Nor does anybody one their own fields decide against, whatever the row: it is read of none.
        return refusedAlone(rule.body) ? false : rule
    }
  }
  const leftOf = (entity: Name, surface: 'read' | 'write' | 'remove' | 'text'): Left => {
    const { always, ...own } = plan.rules[entity]
    // A member without a rule of its own is shown with its row.
    if (surface === 'text')
      return Option.match(own.text, {
        onNone: () => true,
        onSome: each => join('or', each.map(settle)),
      })
    const rules =
      surface === 'read'
        ? own.read
        : Option.some(surface === 'remove' ? (own.remove ?? own.write) : own.write)
    return join('and', [
      join('and', always.map(settle)),
      Option.match(rules, {
        onNone: () => plan.unguarded === 'allow',
        onSome: each => join('or', each.map(settle)),
      }),
    ])
  }
  /**
   * A sum of two values no row decides, past the safe range: the statement may be refused, not one
   * row. Beside a column it is each row's: null where the column is, and refused where it is not.
   */
  const sumsPast = (term: Term): boolean =>
    term.k === 'op' &&
    (term.op === 'add' || term.op === 'sub') &&
    term.args.every(each => constant(each) !== null) &&
    [term, ...term.args].some(each => !Number.isSafeInteger(Math.trunc(constant(each) ?? 0)))
  const constant = (term: Term): number | null => {
    if (term.k === 'lit') return term.value
    if (term.k === 'asker') return Option.getOrThrow(asker)[term.at] as number | null
    if (term.k !== 'op') return null
    const [left, right] = term.args.map(constant)
    if (left == null || right == null) return null
    return term.op === 'add' ? left + right : left - right
  }
  /** A guard asking each row of a list something no row decides: refused where there is a row to ask it of. */
  const pastSafe = (left: Extract<Left, { readonly k: 'row' }>) =>
    within(left.body).some(each => each.k === 'exists' && each.where.flatMap(within).some(sumsPast))
  /**
   * Whether the asker's own fields leave a rule without an answer for every row: it reads one no
   * database takes, or adds two past the safe range anywhere but of each row of a list.
   */
  const refusedAlone = (body: Term) =>
    inputsOf(body).some(at => unportable(Option.getOrThrow(asker)[at])) ||
    ownTerms(body).some(sumsPast)
  /** Whether a rule still to be asked has no answer on any row: a statement that asks it may be refused. */
  const refuses = (entity: Name, left: Left): boolean =>
    typeof left === 'boolean'
      ? false
      : left.k === 'row'
        ? pastSafe(left)
        : left.k === 'inherit'
          ? refusesRead(targetOf(entity, left.link))
          : left.parts.some(part => refuses(entity, part))
  const refusesRead = (entity: Name): boolean => refuses(entity, leftOf(entity, 'read'))

  /** Each rule holds only where it is true, whatever the others come to. */
  const holds = (entity: Name, left: Left, row: Row): boolean => {
    if (typeof left === 'boolean') return left
    switch (left.k) {
      case 'row':
        try {
          return value(entity, row, left.body) === true
        } catch (error) {
          if (error instanceof Refused) return false
          throw error
        }
      case 'inherit': {
        const to = targetOf(entity, left.link)
        const target = find(to, row.links[left.link])
        return target !== undefined && reads(to, target)
      }
      case 'and':
        return left.parts.every(part => holds(entity, part, row))
      case 'or':
        return left.parts.some(part => holds(entity, part, row))
    }
  }
  const reads = (entity: Name, row: Row): boolean => holds(entity, leftOf(entity, 'read'), row)
  /** Whether some guard still to be asked is one that `which` picks. */
  const asks = (left: Left, which: (body: Term) => boolean): boolean =>
    typeof left === 'boolean' || left.k === 'inherit'
      ? false
      : left.k === 'row'
        ? which(left.body)
        : left.parts.some(part => asks(part, which))
  return {
    find,
    refusesRead,
    /** Whether every row is shown, so no link to one is looked up. */
    showsAll: (entity: Name) => leftOf(entity, 'read') === true,
    reads,
    // A statement can fail to lower the very rule whose truth we judge, even before reading a row.
    change: (entity: Name, kind: Write['k']) => {
      const rule = leftOf(entity, kind === 'delete' ? 'remove' : 'write')
      return {
        allows: (row: Row) => holds(entity, rule, row),
        refuses: () => refuses(entity, rule),
      }
    },
    showsText: (entity: Name, row: Row) => holds(entity, leftOf(entity, 'text'), row),
    /** Whether a rule still to be asked of a write reads past the row. */
    reachesOut: (entity: Name): boolean => asks(leftOf(entity, 'write'), reaches),
    /** Whether a rule still to be asked of a write reads what is not shown: `t`, or one of `links`. */
    readsUnshown: (entity: Name, text: boolean, links: ReadonlyArray<string>): boolean =>
      asks(leftOf(entity, 'write'), body =>
        ownTerms(body).some(
          each =>
            (each.k === 'row' && each.via.length === 0 && each.at === 't' && !text) ||
            ((each.k === 'mine' || each.k === 'linked') && links.includes(each.link)),
        ),
      ),
  }
}
type Model = ReturnType<typeof Model>

/**
 * Small shapes a draw may miss, each with its answer written out by hand from
 * `packages/metakit/docs/semantics.md`: the judge above is held to these, and
 * not only the databases to the judge. One letter a doc: T(rue), F(alse),
 * N(ull), or - where it is refused, which is none of the three.
 *
 * d0 holds nothing; d1 `m` 3, `t` 'a' and owner u1; d2 `m` 7, `t` 'b' and owner
 * u2. `bare` is asked by somebody with nothing in `m`, `t` and `names` and a
 * `level` past the safe range, `full` by u1 with 3, 'a', ['a'] and 1.
 */
const shapeWorld: World = (() => {
  const row = (id: string, m: number | null, t: string | null, links: Row['links']): Row => ({
    id,
    n: 1,
    m,
    t,
    links,
  })
  return {
    Org: [],
    User: [row('u1', 3, 'a', { org: null }), row('u2', null, null, { org: null })],
    Doc: [
      row('d0', null, null, { org: null, owner: null, parent: null }),
      row('d1', 3, 'a', { org: null, owner: 'u1', parent: null }),
      row('d2', 7, 'b', { org: null, owner: 'u2', parent: null }),
    ],
    Note: [
      row('n1', 7, null, { doc: 'd1', author: null }),
      row('n2', null, null, { doc: 'd1', author: null }),
    ],
  }
})()
const shapeAskers = {
  bare: { id: 'nobody', n: 1, m: null, t: null, level: 2 ** 60, names: [] },
  full: { id: 'u1', n: 1, m: 3, t: 'a', level: 1, names: ['a'] },
} satisfies Record<string, Principal>
interface Shape {
  readonly term: Term
  readonly bare: string
  readonly full: string
  /** Whether the whole statement may be refused `bare`: a sum in it reads no column. */
  readonly whole: boolean
}
const shapes: ReadonlyArray<Shape> = (() => {
  const op = (name: string, ...args: ReadonlyArray<Term>): Term => ({ k: 'op', op: name, args })
  const row = (at: string, ...via: ReadonlyArray<string>): Term => ({ k: 'row', via, at })
  const viewer = (at: string): Term => ({ k: 'viewer', via: [], at })
  const asker = (at: keyof Principal): Term => ({ k: 'asker', at })
  const lit = (value: Any): Term => ({ k: 'lit', value })
  const [m, t] = [row('m'), row('t')]
  const yes = op('isNotNull', row('n'))
  const no = op('isNull', row('n'))
  /** Null, true and false, over d0, d1 and d2; and null over each. */
  const three = op('eq', m, lit(3))
  const unknown = op('eq', row('m', 'parent'), lit(3))
  /** Null over d0, and past the safe range over d1 and d2. */
  const past = op('add', m, lit(Number.MAX_SAFE_INTEGER))
  const shape = (term: Term, bare: string, full = bare, whole = false): Shape => ({
    term,
    bare,
    full,
    whole,
  })
  return [
    // A comparison with a null on either side, or on both, is null.
    shape(op('eq', m, asker('m')), 'NNN', 'NTF'),
    shape(op('eq', asker('m'), m), 'NNN', 'NTF'),
    shape(op('eq', t, asker('t')), 'NNN', 'NTF'),
    shape(op('eq', m, lit(null)), 'NNN'),
    shape(op('lt', m, asker('m')), 'NNN', 'NFF'),
    shape(op('lt', asker('m'), m), 'NNN', 'NFT'),
    shape(op('lte', m, asker('m')), 'NNN', 'NTF'),
    shape(op('lte', asker('m'), m), 'NNN', 'NTT'),
    shape(op('gt', m, asker('m')), 'NNN', 'NFT'),
    shape(op('gt', asker('m'), m), 'NNN', 'NFF'),
    shape(op('gte', m, asker('m')), 'NNN', 'NTT'),
    shape(op('gte', asker('m'), m), 'NNN', 'NTF'),
    // Nothing is in an empty list, null neither; where a list holds null, no match is null.
    shape(op('in', t, asker('names')), 'FFF', 'NTF'),
    shape(op('in', t, lit([])), 'FFF'),
    shape(op('in', t, lit(['a'])), 'NTF'),
    shape(op('in', t, lit(['a', null])), 'NTN'),
    shape(op('in', t, lit([null])), 'NNN'),
    shape(op('in', asker('t'), asker('names')), 'FFF', 'TTT'),
    shape(op('contains', t, asker('t')), 'NNN', 'NTF'),
    shape(op('contains', t, lit('')), 'NTT'),
    shape(op('eq', op('add', m, asker('m')), lit(6)), 'NNN', 'NTF'),
    shape(op('eq', op('sub', m, asker('m')), lit(0)), 'NNN', 'NTF'),
    // A sum with a value past the safe range is refused (`-`), and null where its other side is.
    shape(op('eq', op('sub', m, asker('level')), lit(2)), 'N--', 'NTF'),
    shape(op('eq', op('add', asker('level'), m), lit(4)), 'N--', 'NTF'),
    shape(op('eq', op('add', row('n'), asker('level')), lit(2)), '---', 'TTT'),
    shape(op('lt', row('n'), op('sub', m, asker('level'))), 'N--', 'NTT'),
    shape(op('lt', m, asker('level')), 'NTT', 'NFF'),
    // A refusal decides before a null: the asker's `m` is null, and d1 and d2 are refused still (#992).
    shape(op('gt', asker('m'), past), 'N--'),
    shape(op('eq', past, asker('m')), 'N--'),
    shape(op('eq', op('add', asker('m'), past), lit(3)), 'N--'),
    shape(op('and', op('gt', op('sub', asker('m'), past), lit(3)), op('isNull', m)), 'N--'),
    shape(op('eq', op('sub', row('m', 'owner'), asker('level')), lit(2)), 'N-N', 'NTN'),
    shape(op('isNull', m), 'TFF'),
    shape(op('isNotNull', m), 'FTT'),
    shape(op('isNull', asker('m')), 'TTT', 'FFF'),
    shape(op('isNotNull', asker('m')), 'FFF', 'TTT'),
    // False settles an `and` and true an `or`, beside a null too.
    shape(op('and', three, yes), 'NTF'),
    shape(op('and', yes, three), 'NTF'),
    shape(op('and', three, no), 'FFF'),
    shape(op('and', no, three), 'FFF'),
    shape(op('and', three, unknown), 'NNF'),
    shape(op('and', unknown, three), 'NNF'),
    shape(op('or', three, yes), 'TTT'),
    shape(op('or', yes, three), 'TTT'),
    shape(op('or', three, no), 'NTF'),
    shape(op('or', no, three), 'NTF'),
    shape(op('or', three, unknown), 'NTN'),
    shape(op('or', unknown, three), 'NTN'),
    // What a link leads to is null where the link is, or where it leads to no row.
    shape({ k: 'linked', link: 'owner' }, 'FTT'),
    shape({ k: 'mine', link: 'owner' }, 'NFF', 'NTF'),
    shape(op('eq', row('m', 'owner'), lit(3)), 'NTN'),
    shape(op('in', row('t', 'owner'), asker('names')), 'FFF', 'NTN'),
    shape(op('isNull', row('m', 'owner')), 'TFT'),
    shape(op('eq', m, viewer('m')), 'NNN', 'NTF'),
    shape(op('in', viewer('t'), asker('names')), 'FFF', 'TTT'),
    shape({ k: 'exists', via: [], from: 'Note', link: 'doc', where: [] }, 'FTF'),
    // A row whose filter is null is not there, and `exists` is false of it.
    shape({ k: 'exists', via: [], from: 'Note', link: 'doc', where: [three] }, 'FFF'),
    shape({ k: 'exists', via: ['parent'], from: 'Note', link: 'doc', where: [] }, 'NNN'),
    // One note that counts settles it, though the other is refused; where none counts, it is refused.
    shape(
      {
        k: 'exists',
        via: [],
        from: 'Note',
        link: 'doc',
        where: [op('or', op('isNull', m), op('gt', past, lit(0)))],
      },
      'FTF',
    ),
    shape(
      { k: 'exists', via: [], from: 'Note', link: 'doc', where: [op('gt', past, lit(0))] },
      'F-F',
    ),
    // A sum past the safe range is asked of a note, so a doc with none is refused nothing.
    shape(
      {
        k: 'exists',
        via: [],
        from: 'Note',
        link: 'doc',
        where: [op('eq', row('n'), op('add', asker('level'), lit(0)))],
      },
      'F-F',
      'FTF',
      true,
    ),
  ]
})()
/** A shape as it stands, under `not` and under `isNull`: which docs each lets through. */
const askedAs = [
  ['T', (term: Term) => term],
  ['F', (term: Term): Term => ({ k: 'op', op: 'not', args: [term] })],
  ['N', (term: Term): Term => ({ k: 'op', op: 'isNull', args: [term] })],
] as const
/** `body` alone decides who reads and changes a doc; every other row is shown. */
const shapePlan = (body: Term): Plan => {
  const open: Ruled = {
    read: Option.none(),
    write: [{ k: 'principal', name: 'isSomeone' }],
    text: Option.none(),
    always: [],
  }
  const rule: ReadonlyArray<Rule> = [{ k: 'row', body }]
  return {
    unguarded: 'allow',
    rules: {
      Org: open,
      User: open,
      Doc: { ...open, read: Option.some(rule), write: rule },
      Note: open,
    },
  }
}

/**
 * Writes sent one after another, each with whether it lands, written out by hand from what the
 * README promises of an update: its rule holds over the rows before it and over the rows it
 * leaves.
 */
interface Written {
  readonly title: string
  readonly rule: Term
  /** Which docs the writer may read; every one where it is left out. */
  readonly read?: Term
  /** Each doc: its id, its `m` and its parent. */
  readonly docs: ReadonlyArray<readonly [id: string, m: number | null, parent: string | null]>
  readonly writes: ReadonlyArray<readonly [write: Write, lands: boolean]>
}
const writtenOut: ReadonlyArray<Written> = (() => {
  const row = (at: string, ...via: ReadonlyArray<string>): Term => ({ k: 'row', via, at })
  const op = (name: string, ...args: ReadonlyArray<Term>): Term => ({ k: 'op', op: name, args })
  const three = (...via: ReadonlyArray<string>) =>
    op('eq', row('m', ...via), { k: 'lit', value: 3 })
  const child = (...where: ReadonlyArray<Term>): Term => ({
    k: 'exists',
    via: [],
    from: 'Doc',
    link: 'parent',
    where,
  })
  const m = (id: string, to: number): Write => ({ k: 'update', of: 'Doc', id, at: 'm', to })
  const n = (id: string, to: number): Write => ({ k: 'update', of: 'Doc', id, at: 'n', to })
  const under = (id: string, to: string | null): Write => ({
    k: 'link',
    of: 'Doc',
    id,
    at: 'parent',
    to,
  })
  const none = op('isNull', row('m', 'parent'))
  return [
    {
      title: 'its own parent, it may not leave what the rule asks of the parent',
      rule: three('parent'),
      docs: [['a', 3, 'a']],
      writes: [[m('a', 7), false]],
    },
    {
      title: 'its own parent, it may change what the rule does not read',
      rule: three('parent'),
      docs: [['a', 3, 'a']],
      writes: [[n('a', 2), true]],
    },
    {
      title: 'its own parent, it may not write itself into the rule',
      rule: three('parent'),
      docs: [['a', 7, 'a']],
      writes: [[m('a', 3), false]],
    },
    {
      title: 'its own parent, under `not`',
      rule: op('not', three('parent')),
      docs: [['a', 7, 'a']],
      writes: [[m('a', 3), false]],
    },
    {
      title: 'its own parent, under `isNull`',
      rule: none,
      docs: [['a', null, 'a']],
      writes: [[m('a', 3), false]],
    },
    {
      title: 'the parent of its parent, in a circle of two',
      rule: three('parent', 'parent'),
      docs: [
        ['a', 3, 'b'],
        ['b', 7, 'a'],
      ],
      writes: [[m('a', 7), false]],
    },
    {
      title: 'a doc with none under it may not be put under itself',
      rule: op('not', child()),
      docs: [['a', 3, null]],
      writes: [[under('a', 'a'), false]],
    },
    {
      title: 'the only doc under itself, it may not leave what the rule asks of one under it',
      rule: child(three()),
      docs: [['a', 3, 'a']],
      writes: [[m('a', 7), false]],
    },
    {
      title: 'moved to a parent the rule takes too',
      rule: three('parent'),
      docs: [
        ['a', null, 'b'],
        ['b', 3, null],
        ['c', 3, null],
      ],
      writes: [[under('a', 'c'), true]],
    },
    {
      title: 'moved to a parent the rule refuses, to one that is gone, and to none',
      rule: three('parent'),
      docs: [
        ['a', null, 'b'],
        ['b', 3, null],
        ['c', 7, null],
      ],
      writes: [
        [under('a', 'c'), false],
        [under('a', 'gone'), false],
        [under('a', null), false],
      ],
    },
    {
      title:
        'moved to a parent hidden from the writer, or to one that is gone, it is told the same',
      rule: three('parent'),
      read: op('lt', row('m'), { k: 'lit', value: 5 }),
      docs: [
        ['a', 1, 'b'],
        ['b', 3, null],
        ['c', 7, null],
      ],
      writes: [
        [under('a', 'c'), false],
        [under('a', 'gone'), false],
      ],
    },
    {
      title: 'moved under itself, where the rule takes it',
      rule: three('parent'),
      docs: [
        ['a', 3, 'b'],
        ['b', 3, null],
      ],
      writes: [[under('a', 'a'), true]],
    },
    {
      title: 'moved under itself, where the rule refuses it',
      rule: three('parent'),
      docs: [
        ['a', 7, 'b'],
        ['b', 3, null],
      ],
      writes: [[under('a', 'a'), false]],
    },
    {
      title: 'moved from no parent under itself, by a rule that asks for none',
      rule: none,
      docs: [['a', 3, null]],
      writes: [[under('a', 'a'), false]],
    },
    {
      title: 'a rule over the link alone takes a link to itself as any other',
      rule: { k: 'linked', link: 'parent' },
      docs: [
        ['a', 3, 'b'],
        ['b', 3, null],
      ],
      writes: [
        [under('b', 'b'), false],
        [under('a', 'a'), true],
        [under('a', null), false],
      ],
    },
    {
      title: 'a write shuts the next one, whose rule reads the row it changed',
      rule: three('parent'),
      docs: [
        ['a', null, 'b'],
        ['b', 3, 'c'],
        ['c', 3, null],
      ],
      writes: [
        [n('a', 2), true],
        [m('b', 7), true],
        [n('a', 5), false],
      ],
    },
    {
      title: 'and a write opens the next one',
      rule: three('parent'),
      docs: [
        ['a', null, 'b'],
        ['b', 7, 'c'],
        ['c', 3, null],
      ],
      writes: [
        [n('a', 2), false],
        [m('b', 3), true],
        [n('a', 5), true],
      ],
    },
  ]
})()
/** A rule over a doc's own fields and those of its parents, or of the docs under it. */
const drawBack = (draw: Draw): Term => {
  const { next, pick } = draw
  const op = (name: string, ...args: ReadonlyArray<Term>): Term => ({ k: 'op', op: name, args })
  const read = (via: ReadonlyArray<string>): Term =>
    next() < 0.2
      ? op('isNull', { k: 'row', via, at: 'm' })
      : op(pick(comparisons), { k: 'row', via, at: 'm' }, { k: 'lit', value: pick(integers) })
  const one =
    next() < 0.6
      ? read(pick([['parent'], ['parent', 'parent']]))
      : ({
          k: 'exists',
          via: pick([[], ['parent']]),
          from: 'Doc',
          link: 'parent',
          where: next() < 0.7 ? [read([])] : [],
        } satisfies Term)
  const said = next() < 0.4 ? op('not', one) : one
  return next() < 0.3 ? op(pick(['and', 'or'] as const), said, read([])) : said
}
const writtenAsker: Asker = Option.some(shapeAskers.full)
const writtenPlan = (
  { rule, read }: Pick<Written, 'rule' | 'read'>,
  create?: ReadonlyArray<Rule>,
): Plan => {
  const plan = shapePlan(rule)
  const Doc: Ruled = {
    ...plan.rules.Doc,
    read: Option.map(Option.fromUndefinedOr(read), body => [{ k: 'row', body }]),
  }
  return {
    ...plan,
    rules: { ...plan.rules, Doc: create === undefined ? Doc : { ...Doc, create } },
  }
}
const writtenWorld = ({ docs }: Pick<Written, 'docs'>): World => ({
  ...shapeWorld,
  Note: [],
  Doc: docs.map(([id, m, parent]) => ({
    id,
    n: 1,
    m,
    t: null,
    links: { org: null, owner: null, parent },
  })),
})

/** The plan as the package holds it: the set, its Policy, and the Entities it is attached to. */
const declare = (plan: Plan, domain: Domain = Domain) => {
  const bodies: Array<readonly [string, Name, Term]> = []
  const nameOf = (entity: Name, body: Term) => {
    const name = `g${bodies.length}`
    bodies.push([name, entity, body])
    return name
  }
  type Named = (G: Any) => Any
  const rule = (entity: Name, each: Rule): Named => {
    switch (each.k) {
      case 'principal':
        return G => G[each.name]
      case 'inherit':
        return () => Guards.inherit(each.link)
      case 'all': {
        const parts = each.rules.map(part => rule(entity, part))
        return G => (Guards.all as Any)(...parts.map(part => part(G)))
      }
      case 'row': {
        const name = nameOf(entity, each.body)
        return G => G[name]
      }
    }
  }
  const named = names.map(entity => {
    const { read, write, remove = write, create, always, text } = plan.rules[entity]
    const of = (rules: ReadonlyArray<Rule>) => rules.map(each => rule(entity, each))
    return {
      entity,
      read: Option.map(read, of),
      write: of(write),
      remove: of(remove),
      create: Option.map(Option.fromUndefinedOr(create), of),
      always: of(always),
      text: Option.map(text, of),
    }
  })
  const G = Guards.declare(
    'Torture',
    Principal,
    guard => ({
      isRoot: guard.principal(),
      isSomeone: guard.principal(),
      ...(Object.fromEntries(
        bodies.map(([name, entity, body]) => [
          name,
          guard.row(domain[entity] as AnyEntity, asker => build(domain, entity, body, asker)),
        ]),
      ) as {}), // cast: the guards' names are drawn
    }),
    { key: user => user.id, unguarded: plan.unguarded, viewer: domain.User },
  )
  const Policy = GuardPolicy.implement(G, {
    isRoot: (asker: Asker) => Option.exists(asker, ({ id }) => id === 'root'),
    isSomeone: (asker: Asker) => Effect.succeed(Option.isSome(asker)),
  } as Any) // cast: `G`'s type has the drawn names as an index
  const Ruled = Object.fromEntries(
    named.map(({ entity, read, write, remove, create, always, text }) => {
      const of = (rules: ReadonlyArray<Named>) => rules.map(each => each(G))
      return [
        entity,
        (domain[entity] as Any).pipe(
          Guards.attach(G, {
            row: {
              ...Option.match(read, { onNone: () => ({}), onSome: rules => ({ Read: of(rules) }) }),
              ...Option.match(create, {
                onNone: () => ({}),
                onSome: rules => ({ Create: of(rules) }),
              }),
              Update: of(write),
              Delete: of(remove),
            },
            always: of(always),
            members: Option.match(text, {
              onNone: () => ({}),
              onSome: rules => ({ t: { Read: of(rules) } }),
            }),
          } as Any),
          Guards.may,
        ),
      ]
    }),
  ) as Record<Name, Any>
  return { Policy: Policy as Any, Ruled }
}

const liteRow = {
  id: text('id').primaryKey(),
  n: integer('n').notNull(),
  m: integer('m'),
  t: text('t'),
  a: text('a'),
  b: text('b'),
  c: text('c'),
}
const pgRow = {
  id: pgText('id').primaryKey(),
  n: pgBigint('n', { mode: 'number' }).notNull(),
  m: pgBigint('m', { mode: 'number' }),
  t: pgText('t'),
  a: pgText('a'),
  b: pgText('b'),
  c: pgText('c'),
}
const lite = {
  Org: sqliteTable('Org', liteRow),
  User: sqliteTable('User', liteRow),
  Doc: sqliteTable('Doc', liteRow),
  Note: sqliteTable('Note', liteRow),
}
const pg = {
  Org: pgTable('Org', pgRow),
  User: pgTable('User', pgRow),
  Doc: pgTable('Doc', pgRow),
  Note: pgTable('Note', pgRow),
}
const columns = ['a', 'b', 'c'] as const

const bound = ({ Policy, Ruled }: ReturnType<typeof declare>, tables: typeof lite | typeof pg) => {
  const visible = GuardDrizzle.visible(
    Policy,
    names.map(entity => Ruled[entity]),
  ) as Any
  return bind(
    Ruled as Any,
    Object.fromEntries(
      names.map(entity => {
        const table = tables[entity] as Any
        return [
          entity,
          {
            table,
            visible: visible[entity],
            derived: { may: { supplied: true } },
            relations: Object.fromEntries(
              linksOf[entity].map(([link], index) => [link, { field: table[columns[index]!] }]),
            ),
          },
        ]
      }),
    ) as Any,
  ) as unknown as Record<Name, AnyEntityBinding>
}

/** A row of `entity` its asker may see, and what they are told of a row it leads to. */
const seen = (model: Model, entity: Name, id: string | null | undefined) => {
  const row = model.find(entity, id)
  return row !== undefined && model.reads(entity, row) ? row : undefined
}
/** The lists asked: each Entity's, and those that read one guarded row through another. */
const Lists: ReadonlyArray<{
  readonly name: string
  readonly of: Name
  readonly over: ReadonlyArray<Name>
  readonly where?: () => Any
  readonly keeps?: (row: Row, model: Model, world: World) => boolean
}> = [
  ...names.map(of => ({ name: `every ${of}`, of, over: [of] })),
  {
    name: 'docs with a note',
    of: 'Doc',
    over: ['Doc', 'Note'],
    where: () => Expr.exists(Domain.Note.relations.doc, Expr.gte(Domain.Note.fields.n, 1)),
    keeps: (row, model, world) =>
      world.Note.some(
        note => note.links['doc'] === row.id && note.n >= 1 && model.reads('Note', note),
      ),
  },
  {
    name: 'orgs without a doc',
    of: 'Org',
    over: ['Org', 'Doc'],
    where: () => Expr.not(Expr.exists(Domain.Doc.relations.org)),
    keeps: (row, model, world) =>
      !world.Doc.some(doc => doc.links['org'] === row.id && model.reads('Doc', doc)),
  },
  {
    name: 'docs under none',
    of: 'Doc',
    over: ['Doc'],
    where: () => Expr.isNull(Domain.Doc.relations.parent),
    // Where nothing is hidden a link is read as stored, to a row that is not there too.
    keeps: (row, model) =>
      model.showsAll('Doc')
        ? row.links['parent'] === null
        : seen(model, 'Doc', row.links['parent']) === undefined,
  },
  {
    name: 'notes by their doc’s org',
    of: 'Note',
    over: ['Note', 'Doc', 'Org'],
    where: () =>
      Expr.lt(
        Expr.path(
          Domain.Note.relations.doc,
          Expr.path(Domain.Doc.relations.org, Domain.Org.fields.n),
        ),
        7,
      ),
    keeps: (row, model) => {
      const org = seen(model, 'Org', seen(model, 'Doc', row.links['doc'])?.links['org'])
      return org !== undefined && org.n < 7
    },
  },
]
const descriptors = Lists.map(({ name, of, where }) =>
  Query.define(name, {}, () => {
    const from = Query.from(Domain[of] as Any) as Any
    return (where === undefined ? from : from.pipe(Query.where(where()))).pipe(
      Query.orderBy(Order.asc(Domain[of].fields.id)),
    )
  }),
)

/** A handler's write of one row, held to its Update rule. */
const touch = {
  Doc: Mutation.make('TouchDoc', { Input: Schema.Struct({ id: Schema.String }), Output: {} }),
  Note: Mutation.make('TouchNote', { Input: Schema.Struct({ id: Schema.String }), Output: {} }),
}

const quiet = Logger.layer([])
type Answer = ReadonlyArray<string> | 'refused' | `fault: ${string}`

interface Store {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly exec: (statement: string) => Promise<unknown>
  readonly rows: (entity: Name) => Promise<ReadonlyArray<Any>>
  readonly tables: typeof lite | typeof pg
  /**
   * `run` in one transaction of the database, over a layer that writes in it. Postgres alone:
   * Drizzle's transaction of `node:sqlite` ends before a writer's Effect does.
   */
  readonly within?: (run: (layer: Store['layer']) => Promise<unknown>) => Promise<unknown>
}
const quoted = (value: unknown) =>
  value === null || value === undefined
    ? 'NULL'
    : typeof value === 'number'
      ? String(value)
      : `'${String(value).replaceAll("'", "''")}'`
const insert = (entity: Name, row: Row) =>
  `INSERT INTO "${entity}" VALUES (${[row.id, row.n, row.m, row.t, ...columns.map((_, index) => row.links[linksOf[entity][index]?.[0] ?? ''])].map(quoted).join(', ')})`

/** One write: a new `m` or `n` of a row, where one of its links leads now, or its delete. */
type Write =
  | {
      readonly k: 'link'
      readonly of: 'Doc' | 'Note'
      readonly id: string
      readonly at: string
      readonly to: string | null
    }
  | {
      readonly k: 'update'
      readonly of: 'Doc' | 'Note'
      readonly id: string
      readonly at: 'n' | 'm'
      readonly to: number
    }
  | { readonly k: 'delete'; readonly of: 'Note'; readonly id: string }

/** `row` as `write` leaves it. */
const leftBy = (write: Write, row: Row): Row =>
  write.k === 'delete'
    ? row
    : write.k === 'link'
      ? { ...row, links: { ...row.links, [write.at]: write.to } }
      : { ...row, [write.at]: write.to }
/** Every row as `write` leaves them, which is what its rule is judged over after it. */
const worldAfter = (world: World, write: Write): World => ({
  ...world,
  [write.of]:
    write.k === 'delete'
      ? world[write.of].filter(({ id }) => id !== write.id)
      : world[write.of].map(row => (row.id === write.id ? leftBy(write, row) : row)),
})
/**
 * Whether the rules let `asker` make `write`: they may see the row, its rule holds of it over the
 * rows as they are, and, where a row is left, over the rows as the write leaves them.
 */
const letsWrite = (plan: Plan, world: World, asker: Asker, write: Write): boolean => {
  const before = Model(plan, world, asker)
  const row = before.find(write.of, write.id)
  if (
    row === undefined ||
    !before.reads(write.of, row) ||
    !before.change(write.of, write.k).allows(row)
  )
    return false
  if (write.k === 'delete') return true
  const after = Model(plan, worldAfter(world, write), asker)
  return after.change(write.of, write.k).allows(leftBy(write, row))
}

const settled = <A>(effect: Effect.Effect<A, unknown, DrizzleDatabase>, store: Store) =>
  Effect.runPromise(Effect.exit(effect).pipe(Effect.provide(store.layer), Effect.provide(quiet)))
const tagOf = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) return 'done'
  const failed: Any = Option.getOrUndefined(Cause.findErrorOption(exit.cause))
  return failed?._tag === undefined ? `fault: ${Cause.pretty(exit.cause)}` : String(failed._tag)
}

const named = process.env['FOLDKIT_LOCALE_PG']
/** The server `FOLDKIT_LOCALE_PG` names, as CI does, in a schema of this file's own. */
const overServer = async (url: string): Promise<Store & { close: () => unknown }> => {
  const first = drizzleServer(url)
  await first.execute(sql.raw('DROP SCHEMA IF EXISTS torture_rules CASCADE'))
  await first.execute(sql.raw('CREATE SCHEMA torture_rules'))
  await first.$client.end()
  const within = new URL(url)
  within.searchParams.set('options', '-c search_path=torture_rules')
  const db = drizzleServer(within.toString())
  return {
    layer: databaseLayer(db),
    within: run => db.transaction(tx => run(databaseLayer(tx)), { isolationLevel: 'serializable' }),
    exec: statement => db.execute(sql.raw(statement)),
    rows: async entity => {
      const { rows } = await db.execute(
        sql.raw(`SELECT * FROM "${entity}" ORDER BY "id" COLLATE "C"`),
      )
      // `pg` hands a bigint back as text.
      return rows.map((row: Readonly<Record<string, unknown>>) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [
            key,
            (key === 'n' || key === 'm') && value !== null ? Number(value) : value,
          ]),
        ),
      )
    },
    tables: pg,
    close: async () => {
      await db.execute(sql.raw('DROP SCHEMA torture_rules CASCADE'))
      await db.$client.end()
    },
  }
}
const Stores: ReadonlyArray<readonly [string, () => Promise<Store & { close: () => unknown }>]> = [
  [
    'SQLite',
    async () => {
      const client = new DatabaseSync(':memory:')
      return {
        layer: databaseLayer(drizzle({ client })),
        exec: async statement => client.exec(statement),
        rows: async entity => client.prepare(`SELECT * FROM "${entity}" ORDER BY "id"`).all(),
        tables: lite,
        close: () => client.close(),
      }
    },
  ],
  [
    'Postgres',
    async () => {
      const client = await postgresOnDemand()
      const db = drizzlePg({ client })
      return {
        layer: databaseLayer(db),
        within: run =>
          db.transaction(tx => run(databaseLayer(tx)), { isolationLevel: 'serializable' }),
        exec: statement => client.exec(statement),
        rows: async entity =>
          (await client.query<Any>(`SELECT * FROM "${entity}" ORDER BY "id" COLLATE "C"`)).rows,
        tables: pg,
        close: () => client.close(),
      }
    },
  ],
  ...(named === undefined ? [] : [['Postgres, a server', () => overServer(named)] as const]),
]

/** `write` as the guarded writer is sent it. */
const send = (
  { Policy, Ruled }: ReturnType<typeof declare>,
  Db: Record<Name, AnyEntityBinding>,
  store: Store,
  asker: Asker,
  write: Write,
) => {
  const guarded = GuardServer.writer(
    Ruled[write.of],
    Policy,
    writer(Db[write.of], store.tables === pg ? { isolation: 'serializable' } : {}) as Any,
  )
  const context = {
    id: write.id,
    operation: Option.none(),
    request: 'torture',
    expect: Option.none(),
    when: Option.none(),
    principal: asker,
  }
  return write.k === 'delete'
    ? settled(guarded.delete(context as Any) as Any, store)
    : settled(
        guarded.update({
          ...context,
          entity: Ruled[write.of],
          values: write.k === 'update' ? { [write.at]: write.to } : {},
          increments: {},
          assignments: {},
          links:
            write.k === 'link'
              ? {
                  [write.at]: Option.map(Option.fromNullOr(write.to), id => ({
                    entity: targetOf(write.of, write.at),
                    id,
                  })),
                }
              : {},
        } as Any) as Any,
        store,
      )
}
/** What the store holds where `write` writes, as the write gives it. */
const heldAt = (write: Exclude<Write, { readonly k: 'delete' }>, stored: Any) => {
  if (write.k === 'update') return Number(stored[write.at] ?? NaN)
  return stored[columns[linksOf[write.of].findIndex(([link]) => link === write.at)]!]
}

const shown = (value: unknown) =>
  JSON.stringify(value, (_, each: unknown) =>
    typeof each === 'number' && !Number.isFinite(each) ? String(each) : each,
  )

describe.each(Stores)('%s', (dialect, open) => {
  let store: Awaited<ReturnType<typeof open>>
  beforeAll(async () => {
    store = await open()
    for (const entity of names) {
      await store.exec(
        `CREATE TABLE "${entity}" ("id" text primary key, "n" bigint not null, "m" bigint, "t" text, "a" text, "b" text, "c" text)`,
      )
    }
  }, 60_000)
  afterAll(() => store.close())

  const counts: Record<string, number> = {}
  const tally = (what: string) => {
    counts[what] = (counts[what] ?? 0) + 1
  }

  /** What is wrong with one round, in words; nothing where every reader agrees with the model. */
  const wrongIn = async (
    plan: Plan,
    world: World,
    askers: ReadonlyArray<Asker>,
    writes: ReadonlyArray<Write>,
  ): Promise<ReadonlyArray<string>> => {
    const wrong: Array<string> = []
    const declared = declare(plan)
    const { Policy, Ruled } = declared
    const Db = bound(declared, store.tables)
    for (const entity of names) {
      await store.exec(`DELETE FROM "${entity}"`)
      for (const row of world[entity]) await store.exec(insert(entity, row))
    }
    const entities = names.map(entity => Ruled[entity])
    const memory = Result.try(() => GuardServer.memory(Policy, entities))
    if (Result.isFailure(memory)) {
      if (!String(memory.failure).includes('reads another row')) throw memory.failure
      tally('rules memory refuses')
    }

    const sources = Object.fromEntries(
      names.map(entity => [
        entity,
        source(Db[entity], { filter: GuardServer.filter(Ruled[entity], Policy) as Any }),
      ]),
    ) as Record<Name, Any> // cast: every name is an entry
    const handled: Array<string> = []
    const touches = (['Doc', 'Note'] as const).flatMap(entity => {
      const made = Result.try(() =>
        GuardServer.mutation(
          touch[entity],
          {
            entity: Ruled[entity],
            policy: Policy,
            interaction: 'Update',
            id: (input: { readonly id: string }) => input.id,
            source: sources[entity],
          },
          ({ input }) => Effect.sync(() => (handled.push(input.id), { output: {} })),
        ),
      )
      if (Result.isSuccess(made)) return [{ entity, mutation: made.success as Any }]
      if (!String(made.failure).includes('reads another row')) throw made.failure
      return []
    })
    const served = RemoteServer.make<Asker, DrizzleDatabase>({
      entities: Object.values(sources),
      mutations: touches.map(({ mutation }) => mutation),
    })

    for (const asker of askers) {
      const model = Model(plan, world, asker)
      const who = Option.match(asker, { onNone: () => 'a visitor', onSome: shown })
      for (const [index, list] of Lists.entries()) {
        const exit = await settled(
          query(descriptors[index]!, { entity: Db[list.of] as Any })
            .run({ input: {}, window: { first: 50 }, principal: asker } as Any)
            .pipe(Effect.map((page: Any) => page.edges.map((edge: Any) => String(edge.id)))),
          store,
        )
        const said: Answer = Exit.isSuccess(exit)
          ? (exit.value as ReadonlyArray<string>)
          : tagOf(exit) === 'RemoteServerError'
            ? 'refused'
            : `fault: ${tagOf(exit)}`
        const meant: Answer = world[list.of]
          .filter(row => model.reads(list.of, row) && (list.keeps?.(row, model, world) ?? true))
          .map(({ id }) => id)
        tally(
          said === 'refused'
            ? 'lists refused'
            : meant.length === 0
              ? 'lists empty'
              : meant.length === world[list.of].length
                ? 'lists whole'
                : 'lists of some',
        )
        // A value no database takes may refuse the statement: nothing is shown, and that is said.
        const refusable = list.over.some(model.refusesRead)
        if (shown(said) !== shown(meant) && !(refusable && said === 'refused')) {
          wrong.push(
            `${list.name}, asked by ${who}: ${shown(said)}, and the rules say ${shown(meant)}`,
          )
        }
      }

      for (const entity of names) {
        const links = linksOf[entity]
        const exit = await settled(
          RemoteServer.handlers(served, asker).FoldkitRemoteRead({
            version: REMOTE_PROTOCOL_VERSION,
            requests: world[entity].map(({ id }) => ({
              entity,
              id,
              fields: [...links.map(([link]) => link), 't', 'may'],
            })),
          }) as Any,
          store,
        )
        if (Exit.isFailure(exit)) {
          tally('reads refused')
          if (![entity, ...links.map(([, to]) => to)].some(model.refusesRead))
            wrong.push(`${entity} read by ${who} failed: ${tagOf(exit)}`)
          continue
        }
        const read = new Map<string, Any>(
          (exit.value as Any).entities.map((each: Any) => [each.id, each.values]),
        )
        for (const row of world[entity]) {
          const values = read.get(row.id)
          if ((values !== undefined) !== model.reads(entity, row)) {
            wrong.push(`${row.id} read by ${who} is ${shown(values)}, and the rules say otherwise`)
          }
          if (values === undefined) continue
          const toldOf = (link: string, to: Name) => {
            const id = row.links[link] ?? null
            return id !== null && (model.showsAll(to) || seen(model, to, id) !== undefined)
              ? `${to}:${id}`
              : null
          }
          const text = model.showsText(entity, row)
          const right = {
            ...Object.fromEntries(links.map(([link, to]) => [link, toldOf(link, to)])),
            ...(text ? { t: row.t } : {}),
          }
          const { may, ...rest } = values
          tally(text ? 'members shown' : 'members hidden')
          if (shown(rest) !== shown(right)) {
            wrong.push(
              `${row.id} read by ${who} is ${shown(rest)}, and the rules say ${shown(right)}`,
            )
          }
          // Left out where it rests on what its reader is not shown: a link shown as none that
          // could be a hidden row's is one, and so is one that is none.
          const untold = links.flatMap(([link, to]) =>
            toldOf(link, to) === null && !model.showsAll(to) ? [link] : [],
          )
          const hint: Any = may.row.Update
          const unsaid = model.readsUnshown(entity, text, untold)
          tally(hint === undefined ? (unsaid ? 'may untold' : 'may undecided') : `may ${hint}`)
          if (
            unsaid
              ? hint !== undefined
              : hint === undefined
                ? !model.reachesOut(entity)
                : hint !== model.change(entity, 'update').allows(row)
          ) {
            wrong.push(
              `may of ${row.id} says ${hint} to ${who}, and the rules ${model.change(entity, 'update').allows(row)}`,
            )
          }
        }
      }

      if (Result.isSuccess(memory)) {
        const keyed = (entity: Name, row: Row) => ({
          id: row.id,
          n: row.n,
          m: row.m,
          t: row.t,
          ...Object.fromEntries(
            Object.entries(row.links).map(([link, id]) => [
              link,
              id === null ? null : `${targetOf(entity, link)}:${id}`,
            ]),
          ),
        })
        const readable: Any = await Effect.runPromise(
          (memory.success.readable as Any)(asker, (entity: Name, id: string) =>
            Option.map(Option.fromUndefinedOr(model.find(entity, id)), row => keyed(entity, row)),
          ),
        )
        for (const entity of names) {
          const said = world[entity].filter(row => readable(entity, keyed(entity, row)))
          const meant = world[entity].filter(row => model.reads(entity, row))
          tally(meant.length === 0 ? 'memory empty' : 'memory shows')
          if (shown(said) !== shown(meant)) {
            wrong.push(
              `memory, ${entity} asked by ${who}: ${shown(said.map(({ id }) => id))}, and the rules say ${shown(meant.map(({ id }) => id))}`,
            )
          }
        }
      }

      for (const { entity } of touches) {
        for (const row of world[entity]) {
          handled.length = 0
          const exit = await settled(
            RemoteServer.handlers(served, asker).FoldkitRemoteMutate({
              requestId: 'torture',
              mutation: `Touch${entity}`,
              input: { id: row.id },
            }) as Any,
            store,
          )
          const lets = model.reads(entity, row) && model.change(entity, 'update').allows(row)
          tally(lets ? 'handlers run' : 'handlers refused')
          // What refuses the statement that reads the row refuses the write with it.
          const refusable = [entity, ...linksOf[entity].map(([, to]) => to)].some(model.refusesRead)
          if (handled.length > 0 !== lets && !(lets && refusable && Exit.isFailure(exit)))
            wrong.push(
              `a handler’s write of ${row.id} by ${who} was ${tagOf(exit)}, and the rules say ${lets}`,
            )
        }
      }

      for (const write of writes) {
        const row = model.find(write.of, write.id)
        const exit = await send(declared, Db, store, asker, write)
        const told = tagOf(exit)
        // The row is read with its links, each under the rule of the row it leads to, and written
        // under its own.
        const refusable =
          model.change(write.of, write.k).refuses() ||
          [write.of, ...linksOf[write.of].map(([, to]) => to)].some(model.refusesRead)
        const stored = (await store.rows(write.of)).find(each => each.id === write.id)
        const was =
          write.k === 'delete' || row === undefined
            ? undefined
            : write.k === 'link'
              ? row.links[write.at]
              : row[write.at]
        const moves = write.k === 'delete' || (row !== undefined && was !== write.to)
        const landed =
          write.k === 'delete'
            ? row !== undefined && stored === undefined
            : stored !== undefined && moves && heldAt(write, stored) === write.to
        if (landed) {
          tally(`${write.k} landed`)
          if (!letsWrite(plan, world, asker, write)) {
            wrong.push(`${shown(write)} by ${who} landed, and the rules refuse it`)
          }
        } else if (moves && row !== undefined) {
          tally(`${write.k} refused`)
          if (
            letsWrite(plan, world, asker, write) &&
            !(refusable && told === 'RemoteServerError')
          ) {
            wrong.push(`${shown(write)} by ${who} was ${told}, and the rules let it`)
          }
        }
        if (told.startsWith('fault') || (told === 'RemoteServerError' && !refusable)) {
          wrong.push(`${shown(write)} by ${who} failed: ${told}`)
        }
        if (landed && row !== undefined) {
          await store.exec(`DELETE FROM "${write.of}" WHERE "id" = '${write.id}'`)
          await store.exec(insert(write.of, row))
        }
      }
    }
    return wrong
  }

  const walk = async (twice: boolean) => {
    const wrong: Array<string> = []
    for (let round = 0; round < ROUNDS; round++) {
      const draw = drawer(SEED + round * 7919)
      const plan = drawPlan(draw, twice)
      const world = drawWorld(draw)
      const askers = [drawAsker(draw), drawAsker(draw), drawAsker(draw)]
      const row = (of: Name) => idOf(of, draw.pick([0, 1, 2, 3, 4]))
      const update = (of: 'Doc' | 'Note'): Write => ({
        k: 'update',
        of,
        id: row(of),
        at: draw.pick(['n', 'm'] as const),
        to: draw.pick(integers),
      })
      /** A link led to another row, to none, or to the row it is of. */
      const relink = (of: 'Doc' | 'Note'): Write => {
        const id = row(of)
        const [at, to] = draw.pick(linksOf[of])
        const roll = draw.next()
        return {
          k: 'link',
          of,
          id,
          at,
          to: roll < 0.15 ? null : to === of && roll < 0.5 ? id : row(to),
        }
      }
      const writes: ReadonlyArray<Write> = [
        update('Doc'),
        update('Note'),
        { k: 'delete', of: 'Note', id: row('Note') },
        { k: 'delete', of: 'Note', id: row('Note') },
        relink('Doc'),
        relink('Note'),
      ]
      const found = await wrongIn(plan, world, askers, writes)
      if (found.length > 0)
        wrong.push(`round ${round}: ${found.join('\n  ')}\n  ${shown(plan)}\n  ${shown(world)}`)
    }
    const report = process.env['SQL_TORTURE_REPORT']
    if (report !== undefined) {
      appendFileSync(report, `guard ${dialect} ${SEED} ${ROUNDS} ${shown(counts)}\n`)
    }
    expect(wrong.slice(0, 5), `${wrong.length} of ${ROUNDS} rounds, seed ${SEED}`).toEqual([])
  }
  it('answers each shape written out, by itself, under not and under isNull', async () => {
    const wrong: Array<string> = []
    for (const { term, whole, ...answers } of shapes) {
      for (const [letter, wrap] of askedAs) {
        const plan = shapePlan(wrap(term))
        for (const who of ['bare', 'full'] as const) {
          const model = Model(plan, shapeWorld, Option.some(shapeAskers[who]))
          const judged = shapeWorld.Doc.map(row => model.reads('Doc', row))
          const written = [...answers[who]].map(each => each === letter)
          if (shown(judged) !== shown(written))
            wrong.push(`the judge, ${letter} of ${shown(term)} for ${who}: ${shown(judged)}`)
          if (model.refusesRead('Doc') !== (whole && who === 'bare'))
            wrong.push(`the judge, whether ${shown(term)} is refused ${who} whole`)
        }
        const askers = Object.values(shapeAskers).map(each => Option.some(each))
        const found = await wrongIn(plan, shapeWorld, askers, [])
        if (found.length > 0) wrong.push(`${letter} of ${shown(term)}: ${found.join('\n  ')}`)
      }
    }
    expect(wrong).toEqual([])
  }, 600_000)
  /** The store holding `world`, and what sends it a write under `plan`. */
  const serving = async (plan: Plan, world: World) => {
    const declared = declare(plan)
    const Db = bound(declared, store.tables)
    for (const entity of names) {
      await store.exec(`DELETE FROM "${entity}"`)
      for (const row of world[entity]) await store.exec(insert(entity, row))
    }
    return { declared, Db }
  }
  for (const { title, writes, ...rest } of writtenOut) {
    it(`a write written out: ${title}`, async () => {
      const { declared, Db } = await serving(writtenPlan(rest), writtenWorld(rest))
      const said: Array<string> = []
      for (const [write] of writes)
        said.push(tagOf(await send(declared, Db, store, writtenAsker, write)))
      expect(said).toEqual(writes.map(([, lands]) => (lands ? 'done' : 'Forbidden')))
    })
  }
  /** One handler that makes both writes in its own transaction, and gives up where one is refused, or does not. */
  const inOneHandler = async (
    { writes, ...rest }: Pick<Written, 'rule' | 'docs' | 'writes'>,
    within: NonNullable<Store['within']>,
    givesUp: boolean,
  ) => {
    const { declared, Db } = await serving(writtenPlan(rest), writtenWorld(rest))
    const said: Array<string> = []
    const Both = Mutation.make('Both', { Input: Schema.Struct({}), Output: {} })
    const served = RemoteServer.make<Asker, DrizzleDatabase>({
      entities: [],
      mutations: [
        RemoteServer.mutation(Both, ({ principal }) =>
          Effect.as(
            Effect.promise(() =>
              within(async layer => {
                for (const [write] of writes) {
                  const told = tagOf(
                    await send(declared, Db, { ...store, layer }, principal, write),
                  )
                  said.push(told)
                  if (givesUp && told !== 'done') throw new Error('the handler gives up')
                }
              }).catch(error => {
                if (!String(error).includes('gives up')) throw error
              }),
            ),
            { output: {} },
          ),
        ),
      ],
    })
    const exit = await settled(
      RemoteServer.handlers(served, writtenAsker).FoldkitRemoteMutate({
        requestId: 'torture',
        mutation: 'Both',
        input: {},
      }) as Any,
      store,
    )
    expect(tagOf(exit)).toBe('done')
    return { said, docs: (await store.rows('Doc')).map(({ id, m }) => [id, m]) }
  }
  it('two writes in one handler’s transaction: the second is judged over what the first left', async () => {
    if (store.within === undefined) return expect(dialect).toBe('SQLite')
    const three: Term = {
      k: 'op',
      op: 'eq',
      args: [
        { k: 'row', via: ['parent'], at: 'm' },
        { k: 'lit', value: 3 },
      ],
    }
    const m = (id: string, to: number): Write => ({ k: 'update', of: 'Doc', id, at: 'm', to })
    const docs = (a: number, b: number): Written['docs'] => [
      ['a', a, 'b'],
      ['b', b, 'c'],
      ['c', 3, null],
    ]
    const opens = {
      rule: three,
      docs: docs(1, 7),
      writes: [
        [m('b', 3), true],
        [m('a', 9), true],
      ],
    } satisfies Pick<Written, 'rule' | 'docs' | 'writes'>
    const shuts = {
      rule: three,
      docs: docs(1, 3),
      writes: [
        [m('b', 7), true],
        [m('a', 9), false],
      ],
    } satisfies Pick<Written, 'rule' | 'docs' | 'writes'>
    const left = (a: number, b: number) => [
      ['a', a],
      ['b', b],
      ['c', 3],
    ]
    for (const givesUp of [true, false])
      expect(await inOneHandler(opens, store.within, givesUp)).toEqual({
        said: ['done', 'done'],
        docs: left(9, 3),
      })
    // A refusal undoes its own write. The first goes with it only where the handler gives up.
    const said = ['done', 'Forbidden']
    expect(await inOneHandler(shuts, store.within, true)).toEqual({ said, docs: left(1, 3) })
    expect(await inOneHandler(shuts, store.within, false)).toEqual({ said, docs: left(1, 7) })
  })
  describe('a delete that clears a link, held to the rule of each row it leads from', () => {
    beforeAll(async () => {
      await store.exec('CREATE TABLE "Folder" ("id" text primary key, "m" bigint)')
      await store.exec('CREATE TABLE "Page" ("id" text primary key, "m" bigint, "folder" text)')
    })
    /** What a delete of the folder says, and the folder of its one page after it. */
    const cleared = async (
      rule: (Page: Any, Folder: Any) => Any,
      m: number,
      by: { readonly authorizedBy?: 'parent' } = {},
    ) => {
      const Whole = Schema.Struct({ id: Schema.String, m: Schema.NullOr(Schema.Int) })
      const plain = { Folder: Entity.define('Folder', Whole), Page: Entity.define('Page', Whole) }
      const Files: Any = Entity.relate(plain, {
        Page: {
          folder: Relation.one(plain.Folder, { ...optional, onDelete: 'setNull', ...by } as Any),
        },
      })
      const G: Any = Guards.declare(
        'Clears',
        Principal,
        guard => ({ rule: guard.row(Files.Page, () => rule(Files.Page, Files.Folder)) }),
        { key: user => user.id, unguarded: 'allow' },
      )
      const Policy: Any = GuardPolicy.implement(G, {} as Any)
      const Page = Files.Page.pipe(Guards.attach(G, { row: { Update: [G.rule] } } as Any))
      const Folder = Files.Folder.pipe(
        Guards.attach(G, { row: { Delete: [Guards.anyone] } } as Any),
      )
      const make: Any = store.tables === pg ? pgTable : sqliteTable
      const [word, number]: ReadonlyArray<Any> =
        store.tables === pg
          ? [pgText, (name: string) => pgBigint(name, { mode: 'number' })]
          : [text, integer]
      const visible: Any = GuardDrizzle.visible(Policy, [Folder, Page])
      const pages = make('Page', {
        id: word('id').primaryKey(),
        m: number('m'),
        folder: word('folder'),
      })
      const Db: Any = bind(
        { Folder, Page } as Any,
        {
          Folder: {
            table: make('Folder', { id: word('id').primaryKey(), m: number('m') }),
            visible: visible.Folder,
          },
          Page: {
            table: pages,
            visible: visible.Page,
            relations: { folder: { field: pages.folder } },
          },
        } as Any,
      )
      await store.exec('DELETE FROM "Page"')
      await store.exec('DELETE FROM "Folder"')
      await store.exec(`INSERT INTO "Folder" VALUES ('f', 3)`)
      await store.exec(`INSERT INTO "Page" VALUES ('p', ${m}, 'f')`)
      const guarded: Any = GuardServer.writer(
        Folder,
        Policy,
        writer(Db.Folder, store.tables === pg ? { isolation: 'serializable' } : {}) as Any,
        { children: by.authorizedBy === undefined ? [Page] : [] },
      )
      const exit = await settled(
        guarded.delete({
          id: 'f',
          operation: Option.none(),
          request: 'torture',
          expect: Option.none(),
          when: Option.none(),
          principal: writtenAsker,
        }),
        store,
      )
      const rows = await store.rows('Page' as Name) // cast: this test's own table
      return [tagOf(exit), rows.map(({ folder }) => folder)]
    }
    const stays = ['Forbidden', ['f']]
    const clears = ['done', [null]]
    const linked = (Page: Any) => Expr.isNotNull(Page.relations.folder)
    const ofFolder = (Page: Any, Folder: Any) =>
      Expr.eq(Expr.path(Page.relations.folder, Folder.fields.m), 3)

    it('lands where the rule holds before and after, and not where it does not before', async () => {
      const three = (Page: Any) => Expr.eq(Page.fields.m, 3)
      expect(await cleared(three, 3)).toEqual(clears)
      expect(await cleared(three, 7)).toEqual(stays)
      expect(await cleared((Page: Any) => Expr.not(linked(Page)), 3)).toEqual(stays)
    })
    it('stays where the rule asks for the link', async () => {
      expect(await cleared(linked, 3)).toEqual(stays)
    })
    it('stays where the rule reads the folder that goes', async () => {
      expect(await cleared(ofFolder, 3)).toEqual(stays)
    })
    it('lands by the folder’s own rule where the link says `authorizedBy: parent`', async () => {
      expect(await cleared(ofFolder, 3, { authorizedBy: 'parent' })).toEqual(clears)
    })
  })
  it('a new row that points at itself is judged by its own values', async () => {
    const link: Term = { k: 'linked', link: 'parent' }
    const insertBy = async (body: Term) => {
      const rule: ReadonlyArray<Rule> = [{ k: 'row', body }]
      const { declared, Db } = await serving(
        writtenPlan({ rule: link }, rule),
        writtenWorld({ docs: [] }),
      )
      const { Policy, Ruled } = declared
      const guarded = GuardServer.writer(
        Ruled.Doc,
        Policy,
        writer(Db.Doc, store.tables === pg ? { isolation: 'serializable' } : {}) as Any,
      )
      const exit = await settled(
        guarded.insert({
          entity: Ruled.Doc,
          id: 'a',
          values: { n: 1, m: 3, t: null },
          links: { parent: Option.some({ entity: 'Doc', id: 'a' }) },
          operation: Option.none(),
          request: 'torture',
          principal: writtenAsker,
        } as Any) as Any,
        store,
      )
      return [tagOf(exit), (await store.rows('Doc')).map(({ id, c }) => [id, c])]
    }
    const landed = ['done', [['a', 'a']]]
    const refused = ['Forbidden', []]
    expect(await insertBy(link)).toEqual(landed)
    expect(await insertBy({ k: 'op', op: 'not', args: [link] })).toEqual(refused)
  })
  it('shows each asker, and lets them change, what the rules say', () => walk(false), 600_000)
  it('and where a rule follows an Entity back to itself', () => walk(true), 600_000)
  describe('a write whose rule asks each note of a sum past the safe range (seed 267150169)', () => {
    const past: Term = {
      k: 'op',
      op: 'not',
      args: [
        {
          k: 'exists',
          via: [],
          from: 'Note',
          link: 'doc',
          where: [
            {
              k: 'op',
              op: 'gt',
              args: [
                {
                  k: 'op',
                  op: 'sub',
                  args: [
                    { k: 'asker', at: 'level' },
                    { k: 'asker', at: 'n' },
                  ],
                },
                { k: 'row', via: [], at: 'm' },
              ],
            },
          ],
        },
      ],
    }
    const plan = writtenPlan({ rule: past })
    const world = writtenWorld({ docs: [['a', 3, null]] })
    const asker: Asker = Option.map(writtenAsker, who => ({
      ...who,
      n: Number.MAX_SAFE_INTEGER,
      level: -1,
    }))
    const write: Write = { k: 'update', of: 'Doc', id: 'a', at: 'm', to: 7 }
    it('may be refused with its statement, though its doc has no note to ask', async () => {
      expect(await wrongIn(plan, world, [asker], [write])).toEqual([])
    })
    // MetaKit's SQL lowering and `decided` of foldkit-remote-drizzle write no constant evaluation
    // refuses, wherever it stands. Evaluation asks it of no row here.
    it.fails('lands, as evaluation has it, where the doc has no note', async () => {
      const { declared, Db } = await serving(plan, world)
      expect(tagOf(await send(declared, Db, store, asker, write))).toBe('done')
    })
  })
  it('and where a doc’s rule may come back to the doc written', async () => {
    const wrong: Array<string> = []
    for (let round = 0; round < ROUNDS; round++) {
      const draw = drawer(SEED + round * 7919 + 1)
      const drawn = drawWorld(draw)
      const world: World = {
        ...drawn,
        Doc: drawn.Doc.map(row =>
          draw.next() < 0.5 ? { ...row, links: { ...row.links, parent: row.id } } : row,
        ),
      }
      const writes = drawn.Doc.flatMap(({ id }): ReadonlyArray<Write> => [
        { k: 'update', of: 'Doc', id, at: 'm', to: draw.pick(integers) },
        { k: 'link', of: 'Doc', id, at: 'parent', to: draw.pick([null, id, id, 'd0', 'd1', 'd2']) },
      ])
      const plan = writtenPlan({ rule: drawBack(draw) })
      const found = await wrongIn(plan, world, [writtenAsker], writes)
      if (found.length > 0)
        wrong.push(`round ${round}: ${found.join('\n  ')}\n  ${shown(plan)}\n  ${shown(world)}`)
    }
    expect(wrong.slice(0, 5), `${wrong.length} of ${ROUNDS} rounds, seed ${SEED}`).toEqual([])
  }, 600_000)
})

/** Every row as a delete of the doc `id` leaves them, each link to it cleared. */
const worldWithout = (world: World, id: string): World => {
  const cleared = (link: string) => (row: Row) =>
    row.links[link] === id ? { ...row, links: { ...row.links, [link]: null } } : row
  return {
    ...world,
    Doc: world.Doc.filter(row => row.id !== id).map(cleared('parent')),
    Note: world.Note.map(cleared('doc')),
  }
}
/** The rows a delete of the doc `id` clears a link of. */
const clearedOf = (world: World, id: string) => [
  ...world.Doc.filter(row => row.id !== id && row.links['parent'] === id).map(
    row => ['Doc', 'parent', row] as const,
  ),
  ...world.Note.filter(row => row.links['doc'] === id).map(row => ['Note', 'doc', row] as const),
]

// Only child-authorized links ask the child's update rule. Each cleared row may also be read to report it.
const mayRefuseDelete = (model: Model, by: Clearing) =>
  model.change('Doc', 'delete').refuses() ||
  model.refusesRead('Doc') ||
  model.refusesRead('Note') ||
  (by.parent === 'child' && model.change('Doc', 'link').refuses()) ||
  (by.doc === 'child' && model.change('Note', 'link').refuses())

it.each(shapes.filter(shape => shape.whole))(
  'a sum past the safe range under exists can refuse a delete independently of an update (seed 169046968)',
  ({ term }) => {
    const { rules } = shapePlan(term)
    const { write: past } = rules.Doc
    const open = rules.Note
    const judge = (doc: Ruled) =>
      Model(
        { unguarded: 'allow', rules: { ...rules, Doc: doc } },
        shapeWorld,
        Option.some(shapeAskers.bare),
      )
    const deleting = judge({ ...open, remove: past })
    const updating = judge({ ...open, write: past, remove: open.write })
    const byParent = { parent: 'parent', doc: 'parent' } as const
    expect(mayRefuseDelete(deleting, byParent)).toBe(true)
    expect(mayRefuseDelete(updating, byParent)).toBe(false)
    expect(mayRefuseDelete(updating, { ...byParent, parent: 'child' })).toBe(true)
  },
)

/**
 * A delete that clears links is an update of each row it unlinks (docs/guard.md): each is held to
 * its own Update rule over the rows as they were and as the delete leaves them all, unless the link
 * says that who may delete the doc may clear it. One that fails keeps every row as it was.
 */
describe.each([
  ...Stores,
  [
    'D1',
    async () => {
      const client = new DatabaseSync(':memory:')
      return {
        layer: databaseLayer(drizzleD1(liteD1(client))),
        exec: async (statement: string) => client.exec(statement),
        rows: async (entity: Name) =>
          client.prepare(`SELECT * FROM "${entity}" ORDER BY "id"`).all(),
        tables: lite,
        close: () => client.close(),
      }
    },
  ],
] satisfies typeof Stores)('%s, a delete that clears links', (_, open) => {
  let store: Awaited<ReturnType<typeof open>>
  beforeAll(async () => {
    store = await open()
    for (const entity of names)
      await store.exec(
        `CREATE TABLE "${entity}" ("id" text primary key, "n" bigint not null, "m" bigint, "t" text, "a" text, "b" text, "c" text)`,
      )
  }, 60_000)
  afterAll(() => store.close())

  it('lands where each row it unlinks may be left so, and leaves every row where one may not', async () => {
    const wrong: Array<string> = []
    const counts = { landed: 0, clears: 0, before: 0, after: 0, parent: 0 }
    const least = ROUNDS / 12
    const walk = walkUntil(ROUNDS, () => ({
      'landed, clearing a link by its own rule': [counts.clears, least],
      'refused by a row as it was': [counts.before, least],
      'refused by a row as it is left': [counts.after, least],
      'landed where only the doc’s rule was asked': [counts.parent, least],
    }))
    for (const round of walk) {
      const draw = drawer(SEED + round * 7919 + 2)
      const { next, pick } = draw
      const by = {
        parent: pick(['child', 'child', 'parent'] as const),
        doc: pick(['child', 'child', 'parent'] as const),
      }
      const anyone: Rule = {
        k: 'row',
        body: { k: 'op', op: 'isNotNull', args: [{ k: 'row', via: [], at: 'id' }] },
      }
      const ruled = (entity: 'Doc' | 'Note'): Ruled => {
        const row = (): Rule => ({
          k: 'row',
          body: entity === 'Doc' && next() < 0.4 ? drawBack(draw) : drawBody(draw, entity, 2, true),
        })
        return {
          read: next() < 0.6 ? Option.none() : Option.some([row(), row()]),
          write: next() < 0.25 ? [anyone] : [row(), ...(next() < 0.6 ? [row()] : [])],
          remove: next() < 0.7 ? [anyone] : [row()],
          text: Option.none(),
          always: [],
        }
      }
      const free: Ruled = {
        read: Option.none(),
        write: [anyone],
        text: Option.none(),
        always: [],
      }
      const plan: Plan = {
        unguarded: 'allow',
        rules: { Org: free, User: free, Doc: ruled('Doc'), Note: ruled('Note') },
      }
      const world = drawWorld(draw)
      const asker = drawAsker(draw)
      const declared = declare(plan, clearing(by))
      const { Policy, Ruled } = declared
      const Db = bound(declared, store.tables)
      const guarded = GuardServer.writer(
        Ruled.Doc,
        Policy,
        writer(Db.Doc, store.tables === pg ? { isolation: 'serializable' } : {}) as Any,
        {
          children: [
            ...(by.parent === 'child' ? [Ruled.Doc] : []),
            ...(by.doc === 'child' ? [Ruled.Note] : []),
          ],
        },
      )
      const fill = async (rows: World) => {
        for (const entity of names) {
          await store.exec(`DELETE FROM "${entity}"`)
          for (const row of rows[entity]) await store.exec(insert(entity, row))
        }
        return shown([await store.rows('Doc'), await store.rows('Note')])
      }
      const was = Model(plan, world, asker)
      const remove = was.change('Doc', 'delete')
      /** Whether the rules let the delete, and which stops it. */
      const judged = (doc: Row) => {
        const left = Model(plan, worldWithout(world, doc.id), asker)
        if (!was.reads('Doc', doc)) return 'hidden'
        if (!remove.allows(doc)) return 'kept'
        const held = clearedOf(world, doc.id).filter(([, link]) => by[link] === 'child')
        if (held.some(([entity, , row]) => !was.change(entity, 'link').allows(row))) return 'before'
        return held.every(([entity, link, row]) =>
          left.change(entity, 'link').allows({ ...row, links: { ...row.links, [link]: null } }),
        )
          ? 'lands'
          : 'after'
      }
      const refusable = mayRefuseDelete(was, by)
      for (const doc of world.Doc) {
        const right = await fill(worldWithout(world, doc.id))
        const before = await fill(world)
        const exit = await settled(
          guarded.delete({
            id: doc.id,
            operation: Option.none(),
            request: 'torture',
            expect: Option.none(),
            when: Option.none(),
            principal: asker,
          } as Any) as Any,
          store,
        )
        const said = Exit.isSuccess(exit) ? String((exit.value as Any)._tag) : tagOf(exit)
        const now = shown([await store.rows('Doc'), await store.rows('Note')])
        const meantFor = judged(doc)
        const cleared = clearedOf(world, doc.id)
        const fault = (what: string) =>
          wrong.push(
            `round ${round}: delete of ${doc.id} ${what}: said ${said}; the rules ${meantFor}; by ${shown(by)}\n  asked by ${shown(asker)}\n  ${shown(plan.rules)}\n  ${shown(world)}`,
          )
        if (now !== (said === 'Deleted' ? right : before)) fault(`left ${now}`)
        if (said === 'Deleted') {
          counts.landed++
          if (meantFor !== 'lands') fault('landed')
          if (cleared.some(([, link]) => by[link] === 'child')) counts.clears++
          else if (cleared.length > 0) counts.parent++
          const told = (exit as Any).value.cleared.map((each: Any) => `${each.entity}:${each.id}`)
          const meant = cleared
            .filter(([entity, , row]) => was.reads(entity, row))
            .map(([entity, , { id }]) => `${entity}:${id}`)
          if (shown(told.sort()) !== shown(meant.sort()))
            fault(`told of ${shown(told)}, where ${shown(meant)} may be seen`)
        } else {
          if (said === 'RemoteServerError' && refusable) continue
          if (meantFor === 'before' || meantFor === 'after') counts[meantFor]++
          if (meantFor === 'lands') fault('was refused')
          const refusal =
            meantFor === 'hidden'
              ? 'Absent'
              : Option.isNone(asker)
                ? 'Unauthenticated'
                : 'Forbidden'
          if (said !== refusal && meantFor !== 'lands') fault(`was not ${refusal}`)
        }
      }
    }
    expect(wrong.slice(0, 5), `${wrong.length} faults, seed ${SEED}`).toEqual([])
    expect(walk.short()).toEqual([])
  }, 600_000)
})

it('the judge lets the writes written out, and refuses them, as they say', () => {
  for (const { title, writes, ...rest } of writtenOut) {
    let world = writtenWorld(rest)
    const said = writes.map(([write]) => {
      const lands = letsWrite(writtenPlan(rest), world, writtenAsker, write)
      if (lands) world = worldAfter(world, write)
      return lands
    })
    expect(said, title).toEqual(writes.map(([, lands]) => lands))
  }
})

it('a rule of a create reads no other row, so none asks whether the row it points at is there', () => {
  const past = ['m', 'id'].map((at): Term => ({ k: 'row', via: ['parent'], at }))
  const bodies: ReadonlyArray<Term> = [
    ...past.map((term): Term => ({ k: 'op', op: 'isNull', args: [term] })),
    { k: 'exists', via: [], from: 'Doc', link: 'parent', where: [] },
  ]
  for (const body of bodies) {
    const plan = writtenPlan({ rule: { k: 'linked', link: 'parent' } }, [{ k: 'row', body }])
    expect(() => declare(plan)).toThrow(/Create names g\d+, which reads another row/)
  }
})

it('two tables of one name in two schemas are two tables, each read as its own', async () => {
  const [ours, theirs] = [
    pgSchema('ours').table('Rows', pgRow),
    pgSchema('theirs').table('Rows', pgRow),
  ]
  const base = {
    Org: Entity.define('Org', Schema.Struct(Fields)),
    Doc: Entity.define('Doc', Schema.Struct(Fields)),
  }
  const Pair = Entity.relate(base, { Doc: { org: Relation.one(base.Org, optional) } })
  const over = (body: () => Any) => {
    const G = Guards.declare('Schemas', Principal, guard => ({ rule: guard.row(Pair.Doc, body) }), {
      key: user => user.id,
      unguarded: 'allow',
    })
    const Policy = GuardPolicy.implement(G, {})
    const Doc = Pair.Doc.pipe(Guards.attach(G, { row: { Read: [G.rule] } }))
    return bind(
      { Org: Pair.Org, Doc },
      {
        Org: { table: theirs },
        Doc: {
          table: ours,
          visible: GuardDrizzle.visible(Policy, [Doc]).Doc,
          relations: { org: { field: ours.a } },
        },
      },
    ).Doc
  }
  const client = await PGlite.create()
  const row = `("id" text primary key, "n" bigint not null, "m" bigint, "t" text, "a" text, "b" text, "c" text)`
  // Each doc's own `n` is the other's org's: read off the wrong table, the answer turns over.
  await client.exec(`
    CREATE SCHEMA ours; CREATE TABLE ours."Rows" ${row};
    CREATE SCHEMA theirs; CREATE TABLE theirs."Rows" ${row};
    INSERT INTO ours."Rows" VALUES ('in', 0, null, null, 'one'), ('out', 1, null, null, 'none'), ('free', 1, null, null, null);
    INSERT INTO theirs."Rows" VALUES ('one', 1), ('none', 0)`)
  const { org } = Pair.Doc.relations
  const seenBy = (body: () => Any) =>
    Effect.runPromise(
      source(over(body))
        .read({ ids: ['in', 'out', 'free'], fields: ['n'], principal: Option.none() })
        .pipe(
          Effect.map(records => records.map(({ id }) => id).sort()),
          Effect.provide(databaseLayer(drizzlePg({ client }))),
        ),
    )
  try {
    expect(await seenBy(() => Expr.eq(Expr.path(org, Pair.Org.fields.n), 1))).toEqual(['in'])
    expect(await seenBy(() => Expr.isNull(Expr.path(org, Pair.Org.fields.n)))).toEqual(['free'])
  } finally {
    await client.close()
  }
}, 60_000)

it('a path to a number that may be null is compared as a number', () => {
  const org = Expr.path(Domain.Doc.relations.org, Domain.Org.fields.m)
  expect(() => Expr.lt(org, 3)).not.toThrow()
})
