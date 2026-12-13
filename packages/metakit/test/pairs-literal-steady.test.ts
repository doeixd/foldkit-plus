/**
 * A write that sets a literal evaluation would refuse to read (text holding a
 * NUL) into a field its own selection reads is not steady: a second run, or a
 * sibling's test, meets the refusal.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Transition, Verdict } from '@doeixd/metakit'
import * as Pairs from '@doeixd/metakit/pairs'
import { Text } from '@doeixd/metakit/domain'
import { refusedInvalid } from './support/refusedInvalid.js'
import { unchecked } from './support/unchecked.js'

const Row = Schema.Struct({ id: Text.schema, tag: Text.schema })
const Model = Schema.Struct({ rows: Schema.Array(Row) })
const Input = Schema.Struct({ k: Text.schema })

const arm = (set: string, by: 'patch' | 'patchWhere') =>
  Transition.make({
    state: Model,
    input: Input,
    apply: ({ state, input }) => [
      by === 'patch'
        ? Transition.patch(state.rows, input.k, () => ({ id: set }), { key: each => each.id })
        : Transition.patchWhere(
            state.rows,
            each => Eq.is(each.tag, input.k),
            () => ({ tag: set }),
          ),
    ],
  })

const state = { rows: [{ id: 'a', tag: 'a' }] }
const input = { k: 'a' }

const secondRunRefused = (step: ReturnType<typeof arm>) => {
  const once = Transition.step(step, state, input)
  if (Result.isFailure(once)) return false
  return Result.isFailure(Transition.step(step, once.success.state, input))
}

describe('a literal write the next run reads', () => {
  it.each(['patch', 'patchWhere'] as const)('%s of text holding a NUL is not idempotent', by => {
    const step = arm('x\u0000y', by)
    // The step checks the state it leaves (W12 item 66) and refuses the NUL on the first run;
    // the reader does not lean on that check, so the witness runs without it.
    expect(refusedInvalid(Transition.step(step, state, input))).toBe(true)
    const loose = unchecked(step)
    const once = Transition.step(loose, state, input)
    expect(
      Result.isSuccess(once) && Result.isFailure(Transition.step(loose, once.success.state, input)),
    ).toBe(true)
    expect(Verdict.isTrue(Pairs.idempotent(step))).toBe(false)
  })

  it.each(['patch', 'patchWhere'] as const)('%s of clean text is idempotent', by => {
    const step = arm('z', by)
    expect(secondRunRefused(step)).toBe(false)
    expect(Verdict.isTrue(Pairs.idempotent(step))).toBe(true)
  })

  it('a removal testing the field a NUL patch sets does not commute with it', () => {
    const remove = Transition.make({
      state: Model,
      input: Input,
      apply: ({ state, input }) => [
        Transition.removeWhere(state.rows, each => Eq.is(each.tag, input.k)),
      ],
    })
    expect(Verdict.isTrue(Pairs.commutes(arm('x\u0000y', 'patchWhere'), remove))).toBe(false)
  })
})
