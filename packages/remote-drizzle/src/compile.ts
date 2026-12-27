/**
 * Compiles a query's body — the source-neutral `Expr` value a
 * `Query.define` carries — into the Drizzle `where` and `orderBy` this
 * package already runs.
 *
 * The body says what the query means; this says what that means *here*. A
 * binding knows which column holds which field, so nothing in the body names a
 * table, and the same body can be compiled by something else entirely.
 *
 * What this does not do is decide what a principal may see. A compiled `where`
 * is conjoined with the binding's own `visible` rule by the caller, exactly as
 * a hand-written one is: a query body is the application's question, never its
 * authorization.
 *
 * Operations are lowered by metakit (`lowering.ts`); what stays here is the
 * shape of a query: which fields and relations a body may reach, what is
 * checked when a source is registered, and the order terms.
 */
import { eq, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { Match, Option, Schema } from 'effect'
import {
  Computation,
  Expr,
  Order,
  Query,
  dependenciesOf,
  lowerAsciiName,
  type AnyEntity,
  type FieldDependency,
  Collation,
  type EntityIdentity,
  type Reach,
} from 'foldkit-entity'
import type {
  AnyExpr,
  AnyQuery,
  EntityEnv,
  OrderTerm as ExprOrderTerm,
  Operation,
  Predicate,
  Ordering,
} from 'foldkit-entity'
import { Node, Str } from '@doeixd/metakit'
import { wrap } from '@doeixd/metakit/build'
import type { OrderTerm } from './cursor.js'
import { isKernelOperator } from './kernel.js'
import { isPostgresColumn } from './dialect.js'
import { callOperator, movedBy, readingOf, type Reading } from 'foldkit-entity/lowering'
import { bindNode, decided, envFor, readingFor } from './lowering.js'
import { children, ownFieldKey } from './nodes.js'
import { frameOf, toSql } from './render.js'
import { orderRefused, orderedAs, bareTest, storing, taken, TermRead } from './termRead.js'
import { collatedColumn, collatedText } from './cursor.js'
import {
  QueryCompileError,
  columnFor,
  columnOf,
  givenOf,
  termOf,
  refusedRead,
  dialectOf,
  linkOf,
  operatorsOf,
  readAs,
  reachedTable,
  type CompileTarget,
} from './target.js'

export { QueryCompileError, type CompileTarget, type StoredRelation } from './target.js'

/** A truth as SQL: unknown is SQL's null, which `and`, `or` and `not` keep as SQL does. */
const constant = (value: unknown, query: string): SQL => {
  if (value === null) return sql`null`
  if (typeof value === 'boolean') return value ? sql`true` : sql`false`
  throw new QueryCompileError(
    `query "${query}": a predicate decided to ${String(value)}, not a truth`,
  )
}

/**
 * A predicate as SQL, decided first when it reads no field: such a predicate
 * sent as parameters is not the question it was (`$1 < $2` compares untyped
 * parameters, and matched nothing for 9 < 10), and deciding it here keeps the
 * SQL to what the rows decide.
 */
const predicate = (
  node: Predicate,
  target: CompileTarget,
  input: Readonly<Record<string, unknown>>,
  query: string,
  entity: AnyEntity | undefined,
  inline: boolean,
): SQL => {
  const reading = readingFor(node)
  const residual = decided(node, reading, target, input, query)
  if (Node.$is('Lit')(residual)) return constant(residual.value, query)
  const written = (node: Node.Node, at: CompileTarget): SQL =>
    toSql(node, frameOf(reading, at, entity, query, false, `query "${query}"`, inline))
  const whole = written(residual, target)
  const { linkVisible: _, ...stored } = target
  const indexed = linkEqualities(residual, target, query).map(each => written(each, stored))
  return indexed.length === 0 ? whole : sql.join([...indexed, whole], sql` and `)
}

/**
 * The equalities of a link that `node` cannot hold without, where its reader may
 * be shown less than is stored: asked of the column too, so an index on it
 * serves. What the reader is shown is the column's value or null, so these
 * leave out no row the whole keeps.
 */
const linkEqualities = (
  node: Node.Node,
  target: CompileTarget,
  query: string,
): ReadonlyArray<Node.Node> => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return []
  if (node.op.id === 'bool.and') return node.args.flatMap(arg => linkEqualities(arg, target, query))
  if (node.op.id !== 'eq.equals' && node.op.id !== 'eq.among') return []
  const hidden = node.args.some(arg =>
    Option.exists(
      ownFieldKey(arg),
      key => readAs(target, key, query) !== columnFor(target, key, query),
    ),
  )
  return hidden ? [node] : []
}

/** Whether `expr` is a call that calls an operator: what `compileCall` selects. */
const callsAnOperator = (expr: AnyExpr): boolean =>
  Node.$is('Call')(expr.node) && dependenciesOf(expr).operators.length > 0

/**
 * Whether an order term's `expr`, no field, is an operator's call: one that
 * gives a value, since `Order` refuses a call giving a truth, so a truth here
 * is a predicate, which orders nowhere.
 */
const ordersByCall = (expr: AnyExpr): boolean =>
  callsAnOperator(expr) && Node.$is('Call')(expr.node) && expr.node.op.returns !== 'boolean'

/** What the write's Entity says `key` holds. */
const fieldSchema = (of: AnyEntity, key: string, query: string): Schema.Top => {
  const fields: Readonly<Record<string, { readonly schema: Schema.Constraint }>> = of.fields
  if (!Object.hasOwn(fields, key))
    throw new QueryCompileError(`${query} reads "${key}", which is not a field of ${of.name}`)
  return fields[key]!.schema as Schema.Top
}

/** A binding's table, and the Entity whose fields a computation reads: it says what each holds. */
type ComputedTarget = CompileTarget & { readonly of: AnyEntity }

/** A field of the row as its column, under its own Schema: the SQL operand-kind check asks what it holds. */
const fieldNode = (target: ComputedTarget, key: string, query: string): Node.Node =>
  Node.Path({
    segments: ['row', key],
    ast: Option.some(Schema.toEncoded(fieldSchema(target.of, key, query)).ast),
  })

/**
 * A computed assignment, as data, as a node: a field its column, a value
 * itself, a call by the operator the binding's tables name (text a collation
 * compares arrives folded, as a call of `lowerAsciiName`).
 */
const computedNode = (computation: Computation, target: ComputedTarget, query: string): Node.Node =>
  Computation.$match(computation, {
    Field: ({ key }) => fieldNode(target, key, query),
    Value: ({ value }) => Node.Lit({ value }),
    Call: ({ operator, args }) => {
      if (operator === lowerAsciiName) {
        return Node.Call({
          op: Str.lowerAsciiOp,
          args: args.map(arg => computedNode(arg, target, query)),
        })
      }
      const tables = operatorsOf(target)
      const descriptor = Option.getOrThrowWith(
        Option.orElse(tables.sql.named(operator), () => tables.memory.named(operator)),
        () =>
          new QueryCompileError(
            `${query} computes by the operator "${operator}", which this binding's SQL operators do not run`,
          ),
      )
      return callOperator(
        descriptor,
        args.map(arg => computedNode(arg, target, query)),
        Option.none(),
      )
    },
  })

/**
 * A computed assignment, as data, as the SQL that writes it: a field its
 * column, a value a parameter, a call by the binding's SQL operators. What
 * `writer` sets, in the statement that writes.
 */
export const computationSql = (
  computation: Computation,
  target: ComputedTarget,
  query: string,
): SQL => writtenSql(computedNode(computation, target, query), target, query)

/** `computationSql` as the statement sets `field` by it: as its column stores the value computed. */
export const assignedSql = (
  field: string,
  computation: Computation,
  target: ComputedTarget,
  query: string,
): SQL => {
  const node = computedNode(computation, target, query)
  return isCopy(node, field, target)
    ? sql`${columnFor(target, ownKey(node), query)}`
    : storing(
        columnFor(target, field, query),
        givenOf(target, field),
        writtenSql(node, target, query),
      )
}

const ownKey = (node: Node.Node): string => Option.getOrThrow(ownFieldKey(node))

/** Whether `node` is a field stored as `field` is, which a write copies as the database holds it. */
export const isCopy = (node: Node.Node, field: string, target: CompileTarget): boolean =>
  Option.exists(ownFieldKey(node), key => {
    const [from, into] = [target.columns[key], target.columns[field]]
    return (
      from !== undefined &&
      into !== undefined &&
      from.columnType === into.columnType &&
      from.getSQLType() === into.getSQLType()
    )
  })

/** A field moved by an amount as the SQL that writes it: the sum the evaluator makes, refused where it is. */
export const movedSql = (
  field: string,
  amount: number,
  target: ComputedTarget,
  query: string,
): SQL =>
  writtenSql(movedBy(fieldNode(target, field, query), Node.Lit({ value: amount })), target, query)

const writtenSql = (node: Node.Node, target: ComputedTarget, query: string): SQL => {
  // The foreign operations it calls, which its frame renders by the binding's SQL.
  const reading = readingOf([wrap<EntityEnv, unknown>(node)])
  return toSql(
    node,
    frameOf(reading, { ...target, exactNumbers: true }, undefined, query, true, query),
  )
}

/**
 * Why a computed assignment does not compile for `target`, before any request:
 * each input a parameter of its own Schema's kind, as in a prepared statement.
 */
export const assignmentProblem = (
  field: string,
  expr: AnyExpr,
  target: CompileTarget,
  what: string,
): Option.Option<string> => {
  if (isCopy(expr.node, field, target)) return Option.none()
  try {
    toSql(
      expr.node,
      frameOf(
        readingOf([expr]),
        { ...target, exactNumbers: true },
        undefined,
        what,
        true,
        what,
        false,
        true,
      ),
    )
    return Option.none()
  } catch (error) {
    if (error instanceof QueryCompileError) return Option.some(error.message)
    throw error
  }
}

/**
 * The operations this compiler turns into SQL. Declared rather than implied by
 * which cases `predicate` happens to handle, so a body needing something else
 * is refused with a name instead of falling through.
 */
export const supported: ReadonlyArray<Operation> = [
  'eq',
  'isNull',
  'isNotNull',
  'contains',
  'in',
  'and',
  'or',
  'not',
  'compare',
  'viewer',
  'now',
]

/**
 * What a query body, and a guard's Read rule, may use besides: paths and
 * exists, which read other tables. A rule judged elsewhere (an invariant, a
 * `when`) does not reach another table yet, and is refused one by `supported`.
 */
export const bodyOperations: ReadonlyArray<Operation> = [...supported, 'path', 'exists']

/**
 * Every Entity a body's paths and exists reach, once each: the tables whose
 * `visible` a request resolves for its reader before compiling (`visibleOf`).
 */
export const reachedEntities = (body: AnyQuery): ReadonlyArray<EntityIdentity<string>> => {
  const owners = new Map<symbol, EntityIdentity<string>>()
  for (const reached of Query.dependencies(body).reaches) {
    const through = reached.via.map(relation => relation.target().identity)
    const met = Match.valueTags(reached, {
      ViewerPath: ({ viewer }) => [viewer.identity, ...through],
      Path: () => through,
      Exists: ({ relation }) => [...through, relation.owner],
    })
    for (const owner of met) owners.set(owner.token, owner)
  }
  return [...owners.values()]
}

/**
 * Every member a body reads as a value, of the rows it lists and of those its
 * exists ask of: a link among them is read as its reader may see it, so a
 * request resolves the `visible` of the table it points into (`linkVisible`).
 * A path ends at a field, never at a link.
 */
export const membersRead = (body: AnyQuery): ReadonlyArray<FieldDependency> => {
  const { fields, reaches } = Query.dependencies(body)
  return [
    ...fields,
    ...reaches.flatMap(reached =>
      Match.valueTags(reached, {
        Path: () => [],
        ViewerPath: () => [],
        Exists: ({ where }) =>
          Option.match(where, { onNone: () => [], onSome: each => dependenciesOf(each).fields }),
      }),
    ),
  ]
}

/** Why no term may read `key` of `target`, in the words a rule of it is refused by. */
const termProblem = (target: CompileTarget, key: string, what: string): Option.Option<string> => {
  // A field with no column is refused by its own name, where the body's fields are checked.
  const column = columnOf(target, key)
  if (column === undefined) return Option.none()
  const read = termOf(target, key, column)
  return TermRead.$is('Refused')(read)
    ? Option.some(refusedRead(what, key, column, read))
    : Option.none()
}

const checkTerm = (target: CompileTarget, key: string, what: string): void =>
  Option.match(termProblem(target, key, what), {
    onNone: () => undefined,
    onSome: problem => {
      throw new QueryCompileError(problem)
    },
  })

const jsonColumns = new Set(['PgJson', 'PgJsonb', 'SQLiteTextJson', 'SQLiteBlobJson'])

/** A NUL as JSON text writes it. */
const NUL = '\\u0000'

/** Every value within a JSON text by its path, a whole number as itself however it is written. */
const jsonParts = (json: SQL): SQL =>
  sql`select fullkey, replace(type, 'real', 'integer'), atom from json_tree(${json})`

/**
 * That a JSON column holds `value`, whatever the order of its keys and the space between them:
 * Postgres has no `=` for `json`, and SQLite's compares the text.
 */
const holdsJson = (column: AnyColumn, value: unknown): SQL => {
  const sent = JSON.stringify(value)
  if (isPostgresColumn(column)) {
    const held = sql`coalesce(cast(${column} as text), 'null')`
    // `jsonb` refuses a NUL, which `json` holds by its escape and no write sends: asked as text.
    return sql`(case when position(${NUL} in ${held}) > 0 then ${held} = ${sent} else cast(${held} as jsonb) = cast(cast(${sent} as text) as jsonb) end)`
  }
  const held = jsonParts(sql`coalesce(cast(${column} as text), 'null')`)
  const asked = jsonParts(sql`${sent}`)
  return sql`(not exists (${held} except ${asked}) and not exists (${asked} except ${held}))`
}

/** Types whose `=` Postgres lacks, or asks of an area or a count of points and not of the value. */
const comparesNoValue = /^(?:point|polygon|path|circle|box|xml)\b|^json\b/i

/** Why `expect` cannot name `column`, or none. */
export const expectRefused = (column: AnyColumn): Option.Option<string> =>
  isPostgresColumn(column) &&
  !jsonColumns.has(column.columnType) &&
  comparesNoValue.test(column.getSQLType())
    ? Option.some(
        `its column is ${column.getSQLType()}, whose values Postgres has no equality for; expect a column that has one, such as a revision`,
      )
    : Option.none()

/**
 * That `key` holds what is sent as `value`, a value a client gives back: every moment of a
 * timestamp sent as that millisecond, text by code point, whatever the column's collation, and
 * JSON by what it says.
 */
export const isSentAs = (target: CompileTarget, key: string, value: unknown): SQL => {
  const column = columnFor(target, key, 'a value expected')
  if (jsonColumns.has(column.columnType)) return holdsJson(column, value)
  if (value === null) return sql`${column} is null`
  const read = termOf(target, key, column)
  return Option.getOrElse(bareTest(column, '=', value), () => {
    const sent = TermRead.$is('Sent')(read) ? read.of(column) : column
    const text =
      typeof value === 'string'
        ? collatedColumn(column, Collation.binary, sent)
        : Option.none<{ readonly key: SQL }>()
    return Option.match(text, {
      onNone: () => (sent === column ? eq(column, taken(column, value)) : sql`${sent} = ${value}`),
      onSome: ({ key: held }) => sql`${held} = ${value}`,
    })
  })
}

/** The keys of its own row a term under `node` reads the values of: whether one is null is not of its value. */
const keysRead = (node: Node.Node): ReadonlyArray<string> => {
  if (Node.$is('Path')(node)) {
    const [head, key] = node.segments
    return node.segments.length === 2 && (head === 'row' || head === 'next') ? [key!] : []
  }
  const asksNull = Node.$is('Call')(node) && node.op.id === 'null.isNull'
  return children(node)
    .filter(each => !(asksNull && Node.$is('Path')(each)))
    .flatMap(keysRead)
}

/**
 * Refuses a path or an exists this binding cannot compile: a relation not
 * stored on its owner's own table, an Entity not bound beside this one, or a
 * field with no column.
 */
const checkReach = (reached: Reach, target: CompileTarget, query: string): void => {
  let at = Match.valueTags(reached, {
    Path: () => target,
    ViewerPath: ({ viewer }) => reachedTable(target, viewer.identity, query),
    Exists: () => target,
  })
  for (const relation of reached.via) {
    const next = reachedTable(at, relation.target().identity, query)
    linkOf(at, relation, query)
    at = next
  }
  if (reached._tag !== 'Exists') {
    columnFor(at, reached.field.key, query)
    checkTerm(at, reached.field.key, `query "${query}"`)
    return
  }
  const pointing = reachedTable(at, reached.relation.owner, query)
  linkOf(pointing, reached.relation, query)
  columnFor(at, 'id', query)
  Option.map(reached.where, where => {
    for (const field of dependenciesOf(where).fields) columnFor(pointing, field.key, query)
    for (const key of keysRead(where.node)) checkTerm(pointing, key, `query "${query}"`)
  })
}

/**
 * Refuses what `read` reaches where this binding cannot compile it, as compiling
 * it would. A query, a rule of who may see a row and a rule of who may write one
 * ask it where they are given, so that a server that starts is one whose rules
 * compile.
 */
const checkReaches = (read: AnyExpr | Ordering, target: CompileTarget, query: string): void => {
  for (const reached of dependenciesOf(read).reaches) checkReach(reached, target, query)
}

/**
 * Whether a rule's body compiles: what it reaches, and that every value it reads is one the
 * columns here give as it is sent. A source, a query and a writer ask it of the rules they are given.
 */
export const checkRule = (body: AnyQuery, target: CompileTarget, rule: string): void => {
  for (const each of body.where) {
    checkReaches(each, target, rule)
    for (const key of keysRead(each.node)) checkTerm(target, key, `query "${rule}"`)
  }
}

/**
 * Every field the body reads has a column here, every operation it needs is
 * one this compiler runs, and every order it may take (each `Order.chosen`
 * alternative too) compiles here. Checked once, when the source is registered,
 * so a server that starts is a server whose queries can be answered — rather
 * than one that fails on whichever request first runs this query.
 */
export const checkFields = (body: AnyQuery, target: CompileTarget, query: string): void => {
  requireOperators([...body.where, ...body.orderBy], target, `query "${query}"`, bodyOperations)
  for (const field of Query.dependencies(body).fields) columnFor(target, field.key, query)
  checkRule(body, target, query)
  for (const each of body.orderBy) checkReaches(each, target, query)
  const ordered = body.orderBy.flatMap(ordering =>
    Match.valueTags(ordering, {
      Term: ({ expr, collation }) => [{ expr, collation }],
      // Each alternative's collation as the term it resolves to would carry it.
      Chosen: ({ choices }) =>
        Object.values(choices).map(expr => ({ expr, collation: Order.asc(expr).collation })),
    }),
  )
  for (const { expr, collation } of ordered) {
    Option.match(ownFieldKey(expr.node), {
      onSome: key => {
        localeOnSqlite(columnFor(target, key, query), key, collation, query)
        checkOrder(target, key, collation, query)
      },
      onNone: () => keysRead(expr.node).forEach(key => checkTerm(target, key, `query "${query}"`)),
    })
  }
}

/** Whether a collation orders text as evaluation does, and not as a locale's own rules. */
const isByCodePoint = (
  collation: Collation,
): collation is Exclude<Collation, { readonly _tag: 'Locale' }> => collation._tag !== 'Locale'

/**
 * Refuses an order by text under a collation, where the column does not hold the
 * text sent of it: the client places a live row by that text. With no collation
 * the order is the database's own, which nothing else judges.
 */
const checkOrder = (
  target: CompileTarget,
  key: string,
  collation: Option.Option<Collation>,
  query: string,
): void => {
  if (!Option.exists(collation, isByCodePoint)) return
  const column = columnFor(target, key, query)
  Option.map(orderRefused(column, givenOf(target, key)), refused => {
    throw new QueryCompileError(
      refusedRead(`query "${query}" orders by "${key}": it`, key, column, refused),
    )
  })
}

/** Refuses ordering a column by a locale where the database has none: SQLite. */
const localeOnSqlite = (
  column: AnyColumn,
  key: string,
  collation: Option.Option<Collation>,
  query: string,
): void =>
  Option.match(collation, {
    onNone: () => undefined,
    onSome: each => {
      if (each._tag === 'Locale' && !isPostgresColumn(column)) {
        throw new QueryCompileError(
          `query "${query}" orders "${key}" by the "${each.locale}" collation, and SQLite has no locales`,
        )
      }
    },
  })

/**
 * Refuses expressions needing an operation or operator the binding cannot run:
 * in SQL, or in memory, where a predicate over the input alone is decided and
 * a write's miss explained (expr-operations-DESIGN §5.6). Called where each is
 * registered or built, so a server that starts can run what it serves.
 */
export const requireOperators = (
  nodes: ReadonlyArray<AnyExpr | Predicate | Ordering>,
  target: CompileTarget,
  what: string,
  operations: ReadonlyArray<Operation> = supported,
): void => {
  const [problem] = operatorProblems(nodes, target, what, operations)
  if (problem !== undefined) throw new QueryCompileError(problem)
}

/** As `requireOperators`, each problem a sentence, for a check that gathers them. */
export const operatorProblems = (
  nodes: ReadonlyArray<AnyExpr | Predicate | Ordering>,
  target: CompileTarget,
  what: string,
  operations: ReadonlyArray<Operation> = supported,
): ReadonlyArray<string> => {
  const tables = operatorsOf(target)
  const inSql = Expr.unsupported(nodes, {
    operations,
    operators: {
      has: operator => isKernelOperator(operator) || tables.sql.has(operator),
      versions: tables.sql.versions,
    },
  })
  if (inSql.length > 0)
    return [`${what} needs ${inSql.join(', ')}, which this compiler does not run`]
  const inMemory = Expr.unsupported(nodes, { operations, operators: tables.memory })
  if (inMemory.length > 0)
    return [
      `${what} needs ${inMemory.join(', ')}, which this binding's memory operators do not run`,
    ]
  // An ordering reads a column as it sorts, which `checkFields` asks of each.
  const read = nodes.flatMap(each => ('node' in each ? keysRead(each.node) : []))
  return [...new Set(read)].flatMap(key => Option.toArray(termProblem(target, key, what)))
}

/**
 * The body's predicates, as the SQL fragments this request needs. Each is
 * separate: the caller conjoins them with whatever else applies, so a body
 * cannot escape the binding's visibility rule by being one big expression.
 */
export const compileWhere = (
  body: AnyQuery,
  target: CompileTarget,
  input: Readonly<Record<string, unknown>>,
  query: string,
): ReadonlyArray<SQL> => compilePredicates(body.where, target, input, query, body.entity)

/**
 * Predicates with no body around them, as SQL fragments: an invariant's, say.
 * `entity` is the Entity the row is, where a predicate goes through a relation.
 */
export const compilePredicates = (
  predicates: ReadonlyArray<Predicate>,
  target: CompileTarget,
  input: Readonly<Record<string, unknown>>,
  query: string,
  entity?: AnyEntity,
): ReadonlyArray<SQL> =>
  predicates.map(node => predicate(node, target, input, query, entity, false))

/** `compilePredicates` for a CHECK: its literals are inlined, so they are not cast. */
export const compileCheckPredicates = (
  predicates: ReadonlyArray<Predicate>,
  target: CompileTarget,
  query: string,
): ReadonlyArray<SQL> => predicates.map(node => predicate(node, target, {}, query, undefined, true))

/**
 * One call of a primitive operator as SQL, by the binding's table, its
 * arguments compiled and cast as in a body: what a conformance check selects
 * to ask the database one question (`select <call>`). Never decided in memory,
 * though its arguments read no row; anything that is not a call is refused.
 */
export const compileCall = (call: AnyExpr, target: CompileTarget, query: string): SQL => {
  if (!callsAnOperator(call)) {
    throw new QueryCompileError(`${query}: only a call of an operator compiles alone`)
  }
  const reading = readingFor(call)
  const node = bindNode(call.node, envFor(call, call.node, reading, target, {}, query))
  return toSql(node, frameOf(reading, target, undefined, query, true))
}

/**
 * The body's ordering for one input, as this package's order terms: a chosen
 * order resolved to the field or call the input names, a call compiled to its
 * SQL under its collation. An input naming no order it offers is the
 * request's mistake, refused as a compile error.
 */
export const compileOrderBy = (
  body: AnyQuery,
  target: CompileTarget,
  input: Readonly<Record<string, unknown>>,
  query: string,
): ReadonlyArray<OrderTerm> => {
  let terms: ReadonlyArray<ExprOrderTerm>
  try {
    terms = Query.orderFor(body, input)
  } catch (error) {
    throw new QueryCompileError(`query "${query}": ${(error as Error).message}`)
  }
  return terms.map(term => {
    const { direction, nulls } = term
    return Option.match(ownFieldKey(term.expr.node), {
      onSome: key => {
        const column = columnFor(target, key, query)
        localeOnSqlite(column, key, term.collation, query)
        checkOrder(target, key, term.collation, query)
        const text = Option.flatMap(Option.filter(term.collation, isByCodePoint), collation =>
          Option.map(orderedAs(column, givenOf(target, key)), read =>
            collatedText(read, collation, isPostgresColumn(column)),
          ),
        )
        if (Option.isSome(text)) return { key: text.value, direction, nulls }
        return { key: column, direction, nulls, collation: Option.getOrUndefined(term.collation) }
      },
      onNone: () => {
        if (!ordersByCall(term.expr)) {
          throw new QueryCompileError(
            `query "${query}" orders by something that is neither a field nor a call`,
          )
        }
        // The term made sure a call orders: a number, or text under binary or asciiFold.
        const reading = keyReading(term, query)
        // The key is the call folded under the term's collation; the node alone would order unfolded.
        const key = reading.keys[0]!
        const bound = bindNode(
          key,
          envFor(term.expr, key, reading, target, input, `query "${query}"`),
        )
        const ordered = toSql(bound, frameOf(reading, target, body.entity, query))
        // Binary is a database's default only when it is not in a locale.
        const binary = Option.exists(term.collation, each => each._tag === 'Binary')
        const collate = dialectOf(target) === 'postgres' ? sql`"C"` : sql`binary`
        return { key: binary ? sql`(${ordered} collate ${collate})` : ordered, direction, nulls }
      },
    })
  })
}

/** An order term's key, folded under its collation, with its reading; a locale is the backend's, so it cannot be one. */
const keyReadings = new WeakMap<ExprOrderTerm, Reading>()

const keyReading = (term: ExprOrderTerm, query: string): Reading => {
  const known = keyReadings.get(term)
  if (known !== undefined) return known
  try {
    const made = readingOf([term.expr], [term])
    keyReadings.set(term, made)
    return made
  } catch (error) {
    throw new QueryCompileError(`query "${query}": ${(error as Error).message}`)
  }
}
