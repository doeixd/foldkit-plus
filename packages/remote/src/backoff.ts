import { Duration, Effect, Schedule } from 'effect'

/** Each run of the returned effect waits for the next retry of this write or stream. */
export const makeBackoff = Effect.fnUntraced(function* (
  base: Duration.Input,
  max: Duration.Input,
  skipped = 0,
) {
  const limit = Duration.fromInputUnsafe(max)
  const step = yield* Schedule.toStep(Schedule.exponential(base))
  // A live restart knows its failure count. Advance only the exponential
  // schedule, without sleeping or drawing jitter for waits already made.
  if (skipped > 0) {
    const advance = Effect.suspend(() => step(0, undefined))
    yield* Effect.orDie(Effect.repeat(advance, Schedule.recurs(skipped - 1)))
  }
  const next = yield* Schedule.toStepWithSleep(
    Schedule.fromStep(Effect.succeed(step)).pipe(
      Schedule.modifyDelay(({ duration }) => Effect.succeed(Duration.min(duration, limit))),
      Schedule.jittered,
    ),
  )
  // Exponential never ends. The caller decides when to stop retrying.
  return Effect.orDie(next(undefined))
})
