/**
 * W5 step 6 (#597, 2026-11-27): a pricing language and a TEA language over one
 * derived operation. Each binds the primitive the operation calls in its own
 * table; the operation's definition hash is one value both reference.
 */
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Fn from '@doeixd/metakit/fn'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import { Pricing, js as pricingJs, shipping } from '../src/pricing/index.js'
import { Cents, Percent, discounted, percentOf } from '../src/shared/index.js'
import { ApplyCoupon, Tea, js as teaJs } from '../src/tea/index.js'

const Row = Schema.Struct({ price: Cents, percent: Percent })
const $ = Path.from(Row)
const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

const prices = [0, 1, 99, 100, 101, 4999, 5000, 123_457, 9_999_999, 10_000_000]
const percents = [0, 1, 7, 25, 33, 50, 99, 100]
const grid = prices.flatMap(price => percents.map(percent => ({ price, percent })))

const keys = (language: Language.Language) =>
  language.operations.map(op => `${op.descriptor.id}@${op.descriptor.version}`).sort()

describe('one derived operation, two interpreters', () => {
  it('evaluates the same in both, and as the reference says, over a grid', () => {
    const call = discounted($.price, $.percent)
    for (const env of grid) {
      const reference = env.price - Math.floor((env.price * env.percent) / 100)
      expect(Expr.evaluate(call, env, { foreign: pricingJs })).toBe(reference)
      expect(Expr.evaluate(call, env, { foreign: teaJs })).toBe(reference)
    }
  })

  it('takes its meaning from the table: a table that rounds disagrees at 99 cents and 50 percent', () => {
    const rounding = Operation.implementations(
      'rounding',
      discounted.implementation,
      Operation.implement(percentOf, (amount, percent) => Math.round((amount * percent) / 100)),
    )
    const env = { price: 99, percent: 50 }
    const call = discounted($.price, $.percent)
    expect(Expr.evaluate(call, env, { foreign: pricingJs })).toBe(50)
    expect(Expr.evaluate(call, env, { foreign: rounding })).toBe(49)
  })

  it('keeps each language its own: pricing has shipping, the UI language a label, neither the other', () => {
    expect(keys(Pricing)).toEqual([
      'pricing.shipping@1',
      'shared.discounted@1',
      'shared.percentOf@1',
    ])
    expect(keys(Tea)).toEqual(['shared.discounted@1', 'shared.percentOf@1', 'tea.label@1'])
    const env = { price: 4999, percent: 0 }
    expect(Expr.evaluate(shipping($.price), env, { foreign: pricingJs })).toBe(499)
  })

  it('runs the UI language as a transition that calls the shared operation', () => {
    const result = Transition.run(
      ApplyCoupon,
      { price: 12_345, percent: 0, shown: '' },
      { percent: 25 },
      undefined,
      { foreign: teaJs },
    )
    expect(result).toMatchObject({ success: { percent: 25, shown: '$92.59' } })
  })

  it('refuses a table that leaves out the primitive, in the type and by name at run time', () => {
    expect(() =>
      // @ts-expect-error the table lacks `shared.percentOf@1` and `tea.label@1`
      Language.complete(Tea, Operation.implementations('partial', discounted.implementation)),
    ).toThrow('shared.percentOf@1')
  })
})

describe('the definition hash is one value both languages reference', () => {
  it('is the same operation in both languages, with one operation fingerprint', async () => {
    expect(Pricing.families.shared.discounted).toBe(Tea.families.shared.discounted)
    expect(Pricing.families.shared.discounted).toBe(discounted)
    const [fromPricing, fromTea] = await Promise.all([
      run(Artifact.operationFingerprint(Pricing.families.shared.discounted)),
      run(Artifact.operationFingerprint(Tea.families.shared.discounted)),
    ])
    expect(fromPricing).toBe(fromTea)
    expect(fromPricing).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('changes when the body changes, so a call in either language changes with it', async () => {
    const edited = Operation.derived({
      id: 'shared.discounted',
      definition: Fn.make({ price: Cents, percent: Percent }, ({ price, percent }) =>
        Num.sub(price, Num.add(percentOf(price, percent), 1)),
      ).returns(Cents),
      args: p => [p.price, p.percent],
    })
    expect(await run(Artifact.operationFingerprint(edited))).not.toBe(
      await run(Artifact.operationFingerprint(discounted)),
    )
    expect(await run(Artifact.fingerprint(edited($.price, $.percent)))).not.toBe(
      await run(Artifact.fingerprint(discounted($.price, $.percent))),
    )
  })

  it('describes the shared operations alike in both languages', () => {
    const named = (language: Language.Language) =>
      Language.describe(language).filter(entry => entry.id.startsWith('shared.'))
    expect(named(Pricing)).toEqual(named(Tea))
    expect(named(Pricing)).toHaveLength(2)
  })
})
