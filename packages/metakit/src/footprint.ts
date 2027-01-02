/** Reads and writes described as paths, with list elements named by key, index or wildcard. */
import { segmentsOf as pathSegments } from './path.js'
import { nodeOf } from './term.js'
import { Data, Option, Result, SchemaAST, type Schema } from 'effect'
import { absenceOf } from './absence.js'
import {
  collector,
  freezePlaces,
  freezeReads,
  readsAt,
  walk,
  walkRows,
  type Bound,
  type Found,
  type Reads,
} from './footprintWalk.js'
import { written, type Assigned } from './footprintWrites.js'
import { pathRoot, readsOf, type Over } from './footprintRoot.js'
import * as Node from './node.js'
import type { EnvOf, Path } from './path.js'
import { EVERY, meets } from './pathSegments.js'
import { Dynamic, Root, type Place, type Segment } from './place.js'
import { readsTargetOf } from './listEdit.js'
import { readsList } from './transitionPatch.js'
import { ownTransition } from './transitionMade.js'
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

export const refuseMixed = (call: string, writes: Root, reads: Root): void => {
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
 * or non-container, and therefore inspected by `insideOptionProblem` and `missingParentProblem` at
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
            info.declaresAbsence ||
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
            info.declaresAbsence ||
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
 * Ancestor prefixes of nested writes that `insideOptionProblem` and `missingParentProblem` inspect on every step to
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
    Set: whole,
    Tested: whole,
  })
}

const memo = new WeakMap<object, Footprint>() // state: footprints cached by immutable transition identity

/** The dependencies and assignments of a transition, cached by definition, rooted at its environment. */
export const of = <State, Input, Emit, Supplied, InputServices>(
  definition: Transition<State, Input, Emit, Supplied, InputServices>,
): Footprint<'env'> => {
  const transition = ownTransition(definition)
  const known = memo.get(transition)
  if (known !== undefined) return known
  const found = collector()
  const scope = new Map<Node.Binder, Bound>()
  const visit = (node: Node.Node, must: boolean): void =>
    walk(node, must, false, scope, found.out, found.unknown, Root.Env)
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
  admitted(nodeOf(transition.when))
  for (const write of transition.writes) {
    const node = nodeOf(write.value)
    // An in-place patch or filter carries the untouched fields through.
    if (
      Node.$is('Rows')(node) &&
      (node.fold.id === 'patch' || node.fold.id === 'keep') &&
      readsList(node, readsTargetOf(write.target))
    ) {
      walkRows(node, true, false, scope, found.out, found.unknown, false, Root.Env)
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
    ...transition.accepts.input.flatMap(check => checked('input', check)),
    ...transition.accepts.supplied.flatMap(check => checked('supplied', check)),
  ])
    found.out(read)
  const writes = writesWith(transition, true)
  const footprint: Footprint<'env'> = Object.freeze({
    reads: found.reads(Root.Env),
    writes: freezeWrites({ root: Root.Env, ...writes }),
  })
  memo.set(transition, footprint)
  return footprint
}

const freezeWrites = <R extends Root>(writes: Writes<R>): Writes<R> =>
  Object.freeze({
    root: writes.root,
    must: freezePlaces(writes.must),
    may: freezePlaces(writes.may),
  })

const writesWith = (transition: Pick<AnyTransition, 'writes'>, resolveKeys: boolean): Assigned => {
  const writes = transition.writes.map(write => written(write, resolveKeys))
  return { must: writes.flatMap(each => each.must), may: writes.flatMap(each => each.may) }
}

/** Whether there are only definite reads. */
export const exact = (reads: Reads<Root>): boolean =>
  Option.exists(reads.may, may => may.length === 0)

/** A place with each found segment widened to `Path.EVERY`, and membership/order reads as the list. */
export const segmentsOf = (place: Place): ReadonlyArray<string> =>
  place.flatMap(segment =>
    typeof segment === 'string'
      ? [segment]
      : Dynamic.$match(segment, {
          Key: () => [EVERY],
          Region: () => [EVERY],
          At: () => [EVERY],
          Membership: () => [],
          Order: () => [],
        }),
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
  places.flatMap(place => {
    // The empty place is the whole environment, so it holds the whole state.
    if (place.length === 0) return [place]
    return place[0] === 'state' ? [place.slice(1)] : []
  })

/**
 * Restrict the footprint to the state and express places relative to it: the
 * one way to change a root. A footprint already rooted at the state is returned as it is.
 */
export const ofState = ({ reads, writes }: Footprint<Root>): Footprint<'state'> =>
  Object.freeze({
    reads: freezeReads(
      reads.root === Root.State
        ? { ...reads, root: Root.State }
        : { root: Root.State, must: under(reads.must), may: Option.map(reads.may, under) },
    ),
    writes: freezeWrites(
      writes.root === Root.State
        ? { ...writes, root: Root.State }
        : { root: Root.State, must: under(writes.must), may: under(writes.may) },
    ),
  })

/** The places one write of a transition assigns, relative to the state. */
export const writeOf = (write: AnyTransition['writes'][number]): Writes<'state'> => {
  const { must, may } = written(write, true)
  return freezeWrites({ root: Root.State, must: under(must), may: under(may) })
}

/** The state paths written, without walking reads or resolving keys. */
export const stateWritePaths = (
  transition: Pick<AnyTransition, 'writes'>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const writes = writesWith(transition, false)
  return writePaths({ root: Root.State, must: under(writes.must), may: under(writes.may) })
}

const meetAccessSegment = (read: Segment, target: string): boolean => {
  if (typeof read === 'string') return read === target || read === EVERY || target === EVERY
  return Dynamic.$match(read, {
    Key: () => true,
    Region: () => true,
    At: () => true,
    Membership: () => true,
    Order: () => true,
  })
}

const meetAccess = (read: Place, target: ReadonlyArray<string>): boolean => {
  for (let at = 0; at < Math.min(read.length, target.length); at++) {
    const seg = read[at]!
    if (
      typeof seg !== 'string' &&
      (Dynamic.$is('Membership')(seg) || Dynamic.$is('Order')(seg)) &&
      target.length > at + 1 &&
      target[at + 1] !== EVERY
    ) {
      return false
    }
    if (!meetAccessSegment(seg, target[at]!)) return false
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
  const target = pathSegments(path)
  if (reads.must.some(place => meetAccess(place, target))) return Access.Must()
  if (
    Option.getOrElse(reads.may, (): ReadonlyArray<Place> => []).some(place =>
      meetAccess(place, target),
    )
  )
    return Access.May()
  return Option.isNone(reads.may) ? Access.Unknown() : Access.Untouched()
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
