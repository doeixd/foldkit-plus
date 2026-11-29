import { Effect, Option } from 'effect'
import * as Node from './node.js'
import type { AnyOperation } from './operation.js'
import { DuplicateOperationError } from './artifactSchema.js'

/** Source accepted by `Artifact.registry`: a single `Operation` or a `Language`. */
export type RegistrySource = AnyOperation | { readonly operations: ReadonlyArray<AnyOperation> }

const isLanguageSource = (
  source: RegistrySource,
): source is { readonly operations: ReadonlyArray<AnyOperation> } =>
  'operations' in source && Array.isArray(source.operations)

/** Immutable registry resolving `(id, version)` to declared `AnyOperation`s. */
export interface OperationRegistry {
  readonly operations: ReadonlyMap<string, AnyOperation>
  readonly resolve: (id: string, version: number) => Option.Option<AnyOperation>
}

const makeRegistry = (operations: ReadonlyMap<string, AnyOperation>): OperationRegistry => ({
  operations,
  resolve: (id, version) =>
    Option.fromUndefinedOr(operations.get(Node.foreignName({ id, version }))),
})

/** Registry with no foreign operations (core operators only). */
export const emptyRegistry: OperationRegistry = makeRegistry(new Map())

const compatibleOps = (a: AnyOperation, b: AnyOperation): boolean => {
  if (a === b) return true
  const da = a.descriptor
  const db = b.descriptor
  if (
    da.id !== db.id ||
    da.version !== db.version ||
    da.returns !== db.returns ||
    da.nulls !== db.nulls ||
    da.args.length !== db.args.length
  ) {
    return false
  }
  const ca = da.checkArgs ?? []
  const cb = db.checkArgs ?? []
  if (ca.length !== cb.length) return false
  for (let i = 0; i < ca.length; i++) {
    if (ca[i]!.describe !== cb[i]!.describe) return false
  }
  if (da.checkResult?.describe !== db.checkResult?.describe) return false
  return JSON.stringify(da.claims) === JSON.stringify(db.claims)
}

/**
 * Build an `OperationRegistry` from `Operation`s and/or `Language`s.
 * Identical or signature-compatible duplicate registrations are idempotent;
 * conflicting registrations for the same `id@version` fail with `DuplicateOperationError`.
 */
export const registry = (
  ...sources: ReadonlyArray<RegistrySource>
): Effect.Effect<OperationRegistry, DuplicateOperationError> =>
  Effect.suspend(() => {
    const map = new Map<string, AnyOperation>()
    for (const source of sources) {
      const ops: ReadonlyArray<AnyOperation> = isLanguageSource(source)
        ? source.operations
        : [source]
      for (const op of ops) {
        const key = Node.foreignName(op.descriptor)
        const existing = map.get(key)
        if (existing !== undefined) {
          if (!compatibleOps(existing, op)) {
            return Effect.fail(
              new DuplicateOperationError({
                op: key,
                detail: `conflicting operation registrations for ${key} (signature/schemas/claims differ)`,
              }),
            )
          }
          continue
        }
        map.set(key, op)
      }
    }
    return Effect.succeed(makeRegistry(map))
  })
