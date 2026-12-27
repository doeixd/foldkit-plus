// @vitest-environment node
/**
 * A `runEffect` result is kept as text. One JSON would keep as another value
 * fails the run by name, and the effect, which has run, is not run again
 * (#1016).
 */
import { Effect, Exit, Option, Result, Schema, Scope } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { kinds } from '../../../test-support/kinds.mjs'
import { actorId, makeJournal, opId } from '../src/index.js'

const scope = Effect.runSync(Scope.make())
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)))

const open = () =>
  Effect.runPromise(
    Effect.provideService(
      makeJournal<string, ReadonlyArray<string>, string>({
        file: ':memory:',
        operation: Schema.String,
        snapshot: Schema.Array(Schema.String),
        empty: () => [],
        reduce: values => values,
        opId: value => opId(value),
        actorId: principal => actorId(principal),
      }),
      Scope.Scope,
      scope,
    ),
  )

const answered = async (value: unknown) => {
  const journal = await open()
  let runs = 0
  const call = async (retryFailed?: boolean) => {
    const result = await Effect.runPromise(
      Effect.result(
        journal.runEffect(
          'once',
          Effect.sync(() => {
            runs += 1
            return value
          }),
          retryFailed === undefined ? undefined : { retryFailed },
        ),
      ),
    )
    return Result.isSuccess(result) ? { value: result.success } : { failure: result.failure }
  }
  return { journal, call, runs: () => runs }
}

describe('a runEffect result', () => {
  it.each(kinds)('that is $name fails, every time, having run once', async ({ one }) => {
    const { journal, call, runs } = await answered(one())
    for (const retry of [undefined, true, false]) {
      expect(await call(retry)).toMatchObject({
        failure: {
          _tag: 'EffectFailedError',
          message: expect.stringMatching(/ran and is not run again.*which JSON does not keep/),
        },
      })
    }
    expect(runs()).toBe(1)
    expect(Option.getOrThrow(await Effect.runPromise(journal.effect('once'))).status).toBe(
      'succeeded',
    )
  })

  it.each([
    ['JSON', { sent: [1, 'two', null] }],
    ['null', null],
    ['nothing', undefined],
  ])('that is %s is answered again as it was', async (_, value) => {
    const { call, runs } = await answered(value)
    expect(await call()).toStrictEqual({ value })
    expect(await call()).toStrictEqual({ value })
    expect(runs()).toBe(1)
  })
})
