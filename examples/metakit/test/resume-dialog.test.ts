import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import { resume } from '../../../packages/metakit/src/graph/resume.js'
import { project } from '../../../packages/metakit/src/graph/slice.js'
import { produced, recordedNone } from '../../../packages/metakit/src/transitionRecorded.js'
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

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every leaf field of `value` by its full path: `phase._tag` and `phase.draft` are two. */
const leaves = (value: unknown, at: ReadonlyArray<string>): Array<string> =>
  isRecord(value)
    ? Object.keys(value).flatMap(key => leaves(value[key], [...at, key]))
    : [at.join('.')]

/**
 * `value` with each record behind a proxy that records a leaf field's full path in `reads` when it
 * is read, by `get` or by its descriptor (a getter would be refused unread).
 */
const watched = (value: unknown, at: ReadonlyArray<string>, reads: Set<string>): unknown => {
  if (!isRecord(value)) return value
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) copy[key] = watched(value[key], [...at, key], reads)
  const read = (key: PropertyKey): void => {
    if (typeof key === 'string' && Object.hasOwn(value, key) && !isRecord(value[key]))
      reads.add([...at, key].join('.'))
  }
  return new Proxy(copy, {
    get: (held, key, receiver) => (read(key), Reflect.get(held, key, receiver)),
    getOwnPropertyDescriptor: (held, key) => (
      read(key),
      Reflect.getOwnPropertyDescriptor(held, key)
    ),
  })
}

const step = (arm: unknown, state: unknown, input: unknown) => {
  if (!Transition.isTransition(arm)) throw new Error('expected a dialog transition')
  return Machine.stepObserved(arm, state, input)
}

/**
 * `arm`'s step keeping no Schema: a step reads the state it is given once, into a copy
 * (row 247), which no getter sees, so what its terms read is counted on a step with none.
 */
const stepCounted = (arm: unknown, state: unknown, input: unknown) => {
  if (!Transition.isTransition(arm)) throw new Error('expected a dialog transition')
  const none = Option.none()
  const keeps = { input: none, supplied: none, written: none, owners: [], recorded: recordedNone }
  return Machine.stepObserved(produced({ ...arm, keeps }), state, input)
}

it('covers the dialog walks from every cut, including failed guards and both close choices', () => {
  const reached = new Set<string>()
  // Excess is counted by each leaf's full path at every cut and summed.
  let excess = 0
  let cuts = 0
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
            stepCounted(arm, watched(full, [], reads), input)
            const expected = step(arm, full, input)
            const actual = step(arm, local, input)
            if (Result.isFailure(expected)) {
              refused++
              if (!Result.isFailure(actual))
                throw new Error('the projection stepped where the state did not')
              // A step refuses a start its Schema refuses before it asks any guard, and the
              // projection leaves out what no arm of the plan reads: an arm the plan left out may
              // be refused as State there. One it keeps is refused as it is on the whole state.
              const why = included.has(arm.name)
                ? expected.failure.why
                : expect.objectContaining({ _tag: 'State' })
              expect([expected.failure.why, why]).toContainEqual(actual.failure.why)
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
          const unread = leaves(plan.state, []).filter(path => !reads.has(path))
          // Every arm writes the phase, and replaying that write needs the old variant whole,
          // draft included; Open, RequestClose and Save need saved. A step refused on its
          // phase reads neither. With no arm reachable only the tag ships, and with no step
          // left even the tag goes unread.
          const allowed = [
            ...(plan.arms.length === 0 ? [] : ['saved', 'phase.draft']),
            ...(cut === walk.length ? ['phase._tag'] : []),
          ]
          expect(allowed).toEqual(expect.arrayContaining(unread))
          excess += unread.length
          cuts++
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
  // A ceiling on the sum over every cut, so one more unit at any cut shows: the units the
  // comment above allows, 87 unread over the 326 cuts as measured.
  expect(cuts).toBe(326)
  expect(excess).toBeLessThanOrEqual(87)
})
