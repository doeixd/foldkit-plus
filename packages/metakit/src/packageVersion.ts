/**
 * The package's version, which each reader version written `+name@N` starts
 * with, so an upgrade never serves what an older release wrote. A target's
 * lowerings are kept under the versions of its passes and runtime contracts
 * instead (`Artifact.targetIdentity`), which `version-keys.test.ts` holds to
 * the code of the printer; it holds this one to `package.json`. It has a module of
 * its own so a reader that keys evidence without storing it (`Artifact.pairKeys`)
 * does not load `EvidenceStore`'s layers.
 */
export const PACKAGE_VERSION = '0.1.0'
