/** The type of a kept map's row where its term makes a record or chooses between terms: what is stored. */
import { Option, Schema } from 'effect'
import { expect, expectTypeOf, it } from 'vitest'
import { Expr, Opt, Rec } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'

const Child = Schema.Struct({ v: Schema.Option(Schema.Int) })
type Child = typeof Child.Type
const Row = Schema.Struct({
  id: Schema.Int,
  child: Child,
  other: Schema.NullOr(Child),
  kind: Schema.Literals(['a', 'b']),
})
const rows = Schema.Array(Row)
const row: typeof Row.Type = { id: 1, child: { v: Option.some(2) }, other: null, kind: 'b' }
const entries = [['a', row] as const]
const first = <Out>(outcome: Kept.KeptOutcome<ReadonlyArray<Out>>): Out => {
  if (outcome._tag !== 'Value') throw new Error(`expected rows, got ${outcome._tag}`)
  return outcome.value[0]!
}

it('a record made by a Schema gives a row of that Schema', () => {
  const made = first(
    Kept.evaluatePipeline(
      Kept.pipe(
        rows,
        Kept.map(Row, each => Rec.make(Child, { v: each.id })),
      ),
      entries,
    ),
  )
  expectTypeOf(made).toEqualTypeOf<Child>()
  expect(made).toStrictEqual({ v: Option.some(1) })
})

it('a choice between such terms gives a row of one of them', () => {
  const when = Kept.map(Row, each =>
    Expr.when(Expr.lit(true), { then: Rec.make(Child, { v: 7 }), else: each.child }),
  )
  const whenRow = first(Kept.evaluatePipeline(Kept.pipe(rows, when), entries))
  expectTypeOf(whenRow).toEqualTypeOf<Child>()
  expect(whenRow).toStrictEqual({ v: Option.some(7) })

  const match = Kept.map(Row, each =>
    Expr.match(each.kind, { a: Rec.make(Child, { v: null }), b: each.child }),
  )
  const matchRow = first(Kept.evaluatePipeline(Kept.pipe(rows, match), entries))
  expectTypeOf(matchRow).toEqualTypeOf<Child>()
  expect(matchRow).toStrictEqual(row.child)

  const orElse = Kept.map(Row, each =>
    Expr.matchOrElse(each.kind, { a: Rec.make(Child, { v: null }) }, each.child),
  )
  const orElseRow = first(Kept.evaluatePipeline(Kept.pipe(rows, orElse), entries))
  expectTypeOf(orElseRow).toEqualTypeOf<Child>()
  expect(orElseRow).toStrictEqual(row.child)

  const coalesce = Kept.map(Row, each => Opt.getOrElse(each.other, each.child))
  const coalesceRow = first(Kept.evaluatePipeline(Kept.pipe(rows, coalesce), entries))
  expectTypeOf(coalesceRow).toEqualTypeOf<Child>()
  expect(coalesceRow).toStrictEqual(row.child)
})

it('a choice whose arms say nothing of a place is typed as it is read', () => {
  const plain = Kept.map(Row, each => Expr.when(Expr.lit(true), { then: each.id, else: null }))
  const plainRow = first(Kept.evaluatePipeline(Kept.pipe(rows, plain), entries))
  expectTypeOf(plainRow).toEqualTypeOf<number | null>()
  expect(plainRow).toBe(1)
})
