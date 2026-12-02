/**
 * Regression tests for consolidating absence checks onto `absenceOf` across
 * `abstract/fields.ts`, `abstract/fits.ts`, and `sqlPresence.ts`.
 */
import { Result, Schema } from 'effect'
import { Bool, Expr, Null, Ord, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Sql from '@doeixd/metakit/sql'
import { describe, expect, it } from 'vitest'
import { mayHoldNoValue } from '../src/sqlPresence.js'

const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const OptionFields = Schema.Struct({
  optInt: Schema.optional(Schema.Option(NonNegInt)),
  suspendedOptInt: Schema.suspend(() => Schema.Option(NonNegInt)),
  optionalKeyInt: Schema.optionalKey(Schema.Int),
  optionalInt: Schema.optional(Schema.Int),
})

describe('Abstract.fieldsOf and Abstract.checkInvariant with Option combinations', () => {
  const fields = Abstract.fieldsOf([[[], OptionFields]])
  const byName = (name: string) =>
    [...fields.values()].find(f => f.segments.length === 1 && f.segments[0] === name)

  it('classifies Schema.optional(Schema.Option(Schema.Int)) as a nullable int, not other', () => {
    const info = byName('optInt')
    expect(info).toBeDefined()
    expect(info?.kind).toBe('number')
    expect(info?.isInt).toBe(true)
    expect(info?.finite).toBe(true)
    expect(info?.nullable).toBe(true)
    expect(info?.optional).toBe(true)
    expect(info?.absent).toEqual({ null: false, undefined: true, omitted: true, none: true })
  })

  it('classifies Schema.suspend(() => Schema.Option(Schema.Int)) as a nullable int, not other', () => {
    const info = byName('suspendedOptInt')
    expect(info).toBeDefined()
    expect(info?.kind).toBe('number')
    expect(info?.isInt).toBe(true)
    expect(info?.finite).toBe(true)
    expect(info?.nullable).toBe(true)
    expect(info?.optional).toBe(false)
    expect(info?.absent).toEqual({ null: false, undefined: false, omitted: false, none: true })
  })

  it('proves invariants on optional(Option(Int)) and suspend(() => Option(Int))', () => {
    const $ = Path.from(OptionFields)
    expect(
      Abstract.checkInvariant(
        OptionFields,
        Expr.implies(Bool.not(Null.isNull($.optInt)), Ord.gte($.optInt, 0)),
      )._tag,
    ).toBe('True')
    expect(
      Abstract.checkInvariant(
        OptionFields,
        Expr.implies(Bool.not(Null.isNull($.suspendedOptInt)), Ord.gte($.suspendedOptInt, 0)),
      )._tag,
    ).toBe('True')
    // Without ruling out null, the comparison may be null rather than true.
    expect(Abstract.checkInvariant(OptionFields, Ord.gte($.optInt, 0))._tag).not.toBe('True')
    expect(Abstract.checkInvariant(OptionFields, Ord.gte($.suspendedOptInt, 0))._tag).not.toBe(
      'True',
    )
  })

  it('applies nullWrite policy consistently in fits for optional(Option), optionalKey, and optional', () => {
    const ClearOptInt = Transition.make({
      state: OptionFields,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.optInt, null)],
    })
    expect(Abstract.checkTransition(OptionFields, ClearOptInt)._tag).toBe('True')

    const ClearOptionalKeyWhenAbsent = Transition.make({
      state: OptionFields,
      input: Schema.Struct({}),
      when: ({ state }) => Null.isNull(state.optionalKeyInt),
      apply: ({ state }) => [Transition.set(state.optionalKeyInt, null)],
    })
    expect(Abstract.checkTransition(OptionFields, ClearOptionalKeyWhenAbsent)._tag).toBe('True')

    const ClearOptionalInt = Transition.make({
      state: OptionFields,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.optionalInt, null)],
    })
    expect(Abstract.checkTransition(OptionFields, ClearOptionalInt)._tag).toBe('False')
  })
})

describe('Sql presence and Option fields', () => {
  it('recognizes Option, optional(Option), and suspend(() => Option) in mayHoldNoValue', () => {
    expect(mayHoldNoValue(Schema.Option(Schema.Int).ast)).toBe(true)
    expect(mayHoldNoValue(Schema.suspend(() => Schema.Option(Schema.Int)).ast)).toBe(true)
    expect(mayHoldNoValue(Schema.Int.ast)).toBe(false)
  })

  it('Sql.toWhere skips Option fields when selecting a nullable struct presence column', () => {
    const WithRequired = Schema.Struct({
      meta: Schema.NullOr(
        Schema.Struct({
          tag: Schema.Option(Schema.String),
          id: Schema.Int,
        }),
      ),
    })
    const pred = Expr.in({ row: WithRequired }, ({ row }) => Null.isNull(row.meta))
    const where = Sql.toWhere(pred)
    expect(Result.isSuccess(where)).toBe(true)
    if (Result.isSuccess(where)) {
      expect(where.success.text).toContain('id')
      expect(where.success.text).not.toContain('tag')
    }

    const OnlyOption = Schema.Struct({
      meta: Schema.NullOr(
        Schema.Struct({
          tag: Schema.Option(Schema.String),
        }),
      ),
    })
    const unsupportedPred = Expr.in({ row: OnlyOption }, ({ row }) => Null.isNull(row.meta))
    const unsupportedWhere = Sql.toWhere(unsupportedPred)
    expect(Result.isFailure(unsupportedWhere)).toBe(true)
    if (Result.isFailure(unsupportedWhere)) {
      expect(unsupportedWhere.failure._tag).toBe('SqlUnsupportedError')
    }
  })

  it('Sql.toUpdate handles Option sibling and Option parent presence properly', () => {
    const StateWithMeta = Schema.Struct({
      meta: Schema.NullOr(
        Schema.Struct({
          tag: Schema.Option(Schema.String),
          count: Schema.Int,
        }),
      ),
    })
    const SetCount = Transition.make({
      state: StateWithMeta,
      input: Schema.Struct({ n: Schema.Int }),
      when: ({ state }) => Bool.not(Null.isNull(state.meta)),
      apply: ({ state, input }) => [Transition.set(state.meta.count, input.n)],
    })
    const upd = Sql.toUpdate('items', SetCount, { n: 5 })
    expect(Result.isSuccess(upd)).toBe(true)
    if (Result.isSuccess(upd)) {
      expect(upd.success.text).toContain('count')
      expect(upd.success.text).not.toContain('tag')
    }

    const StateWithOptionParent = Schema.Struct({
      meta: Schema.Option(Schema.Struct({ count: Schema.Int })),
    })
    const WriteInsideOption = Transition.make({
      state: StateWithOptionParent,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.meta.count, input.n)],
    })
    const refusedUpd = Sql.toUpdate('items', WriteInsideOption, { n: 5 })
    expect(Result.isFailure(refusedUpd)).toBe(true)
    if (Result.isFailure(refusedUpd)) {
      expect(refusedUpd.failure._tag).toBe('SqlUnsupportedError')
      expect(refusedUpd.failure.reason).toContain('inside the Option')
    }
  })
})
