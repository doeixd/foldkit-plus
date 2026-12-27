// @vitest-environment node
/**
 * What the journal stores is the text of an encoded value. One JSON would not
 * keep as it is (a `Set` is `{}`) is refused before anything is written, and
 * one encoded as JSON is read back (#1016).
 */
import { Effect, Exit, Result, Schema, Scope } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { kinds } from '../../../test-support/kinds.mjs'
import { actorId, documentId, makeJournal, opId } from '../src/index.js'

const scope = Effect.runSync(Scope.make())
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)))

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.result(effect))

/** A journal of values of `held`, whose snapshot holds what `kept` makes of them. */
const journalOf = (
  held: Schema.Codec<unknown, unknown>,
  kept: Schema.Codec<unknown, unknown> = held,
  keep: (value: unknown) => unknown = value => value,
) => {
  const Operation = Schema.Struct({ id: Schema.String, value: held })
  type Operation = typeof Operation.Type
  const encode = Schema.encodeSync(Operation)
  return Effect.runPromise(
    Effect.provideService(
      makeJournal<Operation, ReadonlyArray<unknown>, string>({
        file: ':memory:',
        operation: Operation,
        snapshot: Schema.Array(kept),
        empty: () => [],
        reduce: (values, operation) => [...values, keep(operation.value)],
        opId: operation => opId(operation.id),
        actorId: principal => actorId(principal),
      }),
      Scope.Scope,
      scope,
    ),
  ).then(journal => ({
    journal,
    append: (value: unknown) =>
      run(journal.append(key, encode({ id: 'once', value } as Operation), 'ada')),
  }))
}

const key = documentId('kept')

const refusal = (result: Result.Result<unknown, unknown>) =>
  Result.isFailure(result) ? (result.failure as { readonly message: string }).message : 'committed'

describe('a journal value kept as text', () => {
  it.each(kinds)('$name as its Schema encodes it is refused', async ({ schema, one }) => {
    const { journal, append } = await journalOf(schema)
    expect(refusal(await append(one()))).toMatch(/which JSON does not keep/)
    expect((await Effect.runPromise(journal.load(key))).cursor).toBe(0)
  })

  it.each(kinds)('$name encoded as JSON is read back', async ({ schema, one, other }) => {
    const { journal, append } = await journalOf(Schema.toCodecJson(schema))
    expect(refusal(await append(one()))).toBe('committed')
    expect(refusal(await append(one()))).toBe('committed')
    expect(refusal(await append(other()))).toMatch(/already|different/)
    expect((await Effect.runPromise(journal.load(key))).snapshot).toStrictEqual([one()])
  })

  it('refuses a snapshot JSON does not keep, and stores nothing of the operation', async () => {
    const { journal, append } = await journalOf(
      Schema.String,
      Schema.ReadonlySet(Schema.String),
      value => new Set([value]),
    )
    expect(refusal(await append('a'))).toMatch(/encodes to a Set/)
    expect((await Effect.runPromise(journal.load(key))).cursor).toBe(0)
  })

  it.each([
    ['NaN', Number.NaN],
    ['a hole', [, 1]],
    ['undefined in a list', [undefined]],
    ['a function', () => 1],
    [
      'an object that writes itself otherwise',
      new (class Money {
        readonly cents = 1
        toJSON() {
          return 'one cent'
        }
      })(),
    ],
  ])('refuses %s', async (_, value) => {
    const { append } = await journalOf(Schema.Unknown)
    expect(refusal(await append(value))).toMatch(/which JSON does not keep/)
  })

  it('takes a key holding undefined, which is read as no key', async () => {
    const { append } = await journalOf(Schema.Unknown)
    expect(refusal(await append({ kept: 1, left: undefined }))).toBe('committed')
  })
})
