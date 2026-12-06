/**
 * What a transition or an expression reads and writes, found without running it.
 * A place is reached on every step taken (`must`), or on some only (`may`).
 *
 * A place is a path from the environment's root whose segments are fields,
 * every element of a list (`Path.EVERY`), or an element a term finds: the row
 * whose key equals a value (`Dynamic.Key`), or the element at an index
 * (`Dynamic.At`). Both carry the term that finds them, so a runtime that
 * knows the input can say which row a step reaches before it runs the step.
 */
import { Data, Option } from 'effect'
import type { StructuredKey } from './keySelection.js'
import * as Node from './node.js'
import { pinOf } from './keyedPin.js'
import { keyDeclarationOfNode } from './ops/arrKeyed.js'
import { isOp } from './ops/eq.js'
import { EVERY } from './pathSegments.js'
import { Dynamic, type Place, type Segment } from './place.js'
import { readsTargetOf } from './transitionPatch.js'
import type { Transition } from './transitionShape.js'
import { Check } from './valueCheck.js'
import { variantReads } from './variantWrite.js'

export { Dynamic, type Place, type Segment }

/** What is read: places read on every step taken, places that may be, and none for `may` where anything may be. */
export interface Reads {
  readonly must: ReadonlyArray<Place>
  readonly may: Option.Option<ReadonlyArray<Place>>
}

/** What is written: places assigned on every step taken, and places some steps assign. */
export interface Writes {
  readonly must: ReadonlyArray<Place>
  readonly may: ReadonlyArray<Place>
}

/**
 * A transition's reads and writes. A step's writes are read against the state
 * before it, so its reads say what it depends on and its writes what it
 * changes. Changing a field of a row carries the row's other fields over, and
 * assigning a path carries what is beside it: neither is listed as a read.
 */
export interface Footprint {
  readonly reads: Reads
  readonly writes: Writes
}

/** How a place is touched: on every step taken, on some, possibly (the reads are unknown), or not at all. */
export type Access = Data.TaggedEnum<{
  Must: {}
  May: {}
  Unknown: {}
  Untouched: {}
}>

export const Access = /* @__PURE__ */ Data.taggedEnum<Access>()

interface Found {
  readonly place: Place
  readonly must: boolean
}

/** The places the elements a fold's binder holds are at, whether each is read on every step, and how a read of one is told to its fold. */
interface Bound {
  readonly bases: ReadonlyArray<Place>
  readonly must: boolean
  readonly read: () => void
}

/** Folds that ask their test of every element, unless an answer refuses: the others stop at an answer. */
const scansEvery = new Set<Node.RowsFold>(['count', 'sum', 'min', 'max', 'reduce', 'keep', 'patch'])

const isLit = (node: Node.Node, value: unknown): boolean =>
  Node.$is('Lit')(node) && node.value === value

/**
 * The key a fold finds its rows by: its test pins the key a held list is
 * declared with, so evaluation reads only the row at that key. A negated pin
 * is read that way only by `keep`, which drops the one row.
 */
type KeyPlace = Extract<Dynamic, { readonly _tag: 'Key' }>

const keyOf = (
  rows: Node.Rows,
  declared: ReturnType<typeof keyDeclarationOfNode>,
): KeyPlace | undefined => {
  const structured = declared?.structured
  const found = Option.getOrUndefined(pinOf(rows, structured))
  if (
    found === undefined ||
    (found.negated && rows.fold.id !== 'keep') ||
    (declared !== undefined && declared.field !== found.field)
  )
    return undefined
  const { field, value } = found
  const parts = structured?.parts(value)
  return parts === undefined ? Dynamic.Key({ field, value }) : Dynamic.Key({ field, value, parts })
}

const changesKey = (rows: Node.Rows, key: StructuredKey | undefined): boolean =>
  key !== undefined && rows.set.some(([field]) => key.fields.includes(field))

/**
 * Every place `node` reads, each with whether it is read wherever `node` is
 * evaluated (`must`), handed to `out`; `unknown` is called for a term that
 * does not say what it reads. Arguments are all evaluated; a condition's
 * branch, a case of a match and a fold's body are each read on some
 * evaluations only. A fold that asks every element reads an element's field
 * on every element there is, which is `must` of `list.*.field`; one that stops
 * at an answer (`any`, `every`, `find`) may not.
 */
const walk = (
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
      // A read of an element whose fold is outside `node` belongs to that fold.
      if (element === undefined) return
      element.read()
      for (const base of element.bases)
        out({ place: [...base, ...segments], must: must && element.must })
    },
    Call: ({ args }) => {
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
      const sources: Array<Found> = []
      walk(Node.rowsSource(rows.over), must, inBody, scope, each => sources.push(each), unknown)
      const lists = sources.map(({ place, must: held }) => ({
        place: Node.RowsOver.$match(rows.over, {
          List: () => place,
          Related: ({ relation }) => [...place, Node.relatedSegment(relation)],
        }),
        must: held,
      }))
      const declared = Node.RowsOver.$is('List')(rows.over)
        ? keyDeclarationOfNode(rows.over.list)
        : undefined
      const key = declared === undefined ? undefined : keyOf(rows, declared)
      const scans = key === undefined && scansEvery.has(rows.fold.id)
      const listMust = lists.every(list => list.must)
      const bases = lists.map(({ place }) => [...place, key ?? EVERY])
      // An enclosing fold's element is read in this body on some steps only: there may be no element here.
      const outer = new Map(
        Array.from(scope, ([binder, bound]) => [binder, { ...bound, must: false }]),
      )
      const bodyOf = (part: Node.Node, partMust: boolean): boolean => {
        let used = false
        const own: Bound = { bases, must: listMust && partMust, read: () => (used = true) }
        walk(part, true, true, new Map([...outer, [rows.binder, own]]), out, unknown)
        return used
      }
      let readsElement = false
      if (key !== undefined) {
        // The key is evaluated only where the list is held; finding its row reads every key.
        walk(key.value, false, inBody, scope, out, unknown)
        for (const { place } of lists)
          for (const field of declared?.structured?.fields ?? [key.field])
            out({ place: [...place, EVERY, field], must: false })
      }
      for (const where of Option.toArray(rows.where))
        readsElement = bodyOf(where, scans) || readsElement
      const all = scans && Option.isNone(rows.where)
      for (const value of Option.toArray(rows.value))
        readsElement = bodyOf(value, all) || readsElement
      for (const [, set] of rows.set) readsElement = bodyOf(set, all) || readsElement
      // A patch that changes a key part moves the row to a new key, copying its other fields.
      if (rows.fold.id === 'patch' && changesKey(rows, declared?.structured))
        for (const base of bases) out({ place: base, must: false })
      // A body that reads nothing of its element still reads which elements there are.
      if (!readsElement) for (const list of lists) out(list)
    },
  })
}

/** A key that names one place, a found segment by its term's structure. */
const placeKey = (place: Place): string =>
  JSON.stringify(
    place.map(segment =>
      typeof segment === 'string'
        ? segment
        : Dynamic.$match(segment, {
            Key: ({ field, value }) => ['key', field, Node.key(value)],
            At: ({ index }) => ['at', Node.key(index)],
          }),
    ),
  )

/** Collects places, a place read both surely and possibly counting as sure. */
const collector = () => {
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
    reads: (): Reads => {
      const all = Array.from(seen.values())
      return {
        must: all.filter(found => found.must).map(found => found.place),
        may: isUnknown
          ? Option.none()
          : Option.some(all.filter(found => !found.must).map(found => found.place)),
      }
    },
  }
}

const exprMemo = new WeakMap<Node.Node, Reads>() // state: a node never changes, so its reads are found once

/** What `expr` reads, wherever it is evaluated: a derived value's or a binding's footprint. */
export const readsOf = (expr: { readonly node: Node.Node }): Reads => {
  const known = exprMemo.get(expr.node)
  if (known !== undefined) return known
  const found = collector()
  walk(expr.node, true, false, new Map(), found.out, found.unknown)
  const reads = found.reads()
  exprMemo.set(expr.node, reads)
  return reads
}

type AnyTransition = Pick<
  Transition<never, never, unknown, never>,
  'when' | 'writes' | 'emits' | 'accepts'
>

/** The element a patch reaches, as the row its key finds or as every element. */
const rowFound = (node: Node.Rows): Segment =>
  keyOf(node, keyDeclarationOfNode(Node.rowsSource(node.over))) ?? EVERY

const everyRow = (): Segment => EVERY

/**
 * The places one write assigns: a patch's fields of the rows it finds, or its
 * whole target. `rowOf` names a patch's element; a caller that only wants
 * paths passes `everyRow`, which keeps `pinOf` out of what it carries.
 */
const written = (
  write: AnyTransition['writes'][number],
  rowOf: (node: Node.Rows) => Segment,
): Writes => {
  const target: Place = ['state', ...write.target]
  const { node } = write.value
  const readsTarget = readsTargetOf(write.target)
  if (
    Node.$is('Rows')(node) &&
    node.fold.id === 'patch' &&
    Option.isSome(node.where) &&
    Node.RowsOver.$is('List')(node.over) &&
    readsTarget(node.over.list)
  ) {
    if (changesKey(node, keyDeclarationOfNode(node.over.list)?.structured)) {
      return { must: [target], may: [] }
    }
    const element = rowOf(node)
    return { must: [], may: node.set.map(([field]) => [...target, element, field]) }
  }
  if (
    Node.$is('Call')(node) &&
    node.op.id === 'arr.with' &&
    node.args.length === 3 &&
    readsTarget(node.args[0]!)
  )
    return keyDeclarationOfNode(node.args[0]!)?.structured !== undefined
      ? { must: [target], may: [] }
      : { must: [[...target, Dynamic.At({ index: node.args[1]! })]], may: [] }
  return { must: [target], may: [] }
}

/**
 * What the check of a step's input or supplied values reads of `slice`: each
 * field of a struct it checks, or the whole value. A step it admits read all
 * of them; a field anything may be is only looked for.
 */
const checked = (slice: string, check: Check): ReadonlyArray<Place> => {
  const whole = (): ReadonlyArray<Place> => [[slice]]
  return Check.$match(check, {
    Anything: () => [],
    Struct: ({ fields }) =>
      fields.flatMap(field => (Check.$is('Anything')(field.check) ? [] : [[slice, field.name]])),
    Literals: whole,
    Number: whole,
    Text: whole,
    List: whole,
    Union: whole,
    Option: whole,
    Tested: whole,
  })
}

const memo = new WeakMap<object, Footprint>() // state: a transition never changes, so its footprint is found once

/**
 * The footprint of `transition`, found once. Its guard, its written values
 * and each record's condition are evaluated on every step it takes, and a
 * record's fields where its condition holds; the tag of each union a write
 * goes under is read to refuse a write to another variant; the check of its
 * input and supplied values reads each field it checks.
 */
export const of = (transition: AnyTransition): Footprint => {
  const known = memo.get(transition)
  if (known !== undefined) return known
  const found = collector()
  const visit = (node: Node.Node, must: boolean): void =>
    walk(node, must, false, new Map(), found.out, found.unknown)
  /** A guard is true on every step taken: a branch whose other arm is not true is taken on all of them. */
  const admitted = (node: Node.Node): void => {
    if (Node.$is('If')(node)) {
      const notTrue = (arm: Node.Node) => Node.$is('Lit')(arm) && arm.value !== true
      if (notTrue(node.otherwise) || notTrue(node.then)) {
        visit(node.cond, true)
        admitted(notTrue(node.otherwise) ? node.then : node.otherwise)
        return
      }
    }
    if (Node.$is('Call')(node) && node.op.id === 'bool.and') {
      for (const arg of node.args) admitted(arg)
      return
    }
    visit(node, true)
  }
  admitted(transition.when.node)
  for (const write of transition.writes) visit(write.value.node, true)
  for (const entry of transition.emits) {
    for (const when of Option.toArray(entry.when)) visit(when, true)
    for (const [, field] of entry.fields) visit(field, Option.isNone(entry.when))
  }
  for (const segments of variantReads(transition)) found.out({ place: segments, must: true })
  for (const place of [
    ...checked('input', transition.accepts.input),
    ...checked('supplied', transition.accepts.supplied),
  ])
    found.out({ place, must: true })
  const footprint: Footprint = { reads: found.reads(), writes: writesWith(transition, rowFound) }
  memo.set(transition, footprint)
  return footprint
}

const writesWith = (
  transition: Pick<AnyTransition, 'writes'>,
  rowOf: (node: Node.Rows) => Segment,
): Writes => {
  const writes = transition.writes.map(write => written(write, rowOf))
  return { must: writes.flatMap(each => each.must), may: writes.flatMap(each => each.may) }
}

/** Whether `reads` are exactly what every step reads: nothing is read on some steps only, and nothing is unknown. */
export const exact = (reads: Reads): boolean => Option.exists(reads.may, may => may.length === 0)

/** `place` with each found segment as every element (`Path.EVERY`): the paths a string index keys by. */
export const segmentsOf = (place: Place): ReadonlyArray<string> =>
  place.map(segment => (typeof segment === 'string' ? segment : EVERY))

const unique = (places: ReadonlyArray<Place>): ReadonlyArray<ReadonlyArray<string>> => {
  const seen = new Map<string, ReadonlyArray<string>>()
  for (const place of places) {
    const segments = segmentsOf(place)
    seen.set(JSON.stringify(segments), segments)
  }
  return Array.from(seen.values())
}

/** Every path `reads` may read, found segments as every element; none where the reads are unknown. */
export const readPaths = (reads: Reads): Option.Option<ReadonlyArray<ReadonlyArray<string>>> =>
  Option.map(reads.may, may => unique([...reads.must, ...may]))

/** Every path `writes` may assign, found segments as every element. */
export const writePaths = (writes: Writes): ReadonlyArray<ReadonlyArray<string>> =>
  unique([...writes.must, ...writes.may])

const under = (places: ReadonlyArray<Place>): ReadonlyArray<Place> =>
  places.flatMap(([root, ...rest]) => (root === 'state' ? [rest] : []))

/** The part of `footprint` in the state, each place from the state as a state path names it. */
export const ofState = (footprint: Footprint): Footprint => ({
  reads: { must: under(footprint.reads.must), may: Option.map(footprint.reads.may, under) },
  writes: { must: under(footprint.writes.must), may: under(footprint.writes.may) },
})

/**
 * Every state path `transition` may assign, found segments as every element.
 * It walks neither what the transition reads nor the keys that find its rows,
 * so a page that only needs what a Message changes carries neither.
 */
export const stateWritePaths = (
  transition: Pick<AnyTransition, 'writes'>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const writes = writesWith(transition, everyRow)
  return writePaths({ must: under(writes.must), may: under(writes.may) })
}

/**
 * Whether two segments can name one place: equal, or either every element; a
 * found segment can name any, except that two keys known when the terms are
 * built and unequal name two rows.
 */
const meetSegment = (a: Segment, b: Segment): boolean => {
  if (typeof a === 'string' && typeof b === 'string') return a === b || a === EVERY || b === EVERY
  if (
    typeof a === 'string' ||
    typeof b === 'string' ||
    !Dynamic.$is('Key')(a) ||
    !Dynamic.$is('Key')(b) ||
    a.field !== b.field
  )
    return true
  const apart = (left: Node.Node, right: Node.Node): boolean =>
    Node.$is('Lit')(left) &&
    Node.$is('Lit')(right) &&
    isOp.evaluate([left.value, right.value]) === false
  if (a.parts === undefined || b.parts === undefined) return !apart(a.value, b.value)
  const parts = b.parts
  return !a.parts.some(([field, value], index) => {
    const other = parts[index]
    return other !== undefined && field === other[0] && apart(value, other[1])
  })
}

/** Whether `a` and `b` can name one place: one at or under the other. */
const meet = (a: Place, b: Place): boolean => {
  for (let at = 0; at < Math.min(a.length, b.length); at++)
    if (!meetSegment(a[at]!, b[at]!)) return false
  return true
}

/**
 * How `reads` touch the value at `path` or anything under it: `Must` where a
 * place read on every step meets it (no such place holds a found segment,
 * which is read on some steps only), `May` where a place read on some meets
 * it, `Unknown` where none does and the reads are unknown. A path of the
 * state is asked of `ofState(footprint).reads`.
 */
export const access = (
  reads: Reads,
  path: { readonly segments: ReadonlyArray<string> },
): Access => {
  const target: Place = path.segments
  if (reads.must.some(place => meet(place, target))) return Access.Must()
  if (
    Option.getOrElse(reads.may, (): ReadonlyArray<Place> => []).some(place => meet(place, target))
  )
    return Access.May()
  return Option.isNone(reads.may) ? Access.Unknown() : Access.Untouched()
}

/**
 * Whether no place `writes` assigns can be a place `reads` reads, decided
 * from the footprints alone: two rows found by keys are apart only where both
 * keys are known when the terms are built and differ. Unknown reads are never
 * apart from a write.
 */
export const disjoint = (writes: Writes, reads: Reads): boolean => {
  if (Option.isNone(reads.may)) return writes.must.length === 0 && writes.may.length === 0
  const read = [...reads.must, ...reads.may.value]
  return [...writes.must, ...writes.may].every(write => read.every(place => !meet(write, place)))
}
