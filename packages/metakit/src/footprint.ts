/** Reads and writes described as paths, with list elements named by key, index or wildcard. */
import { Data, Option, Result, SchemaAST, type Schema } from 'effect'
import { absenceOf } from './absence.js'
import {
  changesKey,
  collector,
  declaredKeyOfList,
  keyOf,
  readsOf,
  walk,
  walkRows,
  type Bound,
  type Found,
  type Reads,
} from './footprintWalk.js'
import { keyPropertyOf } from './machineEachInput.js'
import type { Placement } from './machineTypes.js'
import * as Node from './node.js'
import { isOp } from './ops/eq.js'
import { EVERY } from './pathSegments.js'
import { Dynamic, type Place, type Segment } from './place.js'
import { readsList, readsTargetOf } from './transitionPatch.js'
import { isTransition } from './transitionRecorded.js'
import type { Transition } from './transitionShape.js'
import { Check } from './valueCheck.js'
import { variantReads } from './variantWrite.js'

export { Dynamic, readsOf, type Place, type Reads, type Segment }

/** What is written: places assigned on every step taken, and places some steps assign. */
export interface Writes {
  readonly must: ReadonlyArray<Place>
  readonly may: ReadonlyArray<Place>
}

/** A transition's dependencies and assignments. Copying untouched state contributes neither. */
export interface Footprint {
  readonly reads: Reads
  readonly writes: Writes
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
  readonly place?: Placement
}

const isContainerAst = (ast: SchemaAST.AST): boolean => {
  const current = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  return SchemaAST.isObjects(current) || SchemaAST.isArrays(current)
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
    let current: ReadonlyArray<SchemaAST.AST> = absenceOf(stateAst.value).present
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
      if (uncertain) places.push(['state', ...target.slice(0, index + 1)])
      current = next
    }
  }
  return places
}

/**
 * Absent-capable ancestor and variant-tag reads from child transitions placed
 * under `Machine.each`, where nested writes become a row patch whose record
 * construction reads no ancestor when every field below it is written. Uses
 * the same `ancestorReads` and `variantReads` as plain transitions.
 */
const placedWriteReads = (transition: AnyTransition): ReadonlyArray<Place> => {
  const places: Array<Place> = []
  let current: AnyTransition = transition
  let statePrefix: ReadonlyArray<Segment> = ['state']
  let inputPrefix: ReadonlyArray<string> = ['input']
  while (current.place !== undefined) {
    const { place } = current
    const child = place.machine.transitions[place.tag]
    if (!isTransition(child)) break
    if (!place.each) {
      statePrefix = [...statePrefix, ...place.at]
      current = child
      continue
    }
    const rowSegment: Segment = Option.match(place.key, {
      onNone: () => EVERY,
      onSome: field =>
        Dynamic.Key({
          field,
          value: Node.Path({ segments: [...inputPrefix, field], ast: Option.none() }),
        }),
    })
    statePrefix = [...statePrefix, ...place.at, rowSegment]
    if (Option.isSome(place.key)) {
      const keyField = place.key.value
      if (
        Option.exists(child.inputSchema, schema =>
          Option.isSome(keyPropertyOf(schema.ast, keyField)),
        )
      ) {
        inputPrefix = [...inputPrefix, 'input']
      }
    }
    const ancestors = ancestorReads(child, Option.some(place.machine.stateSchema.ast))
    for (const childPlace of [...variantReads(child), ...ancestors]) {
      places.push([...statePrefix, ...childPlace.slice(1)])
    }
    current = child
  }
  return places
}

const rowFound = (node: Node.Rows): Segment =>
  Option.getOrElse(keyOf(node, declaredKeyOfList(Node.rowsSource(node.over))), () => EVERY)

const everyRow = (): Segment => EVERY

/** Named row writes, or the whole target when the assignment may replace it. */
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
    if (changesKey(node, declaredKeyOfList(node.over.list))) {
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

/** The dependencies and assignments of a transition, cached by definition. */
export const of = (transition: AnyTransition): Footprint => {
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
  for (const place of placedWriteReads(transition)) found.out({ place, must: false })
  for (const read of [
    ...checked('input', transition.accepts.input),
    ...checked('supplied', transition.accepts.supplied),
  ])
    found.out(read)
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

/** Whether there are only definite reads. */
export const exact = (reads: Reads): boolean => Option.exists(reads.may, may => may.length === 0)

/** A place with each dynamic segment widened to `Path.EVERY`. */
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

/** The paths read, widened to strings. None means unknown reads. */
export const readPaths = (reads: Reads): Option.Option<ReadonlyArray<ReadonlyArray<string>>> =>
  Option.map(reads.may, may => unique([...reads.must, ...may]))

/** The paths written, widened to strings. */
export const writePaths = (writes: Writes): ReadonlyArray<ReadonlyArray<string>> =>
  unique([...writes.must, ...writes.may])

const under = (places: ReadonlyArray<Place>): ReadonlyArray<Place> =>
  places.flatMap(([root, ...rest]) => (root === 'state' ? [rest] : []))

/** Restrict the footprint to the state and express places relative to it. */
export const ofState = (footprint: Footprint): Footprint => ({
  reads: { must: under(footprint.reads.must), may: Option.map(footprint.reads.may, under) },
  writes: { must: under(footprint.writes.must), may: under(footprint.writes.may) },
})

/** The state paths written, without walking reads or resolving keys. */
export const stateWritePaths = (
  transition: Pick<AnyTransition, 'writes'>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const writes = writesWith(transition, everyRow)
  return writePaths({ must: under(writes.must), may: under(writes.may) })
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

const meet = (a: Place, b: Place): boolean => {
  for (let at = 0; at < Math.min(a.length, b.length); at++)
    if (!meetSegment(a[at]!, b[at]!)) return false
  return true
}

/** Classify reads that overlap `path`. Use `ofState` for a path relative to the state. */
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

/** Whether the footprints prove that no write overlaps a read. */
export const disjoint = (writes: Writes, reads: Reads): boolean => {
  if (Option.isNone(reads.may)) return writes.must.length === 0 && writes.may.length === 0
  const read = [...reads.must, ...reads.may.value]
  return [...writes.must, ...writes.may].every(write => read.every(place => !meet(write, place)))
}
