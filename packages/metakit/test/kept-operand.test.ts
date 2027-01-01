/**
 * A list a term adds to or sets a row of, with one of its operands not known yet (#897). What is
 * left answers as the whole term does once the rest is known: the list's Schema says nothing of the
 * list a term gives, so a residual that holds the list as a value, a read of it or an arm that
 * chooses one loses nothing. The judge says of it what evaluation does, or that it does not know.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Path, Sets } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import { wrap } from '../src/ops/core.js'

const Env = Schema.Struct({
  ta: Schema.Array(Text.schema),
  tb: Schema.Array(Text.schema),
  sets: Schema.Array(Sets.of(Schema.Int)),
  set: Sets.of(Schema.Int),
  c: Schema.Boolean,
  t: Schema.NullOr(Text.schema),
})
type Env = typeof Env.Type
const $ = Path.forSchema(Env)
const env: Env = {
  ta: ['x'],
  tb: [],
  sets: [new Set([2, 1])],
  set: new Set([4, 3]),
  c: true,
  t: 'a',
}

const append = (list: Node.Node, row: Node.Node) =>
  wrap<Env, unknown>(Node.Call({ op: Arr.appendOp, args: [list, row] }))
const put = (list: Node.Node, row: Node.Node) =>
  wrap<Env, unknown>(Node.Call({ op: Arr.withOp, args: [list, Node.Lit({ value: 0 }), row] }))
const choice = Path.nodeOf(Expr.when($.c, { then: $.ta, else: $.tb }))

const cases: ReadonlyArray<readonly [string, Expr.Expr<Env, unknown>, unknown]> = [
  ['a row added to a read list', append(Path.nodeOf($.ta), Path.nodeOf($.t)), ['x', 'a']],
  ['a row added to a chosen list', append(choice, Path.nodeOf($.t)), ['x', 'a']],
  [
    'a row added to a list with no Schema',
    append(Node.Lit({ value: ['x'] }), Path.nodeOf($.t)),
    ['x', 'a'],
  ],
  ['a row set in a read list', put(Path.nodeOf($.ta), Path.nodeOf($.t)), ['a']],
  [
    'a set added to a list of sets',
    append(Path.nodeOf($.sets), Path.nodeOf($.set)),
    [
      [1, 2],
      [3, 4],
    ],
  ],
  ['a set put in a list of sets', put(Path.nodeOf($.sets), Path.nodeOf($.set)), [[3, 4]]],
]

describe('a list written with an operand still open', () => {
  it.each(cases)('%s', (_, term, answer) => {
    const run = (expr: Expr.Expr<Env, unknown>) => Result.merge(Expr.evalResult(expr, env))
    expect(run(term)).toEqual(answer)
    for (const missing of Object.keys(env)) {
      const partial = Object.fromEntries(Object.entries(env).filter(([key]) => key !== missing))
      const known = partial as Expr.PartialEnv<Env>
      expect([missing, run(Expr.residualize(term, known))]).toEqual([missing, answer])
      expect(Expr.judge(Eq.is(term, answer), known)._tag).not.toBe('False')
    }
    expect(Expr.judge(Eq.is(term, answer), env)._tag).toBe('True')
    expect(Expr.judge(Eq.is(term, []), env)._tag).toBe('False')
  })
})
