/**
 * Regression tests for consolidating absence checks onto `absenceOf` across
 * `abstract/fields.ts`, `abstract/fits.ts`, and `sqlPresence.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { Arr, Bool, Expr, Opt, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Sql from '@doeixd/metakit/sql'
import { describe, expect, it } from 'vitest'
import { Text } from '../src/domain.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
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

  it('keeps Schema.optional(Schema.Option(Schema.Int)) as other rather than unwrapping to number', () => {
    const info = byName('optInt')
    expect(info).toBeDefined()
    expect(info?.kind).toBe('other')
    expect(info?.nullable).toBe(true)
    expect(info?.optional).toBe(true)
    expect(info?.absent).toEqual({ null: false, undefined: true, omitted: true, none: true })
  })

  it('classifies Schema.suspend(() => Schema.Option(Schema.Int)) as a directOption nullable int', () => {
    const info = byName('suspendedOptInt')
    expect(info).toBeDefined()
    expect(info?.kind).toBe('number')
    expect(info?.isInt).toBe(true)
    expect(info?.finite).toBe(true)
    expect(info?.nullable).toBe(true)
    expect(info?.optional).toBe(false)
    expect(info?.absent).toEqual({ null: false, undefined: false, omitted: false, none: true })
  })

  it('proves invariants on directOption suspend(() => Option(Int))', () => {
    const $ = Path.from(OptionFields)
    expect(
      Abstract.checkInvariant(
        OptionFields,
        Expr.implies(Bool.not(Opt.isNone($.suspendedOptInt)), Ord.gte($.suspendedOptInt, 0)),
      )._tag,
    ).toBe('True')
    // Without ruling out null, the comparison may be null rather than true.
    expect(Abstract.checkInvariant(OptionFields, Ord.gte($.suspendedOptInt, 0))._tag).not.toBe(
      'True',
    )
  })

  it('applies nullWrite policy consistently in fits for directOption, optionalKey, and optional', () => {
    const DirectFields = Schema.Struct({
      suspendedOptInt: Schema.suspend(() => Schema.Option(NonNegInt)),
      optionalKeyInt: Schema.optionalKey(Schema.Int),
      optionalInt: Schema.optional(Schema.Int),
    })

    const ClearSuspendedOptInt = Transition.make({
      state: DirectFields,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.suspendedOptInt, null)],
    })
    expect(Abstract.checkTransition(DirectFields, ClearSuspendedOptInt)._tag).toBe('True')

    const ClearOptionalKeyWhenAbsent = Transition.make({
      state: DirectFields,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isNone(state.optionalKeyInt),
      apply: ({ state }) => [Transition.set(state.optionalKeyInt, null)],
    })
    expect(Abstract.checkTransition(DirectFields, ClearOptionalKeyWhenAbsent)._tag).toBe('True')

    const ClearOptionalInt = Transition.make({
      state: DirectFields,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.optionalInt, null)],
    })
    // A null onto an `optional` key leaves it out whether or not it is held (row 288).
    expect(Abstract.checkTransition(DirectFields, ClearOptionalInt)._tag).toBe('True')
    expect(
      Transition.run(ClearOptionalInt, { suspendedOptInt: Option.none(), optionalInt: 3 }, {}),
    ).toEqual(Result.succeed({ suspendedOptInt: Option.none() }))
  })

  it('handles literal and path writes to non-direct Option combinations soundly', () => {
    // (a) Schema.optional(Schema.Option(NonNegInt)): literal writes wrap into Option and fit every state,
    // while dynamic path writes stay non-True because the field is classified as `other`.
    const ClearOptInt = Transition.make({
      state: OptionFields,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.optInt, null)],
    })
    expect(Abstract.checkTransition(OptionFields, ClearOptInt)._tag).toBe('True')

    const SetOptInt = Transition.make({
      state: OptionFields,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.optInt, 5)],
    })
    expect(Abstract.checkTransition(OptionFields, SetOptInt)._tag).toBe('True')

    const SetOptIntFromInput = Transition.make({
      state: OptionFields,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.optInt, input.n as never)],
    })
    expect(Abstract.checkTransition(OptionFields, SetOptIntFromInput)._tag).not.toBe('True')

    // (b) Schema.Union([Schema.Option(Schema.Int), Schema.String]) with NullOr(String)
    const UnionState = Schema.Struct({
      x: Schema.Union([Schema.Option(Schema.Int), Schema.String]),
    })
    const WriteUnion = Transition.make({
      state: UnionState,
      input: Schema.Struct({ s: Schema.NullOr(Schema.String) }),
      apply: ({ state, input }) => [Transition.set(state.x, input.s as never)],
    })
    // A null stores the union's none, and a text its text: every step lands in the Schema (row 288).
    expect(Abstract.checkTransition(UnionState, WriteUnion)._tag).toBe('True')
    expect(Transition.run(WriteUnion, { x: 'a' }, { s: null })).toEqual(
      Result.succeed({ x: Option.none() }),
    )

    // (c) Schema.NullOr(Schema.Option(Schema.Int)) with literal 5 vs dynamic input, and Schema.Option(Schema.Option(Schema.Int))
    const NullOrOptionState = Schema.Struct({
      nullOpt: Schema.NullOr(Schema.Option(Schema.Int)),
    })
    const WriteNullOrOption = Transition.make({
      state: NullOrOptionState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.nullOpt, 5 as never)],
    })
    expect(Abstract.checkTransition(NullOrOptionState, WriteNullOrOption)._tag).toBe('True')

    const WriteNullOrOptionInput = Transition.make({
      state: NullOrOptionState,
      input: Schema.Struct({ n: Schema.Finite }),
      apply: ({ state, input }) => [Transition.set(state.nullOpt, input.n as never)],
    })
    expect(Abstract.checkTransition(NullOrOptionState, WriteNullOrOptionInput)._tag).not.toBe(
      'True',
    )

    const NestedState = Schema.Struct({
      nested: Schema.Option(Schema.Option(Schema.Int)),
    })
    const nestedFields = Abstract.fieldsOf([[[], NestedState]])
    const nestedInfo = [...nestedFields.values()].find(
      f => f.segments.length === 1 && f.segments[0] === 'nested',
    )
    expect(nestedInfo?.kind).toBe('other')
    expect(() =>
      Transition.make({
        state: NestedState,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.nested, 5 as never)],
      }),
    ).toThrow(/nested Option/i)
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
    const pred = Expr.in({ row: WithRequired }, ({ row }) => Opt.isNone(row.meta))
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
    const unsupportedPred = Expr.in({ row: OnlyOption }, ({ row }) => Opt.isNone(row.meta))
    const unsupportedWhere = Sql.toWhere(unsupportedPred)
    expect(Result.isFailure(unsupportedWhere)).toBe(true)
    if (Result.isFailure(unsupportedWhere)) {
      expect(unsupportedWhere.failure._tag).toBe('LowerUnsupportedError')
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
      when: ({ state }) => Bool.not(Opt.isNone(state.meta)),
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
      expect(refusedUpd.failure._tag).toBe('LowerUnsupportedError')
      expect(refusedUpd.failure.message).toContain('inside the Option')
    }
  })
})

// #892: an `Option` member of a union beside an optional key. A step stores a none there
// (`absentWriteOf`), whichever write gives it. A record a term makes holds the null.
describe.each([
  ['optionalKey', Schema.optionalKey(Schema.Union([Schema.Option(Schema.Int), Schema.String]))],
  ['optional', Schema.optional(Schema.Union([Schema.Option(Schema.Int), Schema.String]))],
])('a null written onto %s(Union(Option(Int), String))', (_, field) => {
  const Row = Schema.Struct({ id: Text.wellFormed, f: field })
  const before: typeof Row.Type = { id: 'a', f: Option.some(1) }
  const set = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.f, null)],
  })
  const replace = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.replace(state, Row, { id: state.id, f: null })],
  })
  const stepped = () => Result.getOrThrow(Transition.step(set, before, {})).state

  it('is stored as a none by the step', () => {
    expect(stepped()).toEqual({ id: 'a', f: Option.none() })
  })

  it('is stored as the step stores it by Transition.replace and Machine.each, and is null in Rec.make', () => {
    const Rows = Arr.keyed(Row, row => row.id)
    const Table = Schema.Struct({ rows: Rows })
    const each = Machine.each(
      Path.from(Table).rows,
      Machine.make({ state: Row, transitions: { replace } }),
    ).transitions.replace
    const eachRow = Result.getOrThrow(
      Transition.step(each, { rows: Keyed.make(Rows, [before]) }, { id: 'a' }),
    ).state.rows.toArray()[0]
    expect({
      make: Result.getOrThrow(Expr.evalResult(Rec.make(Row, { id: 'a', f: null }), before)),
      replace: Result.getOrThrow(Transition.step(replace, before, {})).state,
      each: eachRow,
    }).toEqual({ make: { id: 'a', f: null }, replace: stepped(), each: stepped() })
  })
})
