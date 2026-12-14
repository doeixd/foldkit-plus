/**
 * Bounded bidirectional wire codec (`WireValue`) for cross-process host calls.
 *
 * Carries JSON primitives alongside MetaKit's held value forms (`BigDecimal`,
 * `DateTime.Utc`, `Date`, `Duration`, `Option`, `Set`, `Absent`, `undefined`,
 * `-0`, `NaN`, `Infinity`, `-Infinity`) with explicit tagged escaping for
 * colliding user records, strict resource limits (`maxDepth`, `maxNodes`,
 * `maxStringLength`), rejection of malformed sentinels, and rejection of
 * `__proto__` keys.
 */
import {
  BigDecimal,
  DateTime,
  Duration,
  Effect,
  Option,
  Result,
  Schema,
  SchemaIssue,
  SchemaTransformation,
} from 'effect'
import { Absent } from './absent.js'
import { type ArtifactLimits, DEFAULT_LIMITS } from './artifactLimits.js'
import { DATE_MAX_EPOCH_MILLIS, DATE_MIN_EPOCH_MILLIS } from './heldForms.js'
import { isPlainRecord } from './transitionObserveSchema.js'

export const WIRE_SENTINEL_PREFIX = 'metakit/'
export const WIRE_UNDEFINED_ID = 'metakit/Undefined'
export const WIRE_NON_FINITE_ID = 'metakit/NonFinite'
export const WIRE_ABSENT_ID = 'metakit/Absent'
export const WIRE_OPTION_ID = 'metakit/Option'
export const WIRE_SET_ID = 'metakit/Set'
export const WIRE_BIG_DECIMAL_ID = 'metakit/BigDecimal'
export const WIRE_DATE_TIME_ID = 'metakit/DateTime'
export const WIRE_DATE_ID = 'metakit/Date'
export const WIRE_DURATION_ID = 'metakit/Duration'
export const WIRE_ESCAPE_ID = 'metakit/Escape'

const CANONICAL_BIGINT = /^-?(0|[1-9]\d*)$/

const resolveLimits = (limits?: Partial<ArtifactLimits>): ArtifactLimits => ({
  maxDepth: limits?.maxDepth ?? DEFAULT_LIMITS.maxDepth,
  maxNodes: limits?.maxNodes ?? DEFAULT_LIMITS.maxNodes,
  maxStringLength: limits?.maxStringLength ?? DEFAULT_LIMITS.maxStringLength,
})

interface Budget {
  readonly limits: ArtifactLimits
  nodes: number
}

const checkNode = (budget: Budget, depth: number): string | undefined => {
  if (depth > budget.limits.maxDepth)
    return `depth ${depth} exceeds maxDepth ${budget.limits.maxDepth}`
  budget.nodes += 1
  if (budget.nodes > budget.limits.maxNodes)
    return `nodes ${budget.nodes} exceeds maxNodes ${budget.limits.maxNodes}`
  return undefined
}

const checkString = (budget: Budget, value: string, label: string): string | undefined =>
  value.length > budget.limits.maxStringLength
    ? `${label} length ${value.length} exceeds maxStringLength ${budget.limits.maxStringLength}`
    : undefined

const hasExactKeys = (
  record: Readonly<Record<string, unknown>>,
  expected: ReadonlyArray<string>,
): boolean => {
  const keys = Object.keys(record)
  if (keys.length !== expected.length) return false
  for (const key of expected) {
    if (!Object.hasOwn(record, key)) return false
  }
  return true
}

const isValidEpochMillis = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  !Object.is(value, -0) &&
  value >= DATE_MIN_EPOCH_MILLIS &&
  value <= DATE_MAX_EPOCH_MILLIS

const encodeNonFiniteValue = (
  value: number,
): 'NaN' | 'Infinity' | '-Infinity' | '-0' | undefined => {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Number.POSITIVE_INFINITY) return 'Infinity'
  if (value === Number.NEGATIVE_INFINITY) return '-Infinity'
  if (Object.is(value, -0)) return '-0'
  return undefined
}

const isReservedId = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(WIRE_SENTINEL_PREFIX)

const encodeRecordFields = (
  record: Readonly<Record<string, unknown>>,
  depth: number,
  budget: Budget,
  ancestors: Set<object>,
): Result.Result<Record<string, unknown>, string> => {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(record)) {
    if (key === '__proto__') return Result.fail('wire record key "__proto__" is forbidden')
    const keyErr = checkString(budget, key, 'wire record key')
    if (keyErr !== undefined) return Result.fail(keyErr)
    const encoded = encodeNode(record[key], depth + 1, budget, ancestors)
    if (Result.isFailure(encoded)) return Result.fail(encoded.failure)
    out[key] = encoded.success
  }
  return Result.succeed(out)
}

const encodeNode = (
  value: unknown,
  depth: number,
  budget: Budget,
  ancestors: Set<object>,
): Result.Result<unknown, string> => {
  const limitErr = checkNode(budget, depth)
  if (limitErr !== undefined) return Result.fail(limitErr)

  if (value === undefined) return Result.succeed({ _id: WIRE_UNDEFINED_ID })
  if (value === Absent) return Result.succeed({ _id: WIRE_ABSENT_ID })
  if (value === null || typeof value === 'boolean') return Result.succeed(value)

  if (typeof value === 'string') {
    const strErr = checkString(budget, value, 'wire string')
    return strErr !== undefined ? Result.fail(strErr) : Result.succeed(value)
  }

  if (typeof value === 'number') {
    const marker = encodeNonFiniteValue(value)
    return marker !== undefined
      ? Result.succeed({ _id: WIRE_NON_FINITE_ID, value: marker })
      : Result.succeed(value)
  }

  if (typeof value !== 'object') {
    return Result.fail(`unsupported wire value of type ${typeof value}`)
  }

  if (Option.isOption(value)) {
    if (Option.isNone(value)) return Result.succeed({ _id: WIRE_OPTION_ID, _tag: 'None' })
    const inner = encodeNode(value.value, depth + 1, budget, ancestors)
    if (Result.isFailure(inner)) return inner
    return Result.succeed({ _id: WIRE_OPTION_ID, _tag: 'Some', value: inner.success })
  }

  if (BigDecimal.isBigDecimal(value)) {
    const digits = value.value.toString()
    const strErr = checkString(budget, digits, 'BigDecimal digits')
    if (strErr !== undefined) return Result.fail(strErr)
    if (!Number.isSafeInteger(value.scale)) {
      return Result.fail(`BigDecimal scale ${value.scale} is not a safe integer`)
    }
    return Result.succeed({
      _id: WIRE_BIG_DECIMAL_ID,
      value: digits,
      scale: value.scale === 0 ? 0 : value.scale,
    })
  }

  if (DateTime.isDateTime(value)) {
    if (!DateTime.isUtc(value)) {
      return Result.fail('zoned DateTime is not supported on wire; use DateTime.Utc')
    }
    const ms = DateTime.toEpochMillis(value)
    const normalized = ms === 0 ? 0 : ms
    if (!isValidEpochMillis(normalized)) {
      return Result.fail(`DateTime.Utc epochMillis ${ms} is outside valid range`)
    }
    return Result.succeed({ _id: WIRE_DATE_TIME_ID, epochMillis: normalized })
  }

  if (value instanceof Date) {
    const ms = value.getTime()
    const normalized = ms === 0 ? 0 : ms
    if (!isValidEpochMillis(normalized)) {
      return Result.fail(`Date epochMillis ${ms} is not a valid timestamp`)
    }
    return Result.succeed({ _id: WIRE_DATE_ID, epochMillis: normalized })
  }

  if (Duration.isDuration(value)) {
    return Duration.match(value, {
      onInfinity: () => Result.succeed({ _id: WIRE_DURATION_ID, kind: 'infinity' }),
      onNegativeInfinity: () =>
        Result.succeed({ _id: WIRE_DURATION_ID, kind: 'negative-infinity' }),
      onMillis: millis => {
        if (!Number.isFinite(millis)) {
          return Result.fail(`Duration millis ${millis} is not finite`)
        }
        return Result.succeed({
          _id: WIRE_DURATION_ID,
          kind: 'millis',
          value: millis === 0 ? 0 : millis,
        })
      },
      onNanos: nanos => {
        const text = nanos.toString()
        const strErr = checkString(budget, text, 'Duration nanos')
        return strErr !== undefined
          ? Result.fail(strErr)
          : Result.succeed({ _id: WIRE_DURATION_ID, kind: 'nanos', value: text })
      },
    })
  }

  if (ancestors.has(value)) return Result.fail('cyclic wire value is not supported')
  ancestors.add(value)
  try {
    if (value instanceof Set) {
      const items: Array<unknown> = []
      for (const item of value) {
        const encoded = encodeNode(item, depth + 1, budget, ancestors)
        if (Result.isFailure(encoded)) return Result.fail(encoded.failure)
        items.push(encoded.success)
      }
      return Result.succeed({ _id: WIRE_SET_ID, values: items })
    }

    if (Array.isArray(value)) {
      const items: Array<unknown> = []
      for (let i = 0; i < value.length; i++) {
        const encoded = encodeNode(value[i], depth + 1, budget, ancestors)
        if (Result.isFailure(encoded)) return Result.fail(encoded.failure)
        items.push(encoded.success)
      }
      return Result.succeed(items)
    }

    if (isPlainRecord(value)) {
      const encoded = encodeRecordFields(value, depth, budget, ancestors)
      if (Result.isFailure(encoded)) return Result.fail(encoded.failure)
      if (Object.hasOwn(value, '_id') && isReservedId(value._id)) {
        return Result.succeed({ _id: WIRE_ESCAPE_ID, value: encoded.success })
      }
      return encoded
    }

    return Result.fail('unsupported non-plain object on wire')
  } finally {
    ancestors.delete(value)
  }
}

const decodePlainFields = (
  record: Readonly<Record<string, unknown>>,
  depth: number,
  budget: Budget,
): Result.Result<Record<string, unknown>, string> => {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(record)) {
    if (key === '__proto__') return Result.fail('wire record key "__proto__" is forbidden')
    const keyErr = checkString(budget, key, 'wire record key')
    if (keyErr !== undefined) return Result.fail(keyErr)
    const decoded = decodeNode(record[key], depth + 1, budget)
    if (Result.isFailure(decoded)) return Result.fail(decoded.failure)
    out[key] = decoded.success
  }
  return Result.succeed(out)
}

const decodeSentinel = (
  id: string,
  record: Readonly<Record<string, unknown>>,
  depth: number,
  budget: Budget,
): Result.Result<unknown, string> => {
  switch (id) {
    case WIRE_UNDEFINED_ID:
      return hasExactKeys(record, ['_id'])
        ? Result.succeed(undefined)
        : Result.fail('malformed metakit/Undefined sentinel')

    case WIRE_ABSENT_ID:
      return hasExactKeys(record, ['_id'])
        ? Result.succeed(Absent)
        : Result.fail('malformed metakit/Absent sentinel')

    case WIRE_NON_FINITE_ID: {
      if (!hasExactKeys(record, ['_id', 'value'])) {
        return Result.fail('malformed metakit/NonFinite sentinel')
      }
      switch (record.value) {
        case 'NaN':
          return Result.succeed(Number.NaN)
        case 'Infinity':
          return Result.succeed(Number.POSITIVE_INFINITY)
        case '-Infinity':
          return Result.succeed(Number.NEGATIVE_INFINITY)
        case '-0':
          return Result.succeed(-0)
        default:
          return Result.fail('malformed metakit/NonFinite marker')
      }
    }

    case WIRE_OPTION_ID: {
      const tag = record._tag
      if (tag === 'None') {
        return hasExactKeys(record, ['_id', '_tag'])
          ? Result.succeed(Option.none())
          : Result.fail('malformed metakit/Option None sentinel')
      }
      if (tag === 'Some') {
        if (!hasExactKeys(record, ['_id', '_tag', 'value'])) {
          return Result.fail('malformed metakit/Option Some sentinel')
        }
        return Result.map(decodeNode(record.value, depth + 1, budget), Option.some)
      }
      return Result.fail('malformed metakit/Option _tag')
    }

    case WIRE_SET_ID: {
      if (!hasExactKeys(record, ['_id', 'values']) || !Array.isArray(record.values)) {
        return Result.fail('malformed metakit/Set sentinel')
      }
      const out = new Set<unknown>()
      for (let i = 0; i < record.values.length; i++) {
        const item = decodeNode(record.values[i], depth + 1, budget)
        if (Result.isFailure(item)) return item
        out.add(item.success)
      }
      return Result.succeed(out)
    }

    case WIRE_BIG_DECIMAL_ID: {
      if (
        !hasExactKeys(record, ['_id', 'value', 'scale']) ||
        typeof record.value !== 'string' ||
        typeof record.scale !== 'number' ||
        !Number.isSafeInteger(record.scale) ||
        Object.is(record.scale, -0)
      ) {
        return Result.fail('malformed metakit/BigDecimal sentinel')
      }
      const strErr = checkString(budget, record.value, 'BigDecimal digits')
      if (strErr !== undefined) return Result.fail(strErr)
      if (!CANONICAL_BIGINT.test(record.value)) {
        return Result.fail('malformed metakit/BigDecimal digits')
      }
      return Result.succeed(BigDecimal.make(BigInt(record.value), record.scale))
    }

    case WIRE_DATE_TIME_ID:
      return hasExactKeys(record, ['_id', 'epochMillis']) && isValidEpochMillis(record.epochMillis)
        ? Result.succeed(DateTime.makeUnsafe(record.epochMillis))
        : Result.fail('malformed metakit/DateTime sentinel')

    case WIRE_DATE_ID:
      return hasExactKeys(record, ['_id', 'epochMillis']) && isValidEpochMillis(record.epochMillis)
        ? Result.succeed(new Date(record.epochMillis))
        : Result.fail('malformed metakit/Date sentinel')

    case WIRE_DURATION_ID: {
      const kind = record.kind
      if (kind === 'infinity') {
        return hasExactKeys(record, ['_id', 'kind'])
          ? Result.succeed(Duration.infinity)
          : Result.fail('malformed metakit/Duration sentinel')
      }
      if (kind === 'negative-infinity') {
        return hasExactKeys(record, ['_id', 'kind'])
          ? Result.succeed(Duration.negativeInfinity)
          : Result.fail('malformed metakit/Duration sentinel')
      }
      if (kind === 'millis') {
        return hasExactKeys(record, ['_id', 'kind', 'value']) &&
          typeof record.value === 'number' &&
          Number.isFinite(record.value) &&
          !Object.is(record.value, -0)
          ? Result.succeed(Duration.millis(record.value))
          : Result.fail('malformed metakit/Duration millis sentinel')
      }
      if (kind === 'nanos') {
        if (!hasExactKeys(record, ['_id', 'kind', 'value']) || typeof record.value !== 'string') {
          return Result.fail('malformed metakit/Duration nanos sentinel')
        }
        const strErr = checkString(budget, record.value, 'Duration nanos')
        if (strErr !== undefined) return Result.fail(strErr)
        if (!CANONICAL_BIGINT.test(record.value)) {
          return Result.fail('malformed metakit/Duration nanos digits')
        }
        return Result.succeed(Duration.nanos(BigInt(record.value)))
      }
      return Result.fail('malformed metakit/Duration kind')
    }

    case WIRE_ESCAPE_ID:
      if (!hasExactKeys(record, ['_id', 'value']) || !isPlainRecord(record.value)) {
        return Result.fail('malformed metakit/Escape sentinel')
      }
      return decodePlainFields(record.value, depth + 1, budget)

    default:
      return Result.fail(`unknown wire sentinel "${id}"`)
  }
}

const decodeNode = (
  wire: unknown,
  depth: number,
  budget: Budget,
): Result.Result<unknown, string> => {
  const limitErr = checkNode(budget, depth)
  if (limitErr !== undefined) return Result.fail(limitErr)

  if (wire === null || typeof wire === 'boolean') return Result.succeed(wire)

  if (typeof wire === 'string') {
    const strErr = checkString(budget, wire, 'wire string')
    return strErr !== undefined ? Result.fail(strErr) : Result.succeed(wire)
  }

  if (typeof wire === 'number') {
    if (!Number.isFinite(wire) || Object.is(wire, -0)) {
      return Result.fail(
        `raw non-finite number or -0 (${String(wire)}) is not valid on wire; use metakit/NonFinite`,
      )
    }
    return Result.succeed(wire)
  }

  if (typeof wire !== 'object') {
    return Result.fail(`raw ${typeof wire} is not valid JSON wire data`)
  }

  if (Array.isArray(wire)) {
    const items: Array<unknown> = []
    for (let i = 0; i < wire.length; i++) {
      const item = decodeNode(wire[i], depth + 1, budget)
      if (Result.isFailure(item)) return item
      items.push(item.success)
    }
    return Result.succeed(items)
  }

  if (!isPlainRecord(wire)) {
    return Result.fail('non-plain object is not valid JSON wire data')
  }

  if (Object.hasOwn(wire, '_id') && isReservedId(wire._id)) {
    const idErr = checkString(budget, wire._id, 'wire sentinel _id')
    if (idErr !== undefined) return Result.fail(idErr)
    return decodeSentinel(wire._id, wire, depth, budget)
  }

  return decodePlainFields(wire, depth, budget)
}

/** Encode a runtime value into bounded JSON wire data. */
export const encodeWireValue = (
  value: unknown,
  limits?: Partial<ArtifactLimits>,
): Result.Result<unknown, string> =>
  encodeNode(value, 0, { limits: resolveLimits(limits), nodes: 0 }, new Set())

/** Decode bounded JSON wire data into a runtime value. */
export const decodeWireValue = (
  wire: unknown,
  limits?: Partial<ArtifactLimits>,
): Result.Result<unknown, string> =>
  decodeNode(wire, 0, { limits: resolveLimits(limits), nodes: 0 })

/** Construct a bounded bidirectional `WireValue` `Schema.Codec` with the given resource limits. */
export const wireValueSchema = (
  limits?: Partial<ArtifactLimits>,
): Schema.Codec<unknown, unknown> => {
  const resolved = resolveLimits(limits)
  return Schema.Unknown.pipe(
    Schema.decodeTo(
      Schema.Unknown,
      SchemaTransformation.transformEffect({
        decode: wire => {
          const decoded = decodeWireValue(wire, resolved)
          return Result.isSuccess(decoded)
            ? Effect.succeed(decoded.success)
            : Effect.fail(new SchemaIssue.InvalidValue({ message: decoded.failure }, wire))
        },
        encode: value => {
          const encoded = encodeWireValue(value, resolved)
          return Result.isSuccess(encoded)
            ? Effect.succeed(encoded.success)
            : Effect.fail(new SchemaIssue.InvalidValue({ message: encoded.failure }, value))
        },
      }),
    ),
  )
}

/** Default bounded `WireValue` `Schema.Codec` using `DEFAULT_LIMITS`. */
export const WireValue: Schema.Codec<unknown, unknown> = wireValueSchema()

/** Structural equality over decoded wire values (distinguishing `-0`/`0`, `NaN === NaN`, `Set`, `Option`, `BigDecimal`, `DateTime.Utc`, `Date`, `Duration`, `Absent`). */
export const wireValuesEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false

  if (Option.isOption(a) || Option.isOption(b)) {
    if (!Option.isOption(a) || !Option.isOption(b)) return false
    if (Option.isNone(a) && Option.isNone(b)) return true
    return Option.isSome(a) && Option.isSome(b) && wireValuesEqual(a.value, b.value)
  }

  if (BigDecimal.isBigDecimal(a) || BigDecimal.isBigDecimal(b)) {
    return (
      BigDecimal.isBigDecimal(a) &&
      BigDecimal.isBigDecimal(b) &&
      a.value === b.value &&
      a.scale === b.scale
    )
  }

  if (DateTime.isDateTime(a) || DateTime.isDateTime(b)) {
    return (
      DateTime.isDateTime(a) &&
      DateTime.isDateTime(b) &&
      DateTime.isUtc(a) &&
      DateTime.isUtc(b) &&
      DateTime.toEpochMillis(a) === DateTime.toEpochMillis(b)
    )
  }

  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime())
  }

  if (Duration.isDuration(a) || Duration.isDuration(b)) {
    if (!Duration.isDuration(a) || !Duration.isDuration(b)) return false
    return Duration.equals(a, b)
  }

  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false
    const left = Array.from(a)
    const right = Array.from(b)
    return left.every((item, index) => wireValuesEqual(item, right[index]))
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, index) => wireValuesEqual(item, b[index]))
  }

  if (!isPlainRecord(a) || !isPlainRecord(b)) return false
  const keysA = Object.keys(a)
  if (keysA.length !== Object.keys(b).length) return false
  return keysA.every(key => Object.hasOwn(b, key) && wireValuesEqual(a[key], b[key]))
}
