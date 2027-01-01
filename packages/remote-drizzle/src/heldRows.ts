/**
 * Holding a write's rule until the write commits, on Postgres at read committed, where each
 * statement sees what had committed when it began: the rows of other tables the rule read are locked
 * (`for share`), so whoever would change or delete one waits until this write is done.
 *
 * A lock holds a row that is there, and nothing holds one that is not. So this is enough only for a
 * rule no new row can make false: `restsOnMissing` says why another is not one.
 */
import { getTableName, sql, type SQL } from 'drizzle-orm'
import { Match, Option } from 'effect'
import {
  Query,
  dependenciesOf,
  type AnyQuery,
  type OneRelation,
  type Predicate,
  type Reach,
} from 'foldkit-entity'
import { RowRequirement } from 'foldkit-remote-server'
import { Bool, Eq, Node, Opt, Ord, Path, Str } from '@doeixd/metakit'
import { compilePredicates } from './compile.js'
import { children } from './nodes.js'
import { amongRows, pointsAt } from './pointsAt.js'
import {
  atRow,
  columnFor,
  linkOf,
  opened,
  reachedTable,
  viewerAt,
  type CompileTarget,
} from './target.js'

/** Operations that give null for a null: a row that appears can turn no answer of theirs from true to false. */
const strict: ReadonlySet<Node.AnyOp> = new Set<Node.AnyOp>([
  Eq.equalsOp,
  Eq.amongOp,
  Ord.ltOp,
  Ord.lteOp,
  Ord.gtOp,
  Ord.gteOp,
  Str.ltOp,
  Str.lteOp,
  Str.gtOp,
  Str.gteOp,
  Str.containsOp,
  Str.lowerAsciiOp,
])

/** A place a rule reads another row, as it is written: `parent.m`, `viewer.team`, `Hold.folder`. */
const placeOf = (reached: Reach): string =>
  Match.valueTags(reached, {
    Path: ({ via, field }) => [...via.map(({ key }) => key), field.key].join('.'),
    ViewerPath: ({ via, field }) => ['viewer', ...via.map(({ key }) => key), field.key].join('.'),
    Exists: ({ relation }) => `${relation.owner.name}.${relation.key}`,
  })

const naming = (reaches: ReadonlyArray<Reach>): string =>
  [...new Set(reaches.map(placeOf))].map(place => `"${place}"`).join(', ')

/** The places `body` reads other rows, each once. */
export const placesOf = (body: AnyQuery): string => naming(Query.dependencies(body).reaches)

/** Which answer of a part, once given, must stay for the rule to: that it is true, that it is false, or any. */
type Kept = 'true' | 'false' | 'any'
const flipped = { true: 'false', false: 'true', any: 'any' } as const

const restsIn = (rule: Predicate): Option.Option<string> => {
  const reaches = new Map<Node.Node, Reach>(
    dependenciesOf(rule).reaches.map(reached => [Path.nodeOf(reached.expr), reached] as const),
  )
  const readIn = (node: Node.Node): ReadonlyArray<Reach> => {
    const reached = reaches.get(node)
    return reached === undefined ? children(node).flatMap(readIn) : [reached]
  }
  const asked = (node: Node.Node, kept: Kept): Option.Option<string> => {
    const reached = reaches.get(node)
    if (reached !== undefined)
      return Match.valueTags(reached, {
        Path: () => Option.none(),
        ViewerPath: () => Option.none(),
        Exists: ({ relation }) =>
          kept === 'true'
            ? Option.none()
            : Option.some(
                `it can hold because no ${relation.owner.name} points at a row by "${relation.key}"`,
              ),
      })
    if (readIn(node).length === 0) return Option.none()
    const under = (kept: Kept) => Option.firstSomeOf(children(node).map(each => asked(each, kept)))
    if (Node.$is('Call')(node)) {
      if (node.op === Bool.andOp || node.op === Bool.orOp) return under(kept)
      if (node.op === Bool.notOp) return under(flipped[kept])
      if (strict.has(node.op)) return under('any')
      if (node.op === Opt.isNullOp)
        return kept === 'false'
          ? under('any')
          : Option.some(`it can hold because ${naming(readIn(node))} is null, as it is of no row`)
    }
    return Option.some(`it gives ${naming(readIn(node))} to an operation that may take a null`)
  }
  return asked(Path.nodeOf(rule), 'true')
}

/**
 * Why `body` may hold because a row is missing, if it may: an insert, which no lock on rows stops,
 * can then make it false. A path that reaches no row reads null, and a comparison, `and`, `or` and
 * `not` keep null apart from true: a rule that holds with a null there holds whatever is read later.
 */
export const restsOnMissing = (body: AnyQuery): Option.Option<string> =>
  Option.firstSomeOf(body.where.map(restsIn))

/** The rows of one table a rule reads: `ids` is a JSON list of their ids, asked of the row it judges. */
interface Read {
  readonly target: CompileTarget
  readonly ids: SQL
}

/** A rule to hold until the write commits, and the rows it is decided by. */
export interface Holding {
  readonly holds: SQL
  readonly reads: ReadonlyArray<Read>
}

type Reading = (at: CompileTarget) => SQL

/** Every row of another table `body` reads, each way it is reached once. */
const readsOf = (
  body: AnyQuery,
  target: CompileTarget,
  input: Readonly<Record<string, unknown>>,
  rule: string,
): ReadonlyArray<Read> => {
  const found = new Map<string, Read>()
  const idOf: Reading = at => sql`cast(${columnFor(at, 'id', rule)} as text)`
  /** The row each relation of `via` reaches from `start`, one after the other. */
  const along = (
    from: string,
    start: CompileTarget,
    via: ReadonlyArray<OneRelation>,
    read: (via: ReadonlyArray<OneRelation>, of: Reading) => SQL,
  ) => {
    let at = start
    let name = from
    for (const [index, relation] of via.entries()) {
      at = reachedTable(at, relation.target().identity, rule)
      name = `${name}/${relation.key}`
      found.set(name, {
        target: at,
        ids: sql`json_build_array(${read(via.slice(0, index + 1), idOf)})`,
      })
    }
  }
  const fromRow = (via: ReadonlyArray<OneRelation>, of: Reading) => atRow(target, via, of, rule)
  for (const [index, reached] of Query.dependencies(body).reaches.entries())
    Match.valueTags(reached, {
      Path: ({ via }) => along('row', target, via, fromRow),
      ViewerPath: ({ viewer, via }) => {
        const asking = Option.flatMap(
          Option.fromUndefinedOr(target.context),
          context => context.viewer,
        )
        const id = Option.filter(asking, ref => ref.entity === viewer.name)
        // A visitor, or a viewer of another Entity, has no row to read.
        if (Option.isNone(id)) return
        const fromViewer = (hops: ReadonlyArray<OneRelation>, of: Reading) =>
          viewerAt(target, viewer.identity, id.value.id, hops, of, rule)
        const start = reachedTable(target, viewer.identity, rule)
        const name = `viewer ${viewer.name}`
        found.set(name, { target: start, ids: sql`json_build_array(${fromViewer([], idOf)})` })
        along(name, start, via, fromViewer)
      },
      Exists: ({ via, relation, where }) => {
        along('row', target, via, fromRow)
        const ids = fromRow(via, anchor => {
          const { at, rows } = opened(
            anchor,
            reachedTable(anchor, relation.owner, rule),
            Option.none(),
          )
          const held = [
            pointsAt(linkOf(at, relation, rule), columnFor(anchor, 'id', rule)),
            ...compilePredicates(Option.toArray(where), at, input, rule),
          ]
          return sql`(select json_agg(${idOf(at)}) from ${rows} where ${sql.join(held, sql` and `)})`
        })
        found.set(`exists ${index}`, { target: reachedTable(target, relation.owner, rule), ids })
      },
    })
  return [...found.values()]
}

type Body = Extract<RowRequirement, { readonly _tag: 'Body' }>
const bodiesOf = (requires: RowRequirement): ReadonlyArray<Body> =>
  RowRequirement.$match(requires, {
    Body: body => [body],
    All: ({ of }) => of.flatMap(bodiesOf),
    Any: ({ of }) => of.flatMap(bodiesOf),
  })

/** As `holdingOf`, of one body with no input and no one asking: an invariant's. */
export const holdingRule = (
  body: AnyQuery,
  holds: SQL,
  target: CompileTarget,
  rule: string,
): Option.Option<Holding> =>
  Option.isSome(restsOnMissing(body))
    ? Option.none()
    : Option.some({
        holds,
        reads: readsOf(body, { ...target, visibleOf: () => Option.none() }, {}, rule),
      })

/** What to lock so that `requires`, which `holds` states, holds until the write commits: none where locks cannot. */
export const holdingOf = (
  requires: RowRequirement,
  holds: SQL,
  target: CompileTarget,
  rule: string,
): Option.Option<Holding> => {
  const bodies = bodiesOf(requires)
  if (bodies.some(({ query }) => Option.isSome(restsOnMissing(query)))) return Option.none()
  return Option.some({
    holds,
    reads: bodies.flatMap(({ query, input, context }) =>
      readsOf(query, { ...target, context, visibleOf: () => Option.none() }, input, rule),
    ),
  })
}

type Rows = ReadonlyArray<Readonly<Record<string, unknown>>>
interface PostgresTransaction {
  /** The rows alone or beside what else the driver says of them. */
  readonly execute: (query: SQL) => PromiseLike<Rows | { readonly rows: Rows }>
}

/** How often the rows a rule reads may turn out to be others than those locked before it fails. */
const ROUNDS = 8

/**
 * Whether the row `row` finds holds `holding`, and will until `tx` ends. It is asked together with
 * the ids of the rows it read, in one statement: once all of them were locked before that statement
 * began, none can change, and no row that is added can make the rule false. Else they are locked,
 * in one order for every writer, and it is asked again, for one may have changed meanwhile.
 *
 * The row itself must be locked already.
 */
export const holdsLocked = async (
  tx: unknown,
  target: CompileTarget,
  row: SQL,
  { holds, reads }: Holding,
): Promise<boolean> => {
  const run = async (query: SQL): Promise<Rows> => {
    const answer = await (tx as PostgresTransaction).execute(query)
    return 'rows' in answer ? answer.rows : answer
  }
  const tables = [...new Map(reads.map(read => [read.target.table, read.target])).values()].sort(
    (a, b) => (getTableName(a.table) < getTableName(b.table) ? -1 : 1),
  )
  const locked = new Map(tables.map(({ table }) => [table, new Set<string>()]))
  const asked = sql.join(
    [
      sql`(${holds}) is true as holds`,
      ...reads.map(
        ({ ids }, index) => sql`cast(${ids} as text) as ${sql.identifier(`read_${index}`)}`,
      ),
    ],
    sql`, `,
  )
  for (let round = 0; round < ROUNDS; round++) {
    const [answer] = await run(sql`select ${asked} from ${target.table} where ${row}`)
    if (answer?.['holds'] !== true) return false
    const unlocked = tables.map(at => {
      const read = reads.flatMap(({ target: { table } }, index) =>
        table === at.table ? idsIn(answer[`read_${index}`]) : [],
      )
      return { at, ids: read.filter(id => locked.get(at.table)?.has(id) !== true) }
    })
    if (unlocked.every(({ ids }) => ids.length === 0)) return true
    for (const { at, ids } of unlocked) {
      if (ids.length === 0) continue
      const id = columnFor(at, 'id', 'a lock')
      const held = await run(
        sql`select cast(${id} as text) as id from ${at.table} where ${amongRows(id, ids)} order by ${id} for share`,
      )
      for (const each of held) locked.get(at.table)?.add(String(each['id']))
    }
  }
  throw new Error(`the rows a rule of ${getTableName(target.table)} reads kept changing`)
}

/** The ids of a list as `Read` asks for it: a path that reaches no row gives a null, and no row pointing none. */
const idsIn = (list: unknown): ReadonlyArray<string> =>
  list === null || list === undefined
    ? []
    : (JSON.parse(String(list)) as ReadonlyArray<string | null>).filter(id => id !== null)
