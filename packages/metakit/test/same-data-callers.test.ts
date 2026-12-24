/**
 * Each reader that asks whether two things are the same data (`sameData`),
 * asked where their JSON text says otherwise: `-0` and `0`, `Infinity` and
 * `-Infinity`.
 *
 * `pnpm mutate packages/metakit/test/same-data-callers.mutations.ts`.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Path, Transition } from '@doeixd/metakit'
import { foreignArgsWithin } from '@doeixd/metakit/build'
import * as Operation from '@doeixd/metakit/operation'
import * as Policy from '@doeixd/metakit/policy'
import { astWithin } from '../src/ops/lawsSchema.js'
import { astFitsTarget } from '../src/passes/shapeKind.js'
import { NothingStood } from '../src/placeBefore.js'
import { sameWriteHoldsOpt } from '../src/sameDuties.js'
import { readFieldHold } from '../src/fieldHold.js'
import { agreedHoldPlan, attachFieldHold, HoldPlan, makeWriteHolds } from '../src/writeHolds.js'
import { holdCompatible } from '../src/writeHoldsJoin.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const tagged = (zero: number) =>
  Schema.Union([
    Schema.Struct({ _tag: Schema.Literal(zero), x: Schema.Option(Schema.Int) }),
    Schema.Struct({ _tag: Schema.Literal(1), y: Schema.Int }),
  ])

describe('union selection and descriptor identity', () => {
  const [negative, positive] = [-0, 0].map(zero =>
    Option.getOrThrow(writePlanOf(tagged(zero).ast, [])),
  )

  it('selects either sign of zero without erasing the sign in the plan', () => {
    for (const tag of [-0, 0]) {
      const value = { _tag: tag, x: null }
      for (const compiled of [negative!, positive!]) {
        expect(compiled.writeHolds.hold(value, NothingStood)).toEqual({
          _tag: tag,
          x: Option.none(),
        })
      }
    }
    expect(agreedHoldPlan([Option.some(negative!.plan), Option.some(positive!.plan)])).toEqual(
      Option.none(),
    )
    expect(sameWriteHoldsOpt(negative!.writeHolds, positive!.writeHolds)).toBe(false)
    expect(sameWriteHoldsOpt(negative!.writeHolds, negative!.writeHolds)).toBe(true)
  })

  it('keeps the tag in a variant-specific descriptor', () => {
    const by = (zero: number) =>
      makeWriteHolds(
        HoldPlan.ByVariant({
          at: [],
          tag: '_tag',
          members: [[zero, HoldPlan.Option({ inner: Option.none() })]],
        }),
      )
    expect(sameWriteHoldsOpt(by(-0), by(0))).toBe(false)
  })

  it('keeps the tag in a record field descriptor', () => {
    const { plan } = negative!
    const hold = readFieldHold(attachFieldHold('u', false, false, Option.some(plan)))!
    expect([holdCompatible(hold, tagged(-0).ast), holdCompatible(hold, tagged(0).ast)]).toEqual([
      true,
      false,
    ])
  })

  it('so a field of two variants is stored as the one it is written in declares', () => {
    const step = Transition.make({
      state: Schema.Union([
        Schema.TaggedStruct('A', { u: tagged(-0) }),
        Schema.TaggedStruct('B', { u: tagged(0) }),
      ]),
      input: Schema.Struct({}),
      apply: ({ state }) => [
        // cast: a null is stored as the none it stands for; the type asks for the Option
        Transition.set(state.u, { _tag: 0, x: null as unknown as Option.Option<number> }),
      ],
    })
    const answer = Transition.step(step, { _tag: 'B', u: { _tag: 1, y: 5 } }, {})
    expect(Option.map(Result.getSuccess(answer), ({ state }) => state)).toEqual(
      Option.some({ _tag: 'B', u: { _tag: 0, x: Option.none() } }),
    )
  })
})

describe('two checks of one identity are one only where their bounds are', () => {
  const below = (bound: number) =>
    Schema.Number.check(
      Schema.makeFilter(value => value < bound, {
        representation: { id: 'test/below', payload: { bound } },
      }),
    ).ast

  it('to an operand and to a law', () => {
    for (const within of [
      (a: number, b: number) => astFitsTarget(below(a), below(b), () => false),
      (a: number, b: number) => astWithin(below(a), below(b), () => false, false),
    ])
      expect([within(Infinity, -Infinity), within(Infinity, Infinity), within(1, 1)]).toEqual([
        false,
        true,
        true,
      ])
  })

  it('and only where the Schemas they hold are', () => {
    const keysOf = (...schemas: ReadonlyArray<SchemaAST.AST>) =>
      Schema.Number.check(
        Schema.makeFilter(() => true, {
          representation: { id: 'test/keys', payload: null, schemas },
        }),
      ).ast
    const [long, short] = [
      Schema.String.check(Schema.isMinLength(5)).ast,
      Schema.String.check(Schema.isMaxLength(2)).ast,
    ]
    for (const within of [
      (a: SchemaAST.AST, b: SchemaAST.AST) => astFitsTarget(a, b, () => false),
      (a: SchemaAST.AST, b: SchemaAST.AST) => astWithin(a, b, () => false, false),
    ])
      expect([
        within(keysOf(long), keysOf(short)),
        within(keysOf(long), keysOf(long, short)),
        within(keysOf(long, short), keysOf(long)),
        within(keysOf(long), keysOf(long)),
      ]).toEqual([false, false, false, true])
  })

  it('which a policy compares by what they are', () => {
    const named = (name: string, bound: number) =>
      Policy.make({
        row: Schema.Struct({
          names: Schema.Record(Schema.String, Schema.Int).check(
            Schema.isPropertyNames(Schema.String.check(Schema.isMaxLength(bound))),
          ),
        }),
        principal: Schema.Struct({ id: Schema.String }),
        rules: ({ principal }) => ({ [`Read${name}`]: Eq.is(principal.id, 'a') }),
      })
    expect(() => Policy.compose(named('A', 2), named('B', 2))).not.toThrow()
    expect(() => Policy.compose(named('A', 2), named('B', 3))).toThrow('incompatible row schemas')
  })

  it('and one known by its function alone is the same on a Schema narrowed after it', () => {
    const plain = (text: string) => text.startsWith('sku-')
    const coded = Schema.makeFilter(plain)
    const at = new Date(0)
    const Sku = Schema.String.check(coded)
    const cases: Readonly<Record<string, readonly [Schema.Codec<string>, Schema.Codec<string>]>> = {
      'a Sku narrowed, to a Sku': [Sku.check(Schema.isMaxLength(9)), Sku],
      'a Sku, to a narrowed one': [Sku, Sku.check(Schema.isMaxLength(9))],
      'another filter': [Schema.String.check(Schema.makeFilter(plain)), Sku],
      'one said to be another by a value of its meta': [
        Schema.String.check(coded.annotate({ meta: { at: new Date(0) } })),
        Schema.String.check(coded.annotate({ meta: { at: new Date(0) } })),
      ],
      'one with the same value in its meta': [
        Schema.String.check(coded.annotate({ meta: { at } })),
        Schema.String.check(coded.annotate({ meta: { at } })),
      ],
      'the filter on a Schema that says more of itself': [Sku.annotate({ only: 'a' }), Sku],
    }
    const answers = Object.entries(cases).map(([name, [given, asked]]) => {
      const op = Operation.define({
        id: `same.${name}`,
        version: 1,
        args: [asked],
        returns: Schema.String,
      })
      const { value } = Path.from(Schema.Struct({ value: given }))
      return [
        name,
        foreignArgsWithin(op.descriptor, [value.node]),
        astWithin(given.ast, asked.ast, () => false, false),
        astFitsTarget(given.ast, asked.ast, () => false),
      ]
    })
    expect(answers).toEqual([
      ['a Sku narrowed, to a Sku', true, true, true],
      ['a Sku, to a narrowed one', false, false, false],
      ['another filter', false, false, false],
      ['one said to be another by a value of its meta', false, false, false],
      ['one with the same value in its meta', true, true, true],
      ['the filter on a Schema that says more of itself', false, false, false],
    ])
  })
})
