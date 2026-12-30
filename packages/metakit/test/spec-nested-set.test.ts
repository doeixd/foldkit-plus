import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import { evaluate } from './spec/evaluate.js'

const state = Schema.Struct({
  row: Schema.Struct({ part: Schema.Unknown }),
  parts: Schema.Array(Schema.Unknown),
})
const { row, parts } = Path.forSchema(state)

it('an open field keeps a set and its Options while repairing their text', () => {
  const part = new Set([Option.some('\ud800'), Option.none()])
  const env = { row: { part }, parts: [part] }
  const expected = new Set([Option.some('\ufffd'), Option.none()])
  expect(Result.getOrThrow(evaluate(row.node, state, env))).toStrictEqual({ part: expected })
  expect(Result.getOrThrow(evaluate(parts.node, state, env))).toStrictEqual([expected])
})

it('a present undefined stays in an open part but reads as null at its own path', () => {
  const env = { row: { part: undefined }, parts: [undefined] }
  expect(Result.getOrThrow(evaluate(row.node, state, env))).toStrictEqual({ part: undefined })
  expect(Result.getOrThrow(evaluate(parts.node, state, env))).toStrictEqual([undefined])
  expect(Result.getOrThrow(evaluate(row.part.node, state, env))).toBeNull()
})
