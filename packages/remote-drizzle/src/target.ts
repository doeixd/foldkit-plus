/**
 * What a binding offers to be compiled against, and how a compiled body moves
 * between tables: a column per field, the rows a relation reaches, and what
 * its reader may see of them.
 */
import { aliasedTableColumn, sql, type AnyColumn, type SQL, type Table } from 'drizzle-orm'
import { Option, Record as Records, type Schema } from 'effect'
import type { EntityIdentity, ExprContext, OneRelation } from 'foldkit-entity'
import type { RelationBinding } from './binding.js'
import { isPostgresTable } from './dialect.js'
import { pointsAt } from './pointsAt.js'
import { kernelOperators, type BindingOperators } from './operators.js'
import { readsNumber, TermRead, termRead } from './termRead.js'

export class QueryCompileError extends Error {
  constructor(message: string) {
    super(`[foldkit-remote-drizzle] ${message}`)
    this.name = 'QueryCompileError'
  }
}

/** How a relation is stored, as far as compiling reads it: a `one` by the column it is stored on. */
export type StoredRelation =
  | { readonly kind: 'one'; readonly field: AnyColumn; readonly entity?: CompileTarget | undefined }
  | { readonly kind: Exclude<RelationBinding['kind'], 'one'> }

/**
 * What a binding has to offer to be compiled against: a column per field key,
 * and the table, whose dialect decides how text folds.
 */
export interface CompileTarget {
  readonly table: Table
  readonly columns: Readonly<Record<string, AnyColumn>>
  /** How many subqueries it lies in, which names its table (`opened`): none for the row judged. */
  readonly depth?: number | undefined
  /**
   * The Schema its author gave each field, which says how its values are sent.
   * Never left out: a term over a field whose Schema was lost on the way would
   * read its column as another value.
   */
  readonly given: Readonly<Record<string, Schema.Top>>
  /** Whether a number is computed with as it is stored: a write that added to a `numeric` as it is read would store it rounded. */
  readonly exactNumbers?: boolean | undefined
  /**
   * Each field as the row a write would leave holds it, where a rule over a
   * change reads one (`Next`): a moved or computed field is its expression, and
   * a field it does not name is its column, which a write that leaves the field
   * alone leaves as it is.
   */
  readonly next?: Readonly<Record<string, AnyColumn | SQL>>
  /**
   * Each of the row's own fields as it was before the write that left the row
   * so, where a rule over that change is asked of the row it left: every own
   * field the rule reads, since a column here is the row after. A path and an
   * exists start at the row after, and a table they open has none of this.
   */
  readonly before?: Readonly<Record<string, AnyColumn | SQL>>
  /**
   * How primitive operators are run: in SQL, and in memory for a predicate
   * decided from the input alone. Both kernels when not given.
   */
  readonly operators?: BindingOperators | undefined
  /**
   * What `Expr.viewer` and `Expr.now` read for this request: the server's
   * viewer of the principal, and its clock. A body reading either is refused
   * where none is given.
   */
  readonly context?: ExprContext | undefined
  /** Its `one` relations, by key: a path leaves this table by one stored here (`{ field }`). */
  readonly relations?: Readonly<Record<string, StoredRelation>> | undefined
  /** The binding of each Entity a path or an exists may reach, by identity; `bind` sets it. */
  readonly reach?: ((owner: EntityIdentity<string>) => Option.Option<CompileTarget>) | undefined
  /**
   * The rows this request's reader may see of each table reached: its
   * `visible`, resolved for the principal. A body that reaches another table
   * is refused without it, rather than read rows its reader may not see.
   */
  readonly visibleOf?: ((owner: EntityIdentity<string>) => Option.Option<SQL>) | undefined
  /**
   * What this request's reader may see of the table a link a query's body reads
   * points into (`linkReads`). None given, a link reads as stored: a rule the
   * server decides by (a `visible`, a write's) is asked of the rows as they are.
   */
  readonly linkVisible?: ((to: CompileTarget) => Option.Option<SQL>) | undefined
}

export const operatorsOf = (target: CompileTarget): BindingOperators =>
  target.operators ?? kernelOperators

export const dialectOf = (target: CompileTarget): 'sqlite' | 'postgres' =>
  isPostgresTable(target.table) ? 'postgres' : 'sqlite'

/**
 * A value as the database binds it. SQLite binds no boolean and stores one as 1
 * or 0, which a boolean column's own encoder writes too; so a value compared
 * with what no column encodes (a computed value, a call) is 1 or 0 already.
 */
export const bindable = (value: unknown, target: CompileTarget): unknown =>
  typeof value === 'boolean' && dialectOf(target) === 'sqlite' ? Number(value) : value

/** The binding a path or an exists reaches, refused by name where none is bound. */
export const reachedTable = (
  target: CompileTarget,
  owner: EntityIdentity<string>,
  query: string,
): CompileTarget =>
  Option.getOrThrowWith(
    Option.flatMap(Option.fromUndefinedOr(target.reach), reach => reach(owner)),
    () =>
      new QueryCompileError(
        `query "${query}" reaches ${owner.name}, which is not bound beside it; bind the Entities together with \`bind\``,
      ),
  )

/** The column a `one` relation is stored on, in its owner's own table. */
export const linkOf = (table: CompileTarget, relation: OneRelation, query: string): AnyColumn => {
  const stored =
    table.relations !== undefined && Object.hasOwn(table.relations, relation.key)
      ? table.relations[relation.key]
      : undefined
  if (stored?.kind !== 'one') {
    throw new QueryCompileError(
      `query "${query}" goes through ${relation.owner.name}.${relation.key}, which is not stored on ${relation.owner.name}'s own table ({ field })`,
    )
  }
  return stored.field
}

/** The rows of a reached table this request's reader may see. */
export const visibleIn = (target: CompileTarget, owner: EntityIdentity<string>, query: string) =>
  Option.getOrThrowWith(
    Option.fromUndefinedOr(target.visibleOf),
    () =>
      new QueryCompileError(
        `query "${query}" reaches ${owner.name}, but was compiled without what its reader may see of it`,
      ),
  )(owner)

/** The columns of `to` as those of a table named `name`, kept: a request compiles the bindings a server made. */
export const named = (
  to: CompileTarget,
  name: string,
): Pick<CompileTarget, 'columns' | 'relations'> => {
  const known = renamed.get(to) ?? new Map<string, Pick<CompileTarget, 'columns' | 'relations'>>()
  renamed.set(to, known)
  const before = known.get(name)
  if (before !== undefined) return before
  const made = {
    columns: Records.map(to.columns, column => aliasedTableColumn(column, name)),
    relations: Records.map(to.relations ?? {}, relation =>
      relation.kind === 'one'
        ? { ...relation, field: aliasedTableColumn(relation.field, name) }
        : relation,
    ),
  }
  known.set(name, made)
  return made
}
const renamed = new WeakMap<
  CompileTarget,
  Map<string, Pick<CompileTarget, 'columns' | 'relations'>>
>()

/**
 * The rows of `to` that hold `rule`, as a subquery inside `from`'s reads them: what
 * its `from` names, and `to` by that name, for the same reader and context.
 *
 * Each table opened has a name of its own, by how deep it lies, so a column of the
 * row around it is never read as its own, whichever tables they are: a folder and
 * its parent folder are two rows of one table. `rule` is written over the table's
 * own name, so it is asked inside, where that is all the name can mean.
 */
export const opened = (
  from: CompileTarget,
  to: CompileTarget,
  rule: Option.Option<SQL>,
): { readonly at: CompileTarget; readonly rows: SQL } => {
  const depth = (from.depth ?? 0) + 1
  const name = `foldkit_${depth}`
  return {
    at: {
      ...to,
      ...named(to, name),
      depth,
      visibleOf: from.visibleOf,
      linkVisible: from.linkVisible,
      context: from.context,
    },
    rows: Option.match(rule, {
      onNone: () => sql`${to.table} as ${sql.identifier(name)}`,
      onSome: held => sql`(select * from ${to.table} where ${held}) as ${sql.identifier(name)}`,
    }),
  }
}

/** `columnFor`, or none where this table stores no one value under `key`. */
export const columnOf = (target: CompileTarget, key: string): AnyColumn | undefined => {
  if (Object.hasOwn(target.columns, key)) return target.columns[key]
  const link = Object.hasOwn(target.relations ?? {}, key) ? target.relations![key] : undefined
  return link?.kind === 'one' ? link.field : undefined
}

/**
 * The column a field is stored in, or a `one` relation read as an operand
 * (the id it points at): the column it is stored on, in this table.
 */
export const columnFor = (target: CompileTarget, key: string, query: string): AnyColumn => {
  if (Object.hasOwn(target.columns, key)) return target.columns[key]!
  const link =
    target.relations !== undefined && Object.hasOwn(target.relations, key)
      ? target.relations[key]
      : undefined
  if (link !== undefined) {
    if (link.kind !== 'one') {
      throw new QueryCompileError(
        `query "${query}" reads the relation "${key}" as a value, but it is not stored on this table ({ field })`,
      )
    }
    return link.field
  }
  throw new QueryCompileError(
    `query "${query}" reads the field "${key}", which the binding has no column for`,
  )
}

/**
 * What a query's body reads `key` as: its column, or for a link what a read
 * shows its reader, null where it points at a row `linkVisible` hides.
 */
export const readAs = (target: CompileTarget, key: string, query: string): AnyColumn | SQL => {
  const { before } = target
  if (before !== undefined) {
    if (!Object.hasOwn(before, key))
      throw new QueryCompileError(
        `query "${query}" reads "${key}" of the row before the write, which was not read`,
      )
    return before[key]!
  }
  const column = columnFor(target, key, query)
  const link = Object.hasOwn(target.columns, key) ? undefined : target.relations?.[key]
  if (target.linkVisible === undefined || link?.kind !== 'one') return column
  const to = link.entity
  if (to === undefined)
    throw new QueryCompileError(
      `query "${query}" reads the link "${key}" for a reader who may not see every row, but the table it points into is not given ({ entity })`,
    )
  return Option.match(target.linkVisible(to), {
    onNone: () => column,
    onSome: rule => {
      const { at, rows } = opened(target, to, Option.some(rule))
      return sql`(case when exists (select 1 from ${rows} where ${pointsAt(columnFor(at, 'id', query), column)}) then ${column} end)`
    },
  })
}

/** The Schema given of `key`, if one was. */
export const givenOf = (target: CompileTarget, key: string): Option.Option<Schema.Top> =>
  Object.hasOwn(target.given, key) ? Option.some(target.given[key]!) : Option.none()

/** What a term over `target` reads `key` as, stored in `column`. */
export const termOf = (target: CompileTarget, key: string, column: AnyColumn): TermRead => {
  const given = givenOf(target, key)
  return target.exactNumbers === true && readsNumber(column, given)
    ? TermRead.Column()
    : termRead(column, given)
}

/** Says that `subject` may not read `key` in a term, and what to declare. */
export const refusedRead = (
  subject: string,
  key: string,
  column: AnyColumn,
  { why, fix }: Extract<TermRead, { readonly _tag: 'Refused' }>,
): string =>
  `${subject} reads "${key}", and the column "${column.name}" is ${column.getSQLType()}, which ${why}; ${fix}`

/**
 * What a term reads `key` as, given `read`, what is read of its column: the
 * value the server sends of it. A column no term reads as that is refused by name.
 */
export const sentOf = (
  target: CompileTarget,
  key: string,
  read: AnyColumn | SQL,
  query: string,
): AnyColumn | SQL => {
  const column = columnFor(target, key, query)
  return TermRead.$match(termOf(target, key, column), {
    Column: () => read,
    Sent: ({ of }) => of(read),
    Refused: refused => {
      throw new QueryCompileError(refusedRead(`query "${query}"`, key, column, refused))
    },
  })
}

/**
 * What `read` makes of the row `via` reaches from `from`: a scalar subquery
 * per relation, each under its table's visibility, so a null link or a row
 * the reader may not see reads null, as `Judge` reads a path that reaches no
 * row.
 */
export const atRow = (
  from: CompileTarget,
  via: ReadonlyArray<OneRelation>,
  read: (at: CompileTarget) => SQL,
  query: string,
): SQL => {
  const [first, ...rest] = via
  if (first === undefined) return read(from)
  const link = linkOf(from, first, query)
  const owner = first.target().identity
  const next = reachedTable(from, owner, query)
  const { at, rows } = opened(from, next, visibleIn(from, owner, query))
  return sql`(select ${atRow(at, rest, read, query)} from ${rows} where ${pointsAt(columnFor(at, 'id', query), link)})`
}

/**
 * A path from the viewer: the subqueries a path is, started at the viewer's
 * row (by its id, bound) instead of the judged one, under the viewer's
 * table's visibility too. A visitor, or a viewer of another Entity, binds a
 * null id, which no row has, so the path reads null, as `Judge` reads it.
 */
export const viewerAt = (
  target: CompileTarget,
  owner: EntityIdentity<string>,
  id: string | null,
  via: ReadonlyArray<OneRelation>,
  read: (at: CompileTarget) => SQL,
  query: string,
): SQL => {
  const start = reachedTable(target, owner, query)
  const { at, rows } = opened(target, start, visibleIn(target, owner, query))
  const inside = atRow(at, via, read, query)
  return sql`(select ${inside} from ${rows} where ${pointsAt(columnFor(at, 'id', query), id)})`
}
