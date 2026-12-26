import { Schema } from 'effect'

/**
 * What a Domain command answers besides its reply: the stream it appended to
 * and how many events that stream now holds.
 */
export const Receipt = Schema.Struct({
  stream: Schema.String,
  version: Schema.Number,
})
export type Receipt = typeof Receipt.Type

// A Domain Api as Remote's authority: `layer` answers `RemoteClient` from the
// Api's client, through Views bound to Entities (`view`) and commands bound
// to mutations (`command`), and lists bound to paged Queries (`query`), each
// Rejection answered as `refuse`, `forbid`, `unauthenticated` or `fail` says.
// A namespace, not an object, so a page keeps only the members it reads (rule 29).
export * as DomainRemote from './domainRemoteMembers.js'

export type {
  AnyApi,
  CommandBinding,
  CommandConfig,
  Fail,
  Forbid,
  Outcome,
  Refuse,
  RevisionKey,
  Unauthenticated,
  ViewBinding,
  ViewConfig,
} from './adapter/binding.js'
export { type DeniedOf, type LayerConfig } from './adapter/layer.js'
export type { AnyListQuery, QueryBinding, QueryConfig } from './adapter/query.js'
