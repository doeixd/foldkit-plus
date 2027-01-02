// @vitest-environment node
/**
 * `foldkit-durable` and `foldkit-surface` each judge whether an encoded value
 * survives being kept as text, since neither depends on the other. One table
 * holds them to one answer (#1016).
 */
import { Effect, Exit, Option, Result, Schema, Scope } from 'effect'
import { DocumentId, actorId, makeJournal, opId } from 'foldkit-durable'
import { lostInJson } from 'foldkit-surface/json-form'
import { afterAll, describe, expect, it } from 'vitest'
import { edges } from '../../../test-support/kinds.mjs'

const scope = Effect.runSync(Scope.make())
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)))

/** What durable says of an operation that encodes to `value`. */
const appended = async (value: unknown) => {
  const journal = await Effect.runPromise(
    Effect.provideService(
      makeJournal<unknown, ReadonlyArray<string>, string>({
        file: ':memory:',
        operation: Schema.Unknown,
        snapshot: Schema.Array(Schema.String),
        empty: () => [],
        reduce: held => held,
        opId: () => opId('one'),
        actorId: principal => actorId(principal),
      }),
      Scope.Scope,
      scope,
    ),
  )
  return Effect.runPromise(
    Effect.result(journal.append(DocumentId.make('document'), value, 'someone')),
  )
}

describe.each(edges)('$name', ({ value, kept }) => {
  it('is judged by surface', () => {
    expect(Option.isNone(lostInJson(value()))).toBe(kept)
  })

  it('is judged the same by durable', async () => {
    const result = await appended(value())
    if (kept) expect(Result.isSuccess(result)).toBe(true)
    else
      expect(Result.getOrThrow(Result.flip(result))).toMatchObject({
        _tag: 'InvalidOperationError',
        // By the check's own words: a stack overflow is refused too, and says nothing.
        message: expect.stringContaining('which JSON does not keep'),
      })
  })

  if (kept) {
    it('is written as it was given', () => {
      const one = value()
      // `-0` is written `0`, its equal; this matcher alone tells them apart.
      expect(JSON.parse(JSON.stringify(one))).toEqual(Object.is(one, -0) ? 0 : one)
    })
  }
})
