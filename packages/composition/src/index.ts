/**
 * `foldkit-composition`: what a page is, as data.
 *
 * A Catalog of Blocks says what may exist; a Document says what does. The
 * Document is stored, validated against a Catalog, and edited by the
 * application's own transitions. This package performs no I/O, holds no state,
 * and draws nothing.
 */
export * as Composition from './compositionMembers.js'

export {
  Block,
  fieldsOf,
  spaced,
  type AnyBlock,
  type BlockWords,
  type AppearanceAxes,
  type AppearanceAxis,
  type AppearanceChoice,
  type AppearanceFinding,
  type PropsFinding,
  type PropsOf,
  type StoredPropsOf,
} from './block.js'
export { Catalog, type BlockDescription, type BlockName, type Pattern } from './catalog.js'
export { Content } from './content.js'
export { Document, Node, NodeId, type Place } from './document.js'
export type { Migrated, Migration } from './migrate.js'
export {
  Operation,
  Position,
  Tree,
  type Applied,
  type Refusal,
  type RefusalCode,
} from './operation.js'
export { ActionRef, type ActionFinding, type CatalogAction } from './action.js'
export { Condition, When, type ConditionFinding } from './condition.js'
export type { StatefulNode } from './stateful.js'
export { Region } from './region.js'
export { Url, isSafeUrl } from './url.js'
export type { Diagnostic, DiagnosticCode } from './validate.js'
