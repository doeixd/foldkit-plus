/**
 * What a partial reader leaves open and what it takes as whole: a list with a
 * hole holds a position not known yet, as a record lacking a key does, and an
 * instance where the Schema holds text is all there is of that value.
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Path, Verdict } from '@doeixd/metakit'
import { evalNode } from '../src/ops/eval.js'

describe('a partial reader', () => {
  const State = Schema.Struct({ nums: Schema.Array(Schema.Int), at: Schema.String })
  const $ = Path.from(State)

  it.each([
    ['a list with a hole', { nums: Object.assign(new Array<number>(2), { 1: 2 }) }],
    ['no list yet', {}],
  ])('leaves open a term over %s', (_, partial) => {
    const total = Num.gt(
      Arr.sum($.nums, each => each),
      2,
    )
    expect(Verdict.isUnknown(Expr.judge(total, partial))).toBe(true)
    const left = Expr.residualize(total, partial)
    expect(Expr.evaluate(left, { nums: [1, 2], at: '' })).toBe(true)
  })

  it('is refused a hole by the reader that has the whole', () => {
    const holed: unknown = { nums: new Array(2), at: '' }
    expect(evalNode(Path.nodeOf(Arr.count($.nums)), holed)).toMatchObject({ reason: 'unsupported' })
  })

  it('takes an instance where the Schema holds text for all that is held', () => {
    const at: unknown = new Date(0)
    const same = Expr.fromNode<unknown, boolean>(Path.nodeOf(Eq.is($.at, 'x')))
    expect(Verdict.isFalse(Expr.judge(same, { at }))).toBe(true)
    expect(evalNode(Path.nodeOf(same), { at })).toBe(false)
  })
})
