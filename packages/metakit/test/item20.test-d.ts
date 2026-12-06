import { Schema } from 'effect'
import { expectTypeOf, test } from 'vitest'
import { Expr, Ord, Path, type Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'

const Model = Schema.Struct({
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  name: Schema.String,
})
const QtyOnly = Schema.Struct({
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
})
const WrongField = Schema.Struct({
  qty: Schema.String,
})
const Unrelated = Schema.Struct({
  userId: Schema.String,
})
const Input = Schema.Struct({
  amount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
})

type ModelType = typeof Model.Type
type InputType = typeof Input.Type

test('Abstract.facts and Expr.specialize/residualize/judge infer without annotations', () => {
  const model = Path.from(Model)
  const facts = Abstract.facts(Model)
  expectTypeOf(facts).toEqualTypeOf<Expr.FactSource<ModelType>>()

  const label = Expr.when(Ord.gt(model.qty, 0), { then: 'In stock', else: 'Unavailable' })
  const specialized = Expr.specialize(label, {}, { facts })
  expectTypeOf(specialized.expr).toEqualTypeOf<Expr.Expr<ModelType, 'In stock' | 'Unavailable'>>()
  expectTypeOf(specialized.receipt).toEqualTypeOf<Expr.Receipt>()

  const residual = Expr.residualize(label, {}, { facts })
  expectTypeOf(residual).toEqualTypeOf<typeof specialized>()
  expectTypeOf(Expr.residualize(label, {})).toEqualTypeOf<typeof specialized.expr>()

  const verdict = Expr.judge(Ord.gt(model.qty, 0), {}, { facts })
  expectTypeOf(verdict).toEqualTypeOf<Verdict.Verdict<import('@doeixd/metakit').Node.Refusal>>()

  // Contravariance: a FactSource over a subset of fields (QtyOnly) applies to Model.
  const qtyFacts = Abstract.facts(QtyOnly)
  const withSubset = Expr.specialize(label, {}, { facts: qtyFacts })
  expectTypeOf(withSubset.expr).toEqualTypeOf<Expr.Expr<ModelType, 'In stock' | 'Unavailable'>>()

  // Sliced FactSources and priority arrays infer cleanly for Expr.in environments.
  const slicedExpr = Expr.in({ state: Model, input: Input }, ({ state, input }) =>
    Expr.when(Ord.gt(state.qty, input.amount), { then: 1, else: 0 }),
  )
  const inputFacts = Abstract.facts({ input: Input }, { scope: 'step-input' })
  const stateFacts = Abstract.facts(
    { state: Model, input: Input },
    { scopes: { state: 'decoded', input: 'step-input' } },
  )
  const layered = Expr.specialize(slicedExpr, {}, { facts: [inputFacts, stateFacts] })
  expectTypeOf(layered.expr).toEqualTypeOf<
    Expr.Expr<{ readonly state: ModelType; readonly input: InputType }, 1 | 0>
  >()

  // Assume option infers the environment type from the Schema without annotation.
  const withAssume = Abstract.facts(Model, { assume: [Ord.gte(model.qty, 5)] })
  expectTypeOf(withAssume).toEqualTypeOf<Expr.FactSource<ModelType>>()
})

test('rejects incompatible FactSources, wrong assume expressions, and unknown slice keys', () => {
  const model = Path.from(Model)
  const unrelated = Path.from(Unrelated)
  const label = Expr.when(Ord.gt(model.qty, 0), { then: 'In stock', else: 'Unavailable' })

  const unrelatedFacts = Abstract.facts(Unrelated)
  const wrongFieldFacts = Abstract.facts(WrongField)

  // @ts-expect-error unrelated Schema facts do not match Model
  Expr.specialize(label, {}, { facts: unrelatedFacts })

  // @ts-expect-error conflicting field type (qty: string vs qty: number)
  Expr.residualize(label, {}, { facts: wrongFieldFacts })

  // @ts-expect-error conflicting facts in Expr.judge
  Expr.judge(Ord.gt(model.qty, 0), {}, { facts: unrelatedFacts })

  // @ts-expect-error assume expression over wrong Schema
  Abstract.facts(Model, { assume: [Ord.gt(unrelated.userId, 'a')] })

  // @ts-expect-error unknown slice name in scopes
  Abstract.facts({ state: Model }, { scopes: { missing: 'decoded' } })

  // @ts-expect-error a Schema fact source does not bind a separate implementation table
  Abstract.facts(Model, { foreign: {} })
})
