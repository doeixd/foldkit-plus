import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { extractPipeline } from '../src/keptFromExpr.js'
import { outcomeOf, referenceOutcome } from './support/holdLaw.js'

const Line = Schema.Struct({ id: Schema.Int, qty: Schema.Int })
const Lines = Arr.keyed(Line, row => row.id)
const state = Schema.Struct({ lines: Lines })
const machine = Machine.make({
  state,
  transitions: {
    Patch: Transition.make({
      state,
      input: Line,
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
      ],
    }),
  },
})
const base = {
  lines: Keyed.make(Lines, [
    { id: 1, qty: 2 },
    { id: 2, qty: 1 },
  ]),
}
const lines = Path.from(state).lines
const total = Arr.sum(lines, line => line.qty)
const ids = Arr.sum(lines, line => line.id)
const patch = {
  id: 'patch',
  command: { _tag: 'Sent', arm: 'Patch', input: { id: 1, qty: 9 }, supplied: {} },
} as const

it('can reuse the immutable extraction itself without inspecting a copy', () => {
  const { pipeline } = Kept.fromExpr(total)
  const options = { implementations: undefined }
  expect(extractPipeline(total, options, pipeline).pipeline).toBe(pipeline)
  const copy = { ...pipeline }
  expect(extractPipeline(total, options, copy).pipeline).not.toBe(copy)
  expect(Reflect.set(pipeline, 'operators', [])).toBe(false)
  expect(Reflect.set(pipeline.operators, 0, {})).toBe(false)
  if (pipeline._tag !== 'FoldPipeline') throw new Error('expected a sum')
  expect(Reflect.set(pipeline.fold, '_tag', 'Count')).toBe(false)
})

it('keeps the expression after a patch separates two initially equal totals', () => {
  const initial = Visible.make(machine, base, {
    derived: {
      matching: { expr: total, kept: Kept.fromExpr(total).pipeline },
      different: { expr: total, kept: Kept.fromExpr(ids).pipeline },
    },
  })
  expect(initial.derived).toEqual({ matching: 3, different: 3 })
  const next = Result.getOrThrow(Visible.enqueue(initial, patch))
  expect(next.derived).toEqual({ matching: 10, different: 10 })
})

it('does not read a supplied pipeline through an accessor', () => {
  const original = Kept.fromExpr(total).pipeline
  let reads = 0
  const kept = {
    ...original,
    get operators() {
      reads++
      return original.operators
    },
  }
  const model = Visible.make(machine, base, { derived: { total: { expr: total, kept } } })
  expect(model.derived.total).toBe(3)
  expect(reads).toBe(0)
})

it('uses the current implementation when the same expression came with another table', () => {
  const scale = Operation.define({
    id: 'scale',
    version: 1,
    args: [Schema.Int] as const,
    returns: Schema.Int,
  })
  const table = (factor: number) =>
    Operation.implementations(
      'memory',
      Operation.implement(scale, n => n * factor),
    )
  const expr = Arr.max(lines, line => scale(line.qty))
  const twice = table(2)
  const kept = Kept.fromExpr(expr, { implementations: twice }).pipeline
  const derived = { largest: { expr, kept } }
  const initial = Visible.make(machine, base, { derived, foreign: twice })
  expect(initial.derived.largest).toBe(4)
  const options = { foreign: table(3) }
  const next = Result.getOrThrow(Visible.enqueue(initial, patch, options))
  expect(outcomeOf(next.derived.largest)).toEqual(referenceOutcome(expr, next.state, options))
  const missing = Visible.make(machine, base, { derived })
  expect(outcomeOf(missing.derived.largest)).toEqual(referenceOutcome(expr, base))
})
