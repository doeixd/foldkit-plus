/**
 * Whether a rule read off a Schema says something about storage.
 *
 * Effect runs a filter on the value its parser makes, not on the stored one,
 * and the two can differ: a struct drops every key it does not declare
 * (`onExcessProperty` is `'ignore'`), a union hands on the output of the first
 * member that accepts, so a field only some members declare may be dropped
 * whatever tag the value has, and a declaration's `run` may return anything.
 * A rule's read of `segments` from a Schema `ast` agrees with storage when
 * every node on the way reads the same in both, for every member that can be
 * held there:
 * - a struct's declared field, or a key a plain `string` index signature takes;
 * - a tuple's fixed position, and past it every element type the rest may put there
 *   (a tuple refuses elements beyond its end, so with no rest a read there is absent both ways);
 * - every member of a union other than null and undefined, which read as absent both ways;
 *   where the read only counts once the union's tag is known (`or(not(is(u._tag, 'A')), …)`,
 *   `and(is(…), …)`, an `If` or a `Match` on the tag), only the member that tag selects,
 *   as a discriminated union (`discriminantOf`) has one member a value of each tag parses with;
 * - the value inside an `Option`, a keyed list's or a set's elements (`readerAst`), and a suspended Schema;
 * - `Unknown` and `Any`, whose parse returns its input, and any scalar.
 *
 * Every other declaration projects, since no AST shows what its callback
 * returns. A read that takes the value whole (an equality, a record lookup)
 * also needs the value itself to keep everything storage holds: no struct
 * unless a plain `string` index signature keeps every key. An operator that
 * reads only presence or a count (`null.isNull`, `arr.count`, `arr.isEmpty`)
 * needs only the way there. A fold reads its elements through its list's
 * element types; an element of a computed list, related rows and an opaque
 * term that does not name its reads are taken as projected.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { signaturesOf } from './indexSignatures.js'
import * as Node from './node.js'
import { readerAst } from './pathSchema.js'
import { discriminantOf } from './unionDiscriminant.js'

/** Operators that read only whether their first argument holds a value, or how many it holds. */
const SHAPE_ONLY = new Set(['null.isNull', 'arr.count', 'arr.isEmpty'])

const INDEX = /^(?:0|[1-9]\d*)$/

/** A union's tag known where a read is made: its discriminant field and value. */
interface Tag {
  readonly field: string
  readonly value: string
}

/** The tag known of the union at a path, by where the path starts and its segments. */
type Known = (at: ReadonlyArray<string>) => Option.Option<Tag>

const unwrap = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = readerAst(ast)
  while (SchemaAST.isSuspend(current)) current = readerAst(current.thunk())
  return current
}

const isPlainStringIndex = (index: SchemaAST.IndexSignature): boolean =>
  SchemaAST.isString(index.parameter) && (index.parameter.checks ?? []).length === 0

const isNullish = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)

/** The members of `union` a value can be parsed with, given the tag known of it. */
const membersOf = (union: SchemaAST.Union, tag: Option.Option<Tag>): ReadonlyArray<SchemaAST.AST> =>
  Option.getOrElse(
    Option.flatMap(tag, ({ field, value }) =>
      Option.flatMap(discriminantOf(union), ({ discriminant, variants }) =>
        discriminant === field
          ? Option.some(variants.filter(variant => variant.tag === value).map(v => v.ast))
          : Option.none(),
      ),
    ),
    () => union.types.filter(member => !isNullish(member)),
  )

/**
 * The Schemas a stored read of `segments` under `ast` (reached at `at`) may
 * end at, each read the same as the parsed value reads; none where some way
 * there projects.
 */
const leaves = (
  ast: SchemaAST.AST,
  segments: ReadonlyArray<string>,
  at: ReadonlyArray<string>,
  known: Known,
): Option.Option<ReadonlyArray<SchemaAST.AST>> => {
  const node = unwrap(ast)
  const inner = optionInner(node)
  if (Option.isSome(inner)) return leaves(inner.value, segments, at, known)
  if (SchemaAST.isUnion(node)) {
    return allLeaves(membersOf(node, known(at)), member => leaves(member, segments, at, known))
  }
  if (SchemaAST.isDeclaration(node)) return Option.none()
  const [head, ...rest] = segments
  if (head === undefined) return Option.some([node])
  const next = [...at, head]
  if (SchemaAST.isObjects(node)) {
    // Effect's parser runs the signatures in the order they are written, each that takes the key
    // assigning its output over the one before, and none over a declared field's (`SchemaAST.ts:2968`, `:3084`).
    const field = node.propertySignatures.find(prop => prop.name === head)
    const signatures = signaturesOf(node, head)
    const types =
      field !== undefined
        ? [field.type]
        : signatures.some(isPlainStringIndex)
          ? signatures.slice(-1).map(({ type }) => type)
          : []
    return types.length === 0
      ? Option.none()
      : allLeaves(types, type => leaves(type, rest, next, known))
  }
  if (SchemaAST.isArrays(node)) {
    if (!INDEX.test(head)) return Option.none()
    const position = Number(head)
    const types = position < node.elements.length ? [node.elements[position]!] : node.rest
    return allLeaves(types, type => leaves(type, rest, next, known))
  }
  // A scalar, `Unknown` or `Any`: its parse returns the stored value.
  return Option.some([node])
}

const allLeaves = <A>(
  items: ReadonlyArray<A>,
  each: (item: A) => Option.Option<ReadonlyArray<SchemaAST.AST>>,
): Option.Option<ReadonlyArray<SchemaAST.AST>> => {
  const out: Array<SchemaAST.AST> = []
  for (const item of items) {
    const found = each(item)
    if (Option.isNone(found)) return Option.none()
    out.push(...found.value)
  }
  return Option.some(out)
}

/** Whether the value of `ast`, read whole, is everything storage holds there. */
const keepsAll = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): boolean => {
  if (seen.has(ast)) return true
  seen.add(ast)
  const node = unwrap(ast)
  const inner = optionInner(node)
  if (Option.isSome(inner)) return keepsAll(inner.value, seen)
  if (SchemaAST.isUnion(node)) return node.types.every(member => keepsAll(member, seen))
  if (SchemaAST.isDeclaration(node)) return false
  if (SchemaAST.isObjects(node)) {
    return (
      node.indexSignatures.some(isPlainStringIndex) &&
      node.propertySignatures.every(prop => keepsAll(prop.type, seen)) &&
      node.indexSignatures.every(index => keepsAll(index.type, seen))
    )
  }
  if (SchemaAST.isArrays(node)) {
    return [...node.elements, ...node.rest].every(type => keepsAll(type, seen))
  }
  return true
}

/** The element Schemas of each list among `lists`; none where one is no list. */
const elementsOf = (
  lists: ReadonlyArray<SchemaAST.AST>,
): Option.Option<ReadonlyArray<SchemaAST.AST>> =>
  allLeaves(lists, list =>
    SchemaAST.isArrays(list)
      ? Option.some([...list.elements, ...list.rest])
      : SchemaAST.isUnknown(list) || SchemaAST.isAny(list)
        ? Option.some([list])
        : Option.none(),
  )

/** Where a read starts (the environment, or a fold's element) and the path to a union under it. */
type Place = readonly [start: Node.Binder | undefined, at: string]

const placeKey = ([start, at]: Place, binders: Map<Node.Binder, number>): string => {
  if (start === undefined) return `env ${at}`
  let id = binders.get(start)
  if (id === undefined) {
    id = binders.size
    binders.set(start, id)
  }
  return `${id} ${at}`
}

/** The tag a read of `path` equal to `value` gives the union the path's last field is of. */
const tagAt = (path: Node.PathNode, value: unknown): Option.Option<readonly [Place, Tag]> => {
  const field = path.segments.at(-1)
  return field === undefined || typeof value !== 'string'
    ? Option.none()
    : Option.some([[path.bound, JSON.stringify(path.segments.slice(0, -1))], { field, value }])
}

/** The tag `node` tests a union for, `is(u.<field>, 'value')` either way round, with the union's place. */
const tagTest = (node: Node.Node): Option.Option<readonly [Place, Tag]> => {
  if (!Node.$is('Call')(node) || node.op.id !== 'eq.is' || node.args.length !== 2) {
    return Option.none()
  }
  const [left, right] = node.args
  const [path, literal] = Node.$is('Path')(left!) ? [left, right!] : [right!, left!]
  return Node.$is('Path')(path) && Node.$is('Lit')(literal)
    ? tagAt(path, literal.value)
    : Option.none()
}

/** The tag test `node` negates: `not(is(…))`. */
const negatedTagTest = (node: Node.Node): Option.Option<readonly [Place, Tag]> =>
  Node.$is('Call')(node) && node.op.id === 'bool.not' && node.args.length === 1
    ? tagTest(node.args[0]!)
    : Option.none()

/**
 * In an `and` or an `or`, an argument counts only once those before it left
 * the answer open: a tag test before it in an `and`, or its negation in an `or`.
 */
const OPENED_BY: ReadonlyMap<string, (node: Node.Node) => Option.Option<readonly [Place, Tag]>> =
  new Map([
    ['bool.and', tagTest],
    ['bool.or', negatedTagTest],
  ])

/**
 * The first read in `node`, a rule over a value of `root`, whose stored value
 * may differ from what the parser hands a filter; none where every read agrees.
 */
export const projectedRead = (
  root: SchemaAST.AST,
  node: Node.Node,
): Option.Option<ReadonlyArray<string>> => {
  const scope = new Map<Node.Binder, ReadonlyArray<SchemaAST.AST>>()
  const binders = new Map<Node.Binder, number>()
  type Tags = ReadonlyMap<string, Tag>
  const knowing = (
    tags: Tags,
    tests: ReadonlyArray<Option.Option<readonly [Place, Tag]>>,
  ): Tags => {
    const found = tests.flatMap(Option.toArray)
    if (found.length === 0) return tags
    const next = new Map(tags)
    for (const [place, tag] of found) next.set(placeKey(place, binders), tag)
    return next
  }
  const reached = (
    path: Node.PathNode,
    tags: Tags,
  ): Option.Option<ReadonlyArray<SchemaAST.AST>> => {
    const known: Known = at =>
      Option.fromUndefinedOr(tags.get(placeKey([path.bound, JSON.stringify(at)], binders)))
    if (path.bound === undefined) return leaves(root, path.segments, [], known)
    const elements = scope.get(path.bound)
    return elements === undefined
      ? Option.none()
      : allLeaves(elements, element => leaves(element, path.segments, [], known))
  }
  const read = (
    path: Node.PathNode,
    whole: boolean,
    tags: Tags,
  ): Option.Option<ReadonlyArray<string>> => {
    const found = reached(path, tags)
    const agrees =
      Option.isSome(found) && (!whole || found.value.every(leaf => keepsAll(leaf, new Set())))
    return agrees ? Option.none() : Option.some(path.segments)
  }
  const first = (
    parts: ReadonlyArray<readonly [Node.Node, Tags]>,
  ): Option.Option<ReadonlyArray<string>> => {
    for (const [part, tags] of parts) {
      const found = visit(part, tags)
      if (Option.isSome(found)) return found
    }
    return Option.none()
  }
  const visit = (current: Node.Node, tags: Tags): Option.Option<ReadonlyArray<string>> =>
    Node.$match(current, {
      Lit: () => Option.none(),
      Path: path => read(path, true, tags),
      Call: ({ op, args }) => {
        const [subject, ...rest] = args
        if (SHAPE_ONLY.has(op.id) && subject !== undefined && Node.$is('Path')(subject)) {
          return Option.orElse(read(subject, false, tags), () =>
            first(rest.map(arg => [arg, tags] as const)),
          )
        }
        const test = OPENED_BY.get(op.id)
        return first(
          args.map(
            (arg, index) =>
              [
                arg,
                test === undefined ? tags : knowing(tags, args.slice(0, index).map(test)),
              ] as const,
          ),
        )
      },
      If: ({ cond, then, otherwise }) =>
        first([
          [cond, tags],
          [then, knowing(tags, [tagTest(cond)])],
          [otherwise, knowing(tags, [negatedTagTest(cond)])],
        ]),
      Match: ({ on, cases, otherwise }) =>
        first([
          [on, tags],
          ...cases.map(
            ([value, arm]) =>
              [arm, Node.$is('Path')(on) ? knowing(tags, [tagAt(on, value)]) : tags] as const,
          ),
          ...Option.toArray(otherwise).map(arm => [arm, tags] as const),
        ]),
      Opaque: ({ reads }) =>
        Option.match(reads, {
          onNone: () => Option.some([]),
          onSome: paths => {
            for (const segments of paths) {
              const found = read(Node.Path({ segments, ast: Option.none() }), true, tags)
              if (Option.isSome(found)) return found
            }
            return Option.none()
          },
        }),
      Rows: rows => {
        const body = Node.rowsBody(rows).map(part => [part, tags] as const)
        const source = Node.rowsSource(rows.over)
        if (!Node.$is('Path')(source)) {
          // Its elements have no Schema here, so a read of one is taken as projected.
          return Option.orElse(visit(source, tags), () => first(body))
        }
        const lists = reached(source, tags)
        if (Option.isNone(lists)) return Option.some(source.segments)
        const elements = Node.RowsOver.$is('List')(rows.over)
          ? elementsOf(lists.value)
          : Option.none()
        if (Option.isSome(elements)) scope.set(rows.binder, elements.value)
        return first(body)
      },
    })
  return visit(node, new Map())
}
