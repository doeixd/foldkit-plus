/**
 * What `Kept.distinct`, `Kept.group`, `Kept.join` and `countDistinct` take for
 * one key is what `Eq.is` calls equal, in every reader, for each pair of the
 * values below.
 */
import { BigDecimal, DateTime, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Compile from '../src/compile.js'
import * as Keyed from '../src/keyed.js'
import * as Kept from '../src/kept.js'
import * as Relation from '../src/relation.js'
import { Arr, Eq, Expr, Path } from '../src/index.js'

const Line = Schema.Struct({ id: Schema.Int, v: Schema.Int })
const Lines = Arr.keyed(Line, line => line.id)
const Scalar = Schema.NullOr(Schema.Union([Schema.Number, Schema.String, Schema.Boolean]))

const scalars: ReadonlyArray<typeof Scalar.Type> = [
  0,
  -0,
  1,
  1.5,
  Number.MAX_SAFE_INTEGER,
  Number.MAX_SAFE_INTEGER + 1,
  Infinity,
  -Infinity,
  NaN,
  '',
  '0',
  '1',
  'true',
  'null',
  '\ud800',
  '\udfff',
  '\ufffd',
  'a\u0000b',
  true,
  false,
  null,
]

const values: ReadonlyArray<unknown> = [
  ...scalars,
  undefined,
  Option.none(),
  Option.some(1),
  new Date(0),
  BigDecimal.fromStringUnsafe('1.0'),
  DateTime.makeUnsafe(0),
  { a: 1, b: 2 },
  { b: 2, a: 1 },
  { a: -0, b: '\ud800' },
  { b: '\ufffd', a: 0 },
  {},
  { a: null },
  { a: undefined },
  { '\ud800': 1 },
  { '\ufffd': 1 },
  JSON.parse('{"__proto__":1}'),
  [],
  Keyed.empty(Lines),
  Keyed.make(Lines, [{ id: 1, v: 1 }]),
  [0, '\ud800'],
  [-0, '\ufffd'],
  [null],
  [undefined],
  [[1]],
  { a: { b: 1 } },
  { a: [1] },
]

const Pair = Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown })
const pair = Path.forSchema(Pair)
const equal = Eq.is(pair.a, pair.b)
const compiled = Compile.expr(equal)

const Row = Schema.Struct({ id: Schema.Int, k: Schema.Unknown })
const Rows = Arr.keyed(Row, row => row.id)
const distinct = Kept.distinct(Row, row => row.k)
const Grouped = Schema.Struct({ id: Schema.Int, k: Scalar })
const group = Kept.group(Grouped, row => row.k)
const join = Kept.join(
  Relation.define({
    name: 'children',
    from: Schema.Struct({ id: Schema.Int, fk: Schema.Unknown }),
    to: Row,
    by: child => child.fk,
    key: parent => parent.k,
  }),
)
const count = Kept.countDistinct(Schema.Struct({ k: Scalar }), row => row.k)
const Counted = Schema.Struct({ rows: Schema.Array(Schema.Struct({ k: Scalar })) })
const counted = Arr.countDistinct(Path.forSchema(Counted).rows, row => row.k)

const isNone = (value: unknown) =>
  value === null || value === undefined || (Option.isOption(value) && Option.isNone(value))

/** Each pair of `all`, a value with itself too, and how `Eq.is` answers it. */
const pairs = <A>(all: ReadonlyArray<A>) =>
  all.flatMap((a, i) => all.slice(i).map(b => ({ a, b, same: Expr.evalResult(equal, { a, b }) })))

describe('a key is one where Eq.is calls the values equal', () => {
  it('has one answer of Eq.is', () => {
    for (const { a, b, same } of pairs(values)) {
      const run = compiled({ a, b })
      const left = Expr.evalResult(Expr.residualize(equal, { a }), { a, b })
      const answer = Result.match(same, { onFailure: r => r.reason, onSuccess: v => v })
      expect([a, b, run.ok ? run.value : run.refusal.reason]).toStrictEqual([a, b, answer])
      expect([
        a,
        b,
        Result.match(left, { onFailure: r => r.reason, onSuccess: v => v }),
      ]).toStrictEqual([a, b, answer])
    }
  })

  it('in a distinct, afresh and step by step', () => {
    let taken = 0
    for (const { a, b, same } of pairs(values)) {
      const one = { id: 1, k: a }
      const two = { id: 2, k: b }
      const afresh = Kept.evaluateOperator(Rows, distinct, [
        [1, one],
        [2, two],
      ])
      const { state } = Kept.stepOperator(Kept.initOperator(Rows, distinct, [[1, one]]), [
        Kept.addedDelta(2, two, 1),
      ])
      const kept = Kept.operatorOutcome(state)
      expect([a, b, kept._tag]).toStrictEqual([a, b, afresh._tag])
      if (afresh._tag !== 'Value' || kept._tag !== 'Value') continue
      expect(kept.value).toStrictEqual(afresh.value.map(([, value]) => value))
      taken++
      expect([a, b, afresh.value.length]).toStrictEqual([a, b, Result.getOrThrow(same) ? 1 : 2])
    }
    expect(taken).toBeGreaterThan(400)
  })

  it('in a group', () => {
    let taken = 0
    for (const { a, b, same } of pairs(scalars)) {
      const groups = Kept.evaluateOperator(
        Arr.keyed(Grouped, row => row.id),
        group,
        [
          [1, { id: 1, k: a }],
          [2, { id: 2, k: b }],
        ],
      )
      if (groups._tag !== 'Value') continue
      taken++
      expect([a, b, groups.value.length]).toStrictEqual([a, b, Result.getOrThrow(same) ? 1 : 2])
    }
    expect(taken).toBeGreaterThan(100)
  })

  it('in a join, where nothing matches a missing value', () => {
    let taken = 0
    for (const { a, b, same } of pairs(values)) {
      const joined = Kept.evaluateJoin(join, [[1, { id: 1, k: a }]], [[1, { id: 1, fk: b }]])
      if (joined._tag !== 'Value') continue
      taken++
      const match = !isNone(a) && !isNone(b) && Result.getOrThrow(same)
      expect([a, b, joined.value[0]?.[1]]).toMatchObject([a, b, { children: match ? [{}] : [] }])
    }
    expect(taken).toBeGreaterThan(100)
  })

  it('in a countDistinct, which passes over a missing value', () => {
    let taken = 0
    for (const { a, b, same } of pairs(scalars)) {
      const rows = [{ k: a }, { k: b }]
      const kept = Kept.evaluateFold(count, rows)
      const afresh = Expr.evalResult(counted, { rows })
      expect(kept._tag === 'Value').toBe(Result.isSuccess(afresh))
      if (Result.isFailure(afresh)) continue
      taken++
      const want =
        isNone(a) || isNone(b) ? (isNone(a) && isNone(b) ? 0 : 1) : Result.getOrThrow(same) ? 1 : 2
      expect([a, b, afresh.success, kept]).toMatchObject([a, b, want, { value: want }])
    }
    expect(taken).toBeGreaterThan(100)
  })
})

it('gives a record an opaque term made under the names it is read by', () => {
  const made = Kept.distinct(Grouped, () =>
    Expr.opaque({}, (row: typeof Grouped.Type) => ({ '\ud800': row.k })),
  )
  const answer = Kept.evaluateOperator(
    Arr.keyed(Grouped, row => row.id),
    made,
    [[1, { id: 1, k: 1 }]],
  )
  expect(answer).toStrictEqual({ _tag: 'Value', value: [['r:[["\ufffd",1]]', { '\ufffd': 1 }]] })
})

const Order = Schema.Struct({ id: Schema.Int, lines: Lines })
it('takes an empty keyed list for the empty list it is', () => {
  const Orders = Arr.keyed(Order, order => order.id)
  const entries = [1, 2].map(id => [id, { id, lines: Keyed.empty(Lines) }] as const)
  const read = Kept.distinct(Order, order => order.lines)
  const opaque = Kept.distinct(Order, () =>
    Expr.opaque({}, (order: typeof Order.Type) => order.lines),
  )
  const want = { _tag: 'Value', value: [['t:[]', []]] }
  expect(Kept.evaluateOperator(Orders, read, entries)).toStrictEqual(want)
  expect(Kept.evaluateOperator(Orders, opaque, entries)).toStrictEqual(want)
})
