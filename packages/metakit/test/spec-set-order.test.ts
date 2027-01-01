import { BigDecimal, DateTime, Duration, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { coreOps } from '@doeixd/metakit/build'
import { Expr, Node, Path, Sets } from '@doeixd/metakit'
import { converted, listAt } from './spec/held.js'
import { orderedMembers } from './spec/setOrder.js'
import { evaluate } from './spec/evaluate.js'

const key = Symbol('slot')
it('orders declared symbol fields after named fields', () => {
  const schema = Schema.Struct({
    xs: Sets.of(Schema.Struct({ id: Schema.Int, [key]: Schema.Int })),
  })
  const { xs } = Path.forSchema(schema)
  const expected = [
    { id: 1, [key]: 2 },
    { id: 2, [key]: 0 },
    { id: 2, [key]: 1 },
  ]
  const env = { xs: new Set([...expected].reverse()) }
  expect(Result.getOrThrow(Expr.evalResult(xs, env))).toStrictEqual(expected)
  expect(Result.getOrThrow(evaluate(Path.nodeOf(xs), schema, env))).toStrictEqual(expected)
})

const model = Schema.Struct({ values: Schema.Unknown })
const { values } = Path.forSchema(model)
const valueNode = Path.nodeOf(values)
it('orders and merges inner sets only where the Schema reads them as lists', () => {
  const schema = Schema.Struct({
    open: Schema.Unknown,
    rows: Schema.Unknown,
    declared: Sets.of(Sets.of(Schema.Int)),
  })
  const paths = Path.forSchema(schema)
  const open = Path.nodeOf(paths.open)
  const declared = Path.nodeOf(paths.declared)
  const members = [new Set([2]), new Set([3, 1]), new Set([1, 3])]
  const nested = new Set(members)
  const env = { open: nested, rows: [nested], declared: nested }
  const first = (node: Node.Node) =>
    Node.Call({ op: coreOps['arr.at'], args: [node, Node.Lit({ value: 0 })] })
  const count = (node: Node.Node) => Node.Call({ op: coreOps['arr.count'], args: [node] })
  const same = (node: Node.Node) => Node.Call({ op: coreOps['eq.is'], args: [node, node] })
  for (const [node, expected] of [
    [open, Result.succeed(members)],
    [first(Path.nodeOf(paths.rows)), Result.succeed(members)],
    [declared, Result.succeed([[1, 3], [2]])],
    [count(open), Result.succeed(3)],
    [count(declared), Result.succeed(2)],
    [first(open), { failure: { reason: 'unsupported', at: 'arr.at' } }],
    [first(declared), Result.succeed([1, 3])],
    [same(open), { failure: { reason: 'unsupported', at: 'eq.is' } }],
    [same(declared), Result.succeed(true)],
  ] as const) {
    expect(evaluate(node, schema, env)).toMatchObject(expected)
    expect(Expr.evalResult(Expr.fromNode<typeof schema.Type, unknown>(node), env)).toMatchObject(
      expected,
    )
  }
})

it('opens an untyped row without opening its nested parts', () => {
  const schema = Schema.Struct({ free: Schema.Unknown, typed: Schema.Array(Schema.Unknown) })
  const { free, typed } = Path.forSchema(schema)
  const member = { n: Option.some(3), set: new Set([2, 1]) }
  const rows = [Option.some(Option.some(member))]
  const env = { free: rows, typed: rows }
  for (const [path, expected] of [
    [free, Result.succeed(member)],
    [typed, { failure: { reason: 'unsupported', at: 'path' } }],
  ] as const) {
    const node = Node.Call({
      op: coreOps['arr.at'],
      args: [Path.nodeOf(path), Node.Lit({ value: 0 })],
    })
    expect(evaluate(node, schema, env)).toMatchObject(expected)
    expect(Expr.evalResult(Expr.fromNode<typeof schema.Type, unknown>(node), env)).toMatchObject(
      expected,
    )
  }
})

it('an unordered set can be copied and counted but has no first member', () => {
  const env = { values: new Set([/a/]) }
  expect(Result.getOrThrow(evaluate(valueNode, model, env))).toStrictEqual([/a/])
  const count = Node.Call({ op: coreOps['arr.count'], args: [valueNode] })
  expect(Result.getOrThrow(evaluate(count, model, env))).toBe(1)
  const same = Node.Call({ op: coreOps['eq.is'], args: [valueNode, valueNode] })
  expect(evaluate(same, model, env)).toMatchObject({
    failure: { reason: 'unsupported', at: 'eq.is' },
  })
  for (const index of [0, null, 0.5]) {
    const at = Node.Call({ op: coreOps['arr.at'], args: [valueNode, Node.Lit({ value: index })] })
    const expected =
      index === null
        ? Result.succeed(null)
        : { failure: { reason: index === 0 ? 'unsupported' : 'ill-typed', at: 'arr.at' } }
    expect(evaluate(at, model, env)).toMatchObject(expected)
    expect(Expr.evalResult(Expr.fromNode<typeof model.Type, unknown>(at), env)).toMatchObject(
      expected,
    )
  }
})
const decimal = BigDecimal.fromStringUnsafe
const utc = DateTime.makeUnsafe(1)
const east = DateTime.makeZonedUnsafe(1, { timeZone: 3600000 })
const west = DateTime.makeZonedUnsafe(1, { timeZone: -3600000 })
const date = new Date(100)
const scale = decimal('1.00')
const rows: ReadonlyArray<readonly [string, ReadonlyArray<unknown>, ReadonlyArray<unknown>]> = [
  ['numbers', [NaN, 1, Infinity, -2, -Infinity], [-Infinity, -2, 1, Infinity, NaN]],
  ['nullish', [1, undefined, null], [undefined, 1]],
  ['text', ['\u{10000}', '\ud800', '\ufffd', 'a'], ['a', '\ufffd', '\u{10000}']],
  ['lists', [[2], [1, 2], [1], [1, 2], []], [[], [1], [1, 2], [2]]],
  [
    'records',
    [{ a: 2, b: 0 }, { a: 1, z: 1 }, { z: 1, a: 1 }, { a: 1 }],
    [{ a: 1 }, { a: 1, z: 1 }, { a: 2, b: 0 }],
  ],
  ['decimal scale', [scale, decimal('1'), decimal('-1')], [decimal('-1'), scale]],
  [
    'groups',
    [
      scale,
      Duration.nanos(1n),
      utc,
      1n,
      Option.some(1),
      Option.none(),
      date,
      {},
      [],
      'a',
      1,
      true,
      false,
      null,
    ],
    [
      null,
      false,
      true,
      1,
      'a',
      [],
      {},
      date,
      Option.none(),
      Option.some(1),
      1n,
      utc,
      Duration.nanos(1n),
      scale,
    ],
  ],
]
it('breaks ties between zoned instants by zone', () => {
  expect(Result.getOrThrow(orderedMembers([east.zone, west.zone, east, west]))).toStrictEqual([
    west,
    east,
    west.zone,
    east.zone,
  ])
})
it.each(rows)('orders open set members by %s', (_, members, expected) => {
  const env = { values: new Set(members) }
  expect(Result.getOrThrow(Expr.evalResult(values, env))).toStrictEqual(expected)
  const answer = Result.getOrThrow(evaluate(valueNode, model, env))
  expect(answer).toStrictEqual(expected)
  if (members.includes(scale) && Array.isArray(answer)) expect(answer).toContain(scale)
})
it('opens schema-free Options before comparing and counting members', () => {
  const held = new Set([Option.some(2), Option.none(), Option.some(1), Option.some(2)])
  expect(Result.getOrThrow(converted(held))).toStrictEqual([null, 1, 2])
  expect(Result.getOrThrow(listAt(Option.none(), held, []))).toStrictEqual([null, 1, 2])
})
it('counts positions after opening the Option around a set', () => {
  const schema = Schema.Struct({ xs: Schema.Option(Sets.of(Schema.Int)) })
  const { xs } = Path.forSchema(schema)
  const env = { xs: Option.some(new Set([2, 1])) }
  const items = Path.nodeOf(xs)
  const count = Node.Call({ op: coreOps['arr.count'], args: [items] })
  const first = Node.Call({ op: coreOps['arr.at'], args: [items, Node.Lit({ value: 0 })] })
  for (const [node, expected] of [
    [count, 2],
    [first, 1],
  ] as const) {
    expect(evaluate(node, schema, env)).toEqual(Result.succeed(expected))
    expect(Expr.evalResult(Expr.fromNode<typeof schema.Type, unknown>(node), env)).toEqual(
      Result.succeed(expected),
    )
  }
})

it('orders a declared set after reading its members', () => {
  const schema = Schema.Struct({
    xs: Sets.of(Schema.Struct({ index: Schema.Int, n: Schema.optionalKey(Schema.Int) })),
  })
  const { xs } = Path.forSchema(schema)
  const env = { xs: new Set([{ index: 2 }, { index: 1 }, { index: 2 }]) }
  const expected = [
    { index: 1, n: null },
    { index: 2, n: null },
  ]
  expect(Result.getOrThrow(Expr.evalResult(xs, env))).toStrictEqual(expected)
  expect(Result.getOrThrow(evaluate(Path.nodeOf(xs), schema, env))).toStrictEqual(expected)
})
