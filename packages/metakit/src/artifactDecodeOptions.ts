/** What `decodeExpr` and `decodeForSchema` take (`@doeixd/metakit/artifact`). */
import type { Schema } from 'effect'
import type { OperationRegistry } from './artifactRegistry.js'
import type { ArtifactLimits } from './artifactSchema.js'
import type * as Node from './node.js'
import type { Top as RelationTop } from './relation.js'

/** Policy controlling which operators an externally received artifact may invoke. */
export interface AllowlistPolicy {
  /** Allowed core operator ids; omit to allow all closed-set core operators. */
  readonly core?: ReadonlySet<Node.CoreOpId> | ReadonlyArray<Node.CoreOpId>
  /** Allowed foreign operator names (`id@version`); empty by default when `allowlist` is passed. */
  readonly foreign?: ReadonlySet<string> | ReadonlyArray<string>
}

export interface DecodeBaseOptions<R extends Schema.Top> {
  /** Expected result Schema for the decoded expression. */
  readonly result: R
  /** Registry resolving foreign `(id, version)` calls. Defaults to `emptyRegistry` (core ops only). */
  readonly registry?: OperationRegistry
  /** Resource bounds enforced during decode. Defaults to `DEFAULT_LIMITS`. */
  readonly limits?: Partial<ArtifactLimits>
  /**
   * Operator allowlist. When omitted, all core operators and all operations
   * registered in `registry` are allowed. Pass `{ foreign: [] }` for a safe
   * core-only default on untrusted wire inputs.
   */
  readonly allowlist?: AllowlistPolicy
  /**
   * Permit `Path` entries carrying `read: null` (produced by untyped `Path.of` / `Path.make`)
   * even when the receiver resolves a Schema at that path. Defaults to `false`, refusing
   * untyped reads with `ArtifactClaimError` so carried interface checks cannot be bypassed.
   */
  readonly allowUntypedReads?: boolean
  /**
   * The relations whose rows a decoded fold may read, each made by
   * `Relation.define`. A fold holds its relation's digest, so one that
   * differs from the sender's in a name, an end or a field is refused,
   * whatever it is called.
   */
  readonly relations?: ReadonlyArray<RelationTop>
}

export interface DecodeEnvOptions<
  Shape extends Readonly<Record<string, Schema.Top>>,
  R extends Schema.Top,
> extends DecodeBaseOptions<R> {
  readonly env: Shape
}

export interface DecodeSchemaOptions<
  S extends Schema.Top,
  R extends Schema.Top,
> extends DecodeBaseOptions<R> {
  readonly schema: S
}
