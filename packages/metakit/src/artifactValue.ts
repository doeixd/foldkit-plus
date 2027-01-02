/** `Artifact.decodeValue`: a value of the caller's own Schema, from outside. */
import { takeArtifactRequest } from './artifactRequest.js'
import { ownDataOption } from './optionReads.js'
import { Effect, Result, Schema } from 'effect'
import { resolveLimits, type ArtifactLimits } from './artifactLimits.js'
import { ArtifactDecodeError, type ArtifactLimitError } from './artifactSchema.js'
import { wireRefused } from './artifactWire.js'
import { openTaken, takeWire } from './wireTake.js'

/** Options for `decodeValue`. */
export interface DecodeValueOptions<S extends Schema.Top> {
  /**
   * What the value is to be: any Schema, such as `Machine.messages(machine)`. One
   * whose decoded side is not JSON (an `Option`, a `Date`) goes through
   * `Schema.toCodecJson` first, as for any JSON.
   */
  readonly schema: S
  /** `maxNodes` bounds the values, counting each key of an object as one too. */
  readonly limits?: Partial<ArtifactLimits>
}

/**
 * Decodes a value that came from outside (a request body, a message, a worker's
 * answer) with `options.schema`. The value is copied once, as plain data within
 * `options.limits`, and the Schema reads the copy: a getter runs once at most, and
 * what it gave is what is checked and returned. A class instance, a value that
 * holds itself and a getter that throws are refused, and so is a key the Schema
 * does not name, at every level. Fails with `ArtifactLimitError` past a limit and
 * with `ArtifactDecodeError` otherwise, in phase `value` where the Schema refuses it; an error `options.schema` itself throws is
 * a defect.
 */
export const decodeValue = <S extends Schema.Top>(
  raw: unknown,
  options: DecodeValueOptions<S>,
): Effect.Effect<S['Type'], ArtifactDecodeError | ArtifactLimitError, S['DecodingServices']> => {
  const request = takeArtifactRequest(options)
  if (Result.isFailure(request)) return Effect.fail(request.failure)
  const selected = ownDataOption(options, 'schema')
  if (!selected.ok || selected.value === undefined)
    return Effect.fail(
      new ArtifactDecodeError({
        phase: 'schema',
        path: 'options.schema',
        detail: 'expected a Schema as an own data property',
      }),
    )
  const schema = selected.value
  const { limits } = request.success
  return Effect.suspend(() => {
    const { maxDepth, maxNodes, maxStringLength } = resolveLimits(limits)
    const got = takeWire(raw, { maxDepth, maxValues: maxNodes, maxString: maxStringLength })
    return 'taken' in got
      ? Schema.decodeUnknownEffect(schema)(openTaken(got.taken), {
          onExcessProperty: 'error',
        }).pipe(
          Effect.mapError(
            error => new ArtifactDecodeError({ phase: 'value', path: '$', detail: String(error) }),
          ),
        )
      : Effect.fail(wireRefused(got.refusal))
  })
}
