import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import { resume } from '../../../packages/metakit/src/graph/resume.js'
import { project } from '../../../packages/metakit/src/graph/slice.js'
import { Dialog, DialogMachine, Phase } from '../src/dialogVariants/index.js'

const { Open, Edit, RequestClose, KeepEditing, Discard, Save } = DialogMachine.transitions
const all = [Discard, KeepEditing, Save, RequestClose, Edit, Open]
const closed = { saved: 'original', phase: Phase.cases.Closed.make({}) }
const policy = Policy.make({
  row: Dialog,
  principal: Schema.Struct({}),
  rules: () => ({ visible: Expr.lit(true) }),
})
const page = {
  policy,
  principal: {},
  grants: [{ path: Path.from(Dialog), rule: policy.rules.visible }],
  bindings: {},
}

it('keeps the phase test but no confirm action until a path can enter Confirming', () => {
  const plan = (messages: typeof all) =>
    Result.getOrThrow(resume(DialogMachine, closed, { ...page, messages }))
  const blocked = plan([Discard, RequestClose, Edit])
  expect(blocked.arms).toEqual([])
  expect(blocked.paths).toEqual([['phase', '_tag']])
  expect(plan([Open, Discard]).arms.map(arm => arm.name)).toEqual([Open.name])
  expect(plan(all).arms.map(arm => arm.name)).toContain(Discard.name)
  const denied = resume(DialogMachine, closed, { ...page, grants: [], messages: [Discard] })
  expect(Result.isFailure(denied) && denied.failure.path).toEqual(['phase', '_tag'])
})

const step = (arm: unknown, state: unknown, input: unknown) => {
  if (!Transition.isTransition(arm)) throw new Error('expected a dialog transition')
  return Machine.stepObserved(arm, state, input)
}

it('covers the dialog walks from every cut, including failed guards and both close choices', () => {
  const reached = new Set<string>()
  const worst = { empty: 0, nonempty: 0 }
  let refused = 0
  for (const value of ['original', 'new']) {
    for (const last of all) {
      for (const messages of [all, [Open, Edit, RequestClose, last], [Edit, RequestClose, last]]) {
        const walk = [Open, Edit, RequestClose, last, ...messages].filter(arm =>
          messages.includes(arm),
        )
        let state: typeof Dialog.Type = closed
        for (let cut = 0; cut <= walk.length; cut++) {
          const plan = Result.getOrThrow(resume(DialogMachine, state, { ...page, messages }))
          const included = new Set(plan.arms.map(arm => arm.name))
          let local = plan.state
          let full = state
          const reads = new Set<string>()
          for (const arm of walk.slice(cut)) {
            const input = arm === Edit ? { value } : {}
            step(
              arm,
              {
                get phase() {
                  reads.add('phase')
                  return full.phase
                },
                get saved() {
                  reads.add('saved')
                  return full.saved
                },
              },
              input,
            )
            const expected = step(arm, full, input)
            const actual = step(arm, local, input)
            if (Result.isFailure(expected)) {
              refused++
              expect(Result.isFailure(actual) && actual.failure.why).toEqual(expected.failure.why)
              continue
            }
            reached.add(arm.name)
            expect(included.has(arm.name)).toBe(true)
            const result = Result.getOrThrow(actual)
            expect(result.writes).toEqual(expected.success.writes)
            expect(result.emitted).toEqual(expected.success.emitted)
            if (!Schema.is(Dialog)(expected.success.state)) throw new Error('invalid dialog state')
            full = expected.success.state
            local = result.state
            expect(local).toEqual(project(full, plan.paths))
          }
          const excess = plan.paths.filter(([key]) => !reads.has(key!)).length
          const kind = cut === walk.length ? 'empty' : 'nonempty'
          worst[kind] = Math.max(worst[kind], excess)
          const next = walk[cut]
          if (next) {
            const result = step(next, state, next === Edit ? { value } : {})
            if (Result.isSuccess(result)) {
              if (!Schema.is(Dialog)(result.success.state)) throw new Error('invalid dialog state')
              state = result.success.state
            }
          }
        }
      }
    }
  }
  expect(reached).toEqual(new Set(all.map(arm => arm.name)))
  expect(refused).toBeGreaterThan(0)
  // Count the phase as one variant. Every attempted step checks it, but
  // may leave saved unread. With no steps left both can be unused.
  expect(worst).toEqual({ empty: 2, nonempty: 1 })
})
