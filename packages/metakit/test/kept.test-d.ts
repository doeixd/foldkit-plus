import { Option, Schema } from 'effect'
import { expectTypeOf, test } from 'vitest'
import { Arr, Eq, Node, Num, Ord, Path } from '@doeixd/metakit'
import * as Relation from '@doeixd/metakit/relation'
import * as Kept from '@doeixd/metakit/kept'

const Line = Schema.Struct({
  id: Schema.String,
  category: Schema.String,
  price: Schema.Int,
  qty: Schema.Int,
  inStock: Schema.Boolean,
})
type Line = typeof Line.Type

const Order = Schema.Struct({
  id: Schema.String,
  customer: Schema.String,
})
type Order = typeof Order.Type

const OrderLine = Schema.Struct({
  id: Schema.String,
  orderId: Schema.String,
  amount: Schema.Int,
})
type OrderLine = typeof OrderLine.Type

test('Kept constructors infer input and output types without annotation', () => {
  const f = Kept.filter(Line, $ => $.inStock)
  expectTypeOf(f).toEqualTypeOf<Kept.FilterOp<Line>>()

  const s = Kept.sort(Line, [{ by: $ => $.price, direction: 'desc' }], { limit: 3 })
  expectTypeOf(s).toEqualTypeOf<Kept.SortOp<Line>>()

  const gCount = Kept.group(Line, $ => $.category, Kept.count())
  expectTypeOf(gCount).toEqualTypeOf<Kept.GroupOp<Line, string, Kept.GroupEntry<string, number>>>()

  const gRaw = Kept.group(Line, $ => $.category)
  expectTypeOf(gRaw).toEqualTypeOf<Kept.GroupOp<Line, string, Kept.GroupBucket<string, Line>>>()

  const sumSpec = Kept.sum(Line, $ => Num.mul($.price, $.qty))
  expectTypeOf(sumSpec).toEqualTypeOf<Kept.KeptSumSpec<Line>>()

  const minSpec = Kept.min(Line, $ => $.price)
  expectTypeOf(minSpec).toEqualTypeOf<Kept.KeptMinSpec<Line>>()

  // The source list types the rows: a keyed list and a plain array alike.
  const Lines = Arr.keyed(Line, each => each.id)
  const chained = Kept.pipeFold(Kept.pipe(Lines, f, s), sumSpec)
  expectTypeOf(chained).toEqualTypeOf<Kept.FoldPipeline<Line, number>>()

  const chainedMin = Kept.pipeFold(Kept.pipe(Schema.Array(Line), f), minSpec)
  expectTypeOf(chainedMin).toEqualTypeOf<Kept.FoldPipeline<Line, Option.Option<number>>>()

  // @ts-expect-error the source's rows are Orders, the operator's Lines
  Kept.pipe(Schema.Array(Order), f)

  const LinesRel = Relation.define({
    name: 'OrderLine.orderId',
    parent: Order,
    child: OrderLine,
    foreignKey: c => c.orderId,
    parentKey: p => p.id,
  })
  const joined = Kept.join<Order, OrderLine, Kept.KeptSumSpec<OrderLine>>(
    LinesRel,
    Kept.sum(OrderLine, $ => $.amount),
  )
  expectTypeOf(joined).toEqualTypeOf<
    Kept.JoinOp<Order, OrderLine, Kept.JoinedFoldEntry<Order, number>>
  >()

  const State = Schema.Struct({ lines: Schema.Array(Line) })
  const $s = Path.forSchema(State)
  const inStockLines = Arr.keep($s.lines, l => l.inStock)
  const totalExpr = Arr.sum(inStockLines, l => Num.mul(l.price, l.qty))
  const extracted = Kept.fromExpr(totalExpr)
  expectTypeOf(extracted.pipeline).toEqualTypeOf<Kept.KeptPipeline<unknown, number>>()
})

test('a pipeline outcome is typed as the value it holds: rows in an array, a fold as its result', () => {
  const Lines = Arr.keyed(Line, each => each.id)
  const collection = Kept.pipe(
    Lines,
    Kept.filter(Line, $ => $.inStock),
  )
  expectTypeOf(collection).toEqualTypeOf<Kept.CollectionPipeline<Line, ReadonlyArray<Line>>>()

  const entries: ReadonlyArray<readonly [unknown, Line]> = []
  expectTypeOf(Kept.evaluatePipeline(collection, entries)).toEqualTypeOf<
    Kept.KeptOutcome<ReadonlyArray<Line>>
  >()
  expectTypeOf(Kept.pipelineOutcome(Kept.initPipeline(collection, entries))).toEqualTypeOf<
    Kept.KeptOutcome<ReadonlyArray<Line>>
  >()

  const total = Kept.pipeFold(
    collection,
    Kept.sum(Line, $ => $.price),
  )
  expectTypeOf(Kept.evaluatePipeline(total, entries)).toEqualTypeOf<Kept.KeptOutcome<number>>()
})

test('Kept constructors reject ill-typed field expressions', () => {
  // @ts-expect-error filter predicate must be boolean | null, not number
  Kept.filter(Line, $ => $.price)

  // @ts-expect-error sum contribution must be number | null, not string
  Kept.sum(Line, $ => $.category)

  // @ts-expect-error nonexistent field on Line
  Kept.filter(Line, $ => Eq.is($.missing, 'x'))

  // @ts-expect-error sort clause cannot compare non-existent field
  Kept.sort(Line, [{ by: $ => (Ord.gt($.price, 0) ? $.nonexistent : $.price) }])
})

test('a kept row term requires its builder root or the binding of its fold', () => {
  const direct = Kept.filter(Line, row => row.inStock).predicate
  if (direct.binder !== undefined) throw new Error('expected a declared row')
  const declared: Kept.RowTerm<Line, boolean | null> = direct
  // @ts-expect-error Copying a declaration loses its provenance.
  const copied: Kept.RowTerm<Line, boolean | null> = { ...direct }
  expectTypeOf(declared.node).toEqualTypeOf<Node.Node>()
  // @ts-expect-error A binder alone has no implementation table.
  const missing: Kept.RowTerm<Line, boolean> = { node: direct.node, binder: Node.binder() }
  // @ts-expect-error A row cannot have a root and a fold binder.
  const both: Kept.RowTerm<Line, boolean | null> = { ...direct, binder: Node.binder() }
  // @ts-expect-error A detached node alone gives no environment for a row.
  const detached: Kept.RowTerm<Line, boolean> = { node: direct.node }
  void [copied, missing, both, detached]
  type Narrow = Line & { readonly more: true }
  expectTypeOf<Kept.RowTerm<Line, true>>().toExtend<Kept.RowTerm<Narrow, boolean>>()
  expectTypeOf<Kept.RowTerm<Narrow, boolean>>().not.toExtend<Kept.RowTerm<Line, boolean>>()
  expectTypeOf<Kept.RowTerm<Line, boolean>>().not.toExtend<Kept.RowTerm<Line, true>>()
})
