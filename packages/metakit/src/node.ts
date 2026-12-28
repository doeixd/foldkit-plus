/**
 * The seven kinds of node every MetaKit expression is made of, and the closed
 * set of 52 primitive operators (`CoreOpId`).
 *
 * Every reader's table (`sqlOps`, `abstractOps`, `smtOps`, `opProperties`) is
 * typed by `CoreOpId`, and `coreOps` (from `@doeixd/metakit/build`) holds the operator
 * descriptors under the same type, so adding a primitive fails to compile
 * until every reader implements it. Derived helpers (`min`, `max`, `abs`,
 * `clamp`, `between`, `isNotNull`, `implies`) are plain TypeScript functions
 * over `If` and the primitives and need no table entry.
 */
import { throughView } from './callerView.js'
import { toLogicalValue } from './logicalDomain.js'
import { made } from './made.js'
import { handed } from './handedOver.js'
import { Opaque as opaqueNode } from './nodeTree.js'
import type { Opaque as OpaqueNode, OpaqueGives, OpaqueParts } from './nodeTree.js'

type ResultOf<K extends OpaqueGives['kind']> = Extract<OpaqueGives, { kind: K }>

const view: ResultOf<'term'>['view'] = (run, env, foreign, walk, evaluate) =>
  throughView(env, walk, (held, originals) =>
    toLogicalValue(run(held, foreign, evaluate), 'opaque', { originals }),
  )

/** An opaque expression produces a logical value while its view is still live. */
export const termResult: ResultOf<'term'> = /* @__PURE__ */ made('opaque-result', {
  kind: 'term' as const,
  view,
})

/** An opaque write produces a stored value that only a write may take whole. */
export const storedResult: ResultOf<'state'> = /* @__PURE__ */ made('opaque-result', {
  kind: 'state' as const,
})

/** A term over a function a caller wrote, which is handed copies of what can change in its environment. */
export type Opaque = OpaqueNode
export const Opaque = <G extends OpaqueGives>(parts: OpaqueParts<G>): Opaque => {
  const { name, gives, reads, run, label } = parts
  // What is no function goes on as it is, for the constructor to refuse by name.
  return opaqueNode({
    name,
    gives,
    reads,
    label,
    run: typeof run === 'function' ? handed(run) : run,
  })
}

export { Absent } from './absent.js'
export {
  Refusal,
  apply,
  applying,
  failed,
  illTyped,
  isForeign,
  isRefusal,
  unknownOp,
  unmadeOp,
  unmadePart,
  unsupported,
} from './nodeOps.js'
export {
  RESERVED_PREFIXES,
  foreignAllowlist,
  foreignName,
  foreignTable,
  isForeignAllowed,
} from './foreignNames.js'
export {
  holdsNul,
  refusedForEquality,
  refusedLiteral,
  textIdentity,
  unordered,
  unportable,
  wellFormed,
} from './nodeText.js'
export type {
  AnyOp,
  ClaimSide,
  CoreOpId,
  ForeignClaims,
  ForeignDefinition,
  ForeignOp,
  ForeignSchemaCheck,
  MonotoneDirection,
  Op,
  OpId,
  Rewrite,
  Screens,
  ValueKind,
  View,
} from './nodeOps.js'
export type {
  ForeignImplementation,
  ForeignImplementations,
  MadeHere,
} from './foreignImplementation.js'
export type { ForeignOperation } from './foreignNames.js'
export {
  $is,
  $match,
  Call,
  If,
  Lit,
  Match,
  Path,
  Rows,
  RowsOver,
  binder,
  formsAlong,
  isOpaqueResult,
  rowsFolds,
  unknownFold,
} from './nodeTree.js'
export { element, escaped, held, rootOf, withEach, withoutEach } from './foldScope.js'
export { mapRows, partsOf, rowsBody, rowsSource } from './nodeWalks.js'
export { ownerOf, relatedSegment, relationRef, withRelated, type RelationRef } from './foldMade.js'
export type { ReadPlan } from './readPlan.js'
export { formsJoined, placedForms, SLICE_FORMS } from './readFormsJoin.js'
export type {
  Binder,
  Evaluate,
  EvaluateTerm,
  OpaqueGives,
  OpaqueParts,
  Fold,
  HeldRead,
  Node,
  PathNode,
  PathRoot,
  RowsFold,
  RowsReader,
} from './nodeTree.js'
export { outsideRoots, unbound } from './nodeReads.js'
export { key, keyWithin, relatedKey, sameTerm, termKey, termKeyWithin } from './nodeKey.js'
export {
  foldScopes,
  inSlice,
  mapPaths,
  notes,
  placedRead,
  prefix,
  rewriteReads,
  type NodePrinter,
  type Note,
  type SliceAt,
} from './nodePaths.js'
