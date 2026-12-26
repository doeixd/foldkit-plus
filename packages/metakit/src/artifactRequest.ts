/** A caller selects bounds, never the internal chain of derived definitions being hashed. */
import { Result } from 'effect'
import { type ArtifactLimits, ArtifactDecodeError } from './artifactSchema.js'
import { ownDataOption } from './optionReads.js'

export interface EncodeOptions {
  readonly limits?: Partial<ArtifactLimits>
}

const unreadable = (path: string) =>
  Result.fail(
    new ArtifactDecodeError({
      phase: 'schema',
      path,
      detail: 'expected an own data property for the artifact limit',
    }),
  )

/** Capture the fields now. resolveLimits checks the counts inside the Effect. */
export const takeArtifactRequest = (
  options: EncodeOptions = {},
): Result.Result<EncodeOptions, ArtifactDecodeError> => {
  const bounds = ownDataOption(options, 'limits')
  if (!bounds.ok) return unreadable('options.limits')
  if (bounds.value === undefined) return Result.succeed({})
  const limits: Partial<Record<keyof ArtifactLimits, number>> = {}
  for (const key of ['maxDepth', 'maxNodes', 'maxStringLength'] as const) {
    const field = ownDataOption(bounds.value, key)
    if (!field.ok || field.value === null) return unreadable('options.limits.' + key)
    if (field.value !== undefined) limits[key] = field.value
  }
  return Result.succeed({ limits })
}
