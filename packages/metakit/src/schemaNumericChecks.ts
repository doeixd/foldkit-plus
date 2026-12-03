/** Effect's numeric check metadata. Readers use it to build terms or describe a Schema. */
import { Data, Option, Predicate, type SchemaAST } from 'effect'
import { INTEGER_CHECK_ID } from './intCheck.js'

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
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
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
  'effect/schema/isFinite': () => NumericCheck.Kind({ kind: 'finite' }),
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

/** Read only the numeric sorts and bounds needed to describe an operation's Schema. */
export const readNumericCheck = (check: SchemaAST.Check<unknown>): Option.Option<NumericCheck> => {
  const rep = check.annotations?.representation
  if (rep === undefined || !Object.hasOwn(NUMERIC_CHECKS, rep.id)) return Option.none()
  return Option.some(NUMERIC_CHECKS[rep.id]!(checkFields(rep.payload)))
}
