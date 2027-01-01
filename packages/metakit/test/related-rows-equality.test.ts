/**
 * Related rows (`Relation.withRows`) are no part of a row's value: equality
 * does not see them, and no reader may lose them either. A set's one list
 * keeps a single member of two that are equal, so a set whose equal members
 * hold different related rows is refused, by evaluation's kernel and by the
 * page's mirror alike.
 */
import { HashSet, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Path, Sets } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Relation from '@doeixd/metakit/relation'
import { same as mirrorSame, read as mirrorRead } from '../src/loweredBase.js'
import { equalityRefusal, subject } from '../src/loweredScreen.js'
import { matchArm } from '../src/ops/matchArm.js'
import { heldFormOf, readHeldValue } from '../src/heldForms.js'
import { toLogicalValue } from '../src/logicalDomain.js'
import { sets } from '../src/loweredSets.js'
import { MEMBERS_APART } from '../src/nodeOrder.js'
import {
  readValue,
  refusedForEquality,
  refusedLiteral,
  same,
  textIdentity,
} from '../src/nodeText.js'
import { sameStored } from '../src/storedSame.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'

const Order = Schema.Struct({ id: Schema.Finite })
const Line = Schema.Struct({ order: Schema.Finite, n: Schema.Finite })
type Order = typeof Order.Type
type Line = typeof Line.Type
const Lines = Relation.define({
  name: 'lines',
  from: Line,
  to: Order,
  key: o => o.id,
  by: l => l.order,
})

/** Another relation over the same rows. */
const Notes = Relation.define({
  name: 'notes',
  from: Line,
  to: Order,
  key: o => o.id,
  by: l => l.order,
})

const lines = (...ns: ReadonlyArray<number>): ReadonlyArray<Line> => ns.map(n => ({ order: 1, n }))
const order = (id: number, ...ns: ReadonlyArray<number>): Order =>
  Relation.withRows({ id }, Lines, lines(...ns))
const bare: Order = { id: 1 }

/** The rows `row` holds of `Lines`, read without a fold. */
const heldBy = (row: unknown): unknown =>
  typeof row === 'object' && row !== null ? Reflect.get(row, Lines.slot) : undefined
const held = (...ns: ReadonlyArray<number>) => ({ rows: lines(...ns), whole: true })

/** What each kernel says of a set: the detail of a screen's refusal and of a read's. */
const kernels = [
  {
    name: 'evaluation',
    screened: (value: unknown) => refusedForEquality('eq.is', value),
    read: (value: unknown) => readValue(value),
    same,
  },
  {
    name: 'a page',
    screened: (value: unknown) => equalityRefusal('eq.is', value, sets),
    read: (value: unknown) => {
      try {
        return mirrorRead(value, sets)
      } catch (refused) {
        return refused
      }
    },
    same: (a: unknown, b: unknown) => mirrorSame(a, b, sets),
  },
] as const

/** Its row holds a pattern, which the canonical order cannot say is the same as another. */
const withPattern = (): Order =>
  Relation.withRows(bare, Lines, [Object.assign({ order: 1, n: 1 }, { by: /x/ })])

/** A symbol of the application's own, and a row that holds `mark` under it. A read by a Schema refuses the symbol before this. */
const Mark = Symbol('mark')
const marked = (mark: number): Order => Object.assign({ id: 1 }, { [Mark]: mark })

/** Sets of members that are one value and do not hold the same rows. */
const apart: ReadonlyArray<readonly [string, ReadonlyArray<unknown>]> = [
  ['two with other rows', [order(1, 10), order(1, 20)]],
  ['one with rows, one without', [order(1, 10), bare]],
  ['one without rows, one with', [bare, order(1, 10)]],
  ['the third alone apart', [order(1, 10), order(1, 10), order(1, 20)]],
  ['the same rows in another order', [order(1, 10, 20), order(1, 20, 10)]],
  ['whole and in part', [order(1), Relation.withRows(bare, Lines, [], { whole: false })]],
  ['a zero of the other sign', [order(0, 1), order(-0, 2)]],
  ['of two relations', [order(1, 10), Relation.withRows(bare, Notes, lines(10))]],
  ['inside a list', [[order(1, 10)], [order(1, 20)]]],
  [
    'inside a plain some',
    [
      { _tag: 'Some', value: order(1, 10) },
      { _tag: 'Some', value: order(1, 20) },
    ],
  ],
  ['inside a record', [{ of: order(1, 10) }, { of: order(1, 20) }]],
  ['inside a set', [new Set([order(1, 10), order(1, 20)])]],
  ['a value with no order in the rows', [withPattern(), withPattern()]],
]

describe.each(kernels)('related rows in $name', ({ screened, read, same: equal }) => {
  it('are no part of the value: rows that differ only in them are equal', () => {
    expect(equal(order(1, 10), order(1, 20))).toBe(true)
    expect(equal(order(1, 10), bare)).toBe(true)
    expect(equal(order(1, 10), order(2, 10))).toBe(false)
    expect(screened(order(1, NaN))).toBeUndefined()
  })

  it.each(apart)('refuse a set read with no Schema that would lose some: %s', (_, members) => {
    expect(toLogicalValue(new Set(members), 'path')).toMatchObject({ detail: MEMBERS_APART })
  })

  it('refuse a HashSet read with no Schema that would lose some', () => {
    const set = HashSet.make(order(1, 10), order(1, 20))
    expect(toLogicalValue(set, 'path')).toMatchObject({ detail: MEMBERS_APART })
  })

  const marks = [
    'two with other data under a symbol of the application',
    [marked(1), marked(2)],
  ] as const
  const distinctUndefinedSymbols = [
    'distinct symbol keys that both hold undefined',
    [
      Object.assign({ id: 1 }, { [Symbol('a')]: undefined }),
      Object.assign({ id: 1 }, { [Symbol('b')]: undefined }),
    ],
  ] as const
  it.each([...apart, marks, distinctUndefinedSymbols])(
    'refuse a set that would lose some: %s',
    (_, members) => {
      for (const given of [members, [...members].reverse()]) {
        expect(screened(new Set(given))).toMatchObject({
          reason: 'unsupported',
          at: 'eq.is',
          detail: MEMBERS_APART,
        })
        expect(read(new Set(given))).toMatchObject({
          reason: 'unsupported',
          at: 'path',
          detail: MEMBERS_APART,
        })
      }
    },
  )

  it('leave a set whose equal members hold the same rows, and one whose members differ', () => {
    const twice = new Set([order(1, 10), order(1, 10)])
    expect(screened(new Set([order(1, NaN), order(1, NaN)]))).toBeUndefined()
    expect(screened(twice)).toBeUndefined()
    const [only, ...rest] = [read(twice)].flat()
    expect(rest).toEqual([])
    expect(heldBy(only)).toEqual(held(10))

    const two = new Set([order(2, 20), order(1, 10)])
    expect(screened(two)).toBeUndefined()
    expect([read(two)].flat().map(heldBy)).toEqual([held(10), held(20)])
  })

  it('stay on a member that is copied to be read', () => {
    // `-0` is read as `0`, so the row is made anew.
    const [copied] = [read(new Set([order(-0, 10)]))].flat()
    expect(copied).toEqual(expect.objectContaining({ id: 0 }))
    expect(heldBy(copied)).toEqual(held(10))
  })

  it('may point back at the row that holds them', () => {
    const around = (): Order => {
      const rows: Array<Line> = []
      const row = Relation.withRows(bare, Lines, rows)
      rows.push(Object.assign({ order: 1, n: 1 }, { parent: row }))
      return row
    }
    expect(screened(new Set([around(), order(2, 1)]))).toBeUndefined()
    expect(screened(new Set([around(), around()]))).toBeUndefined()
  })
})

it('the screen of a literal makes no list, and so refuses each such set', () => {
  const alike = new Set([order(1, 10), order(2, 20)])
  expect(refusedForEquality('eq.is', alike)).toBeUndefined()
  expect(refusedLiteral('eq.is', alike)).toMatchObject({ detail: MEMBERS_APART })
  expect(refusedLiteral('eq.is', new Set([1, 2]))).toBeUndefined()
  expect(refusedLiteral('eq.is', ['a\u0000'])).toMatchObject({ reason: 'unportable' })
})

describe('a Match reads a tag: only text is one', () => {
  const Env = Schema.Struct({ of: Schema.String })
  // A value its Schema does not admit, as an unchecked state holds one.
  const env = (of: unknown) => Object.assign({ of: '' }, { of })
  const chosen = Expr.matchOrElse(Path.forSchema(Env).of, { '\uFFFD': 'the case' }, 'the fallback')
  const page = Compile.expr(chosen)
  const lossy = new Set([order(1, 10), order(1, 20)])

  it('chooses an arm from raw text without canonicalizing a non-text subject', () => {
    // A path already normalizes the text and refuses the lossy set before selection.
    const choice = Path.nodeOf(chosen)
    if (!Node.$is('Match')(choice)) throw new Error('expected a Match')
    const other = { set: lossy }
    expect(matchArm(choice, '\uD800')).toEqual({ arm: choice.cases[0]![1] })
    expect(subject('\uD800')).toBe('\uFFFD')
    expect(matchArm(choice, other)).toEqual({ arm: Option.getOrThrow(choice.otherwise) })
    expect(subject(other)).toBe(other)
  })

  it.each([
    ['a lone surrogate, which is the text of the case', '\uD800', 'the case'],
    ['other text', 'a', 'the fallback'],
    ['a list of the text of the case', ['\uD800'], 'the fallback'],
  ])('%s', (_, of, answer) => {
    expect(Expr.evalResult(chosen, env(of))).toEqual(Result.succeed(answer))
    expect(page(env(of))).toEqual({ ok: true, value: answer })
  })

  it.each([
    ['a record holding a set with members apart', { set: lossy }],
    ['a list holding one', [lossy]],
  ])('%s is refused where it is read, by both', (_, of) => {
    expect(Result.merge(Expr.evalResult(chosen, env(of)))).toMatchObject({ detail: MEMBERS_APART })
    expect(page(env(of))).toMatchObject({ ok: false, refusal: { detail: MEMBERS_APART } })
  })

  it('of a literal, which no read has made well formed', () => {
    const lone: string = '\uD800'
    const literal = Expr.matchOrElse(Expr.lit(lone), { '\uFFFD': 'the case' }, 'the fallback')
    expect(Expr.evalResult(literal, {})).toEqual(Result.succeed('the case'))
    expect(Compile.expr(literal)({})).toEqual({ ok: true, value: 'the case' })
  })

  it('and the set itself is refused where it is read, by both', () => {
    const refusal = { reason: 'unsupported', at: 'path', detail: MEMBERS_APART }
    expect(Expr.evalResult(chosen, env(lossy))).toMatchObject({ failure: refusal })
    expect(page(env(lossy))).toMatchObject({ ok: false, refusal })
  })
})

it('a read of a declared set of rows refuses it, held as a Set or as a HashSet', () => {
  const Env = Schema.Struct({ set: Sets.of(Order) })
  const read = Expr.in({ of: Env }, ({ of }) => Arr.isEmpty(of.set))
  const lost = Expr.evalResult(read, { of: { set: new Set([order(1, 10), order(1, 20)]) } })
  expect(lost).toMatchObject({ failure: { reason: 'unsupported', detail: MEMBERS_APART } })
  const kept = Expr.evalResult(read, { of: { set: new Set([order(1, 10), order(1, 10)]) } })
  expect(kept).toMatchObject({ success: false })
  const form = Option.getOrThrow(heldFormOf(Schema.HashSet(Order).ast))
  expect(readHeldValue(form, HashSet.make([order(1, 10)], [order(1, 20)]))).toMatchObject({
    failure: { at: 'held.set', detail: MEMBERS_APART },
  })
})

it('related rows distinguish stored values while the referee compares logical answers', () => {
  for (const [a, b] of [
    [order(1, 10), order(1, 20)],
    [order(1, 10), bare],
    [bare, order(1, 10)],
    [[{ of: order(1, 10) }], [{ of: bare }]],
  ]) {
    expect(sameAnswer(a, b)).toBe(true)
    expect(sameStored(a, b)).toBe(false)
  }
  expect(sameStored(order(1, 10), order(1, 10))).toBe(true)
})
