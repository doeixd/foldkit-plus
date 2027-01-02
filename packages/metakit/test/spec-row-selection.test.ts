import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Path } from '@doeixd/metakit'
import { evaluate } from './spec/evaluate.js'

const row = Schema.Union([Schema.Option(Schema.Int), Schema.Unknown])
const state = Schema.Struct({ rows: Schema.Array(row), index: Schema.Int })
const { rows, index } = Path.forSchema(state)

it.each([Option.some(1), Option.none(), { _tag: 'Some', value: 1 }, {}])(
  'an ambiguous row refuses only when inspected (%j)',
  held => {
    const env = { rows: [held, 3], index: 0 }
    for (const term of [rows, Arr.at(rows, index)]) {
      const refusal = { failure: { reason: 'unsupported', at: 'path' } }
      expect(evaluate(Path.nodeOf(term), state, env)).toMatchObject(refusal)
      expect(
        Expr.evalResult(Expr.fromNode<typeof state.Type, unknown>(Path.nodeOf(term)), env),
      ).toMatchObject(refusal)
    }
    for (const [term, expected] of [
      [Arr.at(rows, index), 3],
      [Arr.count(rows), 2],
    ] as const) {
      const selected = { ...env, index: 1 }
      const answer = Result.succeed(expected)
      expect(evaluate(Path.nodeOf(term), state, selected)).toEqual(answer)
      expect(
        Expr.evalResult(Expr.fromNode<typeof state.Type, unknown>(Path.nodeOf(term)), selected),
      ).toEqual(answer)
    }
  },
)
