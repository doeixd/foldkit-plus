/**
 * The Schema half of the Shape fact: what a Schema bounds. A number's range
 * and whether every number it admits is an integer, a list's or a text's
 * length with its unit, and the values it admits where they are few. Every
 * reader that needs one of these asks here, so no two readers work a bound out
 * of the same checks two ways.
 *
 * The answers come from Effect's own checks, read through the checks table
 * (`schemaNumericChecks.ts`), and from literals, enums, unions and booleans. A
 * check the table does not know (a custom filter) bounds nothing. An answer may
 * say less than the Schema admits, never more: a range never leaves out a value
 * the Schema takes.
 *
 * A number's range and a length read a value as a path reads it: null,
 * undefined and an `Option`'s none hold none, and a `Some` holds its value.
 */
import { Data, Option, Result, SchemaAST } from 'effect'
import { membersDroppingChecks } from '../absenceShape.js'
import { isFiniteNumber, isInteger } from '../schemaAdmits.js'
import {
  NumericCheck,
  readNumericCheck,
  readSqliteTextCheck,
  readTextCheck,
  SqliteTextCheck,
  TextCheck,
} from '../schemaNumericChecks.js'

/** One end of a range: the value, and whether the range leaves it out (`>` rather than `>=`). */
export interface End {
  readonly value: number
  readonly open: boolean
}

/**
 * What a Schema says of the numbers it admits. The range holds of every one
 * but NaN, which is in no range: a greatest end alone admits it (Effect orders
 * NaN below every number), and only `finite` rules it out.
 */
export interface NumberShape {
  /** The least end, where the Schema gives one. */
  readonly min: Option.Option<End>
  /** The greatest end, where the Schema gives one. */
  readonly max: Option.Option<End>
  /** Every number it admits is a safe integer (`Schema.Int`, integer literals). */
  readonly integer: boolean
  /** It admits no NaN and no infinity. */
  readonly finite: boolean
}

/** What a length counts: a list's positions, a text's UTF-16 units, or its code points. */
type LengthUnit = 'positions' | 'utf16' | 'codePoints'

/** The least and greatest length in one unit; `max` is `Infinity` where nothing bounds it. */
export interface Length {
  readonly unit: LengthUnit
  readonly min: number
  readonly max: number
}

/**
 * The values a Schema admits, where the fact can list them: `Finite` lists
 * every one (and may list some the Schema refuses); `OverCap` is a finite set
 * with more than the cap; `NotFinite` is a Schema with no bound the fact reads
 * (text or a list with no greatest length, a number with an open side, a
 * declaration it does not open).
 */
export type Values = Data.TaggedEnum<{
  readonly Finite: { readonly values: ReadonlyArray<unknown> }
  readonly OverCap: {}
  readonly NotFinite: {}
}>

export const Values = /* @__PURE__ */ Data.taggedEnum<Values>()

/** Whether `check` asks only for a length, of text or of a list: `lengthsOf` says which. A group is not read: a caller recurses. */
export const isLengthCheck = (check: SchemaAST.Check<unknown>): boolean =>
  Option.exists(readTextCheck(check), TextCheck.$is('Length'))

/** Every check of `checks`, each group and what it groups. */
const everyCheck = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> =>
  (checks ?? []).flatMap(check => {
    switch (check._tag) {
      case 'FilterGroup':
        return [check, ...everyCheck(check.checks)]
      case 'Filter':
        return [check]
    }
  })

const closed = (value: number): End => ({ value, open: false })

/** The tighter of two least ends: the greater value, and open where both are equal and one is. */
const tighterMin = (a: Option.Option<End>, b: End): Option.Option<End> =>
  Option.some(
    Option.match(a, {
      onNone: () => b,
      onSome: prior =>
        prior.value > b.value || (prior.value === b.value && prior.open) ? prior : b,
    }),
  )

const tighterMax = (a: Option.Option<End>, b: End): Option.Option<End> =>
  Option.map(tighterMin(Option.map(a, negate), negate(b)), negate)

const negate = (end: End): End => ({ value: -end.value, open: end.open })

/** The looser of two least ends, none where either is none: what a union of two members takes. */
const looserMin = (a: Option.Option<End>, b: Option.Option<End>): Option.Option<End> =>
  Option.isNone(a) || Option.isNone(b)
    ? Option.none()
    : Option.some(
        a.value.value < b.value.value || (a.value.value === b.value.value && !a.value.open)
          ? a.value
          : b.value,
      )

const looserMax = (a: Option.Option<End>, b: Option.Option<End>): Option.Option<End> =>
  Option.map(looserMin(Option.map(a, negate), Option.map(b, negate)), negate)

const ofNumbers = (values: ReadonlyArray<number>): NumberShape => ({
  min: Option.some(closed(Math.min(...values))),
  max: Option.some(closed(Math.max(...values))),
  integer: values.every(value => Number.isSafeInteger(value)),
  finite: values.every(value => Number.isFinite(value)),
})

const numberMember = (member: SchemaAST.AST): Option.Option<NumberShape> => {
  if (SchemaAST.isLiteral(member)) {
    return typeof member.literal === 'number'
      ? Option.some(ofNumbers([member.literal]))
      : Option.none()
  }
  if (SchemaAST.isEnum(member)) {
    const values = member.enums.flatMap(([, value]) => (typeof value === 'number' ? [value] : []))
    return values.length > 0 && values.length === member.enums.length
      ? Option.some(ofNumbers(values))
      : Option.none()
  }
  if (!SchemaAST.isNumber(member)) return Option.none()
  let min = Option.none<End>()
  let max = Option.none<End>()
  for (const check of everyCheck(member.checks)) {
    const numeric = readNumericCheck(check)
    if (Option.isNone(numeric)) continue
    NumericCheck.$match(numeric.value, {
      Kind: () => undefined,
      Bound: ({ comparison, value }) => {
        if (comparison === '>' || comparison === '>=') {
          min = tighterMin(min, { value, open: comparison === '>' })
        } else {
          max = tighterMax(max, { value, open: comparison === '<' })
        }
      },
      Between: ({ min: low, max: high, exclusiveMin, exclusiveMax }) => {
        min = tighterMin(min, { value: low, open: exclusiveMin })
        max = tighterMax(max, { value: high, open: exclusiveMax })
      },
      Refused: () => undefined,
    })
  }
  return Option.some({
    min,
    max,
    integer: isInteger(member),
    // A least end refuses NaN and -∞, a greatest end +∞ (Effect orders NaN below every number).
    finite: isFiniteNumber(member) || (Option.isSome(min) && Option.isSome(max)),
  })
}

/**
 * What `ast` says of the numbers it admits: none unless every value it holds
 * is a number. A union's range is the smallest one holding each member's.
 */
export const numberShape = (ast: SchemaAST.AST): Option.Option<NumberShape> => {
  const members = membersDroppingChecks(ast)
  if (members.length === 0) return Option.none()
  const shapes = members.map(numberMember)
  if (!shapes.every(Option.isSome)) return Option.none()
  return Option.some(
    shapes
      .map(shape => shape.value)
      .reduce((all, one) => ({
        min: looserMin(all.min, one.min),
        max: looserMax(all.max, one.max),
        integer: all.integer && one.integer,
        finite: all.finite && one.finite,
      })),
  )
}

/** The greatest magnitude a number of `ast` may have, where both ends are finite. */
export const maxMagnitude = (ast: SchemaAST.AST): Option.Option<number> =>
  Option.flatMap(numberShape(ast), ({ min, max }) =>
    Option.isSome(min) && Option.isSome(max)
      ? Option.filter(
          Option.some(Math.max(Math.abs(min.value.value), Math.abs(max.value.value))),
          Number.isFinite,
        )
      : Option.none(),
  )

const unbounded = (unit: LengthUnit): Length => ({ unit, min: 0, max: Infinity })

const meet = (length: Length, min: Option.Option<number>, max: Option.Option<number>): Length => ({
  unit: length.unit,
  min: Option.match(min, { onNone: () => length.min, onSome: m => Math.max(length.min, m) }),
  max: Option.match(max, { onNone: () => length.max, onSome: m => Math.min(length.max, m) }),
})

/** The positions a list holds by its elements alone, before its checks. */
export const listPositions = (list: SchemaAST.Arrays): Length => {
  const required = list.elements.filter(element => !SchemaAST.isOptional(element)).length
  return {
    unit: 'positions',
    // Elements after a rest are required too.
    min: required + Math.max(0, list.rest.length - 1),
    max: list.rest.length === 0 ? list.elements.length : Infinity,
  }
}

const lengthsMember = (member: SchemaAST.AST): ReadonlyArray<Length> => {
  if (SchemaAST.isLiteral(member) && typeof member.literal === 'string') {
    const points = [...member.literal].length
    return [
      { unit: 'utf16', min: member.literal.length, max: member.literal.length },
      { unit: 'codePoints', min: points, max: points },
    ]
  }
  const checks = everyCheck(
    SchemaAST.isArrays(member) || SchemaAST.isString(member) ? member.checks : [],
  )
  if (SchemaAST.isArrays(member)) {
    return [
      checks.reduce((length, check) => {
        const text = readTextCheck(check)
        return Option.isSome(text) && TextCheck.$is('Length')(text.value)
          ? meet(length, text.value.min, text.value.max)
          : length
      }, listPositions(member)),
    ]
  }
  if (!SchemaAST.isString(member)) return []
  let utf16 = unbounded('utf16')
  let codePoints = unbounded('codePoints')
  for (const check of checks) {
    const text = readTextCheck(check)
    if (Option.isSome(text) && TextCheck.$is('Length')(text.value)) {
      utf16 = meet(utf16, text.value.min, text.value.max)
    }
    Option.map(readSqliteTextCheck(check), points =>
      SqliteTextCheck.$match(points, {
        MinCodePoints: ({ value }) => {
          codePoints = meet(codePoints, Option.some(value), Option.none())
        },
        MaxCodePoints: ({ value }) => {
          codePoints = meet(codePoints, Option.none(), Option.some(value))
        },
        BetweenCodePoints: ({ min, max }) => {
          codePoints = meet(codePoints, Option.some(min), Option.some(max))
        },
        StartsWith: () => undefined,
        EndsWith: () => undefined,
        Includes: () => undefined,
      }),
    )
  }
  return [utf16, codePoints]
}

/**
 * The lengths `ast` bounds: a list's positions, or a text's UTF-16 units and
 * code points; empty unless every value it holds is a list, or every one text.
 * A union's length is the smallest one holding each member's.
 */
export const lengthsOf = (ast: SchemaAST.AST): ReadonlyArray<Length> => {
  const members = membersDroppingChecks(ast).map(lengthsMember)
  if (members.length === 0 || members.some(lengths => lengths.length === 0)) return []
  const units = new Set(members[0]!.map(length => length.unit))
  if (!members.every(lengths => lengths.every(length => units.has(length.unit)))) return []
  return members.reduce((all, lengths) =>
    all.map(length => {
      const other = lengths.find(each => each.unit === length.unit)!
      return {
        unit: length.unit,
        min: Math.min(length.min, other.min),
        max: Math.max(length.max, other.max),
      }
    }),
  )
}

/** The length of `ast` in `unit`, where it bounds one. */
export const lengthIn = (ast: SchemaAST.AST, unit: LengthUnit): Option.Option<Length> =>
  Option.fromUndefinedOr(lengthsOf(ast).find(length => length.unit === unit))

// Enumerating values --------------------------------------------------------

const bits = /* @__PURE__ */ new DataView(new ArrayBuffer(8)) // state: scratch bytes for reading a double's bits, written and read inside one call

/** A double's place among the doubles, in order: the next double up is one more. */
const ordinal = (n: number): bigint => {
  bits.setFloat64(0, Math.abs(n))
  const at = bits.getBigInt64(0)
  return n < 0 ? -at : at
}

const fromOrdinal = (at: bigint): number => {
  bits.setBigInt64(0, at < 0n ? -at : at)
  const magnitude = bits.getFloat64(0)
  return at < 0n ? -magnitude : magnitude
}

/** The numbers `shape` admits, where both ends are bounded. */
const numberValues = (shape: NumberShape, cap: number): Values => {
  if (Option.isNone(shape.min) || Option.isNone(shape.max)) {
    // A safe integer is bounded by its safety even with no end of its own.
    return shape.integer ? Values.OverCap() : Values.NotFinite()
  }
  const min = shape.min.value
  const max = shape.max.value
  if (shape.integer) {
    const low = min.open ? Math.floor(min.value) + 1 : Math.ceil(min.value)
    const high = max.open ? Math.ceil(max.value) - 1 : Math.floor(max.value)
    if (high - low + 1 > cap) return Values.OverCap()
    return Values.Finite({
      values: Array.from({ length: Math.max(0, high - low + 1) }, (_, index) => low + index),
    })
  }
  const low = ordinal(min.value) + (min.open ? 1n : 0n)
  const high = ordinal(max.value) - (max.open ? 1n : 0n)
  if (high - low + 1n > BigInt(cap)) return Values.OverCap()
  const values: Array<number> = []
  for (let at = low; at <= high; at++) values.push(fromOrdinal(at))
  return Values.Finite({ values })
}

/** Every pick of one value from each of `choices`, or `OverCap` past `cap`. */
const product = (
  choices: ReadonlyArray<ReadonlyArray<unknown>>,
  cap: number,
): Option.Option<ReadonlyArray<ReadonlyArray<unknown>>> => {
  let rows: ReadonlyArray<ReadonlyArray<unknown>> = [[]]
  for (const choice of choices) {
    if (rows.length * choice.length > cap) return Option.none()
    rows = rows.flatMap(row => choice.map(value => [...row, value]))
  }
  return Option.some(rows)
}

/** An optional position or key is absent in some values: `OMITTED` stands for it among the choices. */
const OMITTED: unique symbol = Symbol('omitted')

/** The values each of `asts` admits, an optional one also absent; fails with the first answer that is not finite. */
const choicesOf = (
  asts: ReadonlyArray<SchemaAST.AST>,
  cap: number,
  seen: ReadonlySet<SchemaAST.AST>,
): Result.Result<ReadonlyArray<ReadonlyArray<unknown>>, Values> => {
  const choices: Array<ReadonlyArray<unknown>> = []
  for (const ast of asts) {
    const values = valuesAt(ast, cap, seen)
    if (!Values.$is('Finite')(values)) return Result.fail(values)
    choices.push(SchemaAST.isOptional(ast) ? [OMITTED, ...values.values] : values.values)
  }
  return Result.succeed(choices)
}

const valuesMember = (
  member: SchemaAST.AST,
  cap: number,
  seen: ReadonlySet<SchemaAST.AST>,
): Values => {
  if (SchemaAST.isLiteral(member)) return Values.Finite({ values: [member.literal] })
  if (SchemaAST.isNull(member)) return Values.Finite({ values: [null] })
  if (SchemaAST.isUndefined(member) || SchemaAST.isVoid(member)) {
    return Values.Finite({ values: [undefined] })
  }
  if (SchemaAST.isBoolean(member)) return Values.Finite({ values: [false, true] })
  if (SchemaAST.isEnum(member)) {
    return Values.Finite({ values: member.enums.map(([, value]) => value) })
  }
  if (SchemaAST.isNever(member)) return Values.Finite({ values: [] })
  if (SchemaAST.isNumber(member)) {
    return Option.match(numberMember(member), {
      onNone: () => Values.NotFinite(),
      onSome: shape => numberValues(shape, cap),
    })
  }
  if (SchemaAST.isString(member)) {
    const max = Math.min(...lengthsMember(member).map(length => length.max))
    if (max === 0) return Values.Finite({ values: [''] })
    // Every text of up to `max` units is more than any cap a reader enumerates.
    return Number.isFinite(max) ? Values.OverCap() : Values.NotFinite()
  }
  if (SchemaAST.isArrays(member)) return arrayValues(member, cap, seen)
  if (SchemaAST.isObjects(member)) {
    if (member.indexSignatures.length > 0) return Values.NotFinite()
    const names = member.propertySignatures.flatMap(property =>
      typeof property.name === 'string' ? [property.name] : [],
    )
    if (names.length !== member.propertySignatures.length) return Values.NotFinite()
    return Result.match(
      choicesOf(
        member.propertySignatures.map(property => property.type),
        cap,
        seen,
      ),
      {
        onFailure: values => values,
        onSuccess: choices =>
          Option.match(product(choices, cap), {
            onNone: () => Values.OverCap(),
            onSome: rows =>
              Values.Finite({
                values: rows.map(row =>
                  Object.fromEntries(
                    row.flatMap((value, index) =>
                      value === OMITTED ? [] : [[names[index], value]],
                    ),
                  ),
                ),
              }),
          }),
      },
    )
  }
  return Values.NotFinite()
}

const arrayValues = (
  list: SchemaAST.Arrays,
  cap: number,
  seen: ReadonlySet<SchemaAST.AST>,
): Values => {
  // A rest followed by more elements is not enumerated.
  if (list.rest.length > 1) return Values.NotFinite()
  const [length] = lengthsMember(list)
  if (length === undefined || !Number.isFinite(length.max)) return Values.NotFinite()
  const fixedChoices = choicesOf(list.elements, cap, seen)
  if (Result.isFailure(fixedChoices)) return fixedChoices.failure
  const fixed = fixedChoices.success
  const rest = list.rest.length === 0 ? Option.none() : Option.some(list.rest[0]!)
  const restValues = Option.map(rest, ast => valuesAt(ast, cap, seen))
  if (Option.isSome(restValues) && !Values.$is('Finite')(restValues.value)) {
    return restValues.value
  }
  const each = Option.match(restValues, {
    onNone: (): ReadonlyArray<unknown> => [],
    onSome: values => (Values.$is('Finite')(values) ? values.values : []),
  })
  const out: Array<ReadonlyArray<unknown>> = []
  for (let size = 0; size <= length.max; size++) {
    if (size < length.min) continue
    if (size > fixed.length && Option.isNone(rest)) break
    const positions = Array.from({ length: size }, (_, index) =>
      index < fixed.length ? fixed[index]!.filter(value => value !== OMITTED) : each,
    )
    // An optional position left out leaves out every position after it.
    const rows = product(positions, cap)
    if (Option.isNone(rows) || out.length + rows.value.length > cap) return Values.OverCap()
    out.push(...rows.value)
  }
  return Values.Finite({ values: out })
}

const valuesAt = (ast: SchemaAST.AST, cap: number, seen: ReadonlySet<SchemaAST.AST>): Values => {
  if (seen.has(ast)) return Values.NotFinite()
  const inside = new Set(seen).add(ast)
  if (SchemaAST.isSuspend(ast)) return valuesAt(ast.thunk(), cap, inside)
  if (!SchemaAST.isUnion(ast)) return valuesMember(ast, cap, inside)
  const all: Array<unknown> = []
  let over = false
  for (const member of ast.types) {
    const values = valuesAt(member, cap, inside)
    if (Values.$is('NotFinite')(values)) return values
    if (Values.$is('OverCap')(values)) over = true
    else all.push(...values.values)
  }
  return over || all.length > cap ? Values.OverCap() : Values.Finite({ values: all })
}

/**
 * Whether `ast`'s own checks say more than a number's kind (an integer, a
 * finite number): a bound, a length, a pattern or a filter the table does not
 * know. Such a check can refuse a value of the right kind.
 */
export const checksBeyondKind = (ast: SchemaAST.AST): boolean =>
  everyCheck(ast.checks).some(
    check =>
      check._tag === 'Filter' &&
      Option.match(readNumericCheck(check), {
        onNone: () => true,
        onSome: NumericCheck.$match({
          Kind: () => false,
          Bound: () => true,
          Between: () => true,
          Refused: () => true,
        }),
      }),
  )

/**
 * The values `ast` admits, where there are at most `cap` of them. The list
 * holds every value the Schema takes, `Option`s aside (a declaration is not
 * opened), and may hold some its checks refuse.
 */
export const valuesOf = (ast: SchemaAST.AST, cap: number): Values => valuesAt(ast, cap, new Set())
