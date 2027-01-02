import { Effect, Option } from 'effect'
import { callsOf } from './artifactCalls.js'
import * as Node from './node.js'
import { compare, describe, type Top as OperationTop } from './operation.js'
import { genericOf } from './operationDefine.js'
import { DuplicateOperationError } from './artifactSchema.js'

/** Source accepted by `Artifact.registry`: a single `Operation` or a `Language`. */
export type RegistrySource = OperationTop | { readonly operations: ReadonlyArray<OperationTop> }

const isLanguageSource = (
  source: RegistrySource,
): source is { readonly operations: ReadonlyArray<OperationTop> } =>
  'operations' in source && Array.isArray(source.operations)

/** Immutable registry resolving `(id, version)`, and a call's `calls` hash, to declared `OperationTop`s. */
export interface OperationRegistry {
  /**
   * The operations under each `id@version`: one, or the instantiations of one
   * generic operation, told apart by their signatures.
   */
  readonly operations: ReadonlyMap<string, ReadonlyArray<OperationTop>>
  /**
   * The operation a call of `id@version` holding `calls` means: the one
   * registered, or of several instantiations the one whose signature hash is
   * `calls`, and none where no instantiation has it.
   */
  readonly resolve: (
    id: string,
    version: number,
    calls?: string | null,
  ) => Option.Option<OperationTop>
}

interface Entry {
  readonly op: OperationTop
  /** What a call of an instantiation holds (`callsOf`); none for any other operation, or where a Schema has no interface. */
  readonly calls: Option.Option<string | null>
}

const makeRegistry = (entries: ReadonlyMap<string, ReadonlyArray<Entry>>): OperationRegistry => ({
  operations: new Map([...entries].map(([key, list]) => [key, list.map(({ op }) => op)])),
  resolve: (id, version, calls) => {
    const list = entries.get(Node.foreignName({ id, version })) ?? []
    if (list.length === 1) return Option.some(list[0]!.op)
    return Option.map(
      Option.fromUndefinedOr(
        list.find(entry => Option.isSome(entry.calls) && entry.calls.value === calls),
      ),
      entry => entry.op,
    )
  },
})

/** Registry with no foreign operations (core operators only). */
export const emptyRegistry: OperationRegistry = makeRegistry(new Map())

const compatibleOps = (a: OperationTop, b: OperationTop): boolean =>
  a === b || Option.isNone(compare(describe(a), describe(b)))

/**
 * Build an `OperationRegistry` from `Operation`s and/or `Language`s.
 * Identical or signature-compatible duplicate registrations are idempotent,
 * and the instantiations of one generic operation are each kept, but two
 * with one signature, which are one entry. Two different operations under one
 * `id@version` (declared at fixed Schemas, or instantiations of two generic
 * operations) fail with `DuplicateOperationError`.
 */
export const registry = (
  ...sources: ReadonlyArray<RegistrySource>
): Effect.Effect<OperationRegistry, DuplicateOperationError> =>
  Effect.gen(function* () {
    const map = new Map<string, Array<Entry>>()
    for (const source of sources) {
      const ops: ReadonlyArray<OperationTop> = isLanguageSource(source)
        ? source.operations
        : [source]
      for (const op of ops) {
        const key = Node.foreignName(op.descriptor)
        const generic = genericOf(op.descriptor)
        // Only instantiations share an id@version, so only theirs are told apart by `calls`.
        const calls =
          generic === undefined ? Option.none() : yield* Effect.option(callsOf(op.descriptor, []))
        const existing = map.get(key)
        if (existing === undefined) {
          map.set(key, [{ op, calls }])
          continue
        }
        if (existing.some(entry => compatibleOps(entry.op, op))) continue
        if (
          generic === undefined ||
          !existing.every(entry => genericOf(entry.op.descriptor) === generic)
        ) {
          return yield* new DuplicateOperationError({
            op: key,
            detail: `conflicting operation registrations for ${key} (signature/schemas/claims differ)`,
          })
        }
        const sameSignature = existing.some(
          entry =>
            Option.isSome(calls) && Option.isSome(entry.calls) && entry.calls.value === calls.value,
        )
        if (!sameSignature) existing.push({ op, calls })
      }
    }
    return makeRegistry(map)
  })
