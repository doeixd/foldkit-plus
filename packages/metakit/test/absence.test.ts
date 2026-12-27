import { Option, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Path from '../src/path.js'
import { absenceOf, readAbsent } from '../src/absence.js'
import { optionInner } from '../src/absenceShape.js'
import type { AbsenceForms, AbsenceInfo } from '../src/absence.js'
import { nullWriteOf, type NullWritePolicy } from '../src/mayHold.js'

const fieldAst = (schema: Schema.Struct<Schema.Struct.Fields>, name: string): SchemaAST.AST => {
  const ast = schema.ast
  if (!SchemaAST.isObjects(ast)) throw new Error('expected struct')
  const prop = ast.propertySignatures.find(p => p.name === name)
  if (prop === undefined) throw new Error(`missing field ${name}`)
  return prop.type
}

const Record = Schema.Struct({
  required: Schema.Int,
  nullOr: Schema.NullOr(Schema.Int),
  optionalKey: Schema.optionalKey(Schema.Int),
  optional: Schema.optional(Schema.Int),
  option: Schema.Option(Schema.Int),
  optionFromNullOr: Schema.OptionFromNullOr(Schema.Int),
  optionalNullOr: Schema.optional(Schema.NullOr(Schema.Int)),
  optionalOption: Schema.optional(Schema.Option(Schema.Int)),
  optionalKeyOption: Schema.optionalKey(Schema.Option(Schema.Int)),
  nestedOption: Schema.Option(Schema.Option(Schema.Int)),
  nullableOption: Schema.Option(Schema.NullOr(Schema.Int)),
  undefinedOption: Schema.Option(Schema.UndefinedOr(Schema.Int)),
})

interface Case {
  readonly name: string
  readonly ast: SchemaAST.AST
  readonly declaresAbsence: boolean
  readonly forms: AbsenceForms
  readonly nullWrite: NullWritePolicy
  readonly isOption: boolean
  readonly isNestedOption: boolean
  readonly isNullableOption: boolean
}

/** The four forms `absenceOf` says a Schema declares, side by side. */
const declared = ({ declaresNull, declaresUndefined, forms }: AbsenceInfo): AbsenceForms => ({
  ...forms,
  null: declaresNull,
  undefined: declaresUndefined,
})

const cases: ReadonlyArray<Case> = [
  {
    name: 'required',
    ast: fieldAst(Record, 'required'),
    declaresAbsence: false,
    forms: { null: false, undefined: false, omitted: false, none: false },
    nullWrite: 'refused',
    isOption: false,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.NullOr',
    ast: fieldAst(Record, 'nullOr'),
    declaresAbsence: true,
    forms: { null: true, undefined: false, omitted: false, none: false },
    nullWrite: 'fits',
    isOption: false,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.optionalKey',
    ast: fieldAst(Record, 'optionalKey'),
    declaresAbsence: true,
    forms: { null: false, undefined: false, omitted: true, none: false },
    nullWrite: 'fits',
    isOption: false,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.optional',
    ast: fieldAst(Record, 'optional'),
    declaresAbsence: true,
    forms: { null: false, undefined: true, omitted: true, none: false },
    nullWrite: 'fits',
    isOption: false,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.Option',
    ast: fieldAst(Record, 'option'),
    declaresAbsence: true,
    forms: { null: false, undefined: false, omitted: false, none: true },
    nullWrite: 'fits',
    isOption: true,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.OptionFromNullOr',
    ast: fieldAst(Record, 'optionFromNullOr'),
    declaresAbsence: true,
    forms: { null: false, undefined: false, omitted: false, none: true },
    nullWrite: 'fits',
    isOption: true,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.optional(Schema.NullOr(...))',
    ast: fieldAst(Record, 'optionalNullOr'),
    declaresAbsence: true,
    forms: { null: true, undefined: true, omitted: true, none: false },
    nullWrite: 'fits',
    isOption: false,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.optional(Schema.Option(...))',
    ast: fieldAst(Record, 'optionalOption'),
    declaresAbsence: true,
    forms: { null: false, undefined: true, omitted: true, none: true },
    nullWrite: 'fits',
    isOption: true,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.optionalKey(Schema.Option(...))',
    ast: fieldAst(Record, 'optionalKeyOption'),
    declaresAbsence: true,
    forms: { null: false, undefined: false, omitted: true, none: true },
    nullWrite: 'fits',
    isOption: true,
    isNestedOption: false,
    isNullableOption: false,
  },
  {
    name: 'Schema.Option(Schema.Option(...))',
    ast: fieldAst(Record, 'nestedOption'),
    declaresAbsence: true,
    forms: { null: false, undefined: false, omitted: false, none: true },
    nullWrite: 'refused',
    isOption: true,
    isNestedOption: true,
    isNullableOption: false,
  },
  {
    name: 'Schema.Option(Schema.NullOr(...))',
    ast: fieldAst(Record, 'nullableOption'),
    declaresAbsence: true,
    forms: { null: false, undefined: false, omitted: false, none: true },
    nullWrite: 'refused',
    isOption: true,
    isNestedOption: false,
    isNullableOption: true,
  },
  {
    name: 'Schema.Option(Schema.UndefinedOr(...))',
    ast: fieldAst(Record, 'undefinedOption'),
    declaresAbsence: true,
    forms: { null: false, undefined: false, omitted: false, none: true },
    nullWrite: 'refused',
    isOption: true,
    isNestedOption: false,
    isNullableOption: true,
  },
]

describe('absenceOf', () => {
  it.each(cases)('classifies $name', tc => {
    const info = absenceOf(tc.ast)
    expect(info.declaresAbsence).toBe(tc.declaresAbsence)
    expect(declared(info)).toEqual(tc.forms)
    expect(nullWriteOf(tc.ast)).toBe(tc.nullWrite)
    expect(info.isOption).toBe(tc.isOption)
    expect(info.isNestedOption).toBe(tc.isNestedOption)
    expect(info.isNullableOption).toBe(tc.isNullableOption)
    expect(SchemaAST.isNumber(info.inner)).toBe(true)
  })

  it('strips null from a multi-member union in inner', () => {
    const { ast } = Schema.NullOr(Schema.Literals(['a', 'b']))
    const info = absenceOf(ast)
    expect(info.declaresAbsence).toBe(true)
    expect(nullWriteOf(ast)).toBe('fits')
    expect(SchemaAST.isUnion(info.inner)).toBe(true)
    if (SchemaAST.isUnion(info.inner)) {
      expect(info.inner.types.every(SchemaAST.isLiteral)).toBe(true)
      expect(info.inner.types).toHaveLength(2)
    }
  })

  it('keeps inner as Null for a pure Schema.Null', () => {
    const info = absenceOf(Schema.Null.ast)
    expect(info.declaresAbsence).toBe(true)
    expect(declared(info)).toEqual({ null: true, undefined: false, omitted: false, none: false })
    expect(nullWriteOf(Schema.Null.ast)).toBe('fits')
    expect(SchemaAST.isNull(info.inner)).toBe(true)
  })

  it('unwraps Schema.suspend around Option and inside Option', () => {
    const suspendedOption = Schema.suspend(() => Schema.Option(Schema.Int))
    const optInfo = absenceOf(suspendedOption.ast)
    expect(optInfo.declaresAbsence).toBe(true)
    expect(optInfo.isOption).toBe(true)
    expect(declared(optInfo)).toEqual({ null: false, undefined: false, omitted: false, none: true })
    expect(nullWriteOf(suspendedOption.ast)).toBe('fits')
    expect(SchemaAST.isNumber(optInfo.inner)).toBe(true)

    const optionOfSuspendedNullOr = Schema.Option(Schema.suspend(() => Schema.NullOr(Schema.Int)))
    const nullInfo = absenceOf(optionOfSuspendedNullOr.ast)
    expect(nullInfo.declaresAbsence).toBe(true)
    expect(nullInfo.isOption).toBe(true)
    expect(nullInfo.isNullableOption).toBe(true)
    expect(SchemaAST.isNumber(nullInfo.inner)).toBe(true)
  })

  it('detects Union members containing Option', () => {
    const unionSchema = Schema.Union([Schema.Option(Schema.Int), Schema.String])
    const info = absenceOf(unionSchema.ast)
    expect(info.declaresAbsence).toBe(true)
    expect(info.forms.none).toBe(true)
    expect(info.isOption).toBe(false)
    // A null stores the union's none (row 288), as the step stores it.
    expect(nullWriteOf(unionSchema.ast)).toBe('fits')
  })
})

describe('optionInner', () => {
  it('returns the inner AST for Option schemas and none otherwise', () => {
    const opt = optionInner(Schema.Option(Schema.Int).ast)
    expect(Option.isSome(opt) && SchemaAST.isNumber(opt.value)).toBe(true)

    const fromNull = optionInner(Schema.OptionFromNullOr(Schema.String).ast)
    expect(Option.isSome(fromNull) && SchemaAST.isString(fromNull.value)).toBe(true)

    expect(Option.isNone(optionInner(Schema.Int.ast))).toBe(true)
    expect(Option.isNone(optionInner(Schema.NullOr(Schema.Int).ast))).toBe(true)
  })
})

describe('readAbsent', () => {
  it.each([
    ['Option.none()', Option.none(), null],
    ['Option.some(42)', Option.some(42), 42],
    ['Option.some(0)', Option.some(0), 0],
    ['Option.some(false)', Option.some(false), false],
    ['Option.some(undefined)', Option.some(undefined), null],
    ['undefined', undefined, null],
    ['null', null, null],
    ['0', 0, 0],
    ['false', false, false],
    ['empty string', '', ''],
  ] as const)('normalizes %s', (_label, input, expected) => {
    expect(readAbsent(input)).toBe(expected)
  })
})

describe('Path.forSchema Option refusals', () => {
  it('refuses Schema.Option(Schema.Option(Schema.Int)) at root and on a field', () => {
    expect(() => Path.forSchema(Schema.Option(Schema.Option(Schema.Int)))).toThrow(
      /nested Option.*collapse into one null/i,
    )
    const S = Schema.Struct({ nested: Schema.Option(Schema.Option(Schema.Int)) })
    expect(() => Path.forSchema(S).nested).toThrow(/"nested".*nested Option/i)
  })

  it('refuses Schema.Option(Schema.NullOr(Schema.Int)) at root and on a field', () => {
    expect(() => Path.forSchema(Schema.Option(Schema.NullOr(Schema.Int)))).toThrow(
      /Option of a value that may be null/,
    )
    const S = Schema.Struct({ x: Schema.Option(Schema.NullOr(Schema.Int)) })
    expect(() => Path.forSchema(S).x).toThrow(/"x".*Option of a value that may be null/)
  })

  it('refuses Schema.optionalKey(Schema.Option(Schema.Option(Schema.Int))) on a field', () => {
    const S = Schema.Struct({
      deep: Schema.optionalKey(Schema.Option(Schema.Option(Schema.Int))),
    })
    expect(() => Path.forSchema(S).deep).toThrow(/"deep".*nested Option/i)
  })

  it('wraps Path.set values in Option on Schema.optional(Schema.Option(Schema.Int))', () => {
    const S = Schema.Struct({
      opt: Schema.optional(Schema.Option(Schema.Int)),
    })
    const $ = Path.forSchema(S)
    const setSome = Path.set($.opt, {}, 42)
    expect(setSome).toEqual({ opt: Option.some(42) })
    expect(Schema.is(S)(setSome)).toBe(true)

    const setNone = Path.set($.opt, { opt: Option.some(42) }, null)
    expect(setNone).toEqual({ opt: Option.none() })
    expect(Schema.is(S)(setNone)).toBe(true)
  })
})
