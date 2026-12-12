import { Result } from 'effect'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { explain } from '../../src/passes/error.js'

/** What a refusal says without its target and pass, as a reader names its parts; '' where `result` succeeded. */
export const reasonOf = (result: Result.Result<unknown, unknown>): string => {
  if (Result.isSuccess(result)) return ''
  const failure = result.failure
  if (failure instanceof LowerUnsupportedError) return explain(failure)
  return failure instanceof Error ? failure.message : String(failure)
}
