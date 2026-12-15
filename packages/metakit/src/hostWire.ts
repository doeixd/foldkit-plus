/**
 * Bounded bidirectional wire codec (`WireValue`) for cross-process host calls.
 *
 * Carries JSON primitives alongside MetaKit's held value forms (`BigInt`,
 * `BigDecimal`, `DateTime.Utc`, `Date`, `Duration`, `Option`, `Set`, `Absent`,
 * `undefined`, `-0`, `NaN`, `Infinity`, `-Infinity`) with explicit tagged
 * escaping for colliding user records, strict resource limits (`maxDepth`,
 * `maxNodes`, `maxStringLength`), rejection of malformed sentinels, and
 * rejection of `__proto__` keys.
 */
import {
  BigDecimal,
  DateTime,
  Duration,
  Effect,
  Match,
  Option,
  Result,
  Schema,
  SchemaIssue,
  SchemaTransformation,
} from 'effect'
import { Absent } from './absent.js'
import { type ArtifactLimits, DEFAULT_LIMITS } from './artifactLimits.js'
import { isPlainRecord } from './transitionObserveSchema.js'

// ECMAScript TimeClip bounds for valid JavaScript `Date` / `DateTime.Utc` timestamps.
const DATE_MIN_EPOCH_MILLIS = -8_640_000_000_000_000
const DATE_MAX_EPOCH_MILLIS = 8_640_000_000_000_000
const WireOptionTagSchema = Schema.Literals(['None', 'Some'])
const decodeWireOptionTag = Schema.decodeUnknownOption(WireOptionTagSchema)

export const WIRE_SENTINEL_PREFIX = 'metakit/'
export const WIRE_UNDEFINED_ID = 'metakit/Undefined'
export const WIRE_NON_FINITE_ID = 'metakit/NonFinite'
export const WIRE_ABSENT_ID = 'metakit/Absent'
export const WIRE_OPTION_ID = 'metakit/Option'
export const WIRE_SET_ID = 'metakit/Set'
export const WIRE_BIG_INT_ID = 'metakit/BigInt'
export const WIRE_BIG_DECIMAL_ID = 'metakit/BigDecimal'
export const WIRE_DATE_TIME_ID = 'metakit/DateTime'
export const WIRE_DATE_ID = 'metakit/Date'
export const WIRE_DURATION_ID = 'metakit/Duration'
export const WIRE_ESCAPE_ID = 'metakit/Escape'

const CANONICAL_BIGINT = /^-?(0|[1-9]\d*)$/
const ok = Result.succeed
const fail = Result.fail
const malformed = (name: string) => fail(`malformed metakit/${name} sentinel`)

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
    ? `${label} (${value.length}) exceeds maxStringLength ${budget.limits.maxStringLength}`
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
    if (key === '__proto__') return fail('wire record key "__proto__" is forbidden')
    const keyErr = checkString(budget, key, 'wire record key')
    if (keyErr !== undefined) return fail(keyErr)
    const encoded = encodeNode(record[key], depth + 1, budget, ancestors)
    if (Result.isFailure(encoded)) return fail(encoded.failure)
    out[key] = encoded.success
  }
  return ok(out)
}

const encodeNode = (
  value: unknown,
  depth: number,
  budget: Budget,
  ancestors: Set<object>,
): Result.Result<unknown, string> => {
  const limitErr = checkNode(budget, depth)
  if (limitErr !== undefined) return fail(limitErr)

  if (value === undefined) return ok({ _id: WIRE_UNDEFINED_ID })
  if (value === Absent) return ok({ _id: WIRE_ABSENT_ID })
  if (value === null || typeof value === 'boolean') return ok(value)

  if (typeof value === 'string') {
    const strErr = checkString(budget, value, 'wire string')
    return strErr !== undefined ? fail(strErr) : ok(value)
  }

  if (typeof value === 'number') {
    const marker = encodeNonFiniteValue(value)
    return marker !== undefined ? ok({ _id: WIRE_NON_FINITE_ID, value: marker }) : ok(value)
  }

  if (typeof value === 'bigint') {
    const digits = value.toString()
    const strErr = checkString(budget, digits, 'BigInt digits')
    return strErr !== undefined ? fail(strErr) : ok({ _id: WIRE_BIG_INT_ID, value: digits })
  }

  if (typeof value !== 'object') {
    return fail(`unsupported wire value of type ${typeof value}`)
  }

  if (Option.isOption(value)) {
    if (Option.isNone(value)) return ok({ _id: WIRE_OPTION_ID, _tag: 'None' })
    const inner = encodeNode(value.value, depth + 1, budget, ancestors)
    if (Result.isFailure(inner)) return inner
    return ok({ _id: WIRE_OPTION_ID, _tag: 'Some', value: inner.success })
  }

  if (BigDecimal.isBigDecimal(value)) {
    const digits = value.value.toString()
    const strErr = checkString(budget, digits, 'BigDecimal digits')
    if (strErr !== undefined) return fail(strErr)
    if (!Number.isSafeInteger(value.scale)) {
      return fail(`BigDecimal scale ${value.scale} is not a safe integer`)
    }
    return ok({
      _id: WIRE_BIG_DECIMAL_ID,
      value: digits,
      scale: value.scale === 0 ? 0 : value.scale,
    })
  }

  if (DateTime.isDateTime(value)) {
    if (!DateTime.isUtc(value)) {
      return fail('zoned DateTime is not supported on wire; use DateTime.Utc')
    }
    const ms = DateTime.toEpochMillis(value)
    const normalized = ms === 0 ? 0 : ms
    if (!isValidEpochMillis(normalized)) {
      return fail(`DateTime.Utc epochMillis ${ms} is outside valid range`)
    }
    return ok({ _id: WIRE_DATE_TIME_ID, epochMillis: normalized })
  }

  if (value instanceof Date) {
    const ms = value.getTime()
    const normalized = ms === 0 ? 0 : ms
    if (!isValidEpochMillis(normalized)) {
      return fail(`Date epochMillis ${ms} is not a valid timestamp`)
    }
    return ok({ _id: WIRE_DATE_ID, epochMillis: normalized })
  }

  if (Duration.isDuration(value)) {
    return Duration.match(value, {
      onInfinity: () => ok({ _id: WIRE_DURATION_ID, kind: 'infinity' }),
      onNegativeInfinity: () => ok({ _id: WIRE_DURATION_ID, kind: 'negative-infinity' }),
      onMillis: millis =>
        Number.isFinite(millis)
          ? ok({ _id: WIRE_DURATION_ID, kind: 'millis', value: millis === 0 ? 0 : millis })
          : fail(`Duration millis ${millis} is not finite`),
      onNanos: nanos => {
        const text = nanos.toString()
        const strErr = checkString(budget, text, 'Duration nanos')
        return strErr !== undefined
          ? fail(strErr)
          : ok({ _id: WIRE_DURATION_ID, kind: 'nanos', value: text })
      },
    })
  }

  if (ancestors.has(value)) return fail('cyclic wire value is not supported')
  ancestors.add(value)
  try {
    if (value instanceof Set) {
      const items: Array<unknown> = []
      for (const item of value) {
        const encoded = encodeNode(item, depth + 1, budget, ancestors)
        if (Result.isFailure(encoded)) return encoded
        items.push(encoded.success)
      }
      return ok({ _id: WIRE_SET_ID, values: items })
    }

    if (Array.isArray(value)) {
      const items: Array<unknown> = []
      for (let i = 0; i < value.length; i++) {
        const encoded = encodeNode(value[i], depth + 1, budget, ancestors)
        if (Result.isFailure(encoded)) return encoded
        items.push(encoded.success)
      }
      return ok(items)
    }

    if (isPlainRecord(value)) {
      const encoded = encodeRecordFields(value, depth, budget, ancestors)
      if (Result.isFailure(encoded)) return encoded
      if (Object.hasOwn(value, '_id') && isReservedId(value._id)) {
        return ok({ _id: WIRE_ESCAPE_ID, value: encoded.success })
      }
      return encoded
    }

    return fail('unsupported non-plain object on wire')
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
    if (key === '__proto__') return fail('wire record key "__proto__" is forbidden')
    const keyErr = checkString(budget, key, 'wire record key')
    if (keyErr !== undefined) return fail(keyErr)
    const decoded = decodeNode(record[key], depth + 1, budget)
    if (Result.isFailure(decoded)) return fail(decoded.failure)
    out[key] = decoded.success
  }
  return ok(out)
}

const decodeSentinel = (
  id: string,
  record: Readonly<Record<string, unknown>>,
  depth: number,
  budget: Budget,
): Result.Result<unknown, string> => {
  switch (id) {
    case WIRE_UNDEFINED_ID:
      return hasExactKeys(record, ['_id']) ? ok(undefined) : malformed('Undefined')

    case WIRE_ABSENT_ID:
      return hasExactKeys(record, ['_id']) ? ok(Absent) : malformed('Absent')

    case WIRE_NON_FINITE_ID: {
      if (!hasExactKeys(record, ['_id', 'value'])) return malformed('NonFinite')
      switch (record.value) {
        case 'NaN':
          return ok(Number.NaN)
        case 'Infinity':
          return ok(Number.POSITIVE_INFINITY)
        case '-Infinity':
          return ok(Number.NEGATIVE_INFINITY)
        case '-0':
          return ok(-0)
        default:
          return fail('malformed metakit/NonFinite marker')
      }
    }

    case WIRE_OPTION_ID:
      return Option.match(decodeWireOptionTag(record._tag), {
        onNone: () => fail('malformed metakit/Option _tag'),
        onSome: tag =>
          Match.value(tag).pipe(
            Match.when('None', () =>
              hasExactKeys(record, ['_id', '_tag']) ? ok(Option.none()) : malformed('Option None'),
            ),
            Match.when('Some', () =>
              hasExactKeys(record, ['_id', '_tag', 'value'])
                ? Result.map(decodeNode(record.value, depth + 1, budget), Option.some)
                : malformed('Option Some'),
            ),
            Match.exhaustive,
          ),
      })

    case WIRE_SET_ID: {
      if (!hasExactKeys(record, ['_id', 'values']) || !Array.isArray(record.values)) {
        return malformed('Set')
      }
      const out = new Set<unknown>()
      for (let i = 0; i < record.values.length; i++) {
        const item = decodeNode(record.values[i], depth + 1, budget)
        if (Result.isFailure(item)) return item
        out.add(item.success)
      }
      return ok(out)
    }

    case WIRE_BIG_INT_ID: {
      if (!hasExactKeys(record, ['_id', 'value']) || typeof record.value !== 'string') {
        return malformed('BigInt')
      }
      const strErr = checkString(budget, record.value, 'BigInt digits')
      if (strErr !== undefined) return fail(strErr)
      if (!CANONICAL_BIGINT.test(record.value)) return fail('malformed metakit/BigInt digits')
      return ok(BigInt(record.value))
    }

    case WIRE_BIG_DECIMAL_ID: {
      if (
        !hasExactKeys(record, ['_id', 'value', 'scale']) ||
        typeof record.value !== 'string' ||
        typeof record.scale !== 'number' ||
        !Number.isSafeInteger(record.scale) ||
        Object.is(record.scale, -0)
      ) {
        return malformed('BigDecimal')
      }
      const strErr = checkString(budget, record.value, 'BigDecimal digits')
      if (strErr !== undefined) return fail(strErr)
      if (!CANONICAL_BIGINT.test(record.value)) return fail('malformed metakit/BigDecimal digits')
      return ok(BigDecimal.make(BigInt(record.value), record.scale))
    }

    case WIRE_DATE_TIME_ID:
      return hasExactKeys(record, ['_id', 'epochMillis']) && isValidEpochMillis(record.epochMillis)
        ? ok(DateTime.makeUnsafe(record.epochMillis))
        : malformed('DateTime')

    case WIRE_DATE_ID:
      return hasExactKeys(record, ['_id', 'epochMillis']) && isValidEpochMillis(record.epochMillis)
        ? ok(new Date(record.epochMillis))
        : malformed('Date')

    case WIRE_DURATION_ID: {
      const kind = record.kind
      if (kind === 'infinity' || kind === 'negative-infinity') {
        return hasExactKeys(record, ['_id', 'kind'])
          ? ok(kind === 'infinity' ? Duration.infinity : Duration.negativeInfinity)
          : malformed('Duration')
      }
      if (kind === 'millis') {
        return hasExactKeys(record, ['_id', 'kind', 'value']) &&
          typeof record.value === 'number' &&
          Number.isFinite(record.value) &&
          !Object.is(record.value, -0)
          ? ok(Duration.millis(record.value))
          : malformed('Duration millis')
      }
      if (kind === 'nanos') {
        if (!hasExactKeys(record, ['_id', 'kind', 'value']) || typeof record.value !== 'string') {
          return malformed('Duration nanos')
        }
        const strErr = checkString(budget, record.value, 'Duration nanos')
        if (strErr !== undefined) return fail(strErr)
        if (!CANONICAL_BIGINT.test(record.value))
          return fail('malformed metakit/Duration nanos digits')
        return ok(Duration.nanos(BigInt(record.value)))
      }
      return fail('malformed metakit/Duration kind')
    }

    case WIRE_ESCAPE_ID:
      if (!hasExactKeys(record, ['_id', 'value']) || !isPlainRecord(record.value)) {
        return malformed('Escape')
      }
      return decodePlainFields(record.value, depth + 1, budget)

    default:
      return fail(`unknown wire sentinel "${id}"`)
  }
}

const decodeNode = (
  wire: unknown,
  depth: number,
  budget: Budget,
): Result.Result<unknown, string> => {
  const limitErr = checkNode(budget, depth)
  if (limitErr !== undefined) return fail(limitErr)

  if (wire === null || typeof wire === 'boolean') return ok(wire)

  if (typeof wire === 'string') {
    const strErr = checkString(budget, wire, 'wire string')
    return strErr !== undefined ? fail(strErr) : ok(wire)
  }

  if (typeof wire === 'number') {
    if (!Number.isFinite(wire) || Object.is(wire, -0)) {
      return fail(
        `raw non-finite number or -0 (${String(wire)}) is not valid on wire; use metakit/NonFinite`,
      )
    }
    return ok(wire)
  }

  if (typeof wire !== 'object') return fail(`raw ${typeof wire} is not valid JSON wire data`)

  if (Array.isArray(wire)) {
    const items: Array<unknown> = []
    for (let i = 0; i < wire.length; i++) {
      const item = decodeNode(wire[i], depth + 1, budget)
      if (Result.isFailure(item)) return item
      items.push(item.success)
    }
    return ok(items)
  }

  if (!isPlainRecord(wire)) return fail('non-plain object is not valid JSON wire data')

  if (Object.hasOwn(wire, '_id') && isReservedId(wire._id)) {
    const idErr = checkString(budget, wire._id, 'wire sentinel _id')
    if (idErr !== undefined) return fail(idErr)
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

const resultToSchemaEffect = (
  result: Result.Result<unknown, string>,
  input: unknown,
): Effect.Effect<unknown, SchemaIssue.Issue> =>
  Result.isSuccess(result)
    ? Effect.succeed(result.success)
    : Effect.fail(new SchemaIssue.InvalidValue({ message: result.failure }, input))

/** Construct a bounded bidirectional `WireValue` `Schema.Codec` with the given resource limits. */
export const wireValueSchema = (
  limits?: Partial<ArtifactLimits>,
): Schema.Codec<unknown, unknown> => {
  const resolved = resolveLimits(limits)
  return Schema.Unknown.pipe(
    Schema.decodeTo(
      Schema.Unknown,
      SchemaTransformation.transformEffect({
        decode: wire => resultToSchemaEffect(decodeWireValue(wire, resolved), wire),
        encode: value => resultToSchemaEffect(encodeWireValue(value, resolved), value),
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

  const aIsOption = Option.isOption(a)
  const bIsOption = Option.isOption(b)
  if (aIsOption || bIsOption) {
    if (!aIsOption || !bIsOption) return false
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
    const right = Array.from(b)
    const matched = new Array<boolean>(right.length).fill(false)
    for (const item of a) {
      const idx = right.findIndex((cand, i) => !matched[i] && wireValuesEqual(item, cand))
      if (idx === -1) return false
      matched[idx] = true
    }
    return true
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
