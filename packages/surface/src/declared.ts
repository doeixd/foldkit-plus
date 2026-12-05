/**
 * `foldkit-surface/declared`: derive an application's Foldkit `update`,
 * exhaustive emitted-record-to-Command dispatch, and `Writes` path-skipping
 * from one `metakit` Machine. Hand-written `update` arms coexist through
 * `fallback` so an application can move one Message at a time.
 */
import * as DeclaredMembers from './declaredMembers.js'
import type { Declared as DeclaredShape } from './declaredCore.js'

export type Declared<
  Root,
  Message,
  Tag extends string,
  Resources = never,
  Step = never,
> = DeclaredShape<Root, Message, Tag, Resources, Step>
export { DeclaredMembers as Declared }
export type {
  CommandTable,
  DeclaredConfig,
  MessageEdge,
  SendsMap,
  SuppliedStep,
  SupplyTable,
} from './declaredCore.js'
