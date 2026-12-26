/**
 * Which operand a call left partly known keeps whole (#897): residualize and
 * the judge ask one rule (`keepsGivenOperand`), each through its own view of
 * what is left: residual nodes for residualize, judged parts for the judge.
 * Their two copies differed in how they were written (the judge asked
 * whether any part was open where residualize's caller did), never found to
 * differ in an answer; each case here is the same call left the same way, so
 * the two views must agree with each other and with what evaluation needs.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Path } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import { keepsGivenOperand } from '../src/ops/eval.js'
import { Leftover, view as judgeView } from '../src/ops/leftover.js'
import { readingOfPath, readsNothing } from '../src/ops/reads.js'
import { nodeView as residualView } from '../src/ops/residualize.js'

const Env = Schema.Struct({
  ta: Schema.Array(Text.schema),
  tb: Schema.Array(Text.schema),
  c: Schema.Boolean,
  t: Schema.NullOr(Text.schema),
})
const $ = Path.forSchema(Env)
const read = (path: Node.PathNode): Leftover =>
  new Leftover(
    Option.none(),
    true,
    path,
    undefined,
    Option.some(readingOfPath(path)),
    false,
    undefined,
  )
const open = (): Leftover =>
  new Leftover(
    Option.none(),
    false,
    undefined,
    undefined,
    Option.some(readsNothing),
    false,
    undefined,
  )
const choice = Expr.when($.c, { then: $.ta, else: $.tb }).node

/** A call, what is left of each operand as residualize leaves it and as the judge leaves it, and whether the list operand is kept whole. */
const cases: ReadonlyArray<
  readonly [
    name: string,
    op: Node.AnyOp,
    given: ReadonlyArray<Node.Node>,
    residual: ReadonlyArray<Node.Node>,
    judged: ReadonlyArray<unknown>,
    keeps: boolean,
  ]
> = [
  [
    'a known list beside an open element: the literal would drop its Schema',
    Arr.appendOp,
    [$.ta.node, $.t.node],
    [Node.Lit({ value: ['x'] }), $.t.node],
    [['x'], read($.t.node)],
    true,
  ],
  [
    'a list left as a read, which carries its Schema',
    Arr.appendOp,
    [$.ta.node, $.t.node],
    [$.ta.node, $.t.node],
    [read($.ta.node), read($.t.node)],
    false,
  ],
  [
    'a list left as an open choice over lists, which may drop it',
    Arr.appendOp,
    [choice, $.t.node],
    [choice, Node.Lit({ value: 'a' })],
    [open(), 'a'],
    true,
  ],
  [
    'every operand known: the call folds with its given nodes',
    Arr.appendOp,
    [$.ta.node, $.t.node],
    [Node.Lit({ value: ['x'] }), Node.Lit({ value: 'a' })],
    [['x'], 'a'],
    false,
  ],
  [
    'a list operand with no list Schema',
    Arr.appendOp,
    [Node.Lit({ value: ['x'] }), $.t.node],
    [Node.Lit({ value: ['x'] }), $.t.node],
    [['x'], read($.t.node)],
    false,
  ],
  [
    'Arr.with, which writes through the list Schema too',
    Arr.withOp,
    [$.ta.node, Node.Lit({ value: 0 }), $.t.node],
    [Node.Lit({ value: ['x'] }), Node.Lit({ value: 0 }), $.t.node],
    [['x'], 0, read($.t.node)],
    true,
  ],
]

describe('residualize and the judge keep one operand whole by one rule', () => {
  it.each(cases)('%s', (_, op, given, residual, judged, keeps) => {
    expect(keepsGivenOperand(residualView, op, given, residual)).toBe(keeps)
    expect(keepsGivenOperand(judgeView, op, given, judged)).toBe(keeps)
  })
})
