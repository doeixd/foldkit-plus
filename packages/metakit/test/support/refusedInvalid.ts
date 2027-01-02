import { Result } from 'effect'
import type { Transition } from '@doeixd/metakit'

/**
 * Whether a step refused the state its writes would leave as invalid: how a
 * write that breaks the state Schema replays since the step checks what it
 * writes (W12 item 66).
 */
export const refusedInvalid = (stepped: Result.Result<unknown, Transition.Refused>): boolean =>
  Result.isFailure(stepped) && stepped.failure.why._tag === 'Invalid'
