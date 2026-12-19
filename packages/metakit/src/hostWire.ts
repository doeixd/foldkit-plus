/** Bounded bidirectional JSON wire codec (`WireValue`) for cross-process host calls. */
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

const DATE_MAX_MS = 8_640_000_000_000_000
const MAX_BIGINT_DIGITS = 1_024
const WIRE_OPTION_TAG = Schema.Literals(['None', 'Some'])
const decodeOptionTag = Schema.decodeUnknownOption(WIRE_OPTION_TAG)

const WIRE_SENTINEL_PREFIX = 'metakit/'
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

const checkDigits = (budget: Budget, value: string, label: string): string | undefined => {
  const max = Math.min(budget.limits.maxStringLength, MAX_BIGINT_DIGITS)
  const len = value.startsWith('-') ? value.length - 1 : value.length
  return len > max ? `${label} (${len}) exceeds ${max}` : undefined
}

const decodeBigIntText = (
  value: unknown,
  budget: Budget,
  label: string,
): Result.Result<bigint, string> => {
  if (typeof value !== 'string') return fail(`malformed metakit/${label}`)
  const err = checkDigits(budget, value, label)
  if (err !== undefined) return fail(err)
  return CANONICAL_BIGINT.test(value) ? ok(BigInt(value)) : fail(`malformed metakit/${label}`)
}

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
  value >= -DATE_MAX_MS &&
  value <= DATE_MAX_MS

const NON_FINITE: Readonly<Record<string, number>> = {
  NaN: Number.NaN,
  Infinity: Number.POSITIVE_INFINITY,
  '-Infinity': Number.NEGATIVE_INFINITY,
  '-0': -0,
}

const encodeNonFinite = (v: number): string | undefined => {
  if (Number.isNaN(v)) return 'NaN'
  if (v === Number.POSITIVE_INFINITY) return 'Infinity'
  if (v === Number.NEGATIVE_INFINITY) return '-Infinity'
  return Object.is(v, -0) ? '-0' : undefined
}

const isReservedId = (v: unknown): v is string =>
  typeof v === 'string' && v.startsWith(WIRE_SENTINEL_PREFIX)

const encodeItems = (
  items: Iterable<unknown>,
  depth: number,
  budget: Budget,
  ancestors: Set<object>,
): Result.Result<Array<unknown>, string> => {
  const out: Array<unknown> = []
  for (const item of items) {
    const encoded = encodeNode(item, depth + 1, budget, ancestors)
    if (Result.isFailure(encoded)) return fail(encoded.failure)
    out.push(encoded.success)
  }
  return ok(out)
}

const decodeItems = (
  items: ReadonlyArray<unknown>,
  depth: number,
  budget: Budget,
): Result.Result<Array<unknown>, string> => {
  const out: Array<unknown> = []
  for (let i = 0; i < items.length; i++) {
    const item = decodeNode(items[i], depth + 1, budget)
    if (Result.isFailure(item)) return fail(item.failure)
    out.push(item.success)
  }
  return ok(out)
}

const encodeRecordFields = (
  record: Readonly<Record<string, unknown>>,
  depth: number,
  budget: Budget,
  ancestors: Set<object>,
): Result.Result<Record<string, unknown>, string> => {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(record)) {
    if (key === '__proto__') return fail('wire record key "__proto__" is forbidden')
    const err = checkString(budget, key, 'wire record key')
    if (err !== undefined) return fail(err)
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
    const marker = encodeNonFinite(value)
    return marker !== undefined ? ok({ _id: WIRE_NON_FINITE_ID, value: marker }) : ok(value)
  }

  if (typeof value === 'bigint') {
    const digits = value.toString()
    const err = checkDigits(budget, digits, 'BigInt digits')
    return err !== undefined ? fail(err) : ok({ _id: WIRE_BIG_INT_ID, value: digits })
  }

  if (typeof value !== 'object') return fail(`unsupported wire value of type ${typeof value}`)

  if (Option.isOption(value)) {
    if (Option.isNone(value)) return ok({ _id: WIRE_OPTION_ID, _tag: 'None' })
    const inner = encodeNode(value.value, depth + 1, budget, ancestors)
    if (Result.isFailure(inner)) return inner
    return ok({ _id: WIRE_OPTION_ID, _tag: 'Some', value: inner.success })
  }

  if (BigDecimal.isBigDecimal(value)) {
    const digits = value.value.toString()
    const err = checkDigits(budget, digits, 'BigDecimal digits')
    if (err !== undefined) return fail(err)
    if (!Number.isSafeInteger(value.scale)) return fail(`invalid BigDecimal scale ${value.scale}`)
    return ok({
      _id: WIRE_BIG_DECIMAL_ID,
      value: digits,
      scale: value.scale === 0 ? 0 : value.scale,
    })
  }

  if (DateTime.isDateTime(value)) {
    if (!DateTime.isUtc(value)) return fail('zoned DateTime is not supported on wire')
    const ms = DateTime.toEpochMillis(value)
    const normalized = ms === 0 ? 0 : ms
    return isValidEpochMillis(normalized)
      ? ok({ _id: WIRE_DATE_TIME_ID, epochMillis: normalized })
      : fail(`DateTime.Utc epochMillis ${ms} is outside valid range`)
  }

  if (value instanceof Date) {
    const ms = value.getTime()
    const normalized = ms === 0 ? 0 : ms
    return isValidEpochMillis(normalized)
      ? ok({ _id: WIRE_DATE_ID, epochMillis: normalized })
      : fail(`Date epochMillis ${ms} is not a valid timestamp`)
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
        const err = checkDigits(budget, text, 'Duration nanos')
        return err !== undefined
          ? fail(err)
          : ok({ _id: WIRE_DURATION_ID, kind: 'nanos', value: text })
      },
    })
  }

  if (ancestors.has(value)) return fail('cyclic wire value is not supported')
  ancestors.add(value)
  try {
    if (value instanceof Set) {
      const encoded = encodeItems(value, depth, budget, ancestors)
      if (Result.isFailure(encoded)) return encoded
      const items = encoded.success
      return ok({ _id: WIRE_SET_ID, values: items })
    }

    if (Array.isArray(value)) return encodeItems(value, depth, budget, ancestors)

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

    case WIRE_NON_FINITE_ID:
      if (!hasExactKeys(record, ['_id', 'value'])) return malformed('NonFinite')
      return typeof record.value === 'string' && Object.hasOwn(NON_FINITE, record.value)
        ? ok(NON_FINITE[record.value])
        : fail('malformed metakit/NonFinite marker')

    case WIRE_OPTION_ID:
      return Option.match(decodeOptionTag(record._tag), {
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

    case WIRE_SET_ID:
      if (!hasExactKeys(record, ['_id', 'values']) || !Array.isArray(record.values)) {
        return malformed('Set')
      }
      return Result.map(decodeItems(record.values, depth, budget), items => new Set(items))

    case WIRE_BIG_INT_ID:
      return hasExactKeys(record, ['_id', 'value'])
        ? decodeBigIntText(record.value, budget, 'BigInt digits')
        : malformed('BigInt')

    case WIRE_BIG_DECIMAL_ID: {
      const scale = record.scale
      if (
        !hasExactKeys(record, ['_id', 'value', 'scale']) ||
        typeof scale !== 'number' ||
        !Number.isSafeInteger(scale) ||
        Object.is(scale, -0)
      ) {
        return malformed('BigDecimal')
      }
      return Result.map(decodeBigIntText(record.value, budget, 'BigDecimal digits'), v =>
        BigDecimal.make(v, scale),
      )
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
      const { kind } = record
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
        return hasExactKeys(record, ['_id', 'kind', 'value'])
          ? Result.map(decodeBigIntText(record.value, budget, 'Duration nanos'), Duration.nanos)
          : malformed('Duration nanos')
      }
      return fail('malformed metakit/Duration kind')
    }

    case WIRE_ESCAPE_ID:
      return hasExactKeys(record, ['_id', 'value']) && isPlainRecord(record.value)
        ? decodePlainFields(record.value, depth + 1, budget)
        : malformed('Escape')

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
      return fail(`raw non-finite or -0 (${String(wire)}) is invalid on wire`)
    }
    return ok(wire)
  }

  if (typeof wire !== 'object') return fail(`raw ${typeof wire} is not valid JSON wire data`)

  if (Array.isArray(wire)) return decodeItems(wire, depth, budget)

  if (!isPlainRecord(wire)) return fail('non-plain object is not valid JSON wire data')

  if (Object.hasOwn(wire, '_id') && isReservedId(wire._id)) {
    const idErr = checkString(budget, wire._id, 'wire sentinel _id')
    if (idErr !== undefined) return fail(idErr)
    return decodeSentinel(wire._id, wire, depth, budget)
  }

  return decodePlainFields(wire, depth, budget)
}

/** Encode a runtime value to bounded JSON wire data. */
export const encodeWireValue = (
  value: unknown,
  limits?: Partial<ArtifactLimits>,
): Result.Result<unknown, string> =>
  encodeNode(value, 0, { limits: resolveLimits(limits), nodes: 0 }, new Set())

/** Decode bounded JSON wire data to a runtime value. */
export const decodeWireValue = (
  wire: unknown,
  limits?: Partial<ArtifactLimits>,
): Result.Result<unknown, string> =>
  decodeNode(wire, 0, { limits: resolveLimits(limits), nodes: 0 })

const toSchemaEffect = (
  res: Result.Result<unknown, string>,
  input: unknown,
): Effect.Effect<unknown, SchemaIssue.Issue> =>
  Result.isSuccess(res)
    ? Effect.succeed(res.success)
    : Effect.fail(new SchemaIssue.InvalidValue({ message: res.failure }, input))

/** Bounded `WireValue` `Schema.Codec` with optional resource limits. */
export const wireValueSchema = (
  limits?: Partial<ArtifactLimits>,
): Schema.Codec<unknown, unknown> => {
  const resolved = resolveLimits(limits)
  return Schema.Unknown.pipe(
    Schema.decodeTo(
      Schema.Unknown,
      SchemaTransformation.transformEffect({
        decode: wire => toSchemaEffect(decodeWireValue(wire, resolved), wire),
        encode: value => toSchemaEffect(encodeWireValue(value, resolved), value),
      }),
    ),
  )
}

/** Default `WireValue` `Schema.Codec` using `DEFAULT_LIMITS`. */
export const WireValue: Schema.Codec<unknown, unknown> = wireValueSchema()

const wireBucketKey = (v: unknown, d: number): string => {
  if (v === null) return 'n'
  if (typeof v === 'number') return Object.is(v, -0) ? 'd:-0' : `d:${v}`
  if (typeof v !== 'object') return `${typeof v}:${String(v)}`
  if (d >= 2) return '_'
  if (Option.isOption(v)) return Option.isNone(v) ? 'O:N' : `O:S:${wireBucketKey(v.value, d + 1)}`
  if (BigDecimal.isBigDecimal(v)) return `BD:${v.value}:${v.scale}`
  if (DateTime.isDateTime(v)) return `DT:${DateTime.isUtc(v) ? DateTime.toEpochMillis(v) : 'z'}`
  if (v instanceof Date) return `D:${v.getTime()}`
  if (Duration.isDuration(v)) return 'Du'
  if (v instanceof Set) return `S:${v.size}`
  if (Array.isArray(v)) return `A:${v.length}:${v.length > 0 ? wireBucketKey(v[0], d + 1) : ''}`
  if (isPlainRecord(v)) {
    const ks = Object.keys(v).sort()
    return `R:${ks.length}:${ks.map(k => `${k}=${wireBucketKey(v[k], d + 1)}`).join(',')}`
  }
  return '?'
}

/** Structural equality over decoded wire values. */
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
    return Duration.isDuration(a) && Duration.isDuration(b) && Duration.equals(a, b)
  }

  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false
    const buckets = new Map<string, Array<unknown>>()
    for (const item of b) {
      const k = wireBucketKey(item, 0)
      const list = buckets.get(k)
      if (list !== undefined) list.push(item)
      else buckets.set(k, [item])
    }
    for (const item of a) {
      const list = buckets.get(wireBucketKey(item, 0))
      if (list === undefined) return false
      const idx = list.findIndex(cand => wireValuesEqual(item, cand))
      if (idx === -1) return false
      list.splice(idx, 1)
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
