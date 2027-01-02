/**
 * A partial environment never shows a whole `Schema.Record` (#677): it
 * declares no keys, so a part of one looks like all of it.
 */
import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Path, Verdict } from '@doeixd/metakit'

const Row = Schema.Struct({
  a: Schema.Record(Schema.String, Schema.Int),
  b: Schema.Record(Schema.String, Schema.Int),
})
const $ = Path.forSchema(Row)
const same = Eq.is($.a, $.b)

it('does not decide equality of two Records from parts of them', () => {
  expect(Expr.evaluate(same, { a: { x: 1, y: 2 }, b: { x: 1 } })).toBe(false)
  expect(Verdict.isTrue(Expr.judge(same, { a: { x: 1 }, b: { x: 1 } }))).toBe(false)
  expect(Path.nodeOf(Expr.residualize(same, { a: { x: 1 }, b: { x: 1 } }))._tag).not.toBe('Lit')
})

it('still decides a struct whose every declared key is given', () => {
  const S = Schema.Struct({
    p: Schema.Struct({ x: Schema.Int }),
    q: Schema.Struct({ x: Schema.Int }),
  })
  const s = Path.forSchema(S)
  expect(Verdict.isTrue(Expr.judge(Eq.is(s.p, s.q), { p: { x: 1 }, q: { x: 1 } }))).toBe(true)
})
