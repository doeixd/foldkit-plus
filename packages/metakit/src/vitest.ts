/**
 * `@doeixd/metakit/vitest`: matchers that print why a MetaKit check failed.
 * Test-only; the one MetaKit module that imports Vitest. Install once in a
 * setup file:
 *
 * ```ts
 * import { expect } from 'vitest'
 * import { matchers } from '@doeixd/metakit/vitest'
 * expect.extend(matchers)
 * ```
 */
export { matchers, type MatcherSet, type MetaKitMatchers, type Matcher } from './vitestMatchers.js'
