/**
 * Portable semantic artifacts (`@doeixd/metakit/artifact`).
 *
 * Encodes and decodes the portable subset of MetaKit `Expr` nodes as versioned
 * Effect `Schema` values: a table of nodes, each distinct node once, holding
 * paths, JSON-safe literals, bound `Rows` variables, core/foreign calls by
 * stable `(id, version)`, conditionals, and matches.
 *
 * Never serializes JavaScript closures (`Opaque`), raw `SchemaAST` internals,
 * or interpreter functions, and never fabricates `Expr<Env, A>` without
 * validating wire shape, size/depth limits, operator registry & allowlist,
 * path scope, arity, and result kind against the caller's Schemas.
 *
 * Bundles write an expression or a transition for a reader outside
 * JavaScript, in one profile (`docs/bundles.md`).
 */
export {
  ArtifactClaimError,
  ArtifactDecodeError,
  ArtifactLimitError,
  CODEC_VERSION,
  DEFAULT_LIMITS,
  DuplicateOperationError,
  ArtifactEntry,
  PortableArtifact,
  PortableLiteral,
  PortableOpRef,
  UnknownOperationError,
  UnsupportedNodeError,
  type ArtifactError,
  type ArtifactLimits,
  type EncodeError,
} from './artifactSchema.js'
export {
  emptyRegistry,
  registry,
  type OperationRegistry,
  type RegistrySource,
} from './artifactRegistry.js'
export { encodeExpr, type EncodeOptions } from './artifactEncode.js'
export { decodeExpr, decodeForSchema } from './artifactDecode.js'
export { decodeValue, type DecodeValueOptions } from './artifactValue.js'
export type {
  AllowlistPolicy,
  DecodeBaseOptions,
  DecodeEnvOptions,
  DecodeSchemaOptions,
} from './artifactDecodeOptions.js'
export { canonicalJson, fingerprint, type ArtifactFingerprint } from './artifactCanonical.js'
export { operationFingerprint, type OperationFingerprint } from './artifactCalls.js'
export { evidenceKey, type EvidenceKey, type EvidenceKeyInput } from './artifactEvidence.js'
export {
  targetIdentity,
  type TargetBackendIdentity,
  type TargetIdentity,
} from './artifactTarget.js'
export {
  EvidenceMismatchError,
  EvidenceStore,
  outputDigest,
  resolveKept,
  type KeptOutput,
  type OutputDigest,
  type StoredResult,
  type StoreTrust,
} from './evidenceStore.js'
export { pairKeys, type PairKeyOptions } from './pairsEvidence.js'
export {
  schemaFingerprint,
  schemaInterface,
  type SchemaFingerprint,
  type SchemaInterface,
} from './schemaInterface.js'
export * as Hash from './hash.js'
export {
  transitionHashes,
  type DefinitionHashes,
  type TransitionDefinition,
} from './transitionHash.js'
export {
  transitionSpec,
  transitionSpecFingerprint,
  type TransitionSpecDefinition,
} from './transitionSpecHash.js'
export {
  fnHashes,
  machineHashes,
  operationHashes,
  type FnDefinition,
  type MachineDefinition,
} from './definitionHash.js'
export {
  machineMigrationHashes,
  migrationHashes,
  reversibleMigrationContract,
} from './migrationHash.js'
export { policyFingerprint, type PolicyDefinition } from './policyHash.js'
export { keptFingerprint, type KeptDefinition } from './keptHash.js'
export { languageFingerprint, type LanguageDefinition } from './languageHash.js'
export {
  BundleRefusedError,
  PortableBundle,
  PortableExprBundle,
  PortableSlot,
  PortableTransitionBundle,
  WriteRequirement,
  type BundleError,
} from './bundleSchema.js'
export { encodeExprBundle, encodeTransitionBundle } from './bundle.js'
export { decodeBundle } from './bundleDecode.js'
export { decodeLoadable, encodeLoadable, requiredOperators } from './bundleLoadable.js'
