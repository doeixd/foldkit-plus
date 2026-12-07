/**
 * Walking expressions and folds for read dependencies, separating what a fold's
 * source expression reads from the list places that supply its elements.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { pinOf } from './keyedPin.js'
import * as Node from './node.js'
import { keyDeclarationOfAst, keyDeclarationOfNode } from './ops/arrKeyed.js'
import * as Path from './path.js'
import type { EnvOf, Expr } from './path.js'
import { EVERY } from './pathSegments.js'
import { Dynamic, Root, type Place } from './place.js'

/**
 * Places always read or possibly read, relative to `root`. An absent `may`
 * means unknown reads.
 */
export interface Reads<R extends Root = 'env'> {
  readonly root: R
  readonly must: ReadonlyArray<Place>
  readonly may: Option.Option<ReadonlyArray<Place>>
}

export interface Found {
  readonly place: Place
  readonly must: boolean
}

export interface Bound {
  readonly bases: ReadonlyArray<Place>
  readonly must: boolean
  readonly read: () => void
}

/** Folds that cannot stop at the first answer. */
const scansEvery = new Set<Node.RowsFold>(['count', 'sum', 'min', 'max', 'reduce', 'keep', 'patch'])

const isLit = (node: Node.Node, value: unknown): boolean =>
  Node.$is('Lit')(node) && node.value === value

const isNullLit = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) && (node.value === null || node.value === undefined)

/**
 * Every key field declared by `Arr.keyed` across any `Option`, `Suspend`, or
 * union member of `ast`, or `Option.none()` where a member's Schema does not
 * rule out an unknown keyed list (`Schema.Unknown`, untyped declaration).
 */
const keyFieldsOfAst = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): Option.Option<ReadonlyArray<string>> => {
  let current = ast
  const nextSeen = new Set(seen)
  while (SchemaAST.isSuspend(current)) {
    if (nextSeen.has(current)) return Option.some([])
    nextSeen.add(current)
    current = current.thunk()
  }
  const inner = Path.optionInner(current)
  if (Option.isSome(inner)) return keyFieldsOfAst(inner.value, nextSeen)
  if (SchemaAST.isNull(current) || SchemaAST.isUndefined(current)) return Option.some([])
  if (SchemaAST.isUnion(current)) {
    const collected = new Set<string>()
    for (const member of current.types) {
      const fields = keyFieldsOfAst(member, nextSeen)
      if (Option.isNone(fields)) return Option.none()
      for (const field of fields.value) collected.add(field)
    }
    return Option.some(Array.from(collected))
  }
  const declared = keyDeclarationOfAst(current)
  if (declared !== undefined) {
    return Option.some(declared.structured?.fields ?? [declared.field])
  }
  if (SchemaAST.isArrays(current)) return Option.some([])
  return Option.none()
}

const unionKeyFields = (
  entries: ReadonlyArray<Option.Option<ReadonlyArray<string>>>,
): Option.Option<ReadonlyArray<string>> => {
  const collected = new Set<string>()
  for (const entry of entries) {
    if (Option.isNone(entry)) return Option.none()
    for (const field of entry.value) collected.add(field)
  }
  return Option.some(Array.from(collected))
}

/**
 * All declared key fields across any list source that may flow into `node`, or
 * `Option.none()` when a reachable source does not rule out an unknown keyed list.
 */
const keyFieldsOfList = (node: Node.Node): Option.Option<ReadonlyArray<string>> => {
  if (Node.$is('Rows')(node)) {
    return (node.fold.id === 'keep' || node.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(node.over)
      ? keyFieldsOfList(node.over.list)
      : Option.some([])
  }
  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'arr.append' || node.op.id === 'arr.move' || node.op.id === 'arr.with') &&
    node.args.length > 0
  ) {
    return keyFieldsOfList(node.args[0]!)
  }
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'null.coalesce') {
    return unionKeyFields(node.args.map(keyFieldsOfList))
  }
  if (Node.$is('If')(node)) {
    if (isLit(node.cond, true)) return keyFieldsOfList(node.then)
    if (isLit(node.cond, false)) return keyFieldsOfList(node.otherwise)
    if (Node.$is('Lit')(node.cond)) return Option.some([])
    return unionKeyFields([keyFieldsOfList(node.then), keyFieldsOfList(node.otherwise)])
  }
  if (Node.$is('Match')(node)) {
    return unionKeyFields([
      ...node.cases.map(([, arm]) => keyFieldsOfList(arm)),
      ...Option.toArray(node.otherwise).map(keyFieldsOfList),
    ])
  }
  if (Node.$is('Lit')(node)) return Option.some([])
  return Node.$is('Path')(node) ? Option.flatMap(node.ast, keyFieldsOfAst) : Option.none()
}

/** Whether `rows.set` writes a key field of any keyed list reachable in `list` (or `list` may hold an unknown keyed list). */
export const changesAnyKey = (rows: Node.Rows, list: Node.Node): boolean =>
  Option.match(keyFieldsOfList(list), {
    onNone: () => rows.set.length > 0,
    onSome: fields => rows.set.some(([field]) => fields.includes(field)),
  })

/**
 * The key declaration carried by a list expression for footprint soundness.
 * `If` only inherits one arm's declaration when the opposite arm is a null
 * literal; mixing a keyed list with an unkeyed list yields `undefined`.
 */
export const declaredKeyOfList = (node: Node.Node): ReturnType<typeof keyDeclarationOfNode> => {
  if (Node.$is('Rows')(node)) {
    return (node.fold.id === 'keep' || node.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(node.over)
      ? declaredKeyOfList(node.over.list)
      : undefined
  }
  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'arr.append' || node.op.id === 'arr.move' || node.op.id === 'arr.with') &&
    node.args.length > 0
  ) {
    return declaredKeyOfList(node.args[0]!)
  }
  if (Node.$is('If')(node)) {
    if (isLit(node.cond, true)) return declaredKeyOfList(node.then)
    if (isLit(node.cond, false)) return declaredKeyOfList(node.otherwise)
    if (isNullLit(node.then)) return declaredKeyOfList(node.otherwise)
    if (isNullLit(node.otherwise)) return declaredKeyOfList(node.then)
    const left = declaredKeyOfList(node.then)
    const right = declaredKeyOfList(node.otherwise)
    return left !== undefined &&
      right !== undefined &&
      left.field === right.field &&
      left.structured === right.structured
      ? left
      : undefined
  }
  return Node.$is('Path')(node) ? keyDeclarationOfNode(node) : undefined
}

type KeyPlace = Extract<Dynamic, { readonly _tag: 'Key' }>

/** A negated pin can select a single row to exclude only for `keep`. */
export const keyOf = (
  rows: Node.Rows,
  declared: ReturnType<typeof keyDeclarationOfNode>,
): Option.Option<KeyPlace> =>
  Option.flatMap(pinOf(rows, declared?.structured), found => {
    if (
      (found.negated && rows.fold.id !== 'keep') ||
      (declared !== undefined && declared.field !== found.field)
    )
      return Option.none()
    const { field, value } = found
    const parts = declared?.structured?.parts(value)
    return Option.some(
      parts === undefined ? Dynamic.Key({ field, value }) : Dynamic.Key({ field, value, parts }),
    )
  })

const isNegatedPin = (
  rows: Node.Rows,
  declared: ReturnType<typeof keyDeclarationOfNode>,
): boolean =>
  declared !== undefined && Option.exists(pinOf(rows, declared.structured), found => found.negated)

export const changesKey = (
  rows: Node.Rows,
  declared: ReturnType<typeof keyDeclarationOfNode>,
): boolean => {
  if (declared === undefined) {
    return Option.exists(pinOf(rows), found => rows.set.some(([field]) => field === found.field))
  }
  const fields = declared.structured?.fields ?? [declared.field]
  return rows.set.some(([field]) => fields.includes(field))
}

interface ListSource extends Found {
  readonly keyFields: Option.Option<ReadonlyArray<string>>
}

const emitKeyFields = (
  place: Place,
  fields: ReadonlyArray<string>,
  out: (found: Found) => void,
): void => {
  for (const keyField of fields) {
    out({ place: [...place, EVERY, keyField], must: false })
  }
}

const emitKeyReads = (lists: ReadonlyArray<ListSource>, out: (found: Found) => void): void => {
  for (const { place, keyFields } of lists) {
    if (Option.isNone(keyFields)) {
      out({ place, must: false })
    } else {
      emitKeyFields(place, keyFields.value, out)
    }
  }
}

/** Return the list places that supply elements. Report predicates, conditions and operands as reads. */
const listProvenance = (
  node: Node.Node,
  must: boolean,
  inBody: boolean,
  scope: ReadonlyMap<Node.Binder, Bound>,
  out: (found: Found) => void,
  unknown: () => void,
): ReadonlyArray<ListSource> =>
  Node.$match(node, {
    Path: ({ segments, bound, ast }) => {
      const keyFields = Option.flatMap(ast, keyFieldsOfAst)
      if (bound === undefined) return [{ place: segments, must: must && !inBody, keyFields }]
      const element = scope.get(bound)
      if (element === undefined) return []
      element.read()
      return element.bases.map(base => ({
        place: [...base, ...segments],
        must: must && element.must,
        keyFields,
      }))
    },
    If: ({ cond, then, otherwise }) => {
      walk(cond, must, inBody, scope, out, unknown)
      if (isLit(cond, true)) return listProvenance(then, must, inBody, scope, out, unknown)
      if (isLit(cond, false)) return listProvenance(otherwise, must, inBody, scope, out, unknown)
      if (Node.$is('Lit')(cond)) return []
      return [
        ...listProvenance(then, false, inBody, scope, out, unknown),
        ...listProvenance(otherwise, false, inBody, scope, out, unknown),
      ]
    },
    Match: ({ on, cases, otherwise }) => {
      walk(on, must, inBody, scope, out, unknown)
      return [
        ...cases.flatMap(([, arm]) => listProvenance(arm, false, inBody, scope, out, unknown)),
        ...Option.toArray(otherwise).flatMap(arm =>
          listProvenance(arm, false, inBody, scope, out, unknown),
        ),
      ]
    },
    Rows: inner => {
      if (inner.fold.id === 'keep' || inner.fold.id === 'patch') {
        return walkRows(inner, must, inBody, scope, out, unknown, false).map(
          ({ place, keyFields }) => ({
            place,
            must: false,
            keyFields,
          }),
        )
      }
      walk(inner, must, inBody, scope, out, unknown)
      return []
    },
    Call: ({ op, args }) => {
      if (!Node.isForeign(op) && op.id === 'arr.with' && args.length === 3) {
        const lists = listProvenance(args[0]!, false, inBody, scope, out, unknown)
        emitKeyReads(lists, out)
        walk(args[1]!, must, inBody, scope, out, unknown)
        walk(args[2]!, must, inBody, scope, out, unknown)
        return lists
      }
      if (!Node.isForeign(op) && op.id === 'null.coalesce') {
        return args.flatMap(arg => listProvenance(arg, false, inBody, scope, out, unknown))
      }
      for (const arg of args) walk(arg, must, inBody, scope, out, unknown)
      return []
    },
    Lit: () => [],
    Opaque: () => {
      walk(node, must, inBody, scope, out, unknown)
      return []
    },
  })

/** Report what a fold reads and return the list places available to an enclosing fold. */
export const walkRows = (
  rows: Node.Rows,
  must: boolean,
  inBody: boolean,
  scope: ReadonlyMap<Node.Binder, Bound>,
  out: (found: Found) => void,
  unknown: () => void,
  returnsRows: boolean,
): ReadonlyArray<ListSource> => {
  const sources = listProvenance(Node.rowsSource(rows.over), must, inBody, scope, out, unknown)
  const lists: ReadonlyArray<ListSource> = sources.map(({ place, must: held, keyFields }) => ({
    place: Node.RowsOver.$match(rows.over, {
      List: () => place,
      Related: ({ relation }) => [...place, Node.relatedSegment(relation)],
    }),
    must: held,
    keyFields: Node.RowsOver.$is('List')(rows.over) ? keyFields : Option.some([]),
  }))
  const declared = Node.RowsOver.$is('List')(rows.over)
    ? declaredKeyOfList(rows.over.list)
    : undefined
  const key = declared === undefined ? Option.none<KeyPlace>() : keyOf(rows, declared)
  const scans = Option.isNone(key) && scansEvery.has(rows.fold.id)
  const listMust = lists.every(list => list.must)
  const bases = lists.map(({ place }) => [...place, Option.getOrElse(key, () => EVERY)])
  // The inner list may be empty, leaving the enclosing element unread.
  const outer = new Map(Array.from(scope, ([binder, bound]) => [binder, { ...bound, must: false }]))
  const bodyOf = (part: Node.Node, partMust: boolean): boolean => {
    let used = false
    const own: Bound = { bases, must: listMust && partMust, read: () => (used = true) }
    walk(part, true, true, new Map([...outer, [rows.binder, own]]), out, unknown)
    return used
  }
  let readsElement = false
  if (Option.isSome(key)) {
    // Finding a row depends on its lookup value and the list's keys.
    walk(key.value.value, false, inBody, scope, out, unknown)
    for (const { place } of lists)
      for (const field of declared?.structured?.fields ?? [key.value.field])
        out({ place: [...place, EVERY, field], must: false })
  }
  for (const where of Option.toArray(rows.where))
    readsElement = bodyOf(where, scans) || readsElement
  const all = scans && Option.isNone(rows.where)
  for (const value of Option.toArray(rows.value)) readsElement = bodyOf(value, all) || readsElement
  for (const [, set] of rows.set) readsElement = bodyOf(set, all) || readsElement
  // A patch that changes a key part moves the row to a new key, copying its other fields
  // and checking key uniqueness against every row of each keyed source.
  if (rows.fold.id === 'patch') {
    if (changesKey(rows, declared)) {
      for (const base of bases) out({ place: base, must: false })
    }
    for (const { place, keyFields } of lists) {
      if (Option.isNone(keyFields)) {
        if (rows.set.length > 0) out({ place: [...place, EVERY], must: false })
      } else if (rows.set.some(([field]) => keyFields.value.includes(field))) {
        emitKeyFields(place, keyFields.value, out)
        out({ place: [...place, Option.getOrElse(key, () => EVERY)], must: false })
      }
    }
  }
  if (returnsRows && readsElement) {
    // A patch carries every row through, and a negated keep returns rows outside its pin.
    if (rows.fold.id === 'patch' || (rows.fold.id === 'keep' && isNegatedPin(rows, declared))) {
      for (const { place } of lists) out({ place: [...place, EVERY], must: false })
    } else if (rows.fold.id === 'keep' || (rows.fold.id === 'find' && Option.isNone(rows.value))) {
      for (const base of bases) out({ place: base, must: false })
    }
  }
  // A body that reads nothing of its element still reads which elements there are: their
  // membership, where the fold gives back no row (a row given back is read whole).
  const givesRows =
    rows.fold.id === 'keep' ||
    rows.fold.id === 'patch' ||
    (rows.fold.id === 'find' && Option.isNone(rows.value))
  if (!readsElement) for (const list of lists) out(givesRows ? list : membershipOf(list))
  return lists
}

/** Which rows `list` holds, where its key fields are known; the whole list where they are not. */
const membershipOf = (list: ListSource): Found =>
  Option.match(list.keyFields, {
    onNone: () => list,
    onSome: keys => ({ place: [...list.place, Dynamic.Membership({ keys })], must: list.must }),
  })

/** Operations whose answer depends on which elements a list holds and on nothing they hold. */
const measuresList = new Set<string>(['arr.count', 'arr.isEmpty'])

/** Report reads and their certainty. A branch is read only when taken. */
export const walk = (
  node: Node.Node,
  must: boolean,
  inBody: boolean,
  scope: ReadonlyMap<Node.Binder, Bound>,
  out: (found: Found) => void,
  unknown: () => void,
): void => {
  const visit = (current: Node.Node, certain: boolean): void =>
    walk(current, certain, inBody, scope, out, unknown)
  Node.$match(node, {
    Lit: () => {},
    Path: ({ segments, bound }) => {
      if (bound === undefined) {
        out({ place: segments, must: must && !inBody })
        return
      }
      const element = scope.get(bound)
      if (element === undefined) return
      element.read()
      for (const base of element.bases)
        out({ place: [...base, ...segments], must: must && element.must })
    },
    Call: ({ op, args }) => {
      if (!Node.isForeign(op) && measuresList.has(op.id) && args.length === 1) {
        for (const list of listProvenance(args[0]!, must, inBody, scope, out, unknown))
          out(membershipOf(list))
        return
      }
      for (const arg of args) visit(arg, must)
    },
    If: ({ cond, then, otherwise }) => {
      visit(cond, must)
      if (isLit(cond, true)) visit(then, must)
      else if (isLit(cond, false)) visit(otherwise, must)
      else if (!Node.$is('Lit')(cond)) {
        visit(then, false)
        visit(otherwise, false)
      }
    },
    Match: ({ on, cases, otherwise }) => {
      visit(on, must)
      for (const [, arm] of cases) visit(arm, false)
      if (Option.isSome(otherwise)) visit(otherwise.value, false)
    },
    Opaque: ({ reads }) => {
      if (Option.isNone(reads)) {
        unknown()
        return
      }
      // What an opaque term declares is a bound, not a read it is held to.
      for (const segments of reads.value) out({ place: segments, must: false })
    },
    Rows: rows => {
      walkRows(rows, must, inBody, scope, out, unknown, true)
    },
  })
}

const placeKey = (place: Place): string =>
  JSON.stringify(
    place.map(segment =>
      typeof segment === 'string'
        ? segment
        : Dynamic.$match(segment, {
            Key: ({ field, value }) => ['key', field, Node.key(value)],
            At: ({ index }) => ['at', Node.key(index)],
            Membership: ({ keys }) => ['members', ...keys],
          }),
    ),
  )

/** A definite read supersedes a possible read at the same place. */
export const collector = () => {
  const seen = new Map<string, Found>()
  let isUnknown = false
  return {
    out: (found: Found): void => {
      const k = placeKey(found.place)
      const known = seen.get(k)
      if (known === undefined || (!known.must && found.must)) seen.set(k, found)
    },
    unknown: (): void => {
      isUnknown = true
    },
    reads: <R extends Root>(root: R): Reads<R> => {
      const all = Array.from(seen.values())
      return {
        root,
        must: all.filter(found => found.must).map(found => found.place),
        may: isUnknown
          ? Option.none()
          : Option.some(all.filter(found => !found.must).map(found => found.place)),
      }
    },
  }
}

const exprMemo = new WeakMap<Node.Node, Reads<'env'>>() // state: reads cached by immutable node identity; the root is relabelled per call

/** The reads of `node` relative to `root`, which the caller vouches for (a binding typed over the state). */
export const readsAt = <R extends Root>(node: Node.Node, root: R): Reads<R> => {
  let walked = exprMemo.get(node)
  if (walked === undefined) {
    const found = collector()
    walk(node, true, false, new Map(), found.out, found.unknown)
    walked = found.reads(Root.Env)
    exprMemo.set(node, walked)
  }
  return { ...walked, root }
}

/**
 * What an expression or a path is read over, as it was built: the state's
 * Schema (`Path.from(State)`), or the record of slices (`Expr.in({ state: State })`).
 */
export type Over = Schema.Top | Readonly<Record<string, Schema.Top>>

/** The Schemas field `name` of a value of `ast` may have: one per member of a union that declares it. */
const fieldAsts = (ast: SchemaAST.AST, name: string): ReadonlyArray<SchemaAST.AST> => {
  const current = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const inner = Path.optionInner(current)
  if (Option.isSome(inner)) return fieldAsts(inner.value, name)
  if (SchemaAST.isUnion(current)) return current.types.flatMap(member => fieldAsts(member, name))
  if (!SchemaAST.isObjects(current)) return []
  const declared = current.propertySignatures.find(property => property.name === name)
  return declared !== undefined ? [declared.type] : current.indexSignatures.map(sig => sig.type)
}

/** Whether the Schema `ast` sits at `at` in a value of `rootAst`. */
const isAnchoredAt = (rootAst: SchemaAST.AST, at: ReadonlyArray<string>, ast: SchemaAST.AST) =>
  at
    .reduce<ReadonlyArray<SchemaAST.AST>>(
      (candidates, segment) => candidates.flatMap(candidate => fieldAsts(candidate, segment)),
      [rootAst],
    )
    .includes(ast)

/** Each read of the environment `node` makes: its segments, and the Schema root it was built from. */
const freeReads = (
  node: Node.Node,
  each: (segments: ReadonlyArray<string>, anchor: Node.PathRoot | undefined) => void,
): void => {
  const seen = new Set<Node.Node>()
  const visit = (current: Node.Node): void => {
    if (seen.has(current)) return
    seen.add(current)
    Node.$match(current, {
      Lit: () => {},
      Path: path => {
        if (path.bound === undefined) each(path.segments, path.root)
      },
      Call: ({ args }) => args.forEach(visit),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, arm] of cases) visit(arm)
        Option.map(otherwise, visit)
      },
      Opaque: ({ reads }) => {
        for (const segments of Option.getOrElse(reads, () => [])) each(segments, undefined)
      },
      Rows: rows => {
        visit(Node.rowsSource(rows.over))
        Node.rowsBody(rows).forEach(visit)
      },
    })
  }
  visit(node)
}

/**
 * The root `over` gives, once every read of `node` is shown to start there.
 * Over a state, a read built from a Schema must have been built from `over`'s
 * (or a part of it), and one built from raw segments must start at one of its
 * fields. Over an environment, a read must start at one of its slices, and one
 * built from a Schema under `state` (the slice a transition writes) must have
 * been built from that slice's: a lifted part of the state that happens to be
 * named `state` is not the slice. Other slices are only named, since no write
 * reaches them (a lifted step's input is a Schema of its own). A call whose
 * types were bypassed is refused here.
 */
const rootOver = (call: string, node: Node.Node, over: Over): Root => {
  const state = Schema.isSchema(over)
  const slices: Readonly<Record<string, Schema.Top>> = state ? {} : over
  freeReads(node, (segments, anchor) => {
    const fits = state
      ? anchor === undefined
        ? segments.length === 0 || fieldAsts(over.ast, segments[0]!).length > 0
        : isAnchoredAt(over.ast, anchor.at, anchor.ast)
      : (() => {
          const [slice, ...rest] = anchor?.at ?? segments
          const schema =
            slice !== undefined && Object.hasOwn(slices, slice) ? slices[slice] : undefined
          return (
            schema !== undefined &&
            (anchor === undefined ||
              slice !== 'state' ||
              isAnchoredAt(schema.ast, rest, anchor.ast))
          )
        })()
    if (!fits)
      throw new Error(
        `${call}: the expression reads "${segments.join('.')}", which does not start at ${state ? 'the state Schema given' : `a slice of { ${Object.keys(slices).join(', ')} }`}; pass what it was built over (the Schema of Path.from, or the record of Expr.in)`,
      )
  })
  return state ? Root.State : Root.Env
}

/**
 * The dependencies of an expression, as places relative to what it was built
 * over: its state's Schema (`Path.from(State)`, places such as `['n']`) or the
 * record of its slices (`Expr.in({ state: State })`, places such as
 * `['state', 'n']`). The type of `over` must be the expression's environment,
 * and each read must start there, or the call refuses.
 */
export function readsOf<S extends Schema.Top>(
  expr: Expr<NoInfer<S['Type']>, unknown>,
  over: S,
): Reads<'state'>
export function readsOf<Shape extends Readonly<Record<string, Schema.Top>>>(
  expr: Expr<NoInfer<EnvOf<Shape>>, unknown>,
  over: Shape,
): Reads<'env'>
export function readsOf(expr: { readonly node: Node.Node }, over: Over): Reads<Root> {
  return readsAt(expr.node, rootOver('Graph.readsOf', expr.node, over))
}

/** The root a path built over `over` is relative to, once checked as `readsOf` checks an expression. */
export const pathRoot = (path: { readonly node: Node.Node }, over: Over): Root =>
  rootOver('Graph.access', path.node, over)
