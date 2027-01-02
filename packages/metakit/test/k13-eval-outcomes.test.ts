import { Eq, Expr, Node, Opt, Path } from '@doeixd/metakit'
import { call, settleNode, Settled } from '@doeixd/metakit/build'
import { Option, Result, Schema } from 'effect'
import * as Compile from '@doeixd/metakit/compile'
import { matchArm } from '../src/ops/matchArm.js'
import { expect, it } from 'vitest'

const { subject } = Path.forEnv({ subject: Schema.Unknown })
const choice = Node.Match({
  on: Path.nodeOf(subject),
  cases: [['yes', Path.nodeOf(Expr.lit(true))]],
  otherwise: Option.none(),
})
const match = Expr.fromNode<{ readonly subject: unknown }, boolean>(choice)

const cyclic = { self: {} }
cyclic.self = cyclic
const cyclicList: Array<unknown> = []
cyclicList.push(cyclicList)

// A path refuses a cycle before match sees it. The arm selector also takes values directly.
it('finds a NUL beside a cycle beyond the call stack', () => {
  let nested: ReadonlyArray<unknown> = ['a\u0000', cyclicList]
  for (let i = 0; i < 50_000; i++) nested = [nested]
  expect(matchArm(choice, nested)).toMatchObject({ value: { reason: 'unportable', at: 'match' } })
})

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

// #867: a list a path ends at is walked whole, elements included, by both readers; only a fold's
// source list is read by its positions, its rows left to the fold.
const pair = Path.forEnv({ l: Schema.Unknown, r: Schema.Unknown })
type Pair = { readonly l: unknown; readonly r: unknown }
const both = (goal: Expr.Expr<Pair, unknown>, env: Pair) => {
  const evaluated = Expr.evalResult(goal, env)
  const compiled = Compile.expr(goal)(env)
  return {
    evaluated: Result.isFailure(evaluated) ? evaluated.failure.detail : 'answered',
    compiled: compiled.ok ? 'answered' : compiled.refusal.detail,
  }
}

it('#867: equality over two distinct cyclic lists refuses in both readers, never overflowing', () => {
  const a: Array<unknown> = []
  a.push(a)
  const b: Array<unknown> = []
  b.push(b)
  const held = 'a value that holds itself'
  expect(both(Eq.is(pair.l, pair.r), { l: [a], r: [b] })).toEqual({
    evaluated: held,
    compiled: held,
  })
  // Inside a record no path walks, the equality screen refuses it itself.
  const r: Record<string, unknown> = {}
  r['s'] = r
  expect(Node.refusedForEquality('eq.is', [r])).toMatchObject({ detail: held })
})

it('#867: a getter on a list element is refused unrun by both readers', () => {
  let reads = 0
  const element = Object.defineProperty({}, 'x', {
    enumerable: true,
    get: () => {
      reads++
      return 1
    },
  })
  const detail = 'an accessor or a property no decoded value holds, which no reader runs'
  for (const goal of [Eq.is(pair.l, pair.r), Opt.isSome(pair.l)]) {
    expect(both(goal, { l: [element], r: [{ x: 1 }] })).toEqual({
      evaluated: detail,
      compiled: detail,
    })
  }
  expect(reads).toBe(0)
})

it('returns an unmatched refusal when a BigInt is known to the partial readers', () => {
  const env = { subject: 2n }
  const refusal = new Node.Refusal({ reason: 'unmatched', at: 'match', detail: 'no case names 2' })

  expect(settleNode(Path.nodeOf(match), env)).toEqual(Settled.Known({ value: refusal }))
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
