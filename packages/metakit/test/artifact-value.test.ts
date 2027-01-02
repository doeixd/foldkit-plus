/**
 * `Artifact.decodeValue`: a value from outside, read with the caller's own
 * Schema. What is hostile is in `wire-ingress.test.ts`, whose list holds it.
 *
 * `pnpm mutate packages/metakit/test/artifact-value.mutations.ts`.
 */
import { Cause, Effect, Exit, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  ArtifactDecodeError,
  ArtifactLimitError,
  decodeValue,
  DEFAULT_LIMITS,
} from '../src/artifact.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Transition from '../src/transition.js'

const State = Schema.Struct({ total: Schema.Int })
const Counter = Machine.make({
  state: State,
  transitions: {
    Add: Transition.make({
      state: State,
      input: Schema.Struct({ by: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.total, Num.add(state.total, input.by))],
    }),
  },
})
const read = <A, E>(answer: Effect.Effect<A, E>) => Effect.runSync(Effect.result(answer))

describe('Artifact.decodeValue', () => {
  it("gives a client's message to the machine that decodes it", () => {
    const message = Result.getOrThrow(
      read(
        decodeValue(JSON.parse('{"_tag":"Add","input":{"by":2}}'), {
          schema: Machine.messages(Counter),
        }),
      ),
    )
    const stepped = Result.getOrThrow(Machine.dispatchClient(Counter, { total: 3 }, message))
    expect(stepped.state).toEqual({ total: 5 })
  })

  it('refuses a key the Schema does not name, at every level', () => {
    const schema = Machine.messages(Counter)
    for (const raw of [
      { _tag: 'Add', input: { by: 2 }, supplied: {} },
      { _tag: 'Add', input: { by: 2, extra: 1 } },
    ]) {
      const refused = Result.getFailure(read(decodeValue(raw, { schema })))
      expect(refused).toMatchObject({ value: { _tag: 'ArtifactDecodeError', phase: 'value' } })
    }
  })

  it('does not write the value of a secret into its refusal', () => {
    const schema = Schema.Struct({ pin: Schema.RedactedFromValue(Schema.Int) })
    const refused = Result.getFailure(read(decodeValue({ pin: 'hunter2' }, { schema })))
    expect(refused).toMatchObject({ value: { _tag: 'ArtifactDecodeError' } })
    expect(JSON.stringify(refused)).not.toContain('hunter2')
    const kept = Result.getOrThrow(read(decodeValue({ pin: 7 }, { schema })))
    expect(Redacted.value(kept.pin)).toBe(7)
  })

  // Each value is at its limit, and one more is past it: `[[0]]` is a list, a list and a number.
  it.each([
    ['maxDepth', { maxDepth: 1 }, [[0]], [[[0]]], 'depth'],
    ['maxNodes', { maxNodes: 3 }, [[0]], [[0, 0]], 'nodes'],
    ['maxNodes of keys', { maxNodes: 3 }, { a: 0 }, { a: 0, b: 0 }, 'nodes'],
    ['maxStringLength', { maxStringLength: 2 }, 'ab', 'abc', 'string'],
  ] as const)('admits a value at %s and refuses one past it', (_, limits, at, past, kind) => {
    const schema = Schema.Unknown
    expect(read(decodeValue(at, { schema, limits }))).toEqual(Result.succeed(at))
    const refused = read(decodeValue(past, { schema, limits }))
    expect(Result.getFailure(refused)).toMatchObject({
      value: { _tag: 'ArtifactLimitError', kind },
    })
  })

  it('has the default limits of the other decoders where none are given', () => {
    const list = (size: number) => Array.from({ length: size }, () => 0)
    const schema = Schema.Array(Schema.Int)
    const fits = list(DEFAULT_LIMITS.maxNodes - 1)
    expect(Result.getOrThrow(read(decodeValue(fits, { schema })))).toHaveLength(fits.length)
    const refused = read(decodeValue([...fits, 0], { schema }))
    expect(Result.getOrThrow(Result.flip(refused))).toBeInstanceOf(ArtifactLimitError)
  })

  it('gives back a copy, which the caller cannot change through what it sent', () => {
    const raw = { rows: [1] }
    const got = Result.getOrThrow(read(decodeValue(raw, { schema: Schema.Unknown })))
    raw.rows.push(2)
    expect(got).toEqual({ rows: [1] })
  })

  it('runs a getter once, and gives the answer the Schema checked', () => {
    let runs = 0
    const by = () => (++runs === 1 ? 2 : 'later')
    const raw = Object.defineProperty({}, 'by', { enumerable: true, get: by })
    const got = Result.getOrThrow(
      read(decodeValue(raw, { schema: Schema.Struct({ by: Schema.Int }) })),
    )
    expect([got, got.by, runs]).toEqual([{ by: 2 }, 2, 1])
  })

  it("leaves an error the caller's own Schema throws a defect, which no refusal hides", () => {
    const mine = new Error('mine')
    const throws = Schema.Int.check(
      Schema.makeFilter(() => {
        throw mine
      }),
    )
    const exit = Effect.runSyncExit(decodeValue(1, { schema: throws }))
    expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(false)
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(mine)
  })

  it("keeps what the caller's own Schema says of a value out of the message", () => {
    const Word = Schema.String.check(Schema.makeFilter(word => `${word} is no word`))
    const refused = Result.getOrThrow(Result.flip(read(decodeValue('hunter2', { schema: Word }))))
    expect(refused).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'value' })
    if (refused._tag !== 'ArtifactDecodeError') throw new Error(refused._tag)
    expect(refused.detail).toContain('hunter2')
    expect(refused.message).toContain('decode (value)')
    expect(String(refused)).not.toContain('hunter2')
  })

  it('refuses an instance, even for a Schema that asks nothing', () => {
    const refused = read(decodeValue(new Date(0), { schema: Schema.Unknown }))
    expect(Result.getOrThrow(Result.flip(refused))).toBeInstanceOf(ArtifactDecodeError)
  })
})
