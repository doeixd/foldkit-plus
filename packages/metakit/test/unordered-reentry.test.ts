import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Path, Rec } from '@doeixd/metakit'
import { canonicalDistinctKey } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { UNORDERED_MEMBER } from '../src/loweredTable.js'

const Env = Schema.Struct({ items: Schema.Unknown })
const { items } = Path.forSchema(Env)
const list = Expr.fromNode<typeof Env.Type, ReadonlyArray<unknown>>(Path.nodeOf(items))
const first = Arr.find(list, () => true)
const together = Rec.make(Schema.Struct({ whole: Schema.Unknown, one: Schema.Unknown }), {
  whole: items,
  one: first,
})

it('a new lazy read uses the stored positions without giving the original set answer an order', () => {
  const a = /a/
  const b = /b/
  const source = { items: new Set([b, a]) }
  const stored = Expr.evaluate(items, source)
  const env = { items: stored }
  expect(Expr.evalResult(first, source)).toMatchObject({ failure: { detail: UNORDERED_MEMBER } })
  expect(Expr.evalResult(Arr.at(list, 0), env)).toEqual(Result.succeed(b))
  expect(Expr.evalResult(first, env)).toEqual(Result.succeed(b))
  expect(Compile.expr(first)(env)).toEqual({ ok: true, value: b })
  // The whole read fills the memo before the fold asks for positions.
  const expected = { whole: [b, a], one: b }
  expect(Expr.evalResult(together, env)).toEqual(Result.succeed(expected))
  expect(Compile.expr(together)(env)).toEqual({ ok: true, value: expected })
  expect(canonicalDistinctKey(stored, 'rows.countDistinct')).toMatchObject({
    detail: UNORDERED_MEMBER,
  })
})
