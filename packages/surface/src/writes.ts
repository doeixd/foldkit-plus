/**
 * `foldkit-surface/writes`: what each Message is declared to write, joined to
 * what each drawing reads, so a Message draws again only the Surfaces it can
 * have changed.
 *
 * The writes are a `metakit` Machine's: one Transition per Message tag, each
 * naming the Model paths it sets. `Graph.analyze` joins them to a Surface's
 * projection, once, when the view is defined. A subpath, so an application
 * that declares no writes carries no `metakit`.
 */
import * as WritesMembers from './writesMembers.js'
import type { Writes as WritesShape } from './writesCore.js'

export type Writes<Root, Message, Tag extends string> = WritesShape<Root, Message, Tag>
export { WritesMembers as Writes }
export type { RegionFacts, WritesContract, WritesOptions } from './writesCore.js'
export {
  WritesCheck,
  type OutsideWrite,
  type OwnerWrite,
  type OwnershipContract,
  type UndeclaredWrite,
  type WriteDiagnostic,
} from './writesCheck.js'
