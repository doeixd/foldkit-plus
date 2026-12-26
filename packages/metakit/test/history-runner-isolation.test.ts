import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { EVALUATION_VERSION } from '../src/evaluationVersion.js'
import * as History from '../src/history.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'

const state = Schema.Struct({ at: Schema.Date })
const Touch = Transition.make({
  state,
  input: Schema.Struct({ stamps: Schema.ReadonlyMap(Schema.String, Schema.Int) }),
  apply: () => [],
})
const clock = Machine.make({ state, transitions: { Touch } })

const mutating = (change: (before: unknown, input: unknown) => void): History.Runner => ({
  ...History.runner,
  prepare: (machine, arms, mode) =>
    Effect.map(History.runner.prepare(machine, arms, mode), prepared => ({
      ...prepared,
      step: (before, command) => {
        if (command._tag === 'Sent') change(before, command.input)
        return prepared.step(before, command)
      },
    })),
})

const recorded = () => {
  const start = Result.getOrThrow(History.recording(clock, { at: new Date(0) }))
  const sent = Result.getOrThrow(
    History.record(start, { _tag: 'Touch', input: { stamps: new Map([['a', 1]]) } }),
  )
  expect(Result.isSuccess(sent.result)).toBe(true)
  return Effect.runSync(History.finish(sent.recording))
}

it('compares a no-op against the recorded state even when the runner changes its Date before stepping', () => {
  const history = recorded()
  const runner = mutating(before => {
    if (before instanceof Object && 'at' in before && before.at instanceof Date)
      before.at.setTime(9)
  })
  const report = Effect.runSync(History.verify(clock, history, runner))
  expect(report.run).toMatchObject({ _tag: 'Differs', entry: 0, fields: [{ _tag: 'State' }] })
  expect(Result.isFailure(report.verified)).toBe(true)
})

it('certifies the recorded command when a runner changes its Map before stepping', () => {
  const history = recorded()
  const runner = mutating((_, input) => {
    if (input instanceof Object && 'stamps' in input && input.stamps instanceof Map) {
      input.stamps.clear()
      expect(input.stamps.size).toBe(0)
    } else throw new Error('missing input map')
  })
  const report = Effect.runSync(History.verify(clock, history, runner))
  const certificate = Result.getOrThrow(report.verified)
  const reference = Effect.runSync(History.verify(clock, history, History.runner))
  expect(certificate.hash).toEqual(Result.getOrThrow(reference.verified).hash)
  expect(certificate.history.entries[0]?.command).toMatchObject({
    input: { stamps: new Map([['a', 1]]) },
  })
})

it('names the version of evaluation, whose answers the reference gives', () => {
  expect(History.runner.target).toEqual(
    Option.some({ id: 'metakit/reference', version: `1+evaluation@${EVALUATION_VERSION}` }),
  )
})
