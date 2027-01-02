/**
 * Content identity of a body-less `TransitionContract` (`metakit/transition-spec@1`):
 * hashes its Schemas (`state`, `input`, `supplied`), sorted declared emit Schemas,
 * `requires` clauses, and `ensures` clauses — invariant to implementations,
 * attached histories, and guard labels.
 */
import { Effect, Result, Option, type Schema } from 'effect'
import { rootHashes } from './artifactCalls.js'
import { takeArtifactRequest } from './artifactRequest.js'
import type { EncodeOptions } from './artifactEncode.js'
import type { EncodeError } from './artifactSchema.js'
import { domains, type Digest, type Unhashable } from './hash.js'
import { nodeOf } from './term.js'
import type { Expr } from './path.js'
import { interfaceOfAst } from './schemaInterface.js'
import type { EmitSchemaEntry } from './transitionContract.js'
import { hashed, type Hashed } from './transitionHash.js'

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** What `transitionSpec` reads of a body-less transition contract. */
export interface TransitionSpecDefinition {
  readonly stateSchema: Schema.Top
  readonly inputSchema: Schema.Top
  readonly suppliedSchema: Schema.Top
  readonly emitSchemas: Option.Option<ReadonlyArray<EmitSchemaEntry>>
  readonly requiresClauses: ReadonlyArray<Expr<never, unknown>>
  readonly ensuresClauses: ReadonlyArray<Expr<never, unknown>>
}

/** The canonical payload and hash of a body-less transition contract (`metakit/transition-spec@1`). */
export const transitionSpec = (
  spec: TransitionSpecDefinition,
  options?: EncodeOptions,
): Effect.Effect<Hashed<'transition-spec'>, Unhashable | EncodeError> => {
  const request = takeArtifactRequest(options)
  if (Result.isFailure(request)) return Effect.fail(request.failure)
  return Effect.gen(function* () {
    const state = yield* interfaceOfAst(spec.stateSchema.ast, 'state')
    const input = yield* interfaceOfAst(spec.inputSchema.ast, 'input')
    const supplied = yield* interfaceOfAst(spec.suppliedSchema.ast, 'supplied')
    const emits = Option.isNone(spec.emitSchemas)
      ? null
      : yield* Effect.forEach(
          [...spec.emitSchemas.value].sort((a, b) => byCodeUnits(a.tag, b.tag)),
          entry =>
            Effect.map(
              interfaceOfAst(entry.schema.ast, `emit:${entry.tag}`),
              iface => [entry.tag, iface] as const,
            ),
        )
    const requires =
      spec.requiresClauses.length === 0
        ? []
        : yield* rootHashes(
            spec.requiresClauses.map(clause => nodeOf(clause)),
            request.success,
          )
    const ensures =
      spec.ensuresClauses.length === 0
        ? []
        : yield* rootHashes(
            spec.ensuresClauses.map(clause => nodeOf(clause)),
            request.success,
          )
    return yield* hashed(domains.transitionSpec, {
      state,
      input,
      supplied,
      emits,
      requires,
      ensures,
    })
  })
}

/**
 * Implementation-independent content hash (`metakit/transition-spec@1`) of a
 * body-less `TransitionContract`. Excludes writes, attached histories, and labels.
 */
export const transitionSpecFingerprint = (
  spec: TransitionSpecDefinition,
  options?: EncodeOptions,
): Effect.Effect<Digest<'transition-spec'>, Unhashable | EncodeError> =>
  Effect.map(transitionSpec(spec, options), ({ hash }) => hash)
