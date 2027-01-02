/** Effect's numeric check metadata. Readers use it to build terms or describe a Schema. */
import { Data, Option, Predicate, type SchemaAST } from 'effect'
import { FINITE_CHECK_ID, INTEGER_CHECK_ID } from './intCheck.js'
import { append, hasOwn, isFiniteNumber } from './platform.js'

/** The check that admits text with no lone surrogate. */
export const WELL_FORMED_ID = 'metakit/text/wellFormed'

export type Comparison = '>' | '>=' | '<' | '<='

export type NumericCheck = Data.TaggedEnum<{
  readonly Kind: { readonly kind: 'int' | 'finite' }
  readonly Bound: { readonly comparison: Comparison; readonly value: number }
  readonly Between: {
    readonly min: number
    readonly max: number
    readonly exclusiveMin: boolean
    readonly exclusiveMax: boolean
  }
  readonly Refused: { readonly reason: string }
}>

export const NumericCheck = /* @__PURE__ */ Data.taggedEnum<NumericCheck>()

export const finiteNum = (
  payload: Readonly<Record<string, unknown>>,
  key: string,
): number | undefined => {
  const value = payload[key]
  return typeof value === 'number' && isFiniteNumber(value) ? value : undefined
}

const numericBound =
  (comparison: Comparison, key: string) =>
  (payload: Readonly<Record<string, unknown>>): NumericCheck => {
    const value = finiteNum(payload, key)
    return value === undefined
      ? NumericCheck.Refused({ reason: `expected finite numeric "${key}" in payload` })
      : NumericCheck.Bound({ comparison, value })
  }

export const NUMERIC_CHECKS: Readonly<
  Record<string, (payload: Readonly<Record<string, unknown>>) => NumericCheck>
> = {
  [INTEGER_CHECK_ID]: () => NumericCheck.Kind({ kind: 'int' }),
  [FINITE_CHECK_ID]: () => NumericCheck.Kind({ kind: 'finite' }),
  'effect/schema/isGreaterThan': /* @__PURE__ */ numericBound('>', 'exclusiveMinimum'),
  'effect/schema/isGreaterThanOrEqualTo': /* @__PURE__ */ numericBound('>=', 'minimum'),
  'effect/schema/isLessThan': /* @__PURE__ */ numericBound('<', 'exclusiveMaximum'),
  'effect/schema/isLessThanOrEqualTo': /* @__PURE__ */ numericBound('<=', 'maximum'),
  'effect/schema/isBetween': payload => {
    const min = finiteNum(payload, 'minimum')
    const max = finiteNum(payload, 'maximum')
    return min === undefined || max === undefined
      ? NumericCheck.Refused({
          reason: 'expected finite numeric "minimum" and "maximum" in payload',
        })
      : NumericCheck.Between({
          min,
          max,
          exclusiveMin: payload['exclusiveMinimum'] === true,
          exclusiveMax: payload['exclusiveMaximum'] === true,
        })
  },
}

export const checkFields = (payload: unknown): Readonly<Record<string, unknown>> =>
  Predicate.isObject(payload) ? payload : {}

/** The sort the check with representation identity `id` refines a number to (`int`, `finite`); none for any other identity. */
export const numericKindOfId = (id: string): Option.Option<'int' | 'finite'> =>
  hasOwn(NUMERIC_CHECKS, id)
    ? NumericCheck.$match(NUMERIC_CHECKS[id]!({}), {
        Kind: ({ kind }) => Option.some(kind),
        Bound: () => Option.none(),
        Between: () => Option.none(),
        Refused: () => Option.none(),
      })
    : Option.none()

export type TextCheck = Data.TaggedEnum<{
  /** A least or greatest length, or both (`isBetweenLength`): UTF-16 units of text, positions of a list. */
  readonly Length: { readonly min: Option.Option<number>; readonly max: Option.Option<number> }
  readonly Pattern: { readonly source: string; readonly flags: string }
  readonly NoNul: {}
}>

export const TextCheck = /* @__PURE__ */ Data.taggedEnum<TextCheck>()

/**
 * What a check says of a text or a list, where it is a length bound, a pattern
 * or the no-NUL check; none for any other check and for one whose payload
 * lacks what it says. A group is not read: a caller recurses.
 */
export const readTextCheck = (check: SchemaAST.Check<unknown>): Option.Option<TextCheck> => {
  const rep = check.annotations?.representation
  if (rep === undefined) return Option.none()
  const payload = checkFields(rep.payload)
  const bound = (key: string) => Option.fromUndefinedOr(finiteNum(payload, key))
  switch (rep.id) {
    case 'effect/schema/isMinLength':
      return Option.map(bound('minLength'), min =>
        TextCheck.Length({ min: Option.some(min), max: Option.none() }),
      )
    case 'effect/schema/isMaxLength':
      return Option.map(bound('maxLength'), max =>
        TextCheck.Length({ min: Option.none(), max: Option.some(max) }),
      )
    case 'effect/schema/isBetweenLength':
      return Option.flatMap(bound('minimum'), min =>
        Option.map(bound('maximum'), max =>
          TextCheck.Length({ min: Option.some(min), max: Option.some(max) }),
        ),
      )
    case 'effect/schema/isPattern': {
      const { source, flags } = payload
      return typeof source === 'string' && typeof flags === 'string'
        ? Option.some(TextCheck.Pattern({ source, flags }))
        : Option.none()
    }
    case 'metakit/text/noNul':
      return Option.some(TextCheck.NoNul())
    default:
      return Option.none()
  }
}

/** Read only the numeric sorts and bounds needed to describe an operation's Schema. */
export const readNumericCheck = (check: SchemaAST.Check<unknown>): Option.Option<NumericCheck> => {
  const rep = check.annotations?.representation
  if (rep === undefined || !hasOwn(NUMERIC_CHECKS, rep.id)) return Option.none()
  return Option.some(NUMERIC_CHECKS[rep.id]!(checkFields(rep.payload)))
}

export type SqliteTextCheck = Data.TaggedEnum<{
  readonly StartsWith: { readonly value: string }
  readonly EndsWith: { readonly value: string }
  readonly Includes: { readonly value: string }
  readonly MinCodePoints: { readonly value: number }
  readonly MaxCodePoints: { readonly value: number }
  readonly BetweenCodePoints: { readonly min: number; readonly max: number }
}>

export const SqliteTextCheck = /* @__PURE__ */ Data.taggedEnum<SqliteTextCheck>()

/** Built-in string checks whose SQLite semantics diverge from `Schema.String` when NUL is admitted. */
export const readSqliteTextCheck = (
  check: SchemaAST.Check<unknown>,
): Option.Option<SqliteTextCheck> => {
  const rep = check.annotations?.representation
  if (rep === undefined) return Option.none()
  const payload = checkFields(rep.payload)
  switch (rep.id) {
    case 'effect/schema/isStartingWith':
      return typeof payload['startsWith'] === 'string'
        ? Option.some(SqliteTextCheck.StartsWith({ value: payload['startsWith'] }))
        : Option.none()
    case 'effect/schema/isEndingWith':
      return typeof payload['endsWith'] === 'string'
        ? Option.some(SqliteTextCheck.EndsWith({ value: payload['endsWith'] }))
        : Option.none()
    case 'effect/schema/isIncluding':
      return typeof payload['includes'] === 'string'
        ? Option.some(SqliteTextCheck.Includes({ value: payload['includes'] }))
        : Option.none()
    case 'effect/schema/isMinCodePoints': {
      const value = finiteNum(payload, 'minCodePoints')
      return value === undefined
        ? Option.none()
        : Option.some(SqliteTextCheck.MinCodePoints({ value }))
    }
    case 'effect/schema/isMaxCodePoints': {
      const value = finiteNum(payload, 'maxCodePoints')
      return value === undefined
        ? Option.none()
        : Option.some(SqliteTextCheck.MaxCodePoints({ value }))
    }
    case 'effect/schema/isBetweenCodePoints': {
      const min = finiteNum(payload, 'minimum')
      const max = finiteNum(payload, 'maximum')
      return min === undefined || max === undefined
        ? Option.none()
        : Option.some(SqliteTextCheck.BetweenCodePoints({ min, max }))
    }
    default:
      return Option.none()
  }
}

/** Built-in `<` and `<=` bounds declared in `checks` (flattening filter groups). */
export const upperBoundsOf = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<{ readonly comparison: '<' | '<='; readonly value: number }> => {
  const out: Array<{ readonly comparison: '<' | '<='; readonly value: number }> = []
  const visit = (list: ReadonlyArray<SchemaAST.Check<unknown>> | undefined): void => {
    if (list === undefined) return
    for (let at = 0; at < list.length; at++) {
      const check = list[at]!
      if (check._tag === 'FilterGroup') {
        visit(check.checks)
        continue
      }
      const numeric = readNumericCheck(check)
      if (Option.isNone(numeric) || !NumericCheck.$is('Bound')(numeric.value)) continue
      const { comparison, value } = numeric.value
      if (comparison === '<' || comparison === '<=') append(out, { comparison, value })
    }
  }
  visit(checks)
  return out
}
