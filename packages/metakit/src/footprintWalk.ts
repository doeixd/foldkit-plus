/**
 * Walking expressions and folds for read dependencies, separating what a fold's
 * source expression reads from the list places that supply its elements.
 */
import { Option, SchemaAST } from 'effect'
import { pinOf } from './keyedPin.js'
import {
  changesKey,
  conjoinRegions,
  declaredKeyOfList,
  keyAstsOfList,
  keyOf,
  orderIndependent,
  regionCanonicalKey,
  regionOf,
  type KeyDeclaration,
  type KeyPlace,
  type RegionPlace,
} from './keyedRegion.js'
import * as Node from './node.js'
import { keyDeclarationOfAst } from './ops/arrKeyed.js'
import { cannotRefuse } from './ops/kind.js'
import * as Path from './path.js'
import { EVERY } from './pathSegments.js'
import { Dynamic, Root, type Place, type Segment } from './place.js'

export { changesKey, declaredKeyOfList, keyOf }

/**
 * Every key field declared by `Arr.keyed` across any `Option`, `Suspend`, or
 * union member of `ast`, or `Option.none()` where a member's Schema does not
 * rule out an unknown keyed list (`Schema.Unknown`, untyped declaration).
 */
export const keyFieldsOfAst = (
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
const scansEvery = new Set<Node.RowsFold>([
  'count',
  'countDistinct',
  'sum',
  'min',
  'max',
  'reduce',
  'the',
  'keep',
  'patch',
])

const isLit = (node: Node.Node, value: unknown): boolean =>
  Node.$is('Lit')(node) && node.value === value

const isNegatedPin = (rows: Node.Rows, declared: KeyDeclaration): boolean =>
  declared !== undefined && Option.exists(pinOf(rows, declared.structured), found => found.negated)

interface ListSource extends Found {
  readonly keyFields: Option.Option<ReadonlyArray<string>>
  readonly narrowed?: KeyPlace | RegionPlace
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

const bodyMayRefuse = (rows: Node.Rows): boolean =>
  Option.isSome(Node.ownerOf(rows.fold)) ||
  Option.isSome(Node.unknownFold(rows)) ||
  Option.exists(rows.where, w => !cannotRefuse(w)) ||
  (rows.fold.id === 'patch' && rows.set.some(([, v]) => !cannotRefuse(v)))

const emitNarrowedCount = (
  list: ListSource,
  narrowed: KeyPlace | RegionPlace,
  out: (found: Found) => void,
): void => {
  if (Dynamic.$is('Region')(narrowed)) {
    for (const field of narrowed.fields) {
      out({ place: [...list.place, narrowed, field], must: false })
    }
    return
  }
  const fields = Option.getOrElse(list.keyFields, () => [narrowed.field])
  for (const field of fields) {
    out({ place: [...list.place, narrowed, field], must: false })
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
  root: Root,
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
      walk(cond, must, inBody, scope, out, unknown, root)
      if (isLit(cond, true)) return listProvenance(then, must, inBody, scope, out, unknown, root)
      if (isLit(cond, false))
        return listProvenance(otherwise, must, inBody, scope, out, unknown, root)
      if (Node.$is('Lit')(cond)) return []
      return [
        ...listProvenance(then, false, inBody, scope, out, unknown, root),
        ...listProvenance(otherwise, false, inBody, scope, out, unknown, root),
      ]
    },
    Match: ({ on, cases, otherwise }) => {
      walk(on, must, inBody, scope, out, unknown, root)
      return [
        ...cases.flatMap(([, arm]) =>
          listProvenance(arm, false, inBody, scope, out, unknown, root),
        ),
        ...Option.toArray(otherwise).flatMap(arm =>
          listProvenance(arm, false, inBody, scope, out, unknown, root),
        ),
      ]
    },
    Rows: inner => {
      if (inner.fold.id === 'keep' || inner.fold.id === 'patch') {
        return walkRows(inner, must, inBody, scope, out, unknown, false, root).map(
          ({ place, keyFields, narrowed }) => ({
            place,
            must: false,
            keyFields,
            ...(narrowed === undefined ? {} : { narrowed }),
          }),
        )
      }
      walk(inner, must, inBody, scope, out, unknown, root)
      return []
    },
    Call: ({ op, args }) => {
      if (!Node.isForeign(op) && op.id === 'arr.with' && args.length === 3) {
        const lists = listProvenance(args[0]!, false, inBody, scope, out, unknown, root)
        emitKeyReads(lists, out)
        for (const { place } of lists) {
          out({ place: [...place, Dynamic.Order({})], must: false })
        }
        walk(args[1]!, must, inBody, scope, out, unknown, root)
        walk(args[2]!, must, inBody, scope, out, unknown, root)
        return lists.map(({ place, must: m, keyFields }) => ({ place, must: m, keyFields }))
      }
      if (!Node.isForeign(op) && op.id === 'null.coalesce') {
        return args.flatMap(arg => listProvenance(arg, false, inBody, scope, out, unknown, root))
      }
      for (const arg of args) walk(arg, must, inBody, scope, out, unknown, root)
      return []
    },
    Lit: () => [],
    Opaque: () => {
      walk(node, must, inBody, scope, out, unknown, root)
      return []
    },
  })

/** Combine an inner `keep`'s narrowing with an outer fold's pin/region at the same list level. */
const combineElement = (
  narrowed: KeyPlace | RegionPlace | undefined,
  key: Option.Option<KeyPlace>,
  region: Option.Option<RegionPlace>,
  ownOrdered: boolean,
): Segment => {
  if (Option.isSome(key)) return key.value
  if (Option.isSome(region)) {
    const reg = Dynamic.Region({ ...region.value, ordered: ownOrdered })
    if (narrowed !== undefined) {
      if (Dynamic.$is('Key')(narrowed)) return narrowed
      if (narrowed.field === reg.field) {
        return conjoinRegions(narrowed, reg, narrowed.ordered || ownOrdered)
      }
    }
    return reg
  }
  if (narrowed !== undefined) {
    return Dynamic.$is('Region')(narrowed)
      ? Dynamic.Region({ ...narrowed, ordered: narrowed.ordered || ownOrdered })
      : narrowed
  }
  return EVERY
}

/** Report what a fold reads and return the list places available to an enclosing fold. */
export const walkRows = (
  rows: Node.Rows,
  must: boolean,
  inBody: boolean,
  scope: ReadonlyMap<Node.Binder, Bound>,
  out: (found: Found) => void,
  unknown: () => void,
  returnsRows: boolean,
  root: Root = Root.Env,
): ReadonlyArray<ListSource> => {
  const sources = listProvenance(
    Node.rowsSource(rows.over),
    must,
    inBody,
    scope,
    out,
    unknown,
    root,
  )
  const isList = Node.RowsOver.$is('List')(rows.over)
  const lists: ReadonlyArray<ListSource> = sources.map(
    ({ place, must: held, keyFields, narrowed }) => ({
      place: Node.RowsOver.$match(rows.over, {
        List: () => place,
        Related: ({ relation }) => [...place, Node.relatedSegment(relation)],
      }),
      must: held,
      keyFields: isList ? keyFields : Option.some([]),
      ...(isList && narrowed !== undefined ? { narrowed } : {}),
    }),
  )
  const declared = isList ? declaredKeyOfList(rows.over.list) : undefined
  const key = declared === undefined ? Option.none<KeyPlace>() : keyOf(rows, declared, root)
  const keyAsts =
    declared !== undefined && isList
      ? keyAstsOfList(rows.over.list, declared.structured?.fields ?? [declared.field])
      : undefined
  const region = Option.isSome(key)
    ? Option.none<RegionPlace>()
    : regionOf(rows, declared, root, keyAsts)
  const ownOrdered =
    (returnsRows && !orderIndependent(rows)) || (!returnsRows && bodyMayRefuse(rows))
  const elements = lists.map(list => combineElement(list.narrowed, key, region, ownOrdered))
  const scans = Option.isNone(key) && Option.isNone(region) && scansEvery.has(rows.fold.id)
  const listMust = lists.every(list => list.must)
  const bases = lists.map((list, i) => [...list.place, elements[i]!])
  // The inner list may be empty, leaving the enclosing element unread.
  const outer = new Map(Array.from(scope, ([binder, bound]) => [binder, { ...bound, must: false }]))
  const bodyOf = (part: Node.Node, partMust: boolean): boolean => {
    let used = false
    const own: Bound = { bases, must: listMust && partMust, read: () => (used = true) }
    walk(part, true, true, new Map([...outer, [rows.binder, own]]), out, unknown, root)
    return used
  }
  let readsElement = false
  if (Option.isSome(key)) {
    // Finding a row depends on its lookup value; keyed lists need no `[EVERY, keyField]` read.
    walk(key.value.value, false, inBody, scope, out, unknown, root)
  }
  for (const where of Option.toArray(rows.where))
    readsElement = bodyOf(where, scans) || readsElement
  const all = scans && Option.isNone(rows.where)
  for (const value of Option.toArray(rows.value)) readsElement = bodyOf(value, all) || readsElement
  for (const [, set] of rows.set) readsElement = bodyOf(set, all) || readsElement
  if (ownOrdered && declared !== undefined) {
    for (let i = 0; i < lists.length; i++) {
      if (elements[i] === EVERY) {
        out({ place: [...lists[i]!.place, Dynamic.Order({})], must: false })
      }
    }
  }
  // A patch that changes a key part moves the row to a new key, copying its other fields
  // and checking key uniqueness against every row of each keyed source.
  if (rows.fold.id === 'patch') {
    if (changesKey(rows, declared)) {
      for (const base of bases) out({ place: base, must: false })
    }
    for (let i = 0; i < lists.length; i++) {
      const { place, keyFields } = lists[i]!
      if (Option.isNone(keyFields)) {
        if (rows.set.length > 0) out({ place: [...place, EVERY], must: false })
      } else if (rows.set.some(([field]) => keyFields.value.includes(field))) {
        emitKeyFields(place, keyFields.value, out)
        out({ place: [...place, Option.getOrElse(key, () => EVERY)], must: false })
      }
    }
  }
  const negated = isNegatedPin(rows, declared)
  if (returnsRows && readsElement) {
    // A patch carries every row through, and a negated keep returns rows outside its pin.
    if (rows.fold.id === 'patch' || (rows.fold.id === 'keep' && negated)) {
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
  if (!readsElement) {
    for (const list of lists) {
      if (!givesRows && list.narrowed !== undefined) {
        emitNarrowedCount(list, list.narrowed, out)
      } else {
        out(givesRows ? list : membershipOf(list))
      }
    }
  }
  if (rows.fold.id === 'keep' && !negated) {
    return lists.map((list, i) => {
      const elem = elements[i]!
      if (typeof elem !== 'string' && (Dynamic.$is('Key')(elem) || Dynamic.$is('Region')(elem))) {
        return { ...list, narrowed: elem }
      }
      return list
    })
  }
  return lists
}

/**
 * How many rows `list` holds, where it is keyed (so no committed write gives
 * two rows one key); the whole list where it is not.
 */
const membershipOf = (list: ListSource): Found =>
  Option.isSome(list.keyFields)
    ? { place: [...list.place, Dynamic.Membership()], must: list.must }
    : list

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
  root: Root = Root.Env,
): void => {
  const visit = (current: Node.Node, certain: boolean): void =>
    walk(current, certain, inBody, scope, out, unknown, root)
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
        for (const list of listProvenance(args[0]!, must, inBody, scope, out, unknown, root)) {
          if (list.narrowed !== undefined) {
            emitNarrowedCount(list, list.narrowed, out)
          } else {
            out(membershipOf(list))
          }
        }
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
      walkRows(rows, must, inBody, scope, out, unknown, true, root)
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
            Region: region => ['region', regionCanonicalKey(region)],
            At: ({ index }) => ['at', Node.key(index)],
            Membership: () => ['members'],
            Order: ({ key }) =>
              key === undefined ? ['order'] : ['order', key.field, Node.key(key.value)],
          }),
    ),
  )

const seal = Object.freeze
const sealPairs = <V>(xs: ReadonlyArray<readonly [string, V]>) =>
  seal(xs.map(([f, v]) => seal([f, v] as const)))
const sealKey = ({ parts, termRoot, ...r }: KeyPlace): KeyPlace =>
  seal(
    Dynamic.Key({
      ...r,
      ...(parts ? { parts: sealPairs(parts) } : {}),
      ...(termRoot ? { termRoot } : {}),
    }),
  )
const sealSeg = (seg: Segment): Segment =>
  typeof seg === 'string'
    ? seg
    : seal(
        Dynamic.$match(seg, {
          Key: sealKey,
          Region: ({ keyAsts, ...r }) =>
            Dynamic.Region({
              ...r,
              fields: seal([...r.fields]),
              ...(keyAsts ? { keyAsts: sealPairs(keyAsts) } : {}),
            }),
          At: ({ index }) => Dynamic.At({ index }),
          Membership: () => Dynamic.Membership(),
          Order: ({ key }) => Dynamic.Order(key ? { key: sealKey(key) } : {}),
        }),
      )

/** Seal `places` and nested dynamic segments without freezing borrowed nodes or ASTs. */
export const freezePlaces = (ps: ReadonlyArray<Place>): ReadonlyArray<Place> =>
  seal(ps.map(p => seal(p.map(sealSeg))))

/** Seal a `Reads` descriptor, including its `Option` wrapper and nested places. */
export const freezeReads = <R extends Root>(r: Reads<R>): Reads<R> =>
  seal({
    root: r.root,
    must: freezePlaces(r.must),
    may: seal(Option.isSome(r.may) ? Option.some(freezePlaces(r.may.value)) : Option.none()),
  })

/** A definite read supersedes a possible read at the same place. */
export const collector = () => {
  const seen = new Map<string, Found>()
  let isUnknown = false
  return {
    out: (f: Found): void => {
      const k = placeKey(f.place)
      const known = seen.get(k)
      if (known === undefined || (!known.must && f.must)) seen.set(k, f)
    },
    unknown: (): void => {
      isUnknown = true
    },
    reads: <R extends Root>(root: R): Reads<R> => {
      const all = Array.from(seen.values())
      const by = (m: boolean) => all.filter(f => f.must === m).map(f => f.place)
      return freezeReads({
        root,
        must: by(true),
        may: isUnknown ? Option.none() : Option.some(by(false)),
      })
    },
  }
}

const exprMemoEnv = new WeakMap<Node.Node, Reads<'env'>>() // state: reads cached by immutable node identity for env root
const exprMemoState = new WeakMap<Node.Node, Reads<'state'>>() // state: reads cached by immutable node identity for state root

/** The reads of `node` relative to `root`, which the caller vouches for (a binding typed over the state). */
export const readsAt = <R extends Root>(node: Node.Node, root: R): Reads<R> => {
  const memo = (root === Root.Env ? exprMemoEnv : exprMemoState) as WeakMap<Node.Node, Reads<R>>
  let walked = memo.get(node)
  if (walked === undefined) {
    const found = collector()
    walk(node, true, false, new Map(), found.out, found.unknown, root)
    walked = found.reads(root)
    memo.set(node, walked)
  }
  return walked
}
