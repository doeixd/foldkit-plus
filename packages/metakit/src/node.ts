/**
 * The seven kinds of node every MetaKit expression is made of, and the closed
 * set of 51 primitive operators (`CoreOpId`).
 *
 * Every reader's table (`sqlOps`, `abstractOps`, `smtOps`, `opProperties`) is
 * typed by `CoreOpId`, and `coreOps` (from `@doeixd/metakit/build`) holds the operator
 * descriptors under the same type, so adding a primitive fails to compile
 * until every reader implements it. Derived helpers (`min`, `max`, `abs`,
 * `clamp`, `between`, `isNotNull`, `implies`) are plain TypeScript functions
 * over `If` and the primitives and need no table entry.
 */
import { handed } from './handedOver.js'
import { Opaque as opaqueNode, type Opaque as OpaqueNode } from './nodeTree.js'

/** A term over a function a caller wrote, which is handed copies of what can change in its environment. */
export type Opaque = OpaqueNode
export const Opaque: typeof opaqueNode = args => opaqueNode({ ...args, run: handed(args.run) })

export { Absent } from './absent.js'
export {
  RESERVED_PREFIXES,
  Refusal,
  apply,
  applying,
  failed,
  foreignAllowlist,
  foreignName,
  foreignTable,
  illTyped,
  isForeign,
  isForeignAllowed,
  isRefusal,
  unsupported,
} from './nodeOps.js'
export {
  holdsNul,
  refusedForEquality,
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
  ForeignOperation,
  ForeignSchemaCheck,
  MonotoneDirection,
  Op,
  OpId,
  Rewrite,
  ValueKind,
  View,
} from './nodeOps.js'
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
  element,
  escaped,
  formsAlong,
  held,
  mapRows,
  relatedSegment,
  rowsBody,
  rowsFolds,
  rowsSource,
  ownerOf,
  rootOf,
  unknownFold,
  withEach,
} from './nodeTree.js'
export { formsJoined, placedForms, SLICE_FORMS } from './readFormsJoin.js'
export type {
  Binder,
  Evaluate,
  OpaqueGives,
  Fold,
  ForeignImplementation,
  ForeignImplementations,
  HeldRead,
  Node,
  PathNode,
  PathRoot,
  RowsFold,
  RowsReader,
} from './nodeTree.js'
export { outsideRoots, unbound } from './nodeReads.js'
export { key, keyWithin } from './nodeKey.js'
export {
  foldScopes,
  inSlice,
  mapPaths,
  notes,
  prefix,
  rewriteReads,
  substitutePaths,
  type NodePrinter,
  type Note,
  type SliceAt,
} from './nodePaths.js'
