/**
 * W12 item 67 phase 3, a conditional's Schema (#859, #795): a value one of
 * two branches gives has the join of the branches' Schemas, compared by their
 * hold plans, never by object identity. Two equal Schemas allocated twice
 * store alike; a reader takes no fact one branch alone vouches for.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Path, Rec, Sets } from '@doeixd/metakit'
import { Facts } from '@doeixd/metakit/build'
import { elementAstOfList } from '../src/listElement.js'
import { referenceOutcome, value } from './support/holdLaw.js'

describe('W12 item 67: the join of a conditional', () => {
  it('#859: Arr.with over a conditional gives the list it is given, whichever Schemas its branches have', () => {
    const list = () => Schema.Array(Sets.of(Schema.Int))
    const p = Path.from(Schema.Struct({ a: list(), b: list(), flag: Schema.Boolean }))
    const once = list()
    const shared = Path.from(Schema.Struct({ a: once, b: once, flag: Schema.Boolean }))
    for (const flag of [true, false]) {
      const env = { a: [new Set([1])], b: [new Set([2])], flag }
      const sharedAnswer = referenceOutcome(
        Arr.with(Expr.when(shared.flag, { then: shared.a, else: shared.b }), 0, [3, 3]),
        env,
      )
      // What is written stands for a set, whose members are read once each.
      expect(sharedAnswer).toEqual(value([[3]]))
      expect(
        referenceOutcome(Arr.with(Expr.when(p.flag, { then: p.a, else: p.b }), 0, [3, 3]), env),
      ).toEqual(sharedAnswer)
      expect(
        referenceOutcome(Arr.with(Expr.when(p.flag, { then: p.a, else: null }), 0, [3, 3]), env),
      ).toEqual(flag ? sharedAnswer : value(null))
    }
  })

  it('#859: Arr.with over two Schemas that read differently takes what is one value of both', () => {
    const p = Path.from(
      Schema.Struct({
        a: Schema.Array(Sets.of(Schema.Int)),
        b: Schema.Array(Schema.Array(Schema.Int)),
        flag: Schema.Boolean,
      }),
    )
    const env = { a: [new Set([1])], b: [[2]], flag: false }
    // A row of the then branch's list is a set and one of the else branch's an array: [3] is one
    // value of both, and [3, 3] is a set of one or an array of two.
    const either = Expr.when(p.flag, { then: p.a, else: p.b })
    expect(referenceOutcome(Arr.with(either, 0, [3]), env)).toEqual(value([[3]]))
    expect(() => Arr.with(either, 0, [3, 3])).toThrow('a list as [3], and a list as [3,3]')
  })

  it('a list that is one of two has an element that is one of either', () => {
    const element = elementAstOfList(
      Schema.Union([Schema.Array(Schema.Int), Schema.Array(Schema.Boolean)]).ast,
    )
    const either = Schema.is(Schema.make(Option.getOrThrow(element)))
    expect([1, true, 'text'].map(value => either(value))).toEqual([true, true, false])
  })

  it('#859: a fold over a conditional reads its element as the join of both branches', () => {
    const p = Path.from(
      Schema.Struct({
        ints: Schema.Array(Schema.Int),
        twin: Schema.Array(Schema.Int),
        numbers: Schema.Array(Schema.Number),
        flag: Schema.Boolean,
      }),
    )
    const sumOf = (then: typeof p.ints, otherwise: typeof p.ints) =>
      Path.nodeOf(Arr.sum(Expr.when(p.flag, { then, else: otherwise }), x => x))
    expect(Facts.isIntegerTerm(sumOf(p.ints, p.twin))).toBe(true)
    // An element of the Number branch may be 0.5: the Int branch does not vouch for it.
    expect(Facts.isIntegerTerm(sumOf(p.ints, p.numbers))).toBe(false)
    expect(Facts.isIntegerTerm(sumOf(p.numbers, p.ints))).toBe(false)
    // A branch with no Schema vouches for nothing either; a null branch holds no element.
    const sumWith = (otherwise: ReadonlyArray<number> | null) =>
      Path.nodeOf(Arr.sum(Expr.when(p.flag, { then: p.ints, else: otherwise }), x => x))
    expect(Facts.isIntegerTerm(sumWith([0.5]))).toBe(false)
    expect(Facts.isIntegerTerm(sumWith(null))).toBe(true)
  })

  it('#859: a record over a conditional of two equal, separately allocated Schemas is known, its fields joined', () => {
    const row = () => Schema.Struct({ tags: Sets.of(Schema.Int), n: Schema.Int })
    const p = Path.from(Schema.Struct({ a: row(), b: row(), flag: Schema.Boolean }))
    const either = Expr.when(p.flag, { then: p.a, else: p.b })
    expect(Option.isSome(Rec.schemaOf(either))).toBe(true)
    // A key either branch may leave out stays one the joined record may leave out.
    const note = () =>
      Schema.Struct({ n: Schema.Int, note: Schema.optionalKey(Schema.Array(Schema.Int)) })
    const q = Path.from(Schema.Struct({ a: note(), b: note(), flag: Schema.Boolean }))
    const joined = Rec.schemaOf(Expr.when(q.flag, { then: q.a, else: q.b }))
    expect(Option.map(joined, schema => Schema.is(schema)({ n: 1 }))).toEqual(Option.some(true))
    const env = { a: { tags: new Set([1]), n: 1 }, b: { tags: new Set([2]), n: 2 }, flag: false }
    expect(referenceOutcome(Rec.with(either, { tags: [3, 3] }), env)).toEqual(
      value({ tags: [3], n: 2 }),
    )
  })
})
