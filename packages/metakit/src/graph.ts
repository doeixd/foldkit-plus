/**
 * Static dependency graph, SSR live-frontier pruning, and dependent-query
 * readiness (`@doeixd/metakit/graph`).
 *
 * Browser code that only needs path matching should import `@doeixd/metakit/graph/match`
 * (which imports only `path.ts` and never loads `ops/residualize` or `sqlLowering`).
 */
import { Option } from 'effect'
import type * as Expr from './expr.js'
import {
  of,
  ofState,
  readPaths,
  readsAt,
  Root,
  stateWritePaths,
  writePaths,
  type Footprint,
} from './footprint.js'
import type { Machine } from './machine.js'
import type { Transition } from './transitionShape.js'
import { minimizePaths } from './graph/match.js'
import {
  build,
  knownEdge,
  modelAddress,
  unknownEdge,
  type DependencyGraph,
  type PathEdge,
  type ReaderNode,
  type WriterNode,
} from './graph/structure.js'

export { affectedTags, minimizePaths, pathsOverlap } from './graph/match.js'
export {
  addressesOverlap,
  build,
  formatAddress,
  knownEdge,
  modelPath,
  rowPath,
  unknownEdge,
  type DependencyGraph,
  type EdgeKnowledge,
  type OverlapReason,
  type PathAddress,
  type PathEdge,
  type ReaderKind,
  type ReaderNode,
  type RowToModelLink,
  type WriterKind,
  type WriterNode,
} from './graph/structure.js'
export { pruneStatic, type PrunedBindings } from './graph/prune.js'
export {
  Access,
  access,
  Dynamic,
  exact,
  ofState,
  readPaths,
  readsOf,
  Root,
  segmentsOf,
  writePaths,
  writesOverlapReads,
  type Footprint,
  type Over,
  type RootMismatch,
  type SameRoot,
  type Place,
  type Reads,
  type Segment,
  type Writes,
} from './footprint.js'
export { apart, disjoint, type DisjointOptions } from './footprintApart.js'

/**
 * What each arm of `machine` reads and writes, by its tag: `Transition.footprint`
 * of the arm, found when it is first asked, so a page that only steps the
 * machine carries no footprint walk.
 */
export const footprints = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): { readonly [K in keyof Transitions & string]: Footprint } =>
  Object.fromEntries(
    Object.entries(machine.transitions).map(([tag, arm]) => [
      tag,
      // cast: every arm of a machine is a transition over its state; `Transitions` only names them
      of(arm as Transition<State, never, unknown>),
    ]),
  ) as { readonly [K in keyof Transitions & string]: Footprint }

/**
 * The state paths each arm of `machine` may assign, by its tag. Unlike
 * `footprints` it does not walk what the arms read, so a page that only needs
 * what a Message changes carries no read walk.
 */
export const writes = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): { readonly [K in keyof Transitions & string]: ReadonlyArray<ReadonlyArray<string>> } =>
  Object.fromEntries(
    Object.entries(machine.transitions).map(([tag, arm]) => [
      tag,
      // cast: every arm of a machine is a transition over its state; `Transitions` only names them
      stateWritePaths(arm as Transition<State, never, unknown>),
    ]),
  ) as { readonly [K in keyof Transitions & string]: ReadonlyArray<ReadonlyArray<string>> }

export interface GraphAnalysis<
  Transitions extends Readonly<Record<string, unknown>>,
  Bindings extends Readonly<Record<string, unknown>>,
> {
  /** Underlying unified `DependencyGraph` built from `machine` and `bindings`. */
  readonly graph: DependencyGraph<keyof Transitions & string, keyof Bindings & string>
  /** For each transition tag, the exact binding IDs invalidated when it fires. */
  readonly affectedBy: {
    readonly [K in keyof Transitions & string]: ReadonlyArray<keyof Bindings & string>
  }
  /** Static read footprint of each binding (`Option.none()` if unbounded `Opaque`). */
  readonly bindingReads: {
    readonly [B in keyof Bindings & string]: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
  }
  /** Minimal set of `Model` paths read by any binding or read/written by any transition. */
  readonly liveModelPaths: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
  /** Bindings that depend on no path written by any transition (provably static). */
  readonly deadBindings: ReadonlyArray<keyof Bindings & string>
}

/**
 * Thin call over `Graph.build` for a `Machine` and a record of named view
 * `Expr` bindings.
 */
export const analyze = <
  State,
  Transitions extends Readonly<Record<string, unknown>>,
  Bindings extends Readonly<Record<string, Expr.Expr<State, unknown>>>,
>(
  machine: Machine<State, Transitions>,
  bindings: Bindings,
): GraphAnalysis<Transitions, Bindings> => {
  const bindingIds = Object.keys(bindings) as Array<keyof Bindings & string>
  const bindingReadsMap: Record<string, Option.Option<ReadonlyArray<ReadonlyArray<string>>>> = {}
  const modelPaths: Array<ReadonlyArray<string>> = []
  let unboundedModel = false

  const readers: Array<ReaderNode<keyof Bindings & string>> = []
  for (const id of bindingIds) {
    const r = readPaths(readsAt(bindings[id]!.node, Root.State))
    bindingReadsMap[id] = r
    if (Option.isNone(r)) {
      unboundedModel = true
      readers.push({ id, kind: 'binding', reads: [unknownEdge()] })
    } else {
      const readEdges: Array<PathEdge> = []
      for (const segs of r.value) {
        modelPaths.push(segs)
        readEdges.push(knownEdge(modelAddress(segs), 'derived'))
      }
      readers.push({ id, kind: 'binding', reads: readEdges })
    }
  }

  const writers: Array<WriterNode<keyof Transitions & string>> = []
  const tags: Array<keyof Transitions & string> = []
  for (const [tag, footprint] of Object.entries<Footprint>(footprints(machine))) {
    const typedTag = tag as keyof Transitions & string
    tags.push(typedTag)
    const fp = ofState(footprint)
    const readEdges: Array<PathEdge> = []
    const reads = readPaths(fp.reads)
    if (Option.isNone(reads)) {
      unboundedModel = true
      readEdges.push(unknownEdge())
    } else {
      for (const segs of reads.value) {
        modelPaths.push(segs)
        readEdges.push(knownEdge(modelAddress(segs), 'derived'))
      }
    }
    const writeEdges: Array<PathEdge> = []
    for (const w of writePaths(fp.writes)) {
      modelPaths.push(w)
      writeEdges.push(knownEdge(modelAddress(w), 'derived'))
    }
    writers.push({ id: typedTag, kind: 'transition', writes: writeEdges, reads: readEdges })
  }

  const graph = build<keyof Transitions & string, keyof Bindings & string>({ writers, readers })
  const affectedBy: Record<string, ReadonlyArray<string>> = {}
  for (const tag of tags) {
    affectedBy[tag] = graph.affectedBy(tag)
  }

  return {
    graph,
    affectedBy: affectedBy as GraphAnalysis<Transitions, Bindings>['affectedBy'],
    bindingReads: bindingReadsMap as GraphAnalysis<Transitions, Bindings>['bindingReads'],
    liveModelPaths: unboundedModel ? Option.none() : Option.some(minimizePaths(modelPaths)),
    deadBindings: graph.deadReaders() as ReadonlyArray<keyof Bindings & string>,
  }
}
