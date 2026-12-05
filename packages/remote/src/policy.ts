/**
 * Request policies: how a read treats fields the store already holds. A policy
 * compiles to planner options; it is not a second cache. `Remote.observe` and
 * `Remote.prefetch` take one, and the planner itself stays pure and
 * time-injected.
 */
import type { PlanOptions } from './plan.js'
import * as RemotePolicyMembers from './remotePolicyMembers.js'

export type RemotePolicy =
  /** Fetch only fields the store lacks (missing, stale, or re-windowed). */
  | { readonly _tag: 'CacheFirst' }
  /**
   * Keep present values visible, read them as `Refreshing`, and refetch an
   * entry older than `maxAge` milliseconds.
   */
  | { readonly _tag: 'StaleWhileRevalidate'; readonly maxAge: number }
  /** Fetch every selected field regardless of coverage; cached values stay visible meanwhile. */
  | { readonly _tag: 'NetworkOnly' }
  /**
   * Fetch nothing: show what the store holds, and follow what changes it
   * (answers, live events, writes). A value it lacks reads `Initial`.
   */
  | { readonly _tag: 'CacheOnly' }

/** `RemotePolicy.cacheFirst`: fetch only what the store lacks. */
export const cacheFirst = { _tag: 'CacheFirst' } as const satisfies RemotePolicy

/** `RemotePolicy.staleWhileRevalidate`: keep present values visible, read as `Refreshing`, and refetch an entry older than `maxAge` ms. */
export const staleWhileRevalidate = (options: { readonly maxAge: number }): RemotePolicy => ({
  _tag: 'StaleWhileRevalidate',
  maxAge: options.maxAge,
})

/** `RemotePolicy.networkOnly`: fetch every selected field regardless of coverage; cached values stay visible meanwhile. */
export const networkOnly = { _tag: 'NetworkOnly' } as const satisfies RemotePolicy

/**
 * `RemotePolicy.cacheOnly`: fetch nothing: what the store holds shows, and what
 * it lacks reads `Initial`, until the policy changes. For a screen that works
 * offline, picked from the Model: `policy: model => (model.online ?
 * RemotePolicy.cacheFirst : RemotePolicy.cacheOnly)`.
 */
export const cacheOnly = { _tag: 'CacheOnly' } as const satisfies RemotePolicy

/** `RemotePolicy.toPlan`: the planner options a policy compiles to at `now`. */
export const toPlan = (policy: RemotePolicy, now: number): PlanOptions => {
  switch (policy._tag) {
    case 'CacheFirst':
      return {}
    case 'StaleWhileRevalidate':
      return { freshness: { now, freshness: policy.maxAge } }
    case 'NetworkOnly':
      return { force: true }
    case 'CacheOnly':
      return { unasked: true }
  }
}

/**
 * `RemotePolicy.refreshes`: whether a read under this policy may refetch fields
 * the store already holds, so an observer marks them stale (read as
 * `Refreshing`) while the request is pending.
 */
export const refreshes = (policy: RemotePolicy): boolean => policy._tag !== 'CacheFirst'

// A namespace, not an object, so a page keeps only the members it reads (rule 29);
// exported under the type's name.
export { RemotePolicyMembers as RemotePolicy }
