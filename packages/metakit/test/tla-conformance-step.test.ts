import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Transition from '../src/transition.js'
import { stateGraph } from './tla/stateGraph.js'

const flags = {
  inputOk: Schema.Boolean,
  suppliedOk: Schema.Boolean,
  stateOk: Schema.Boolean,
  guardOk: Schema.Boolean,
  parentPresent: Schema.Boolean,
  writeEvalOk: Schema.Boolean,
  postOk: Schema.Boolean,
}
const pending = Schema.Literal('pending')
const outcome = Schema.Literals([
  'Input',
  'Supplied',
  'State',
  'Guard',
  'Evaluation',
  'Unwritable',
  'Invalid',
  'Commit',
])
const unchangedFields = {
  parentX: Schema.Literal(1),
  post: Schema.Literal(0),
  emitted: Schema.Literal('none'),
}
const before = Schema.decodeUnknownSync(
  Schema.Struct({
    ...flags,
    ...unchangedFields,
    concreteOutcome: pending,
    symbolicOutcome: pending,
  }),
  { onExcessProperty: 'error' },
)
const after = Schema.decodeUnknownSync(
  Schema.Struct({
    ...flags,
    parentX: Schema.Int,
    post: Schema.Int,
    emitted: Schema.Union([Schema.Literal('none'), Schema.Int]),
    concreteOutcome: outcome,
    symbolicOutcome: outcome,
  }),
  { onExcessProperty: 'error' },
)

// The model predicts the winning stage. The fixture determines its observable payload.
const refusals = {
  Input: { _tag: 'Input' },
  Supplied: { _tag: 'Supplied' },
  State: { at: [{ name: 'ok', _tag: 'Field' }], _tag: 'State' },
  Guard: { answer: false, _tag: 'Guard' },
  Evaluation: {
    refusal: {
      reason: 'ill-typed',
      at: 'num.rem',
      detail: 'remainder by zero',
      message: 'num.rem: remainder by zero',
      _tag: 'Refusal',
    },
    _tag: 'Evaluation',
  },
  Unwritable: {
    target: ['parent', 'x'],
    detail: 'is under "parent", which holds no value: write the whole value',
    _tag: 'Unwritable',
  },
  Invalid: {
    origin: { target: ['post'], _tag: 'Write' },
    at: [{ name: 'post', _tag: 'Field' }],
    _tag: 'Invalid',
  },
}

it('StepStages predicts the first refusal or the committed state and emissions for every flag tuple', async () => {
  const Inner = Schema.Struct({ x: Schema.Int })
  const State = Schema.Struct({
    ok: Schema.Boolean,
    parent: Schema.NullOr(Inner),
    post: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  })
  const Input = Schema.Struct({
    guardOk: Schema.Boolean,
    divBy: Schema.Int,
    postVal: Schema.Int,
  })
  const Supplied = {
    token: Schema.Literals(['valid']),
  } as const

  const stepTransition = Transition.make({
    state: State,
    input: Input,
    supplied: Supplied,
    emits: ({ input }) => [Transition.emit('Posted', { post: input.postVal })],
    when: ({ input }) => Eq.is(input.guardOk, true),
    apply: ({ state, input }) => [
      // Write 1: writes nested `parent.x` using a value that refuses with Evaluation when divBy === 0,
      // and Unwritable when `parent` is null.
      Transition.set(state.parent.x, Num.rem(10, input.divBy)),
      // Write 2: writes `post` which fails Invalid when postVal < 0.
      Transition.set(state.post, input.postVal),
    ],
  })

  const graph = await stateGraph('StepStages')
  const initial = new Set(graph.initial.map(s => JSON.stringify(before(s))))
  expect(graph.initial).toHaveLength(128)
  expect(initial.size).toBe(128)
  const counts = {
    Input: 0,
    Supplied: 0,
    State: 0,
    Guard: 0,
    Evaluation: 0,
    Unwritable: 0,
    Invalid: 0,
    Commit: 0,
  }
  for (const { from, to, action } of graph.steps) {
    expect(action).toBe('Step')
    const row = before(from)
    expect(initial.delete(JSON.stringify(row))).toBe(true)
    const {
      concreteOutcome: expected,
      symbolicOutcome,
      parentX,
      post,
      emitted,
      ...next
    } = after(to)
    expect(symbolicOutcome).toEqual(expected)
    expect({ ...row, ...next }).toEqual(row)
    if (expected !== 'Commit')
      expect([parentX, post, emitted]).toEqual([row.parentX, row.post, row.emitted])
    counts[expected]++
    const state = {
      ok: row.stateOk ? true : 'bad',
      parent: row.parentPresent ? { x: 1 } : null,
      post: 0,
    }
    const input = {
      guardOk: row.inputOk ? row.guardOk : 'bad',
      divBy: row.writeEvalOk ? 2 : 0,
      postVal: row.postOk ? 1 : -1,
    }
    const supplied = { token: row.suppliedOk ? 'valid' : 'wrong' }
    // Missing and explicitly undefined fields both fail at their own stage,
    // even if a later stage would also refuse.
    const malformed = expected === 'Input' ? [{}, { guardOk: undefined }] : []
    for (const fields of malformed) {
      const bad = { divBy: input.divBy, postVal: input.postVal, ...fields }
      // @ts-expect-error Deliberately missing or undefined required input.
      const failed = Transition.step(stepTransition, state, bad, supplied)
      expect(Result.isFailure(failed) && failed.failure.why).toEqual(refusals.Input)
    }
    if (expected === 'Supplied')
      for (const bad of [{}, { token: undefined }]) {
        // @ts-expect-error Deliberately missing or undefined required token.
        const failed = Transition.step(stepTransition, state, input, bad)
        expect(Result.isFailure(failed) && failed.failure.why).toEqual(refusals.Supplied)
      }
    // @ts-expect-error Replay the malformed JS inputs represented by the flags.
    const result = Transition.step(stepTransition, state, input, supplied)
    if (expected === 'Commit') {
      if (emitted === 'none') throw Error('Commit must emit Posted')
      const unchanged = { ok: true, parent: { x: parentX }, post: post }
      const repeated = Transition.step(
        stepTransition,
        unchanged,
        { guardOk: true, divBy: 2, postVal: 1 },
        { token: 'valid' },
      )
      expect(Result.isSuccess(repeated) && repeated.success.state).toBe(unchanged)
      expect(Result.isSuccess(repeated) && repeated.success.emitted).toEqual([
        { _tag: 'Posted', post: emitted },
      ])
      expect(Result.isSuccess(result) && result.success).toEqual({
        state: unchanged,
        emitted: [{ _tag: 'Posted', post: emitted }],
      })
    } else {
      if (Result.isSuccess(result)) throw Error('Expected ' + expected)
      const why = result.failure.why
      if (why._tag === 'Evaluation') {
        expect({ ...why, refusal: { ...why.refusal, message: why.refusal.message } }).toEqual(
          refusals[expected],
        )
      } else expect(why).toEqual(refusals[expected])
    }
  }
  expect(initial.size).toBe(0)
  expect(counts).toEqual({
    Input: 64,
    Supplied: 32,
    State: 16,
    Guard: 8,
    Evaluation: 4,
    Unwritable: 2,
    Invalid: 1,
    Commit: 1,
  })
})
