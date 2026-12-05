/**
 * The members of `Sync`: the package's public surface, grouped. Each entry is
 * the exported function itself.
 */
// Derives a sync contract from a Foldkit application: `Sync.forApplication(App).make({…})`.
export { forApplication } from './make.js'
// The protocol primitive, for a client with no Foldkit application to derive from.
export { defineSync as define, syncMetrics as metrics } from './sync.js'
// Starts a document's Message history: `Sync.migrations(V1).next(V2, up)`.
export { migrations } from './migrations.js'
// Runs a Foldkit application over an open replica with one reducer, and a Command
// whose Message the mount applies within the transition that returned it.
export { fact, mount } from './mount.js'
// Whether a refusal is the server's answer that a declared law broke: `Sync.isInvalidBy(refusal, contract.laws.capped)`.
export { isInvalidBy } from './refusal.js'
// The storage adapter: one IndexedDB database per replica, and this tab's store, kept across reloads.
export { indexedDb, tabStorage } from './indexedDb.js'
// The `Transport` service's layers, and the bridges to and from a promise client.
export * as transport from './transportMembers.js'
// An ephemeral, TTL'd peer registry, deliberately outside the durable log.
export * as presence from './presenceMembers.js'
// Last-writer-wins registers (experimental): a per-field merge on logical time.
export * as lww from './lwwMembers.js'
