/**
 * The package's version, which the identity of each reader that keeps
 * evidence holds, so an upgrade never serves what an older release wrote.
 * `c6-compile-cache.test.ts` holds it to `package.json`. It has a module of
 * its own so a reader that keys evidence without storing it (`Artifact.pairKeys`)
 * does not load `EvidenceStore`'s layers.
 */
export const PACKAGE_VERSION = '0.1.0'
