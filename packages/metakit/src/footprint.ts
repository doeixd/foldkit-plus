/** Reads and writes described as paths, with list elements named by key, index or wildcard. */
import { Data, Option, Result, SchemaAST, type Schema } from 'effect'
import { absenceOf } from './absence.js'
import {
  changesAnyKey,
  changesKey,
  collector,
  declaredKeyOfList,
  keyOf,
  readsAt,
  walk,
  walkRows,
  type Bound,
  type Found,
  type Reads,
} from './footprintWalk.js'
import { pathRoot, readsOf, type Over } from './footprintRoot.js'
import * as Node from './node.js'
import { isOp } from './ops/eq.js'
import type { EnvOf, Path } from './path.js'
import { EVERY, meets } from './pathSegments.js'
import { Dynamic, Root, type Place, type Segment } from './place.js'
import { readsList, readsTargetOf } from './transitionPatch.js'
import type { Transition } from './transitionShape.js'
import { Check } from './valueCheck.js'
import { variantReads } from './variantWrite.js'

export { Dynamic, Root, readsAt, readsOf, type Over, type Place, type Reads, type Segment }

/**
 * What is written, relative to `root`: places assigned on every step taken,
 * and places some steps assign.
 */
export interface Writes<R extends Root = 'env'> {
  readonly root: R
  readonly must: ReadonlyArray<Place>
  readonly may: ReadonlyArray<Place>
}

/**
 * A transition's dependencies and assignments, relative to one `root`.
 * Copying untouched state contributes neither.
 */
export interface Footprint<R extends Root = 'env'> {
  readonly reads: Reads<R>
  readonly writes: Writes<R>
}

/** The parameter type of a side whose root differs from the other's: its name is the error. */
export interface RootMismatch {
  readonly 'rooted differently: convert the footprint with Graph.ofState first': never
}

/** Accepts a side rooted as `Other` is, and `RootMismatch` otherwise. */
export type SameRoot<Other extends Root, Side extends Root> = [Other] extends [Side]
  ? [Side] extends [Other]
    ? unknown
    : RootMismatch
  : RootMismatch

const refuseMixed = (call: string, writes: Root, reads: Root): void => {
  if (writes !== reads)
    throw new Error(
      `${call}: the writes are rooted at "${String(writes)}" and the reads at "${String(reads)}"; convert the footprint with Graph.ofState (or read the expression over the root of the writes)`,
    )
}

/** How a place is read. */
export type Access = Data.TaggedEnum<{
  Must: {}
  May: {}
  Unknown: {}
  Untouched: {}
}>

export const Access = /* @__PURE__ */ Data.taggedEnum<Access>()

type AnyTransition = Pick<
  Transition<never, never, unknown, never>,
  'when' | 'writes' | 'emits' | 'accepts'
> & {
  readonly stateSchema?: Option.Option<Schema.Top>
}

const isContainerAst = (ast: SchemaAST.AST): boolean => {
  const current = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  return SchemaAST.isObjects(current) || SchemaAST.isArrays(current)
}

/**
 * Ancestor prefixes of `target` under `rootAst` that may be absent, `Option`,
 * or non-container, and therefore inspected by `writeAt` / `unwritableAt` at
 * write time. Required container ancestors proven present by `rootAst` are skipped.
 */
export const uncertainAncestorPrefixes = (
  rootAst: SchemaAST.AST,
  target: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<string>> => {
  if (target.length <= 1) return []
  const prefixes: Array<ReadonlyArray<string>> = []
  let current: ReadonlyArray<SchemaAST.AST> = absenceOf(rootAst).present
  for (let index = 0; index < target.length - 1; index++) {
    const segment = target[index]!
    const next: Array<SchemaAST.AST> = []
    let uncertain = current.length === 0
    let matchedAny = false
    for (const raw of current) {
      const ast = SchemaAST.isSuspend(raw) ? raw.thunk() : raw
      if (SchemaAST.isObjects(ast)) {
        const prop = ast.propertySignatures.find(p => p.name === segment)
        if (prop !== undefined) {
          matchedAny = true
          const info = absenceOf(prop.type)
          if (
            info.mayBeAbsent ||
            info.present.length === 0 ||
            !info.present.every(isContainerAst)
          ) {
            uncertain = true
          }
          next.push(...info.present)
        } else if (ast.indexSignatures.length > 0) {
          matchedAny = true
          uncertain = true
          for (const sig of ast.indexSignatures) next.push(...absenceOf(sig.type).present)
        } else if (current.length === 1) {
          uncertain = true
        }
        continue
      }
      if (SchemaAST.isArrays(ast)) {
        const pos = Number(segment)
        const fixed = Number.isInteger(pos) && pos >= 0 && pos < ast.elements.length
        const element = fixed ? ast.elements[pos] : ast.rest[0]
        if (element !== undefined) {
          matchedAny = true
          const info = absenceOf(element)
          if (
            !fixed ||
            info.mayBeAbsent ||
            info.present.length === 0 ||
            !info.present.every(isContainerAst)
          ) {
            uncertain = true
          }
          next.push(...info.present)
        } else {
          uncertain = true
        }
        continue
      }
      uncertain = true
    }
    if (!matchedAny) uncertain = true
    if (uncertain) prefixes.push(target.slice(0, index + 1))
    current = next
  }
  return prefixes
}

/**
 * Ancestor prefixes of nested writes that `writeAt` inspects on every step to
 * refuse writes under `Option`, `null`, `undefined`, or missing parents.
 * Required container ancestors proven present by the state Schema are skipped.
 */
const ancestorReads = (
  transition: AnyTransition,
  stateAst = Option.map(transition.stateSchema ?? Option.none(), schema => schema.ast),
): ReadonlyArray<Place> => {
  const places: Array<Place> = []
  for (const write of transition.writes) {
    const { target } = write
    if (target.length <= 1) continue
    if (Option.isNone(stateAst) || Result.isFailure(write.variant)) {
      for (let k = 1; k < target.length; k++) places.push(['state', ...target.slice(0, k)])
      continue
    }
    for (const prefix of uncertainAncestorPrefixes(stateAst.value, target)) {
      places.push(['state', ...prefix])
    }
  }
  return places
}

const rowFound = (node: Node.Rows): Segment =>
  Option.getOrElse(keyOf(node, declaredKeyOfList(Node.rowsSource(node.over))), () => EVERY)

const everyRow = (): Segment => EVERY

/** The places of a `Writes`, before they are given a root. */
type Assigned = Omit<Writes, 'root'>

/** Named row writes, or the whole target when the assignment may replace it. */
const written = (
  write: AnyTransition['writes'][number],
  rowOf: (node: Node.Rows) => Segment,
): Assigned => {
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
    const declared = declaredKeyOfList(node.over.list)
    if (
      changesKey(node, declared) ||
      (declared === undefined && changesAnyKey(node, node.over.list))
    ) {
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
    return declaredKeyOfList(node.args[0]!)?.structured !== undefined
      ? { must: [target], may: [] }
      : { must: [[...target, Dynamic.At({ index: node.args[1]! })]], may: [] }
  return { must: [target], may: [] }
}

/** Fields inspected by the input or supplied check of an admitted step. */
const checked = (slice: string, check: Check): ReadonlyArray<Found> => {
  const whole = (): ReadonlyArray<Found> => [{ place: [slice], must: true }]
  return Check.$match(check, {
    Anything: () => [],
    Struct: ({ fields }) =>
      fields.map(field => ({ place: [slice, field.name], must: !field.optional })),
    Literals: whole,
    Number: whole,
    Text: whole,
    List: whole,
    Union: whole,
    Option: whole,
    Tested: whole,
  })
}

const memo = new WeakMap<object, Footprint>() // state: footprints cached by immutable transition identity

/** The dependencies and assignments of a transition, cached by definition, rooted at its environment. */
export const of = (transition: AnyTransition): Footprint<'env'> => {
  const known = memo.get(transition)
  if (known !== undefined) return known
  const found = collector()
  const scope = new Map<Node.Binder, Bound>()
  const visit = (node: Node.Node, must: boolean): void =>
    walk(node, must, false, scope, found.out, found.unknown)
  /** An admitted guard must take the branch that can be true. */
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
  for (const write of transition.writes) {
    const { node } = write.value
    // An in-place patch or filter carries the untouched fields through.
    if (
      Node.$is('Rows')(node) &&
      (node.fold.id === 'patch' || node.fold.id === 'keep') &&
      readsList(node, readsTargetOf(write.target))
    ) {
      walkRows(node, true, false, scope, found.out, found.unknown, false)
    } else {
      visit(node, true)
    }
  }
  for (const entry of transition.emits) {
    for (const when of Option.toArray(entry.when)) visit(when, true)
    for (const [, field] of entry.fields) visit(field, Option.isNone(entry.when))
  }
  for (const segments of variantReads(transition)) found.out({ place: segments, must: true })
  for (const place of ancestorReads(transition)) found.out({ place, must: true })
  for (const read of [
    ...checked('input', transition.accepts.input),
    ...checked('supplied', transition.accepts.supplied),
  ])
    found.out(read)
  const footprint: Footprint<'env'> = {
    reads: found.reads(Root.Env),
    writes: { root: Root.Env, ...writesWith(transition, rowFound) },
  }
  memo.set(transition, footprint)
  return footprint
}

const writesWith = (
  transition: Pick<AnyTransition, 'writes'>,
  rowOf: (node: Node.Rows) => Segment,
): Assigned => {
  const writes = transition.writes.map(write => written(write, rowOf))
  return { must: writes.flatMap(each => each.must), may: writes.flatMap(each => each.may) }
}

/** Whether there are only definite reads. */
export const exact = (reads: Reads<Root>): boolean =>
  Option.exists(reads.may, may => may.length === 0)

/** A place with each found segment widened to `Path.EVERY`, and a list's membership read as the list. */
export const segmentsOf = (place: Place): ReadonlyArray<string> =>
  place.flatMap(segment =>
    typeof segment === 'string' ? [segment] : isMembers(segment) ? [] : [EVERY],
  )

const unique = (places: ReadonlyArray<Place>): ReadonlyArray<ReadonlyArray<string>> => {
  const seen = new Map<string, ReadonlyArray<string>>()
  for (const place of places) {
    const segments = segmentsOf(place)
    seen.set(JSON.stringify(segments), segments)
  }
  return Array.from(seen.values())
}

/** The paths read, widened to strings. None means unknown reads. */
export const readPaths = (
  reads: Reads<Root>,
): Option.Option<ReadonlyArray<ReadonlyArray<string>>> =>
  Option.map(reads.may, may => unique([...reads.must, ...may]))

/** The paths written, widened to strings. */
export const writePaths = (writes: Writes<Root>): ReadonlyArray<ReadonlyArray<string>> =>
  unique([...writes.must, ...writes.may])

const under = (places: ReadonlyArray<Place>): ReadonlyArray<Place> =>
  places.flatMap(([root, ...rest]) => (root === 'state' ? [rest] : []))

/**
 * Restrict the footprint to the state and express places relative to it: the
 * one way to change a root. A footprint already rooted at the state is returned as it is.
 */
export const ofState = ({ reads, writes }: Footprint<Root>): Footprint<'state'> => ({
  reads:
    reads.root === Root.State
      ? { ...reads, root: Root.State }
      : { root: Root.State, must: under(reads.must), may: Option.map(reads.may, under) },
  writes:
    writes.root === Root.State
      ? { ...writes, root: Root.State }
      : { root: Root.State, must: under(writes.must), may: under(writes.may) },
})

/** The places one write of a transition assigns, relative to the state. */
export const writeOf = (write: AnyTransition['writes'][number]): Writes<'state'> => {
  const { must, may } = written(write, rowFound)
  return { root: Root.State, must: under(must), may: under(may) }
}

/** The state paths written, without walking reads or resolving keys. */
export const stateWritePaths = (
  transition: Pick<AnyTransition, 'writes'>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const writes = writesWith(transition, everyRow)
  return writePaths({ root: Root.State, must: under(writes.must), may: under(writes.may) })
}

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

type Members = Extract<Dynamic, { readonly _tag: 'Membership' }>

const isMembers = (segment: Segment | undefined): segment is Members =>
  segment !== undefined && typeof segment !== 'string' && Dynamic.$is('Membership')(segment)

/**
 * Whether `other` reaches only a field of a row at `at` that is not a key:
 * every row's (`*`) or a keyed row's, followed by a field outside `keys`.
 * That changes no row's membership; a key, a whole element, a position or
 * the list does.
 */
const missesMembers = (other: Place, at: number, { keys }: Members): boolean => {
  const row = other[at]
  const field = other[at + 1]
  if (typeof field !== 'string' || field === EVERY || keys.includes(field)) return false
  if (row === EVERY) return true
  return (
    row !== undefined &&
    typeof row !== 'string' &&
    Dynamic.$is('Key')(row) &&
    row.field !== field &&
    !(row.parts ?? []).some(([part]) => part === field)
  )
}

const meet = (a: Place, b: Place): boolean => {
  for (let at = 0; at < Math.min(a.length, b.length); at++) {
    const [left, right] = [a[at], b[at]]
    if (isMembers(right)) return !missesMembers(a, at, right)
    if (isMembers(left)) return !missesMembers(b, at, left)
    if (!meetSegment(left!, right!)) return false
  }
  return true
}

/**
 * Classify reads that overlap `path`, built over `over` as `readsOf` takes it:
 * the state's Schema for reads rooted at the state (`ofState` roots a
 * footprint there), the record of slices for reads rooted at the environment.
 */
export function access<R extends Root, S extends Schema.Top>(
  reads: Reads<R>,
  path: Path<NoInfer<S['Type']>, unknown>,
  over: S & SameRoot<R, 'state'>,
): Access
export function access<R extends Root, Shape extends Readonly<Record<string, Schema.Top>>>(
  reads: Reads<R>,
  path: Path<NoInfer<EnvOf<Shape>>, unknown>,
  over: Shape & SameRoot<R, 'env'>,
): Access
export function access(reads: Reads<Root>, path: Path<never, unknown>, over: Over): Access {
  refuseMixed('Graph.access', reads.root, pathRoot(path, over))
  const target: Place = path.segments
  if (reads.must.some(place => meet(place, target))) return Access.Must()
  if (
    Option.getOrElse(reads.may, (): ReadonlyArray<Place> => []).some(place => meet(place, target))
  )
    return Access.May()
  return Option.isNone(reads.may) ? Access.Unknown() : Access.Untouched()
}

/**
 * Whether the footprints prove that no write overlaps a read. The two sides
 * must have one root: a transition's writes are rooted at its environment
 * (`['state', 'n']`), so read an expression over the state through
 * `ofState(footprint).writes`. A mixed pair is a type error, and refused
 * with an `Error` where the types were bypassed.
 */
export const disjoint = <W extends Root, R extends Root>(
  writes: Writes<W>,
  reads: Reads<R> & SameRoot<W, R>,
): boolean => {
  refuseMixed('Graph.disjoint', writes.root, reads.root)
  if (Option.isNone(reads.may)) return writes.must.length === 0 && writes.may.length === 0
  const read = [...reads.must, ...reads.may.value]
  return [...writes.must, ...writes.may].every(write => read.every(place => !meet(write, place)))
}

/**
 * Whether any write can touch a read, by path alone: a coarser answer than
 * `disjoint`, which also tells rows apart by key. No writes touch nothing, and
 * unknown reads are touched by any write. Same roots, as for `disjoint`.
 */
export const writesOverlapReads = <W extends Root, R extends Root>(
  writes: Writes<W>,
  reads: Reads<R> & SameRoot<W, R>,
): boolean => {
  refuseMixed('Graph.writesOverlapReads', writes.root, reads.root)
  const written = writePaths(writes)
  if (written.length === 0) return false
  return Option.match(readPaths(reads), {
    onNone: () => true,
    onSome: read => read.some(r => written.some(w => meets(r, w))),
  })
}
