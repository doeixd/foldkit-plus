import { Expr, Node, Opt, Path } from '@doeixd/metakit'
import { call, settleNode, Settled } from '@doeixd/metakit/build'
import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'

const { subject } = Path.forEnv({ subject: Schema.Unknown })
const match = Expr.fromNode<{ readonly subject: unknown }, boolean>(
  Node.Match({
    on: subject.node,
    cases: [['yes', Expr.lit(true).node]],
    otherwise: Option.none(),
  }),
)

const cyclic = { self: {} }
cyclic.self = cyclic
const cyclicList: Array<unknown> = []
cyclicList.push(cyclicList)
const unprintable = {
  toJSON: () => {
    throw new Error('cannot serialize')
  },
  toString: () => {
    throw new Error('cannot convert')
  },
}

it.each([
  { name: 'a string', value: 'no', detail: '"no"' },
  { name: 'a BigInt', value: 2n, detail: '2' },
  {
    name: 'an object that throws when formatted',
    value: unprintable,
    detail: '<unprintable value>',
  },
])('returns an unmatched refusal for $name', ({ value, detail }) => {
  expect(Expr.evalResult(match, { subject: value })).toMatchObject({
    failure: { reason: 'unmatched', at: 'match', detail: `no case names ${detail}` },
  })
})

// A value that holds itself is refused where it is read, named, before any operator sees it.
it.each([
  { name: 'a cyclic record', value: cyclic },
  { name: 'a cyclic list', value: cyclicList },
  { name: 'a list holding a cyclic list and a NUL', value: [cyclicList, 'a\u0000'] },
])('refuses $name where it is read', ({ value }) => {
  expect(Expr.evalResult(match, { subject: value })).toMatchObject({
    failure: { reason: 'unsupported', at: 'path', detail: 'a value that holds itself' },
  })
})

it('returns an unmatched refusal when a BigInt is known to the partial readers', () => {
  const env = { subject: 2n }
  const refusal = new Node.Refusal({ reason: 'unmatched', at: 'match', detail: 'no case names 2' })

  expect(settleNode(match.node, env)).toEqual(Settled.Known({ value: refusal }))
  expect(Expr.evalResult(Expr.residualize(match, env), env)).toMatchObject({ failure: refusal })
})

it.each([{ args: [] }, { args: [null] }, { args: [null, 7, 8] }])(
  'rejects coalesce with $args.length arguments at construction',
  ({ args }) => {
    expect(() => call(Opt.coalesceOp, args)).toThrow(
      `null.coalesce expects 2 arguments, got ${args.length}`,
    )
  },
)

it('evaluates coalesce built with two arguments', () => {
  expect(Expr.evaluate(call(Opt.coalesceOp, [null, 7]), {})).toBe(7)
})
