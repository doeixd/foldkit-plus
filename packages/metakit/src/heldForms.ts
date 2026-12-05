/**
 * Single kernel table of Effect host value types (`Option`, `DateTime.Utc`,
 * `Date`, `Duration`, `BigDecimal`, `ReadonlySet`, `HashSet`) mapped to the
 * scalar/list representations readers already evaluate, plus explicit refusals
 * for unsupported host types (`DateTime.Zoned`, `TimeZone`, `BigInt`, `Rational`).
 */
import {
  BigDecimal,
  Data,
  DateTime,
  Duration,
  HashSet,
  Option,
  Predicate,
  Result,
  SchemaAST,
} from 'effect'
import { absenceOf, readAbsent, type AbsenceInfo } from './absence.js'
import { optionInner } from './absenceShape.js'
import * as Node from './node.js'

/** Earliest valid JavaScript `Date` / `DateTime.Utc` timestamp in epoch milliseconds. */
export const DATE_MIN_EPOCH_MILLIS = -8_640_000_000_000_000

/** Latest valid JavaScript `Date` / `DateTime.Utc` timestamp in epoch milliseconds. */
export const DATE_MAX_EPOCH_MILLIS = 8_640_000_000_000_000

const NANOS_PER_MILLI = 1_000_000n
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER)
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER)
/** `10^16 > Number.MAX_SAFE_INTEGER`, so any non-zero integer scaled by `>= 16` overflows. */
const MAX_SAFE_POWER_OF_TEN = 16
const DOMAIN_ANNOTATION_KEY = 'metakit/domain'

/** A host-level Effect value form recognized by MetaKit's kernel. */
export type HeldForm =
  | {
      readonly _tag: 'Option'
      readonly inner: SchemaAST.AST
      readonly absence: AbsenceInfo
    }
  | {
      readonly _tag: 'Timestamp'
      readonly kind: 'DateTimeUtc' | 'Date'
    }
  | {
      readonly _tag: 'Duration'
    }
  | {
      readonly _tag: 'BigDecimal'
      /** Declared fixed decimal scale from `metakit/domain` (`decimal` or `money`), if present. */
      readonly scale: Option.Option<number>
    }
  | {
      readonly _tag: 'Set'
      readonly kind: 'ReadonlySet' | 'HashSet'
      readonly element: SchemaAST.AST
    }
  | {
      readonly _tag: 'Refused'
      readonly name: string
      readonly reason: string
    }

export const HeldForm = Data.taggedEnum<HeldForm>()

const unwrapSuspend = (
  ast: SchemaAST.AST,
): readonly [target: SchemaAST.AST, wrappers: ReadonlyArray<SchemaAST.AST>] => {
  let current = ast
  const wrappers: Array<SchemaAST.AST> = []
  let seen: Set<SchemaAST.AST> | undefined
  while (SchemaAST.isSuspend(current)) {
    if (seen?.has(current)) return [current, wrappers]
    seen ??= new Set()
    seen.add(current)
    wrappers.push(current)
    current = current.thunk()
  }
  return [current, wrappers]
}

const scaleFromAnnotation = (ann: unknown): Option.Option<number> => {
  if (!Predicate.isObject(ann) || !(DOMAIN_ANNOTATION_KEY in ann)) return Option.none()
  const domain = ann[DOMAIN_ANNOTATION_KEY]
  if (
    Predicate.isObject(domain) &&
    (domain['kind'] === 'decimal' || domain['kind'] === 'money') &&
    typeof domain['scale'] === 'number' &&
    Number.isSafeInteger(domain['scale']) &&
    domain['scale'] >= 0
  ) {
    return Option.some(domain['scale'] === 0 ? 0 : domain['scale'])
  }
  return Option.none()
}

const scaleFromNode = (ast: SchemaAST.AST): Option.Option<number> => {
  if (ast.checks !== undefined) {
    for (let i = ast.checks.length - 1; i >= 0; i--) {
      const found = scaleFromAnnotation(ast.checks[i]!.annotations)
      if (Option.isSome(found)) return found
    }
  }
  return scaleFromAnnotation(ast.annotations)
}

const declaredDecimalScale = (
  target: SchemaAST.AST,
  wrappers: ReadonlyArray<SchemaAST.AST>,
): Option.Option<number> => {
  for (const wrapper of wrappers) {
    const found = scaleFromNode(wrapper)
    if (Option.isSome(found)) return found
  }
  return scaleFromNode(target)
}

const representationId = (ast: SchemaAST.Declaration): Option.Option<string> =>
  Predicate.isObject(ast.annotations?.representation) &&
  typeof ast.annotations.representation['id'] === 'string'
    ? Option.some(ast.annotations.representation['id'])
    : Option.none()

/**
 * Look up the kernel held form for `ast`, or `Option.none()` when `ast` is an
 * ordinary scalar, struct, tuple, array, or union with no special host wrapper.
 *
 * Callers handling nullable or optional wrappers (e.g. `Schema.NullOr(Schema.Date)`)
 * should strip null/undefined via `absenceOf(ast).inner` first to inspect the inner form.
 */
export const heldFormOf = (ast: SchemaAST.AST): Option.Option<HeldForm> => {
  const [current, wrappers] = unwrapSuspend(ast)
  if (SchemaAST.isBigInt(current)) {
    return Option.some(
      HeldForm.Refused({
        name: 'BigInt',
        reason: 'BigInt exceeds safe integer arithmetic; use Schema.Int or fixed-scale Decimal',
      }),
    )
  }
  const optInner = optionInner(current)
  if (Option.isSome(optInner)) {
    return Option.some(HeldForm.Option({ inner: optInner.value, absence: absenceOf(ast) }))
  }
  if (!SchemaAST.isDeclaration(current)) return Option.none()
  const id = representationId(current)
  if (Option.isNone(id)) return Option.none()
  switch (id.value) {
    case 'effect/schema/DateTimeUtc':
      return Option.some(HeldForm.Timestamp({ kind: 'DateTimeUtc' }))
    case 'effect/schema/Date':
      return Option.some(HeldForm.Timestamp({ kind: 'Date' }))
    case 'effect/schema/Duration':
      return Option.some(HeldForm.Duration())
    case 'effect/schema/BigDecimal':
      return Option.some(HeldForm.BigDecimal({ scale: declaredDecimalScale(current, wrappers) }))
    case 'effect/schema/ReadonlySet':
      return current.typeParameters.length === 1
        ? Option.some(HeldForm.Set({ kind: 'ReadonlySet', element: current.typeParameters[0]! }))
        : Option.none()
    case 'effect/schema/HashSet':
      return current.typeParameters.length === 1
        ? Option.some(HeldForm.Set({ kind: 'HashSet', element: current.typeParameters[0]! }))
        : Option.none()
    case 'effect/schema/DateTimeZoned':
      return Option.some(
        HeldForm.Refused({
          name: 'DateTime.Zoned',
          reason: 'zoned date-times require a time-zone database; use DateTime.Utc or CalendarDay',
        }),
      )
    case 'effect/schema/TimeZone':
      return Option.some(
        HeldForm.Refused({
          name: 'DateTime.TimeZone',
          reason: 'time zones are host-only and have no portable reader representation',
        }),
      )
    case 'effect/schema/TimeZoneOffset':
      return Option.some(
        HeldForm.Refused({
          name: 'DateTime.TimeZone.Offset',
          reason: 'time zones are host-only and have no portable reader representation',
        }),
      )
    case 'effect/schema/TimeZoneNamed':
      return Option.some(
        HeldForm.Refused({
          name: 'DateTime.TimeZone.Named',
          reason: 'time zones are host-only and have no portable reader representation',
        }),
      )
    case 'effect/schema/Rational':
      return Option.some(
        HeldForm.Refused({
          name: 'Rational',
          reason:
            'unbounded rational numbers have no exact SQL representation; use fixed-scale Decimal',
        }),
      )
    default:
      return Option.none()
  }
}

const byCodePoint = (a: string, b: string): number => {
  const left = Array.from(a)
  const right = Array.from(b)
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i]!.codePointAt(0)!
    const y = right[i]!.codePointAt(0)!
    if (x !== y) return x < y ? -1 : 1
  }
  return Math.sign(left.length - right.length)
}

const valueRank = (value: unknown): number => {
  if (value === null) return 0
  if (typeof value === 'boolean') return 1
  if (typeof value === 'number') return 2
  if (typeof value === 'string') return 3
  return 4
}

const compareCanonical = (a: unknown, b: unknown): number => {
  const rankDiff = valueRank(a) - valueRank(b)
  if (rankDiff !== 0) return rankDiff
  if (a === null) return 0
  if (typeof a === 'boolean') return Number(a) - Number(b as boolean)
  if (typeof a === 'number') return Math.sign(a - (b as number))
  if (typeof a === 'string') return byCodePoint(a, b as string)
  return byCodePoint(JSON.stringify(a) ?? '', JSON.stringify(b) ?? '')
}

const normalizeSetElement = (value: unknown): Result.Result<unknown, Node.Refusal> => {
  if (typeof value === 'string') {
    if (Node.holdsNul([value])) return Result.fail(Node.unportable('held.set'))
    return Result.succeed(Node.wellFormed(value))
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return Result.fail(
        new Node.Refusal({
          reason: 'non-finite',
          at: 'held.set',
          detail: `${value} in a set`,
        }),
      )
    }
    return Result.succeed(value === 0 ? 0 : value)
  }
  if (Node.holdsNul([value])) return Result.fail(Node.unportable('held.set'))
  return Result.succeed(value)
}

const canonicalizeSet = (items: ReadonlyArray<unknown>): ReadonlyArray<unknown> => {
  if (items.length <= 1) return [...items]
  const sorted = [...items].sort(compareCanonical)
  const out: Array<unknown> = [sorted[0]]
  for (let i = 1; i < sorted.length; i++) {
    if (compareCanonical(sorted[i], out[out.length - 1]) !== 0) {
      out.push(sorted[i])
    }
  }
  return out
}

const readEpochMillis = (label: string, ms: number): Result.Result<number, Node.Refusal> => {
  if (!Number.isFinite(ms)) {
    return Result.fail(
      new Node.Refusal({
        reason: 'non-finite',
        at: 'held.timestamp',
        detail: `${label} timestamp is not finite`,
      }),
    )
  }
  if (!Number.isInteger(ms)) {
    return Result.fail(
      new Node.Refusal({
        reason: 'ill-typed',
        at: 'held.timestamp',
        detail: `${label} timestamp ${ms} is not an exact integer millisecond`,
      }),
    )
  }
  if (ms < DATE_MIN_EPOCH_MILLIS || ms > DATE_MAX_EPOCH_MILLIS) {
    return Result.fail(
      new Node.Refusal({
        reason: 'unsafe-integer',
        at: 'held.timestamp',
        detail: `${label} timestamp ${ms} is outside Date range [${DATE_MIN_EPOCH_MILLIS}, ${DATE_MAX_EPOCH_MILLIS}]`,
      }),
    )
  }
  return Result.succeed(ms === 0 ? 0 : ms)
}

const readDuration = (value: unknown): Result.Result<number, Node.Refusal> => {
  if (!Duration.isDuration(value)) {
    return Result.fail(Node.illTyped('held.duration', 'Duration', value))
  }
  return Duration.match(value, {
    onInfinity: () =>
      Result.fail(
        new Node.Refusal({
          reason: 'non-finite',
          at: 'held.duration',
          detail: 'Duration.infinity is not finite',
        }),
      ),
    onNegativeInfinity: () =>
      Result.fail(
        new Node.Refusal({
          reason: 'non-finite',
          at: 'held.duration',
          detail: 'Duration.negativeInfinity is not finite',
        }),
      ),
    onMillis: millis => {
      if (!Number.isFinite(millis)) {
        return Result.fail(
          new Node.Refusal({
            reason: 'non-finite',
            at: 'held.duration',
            detail: 'Duration milliseconds is not finite',
          }),
        )
      }
      if (!Number.isInteger(millis)) {
        return Result.fail(
          new Node.Refusal({
            reason: 'ill-typed',
            at: 'held.duration',
            detail: `Duration ${millis}ms is not an exact integer millisecond`,
          }),
        )
      }
      if (!Number.isSafeInteger(millis)) {
        return Result.fail(
          new Node.Refusal({
            reason: 'unsafe-integer',
            at: 'held.duration',
            detail: `Duration ${millis}ms is outside safe integer range`,
          }),
        )
      }
      return Result.succeed(millis === 0 ? 0 : millis)
    },
    onNanos: nanos => {
      if (nanos % NANOS_PER_MILLI !== 0n) {
        return Result.fail(
          new Node.Refusal({
            reason: 'ill-typed',
            at: 'held.duration',
            detail: `Duration ${nanos}ns is not an exact whole number of milliseconds`,
          }),
        )
      }
      const ms = nanos / NANOS_PER_MILLI
      if (ms < MIN_SAFE_BIGINT || ms > MAX_SAFE_BIGINT) {
        return Result.fail(
          new Node.Refusal({
            reason: 'unsafe-integer',
            at: 'held.duration',
            detail: `Duration ${ms}ms is outside safe integer range`,
          }),
        )
      }
      return Result.succeed(Number(ms))
    },
  })
}

const readBigDecimal = (
  scale: Option.Option<number>,
  value: unknown,
): Result.Result<number, Node.Refusal> => {
  if (!BigDecimal.isBigDecimal(value)) {
    return Result.fail(Node.illTyped('held.bigDecimal', 'BigDecimal', value))
  }
  if (Option.isNone(scale)) {
    return Result.fail(
      new Node.Refusal({
        reason: 'unsupported',
        at: 'held.bigDecimal',
        detail: 'BigDecimal requires a declared fixed scale (metakit/domain annotation)',
      }),
    )
  }
  const targetScale = scale.value
  if (!Number.isSafeInteger(targetScale) || targetScale < 0) {
    return Result.fail(
      new Node.Refusal({
        reason: 'ill-typed',
        at: 'held.bigDecimal',
        detail: `BigDecimal declared scale ${targetScale} must be a non-negative safe integer`,
      }),
    )
  }
  const norm = BigDecimal.normalize(value)
  if (norm.value === 0n) return Result.succeed(0)
  if (norm.scale > targetScale) {
    return Result.fail(
      new Node.Refusal({
        reason: 'ill-typed',
        at: 'held.bigDecimal',
        detail: `BigDecimal has ${norm.scale} fractional digits, exceeding declared scale ${targetScale}`,
      }),
    )
  }
  const diff = targetScale - norm.scale
  if (diff >= MAX_SAFE_POWER_OF_TEN) {
    return Result.fail(
      new Node.Refusal({
        reason: 'unsafe-integer',
        at: 'held.bigDecimal',
        detail: `BigDecimal units at scale ${targetScale} exceed safe integer range`,
      }),
    )
  }
  const units = norm.value * 10n ** BigInt(diff)
  if (units < MIN_SAFE_BIGINT || units > MAX_SAFE_BIGINT) {
    return Result.fail(
      new Node.Refusal({
        reason: 'unsafe-integer',
        at: 'held.bigDecimal',
        detail: `BigDecimal units ${units} exceed safe integer range`,
      }),
    )
  }
  return Result.succeed(Number(units))
}

const readSet = (
  kind: 'ReadonlySet' | 'HashSet',
  element: SchemaAST.AST,
  value: unknown,
): Result.Result<ReadonlyArray<unknown>, Node.Refusal> => {
  if (kind === 'ReadonlySet') {
    if (!(value instanceof Set)) {
      return Result.fail(Node.illTyped('held.set', 'ReadonlySet', value))
    }
  } else if (!HashSet.isHashSet(value)) {
    return Result.fail(Node.illTyped('held.set', 'HashSet', value))
  }
  const elementForm = heldFormOf(element)
  const items: Array<unknown> = []
  for (const raw of value as Iterable<unknown>) {
    const converted = Option.isSome(elementForm)
      ? readHeldValue(elementForm.value, raw)
      : Result.succeed(raw)
    if (Result.isFailure(converted)) return Result.fail(converted.failure)
    const normalized = normalizeSetElement(converted.success)
    if (Result.isFailure(normalized)) return Result.fail(normalized.failure)
    items.push(normalized.success)
  }
  return Result.succeed(canonicalizeSet(items))
}

/**
 * Convert a host value of `form` to the exact scalar or list representation
 * MetaKit readers evaluate, refusing invalid, non-finite, out-of-range, or
 * lossy values without rounding.
 */
export const readHeldValue = (
  form: HeldForm,
  value: unknown,
): Result.Result<unknown, Node.Refusal> =>
  HeldForm.$match(form, {
    Option: ({ inner }) => {
      if (value === null || value === undefined) return Result.succeed(null)
      if (!Option.isOption(value)) {
        return Result.fail(Node.illTyped('held.option', 'Option', value))
      }
      const read = readAbsent(value)
      if (read === null) return Result.succeed(null)
      const innerForm = heldFormOf(inner)
      return Option.isSome(innerForm) ? readHeldValue(innerForm.value, read) : Result.succeed(read)
    },
    Timestamp: ({ kind }) => {
      if (kind === 'DateTimeUtc') {
        if (!DateTime.isDateTime(value) || !DateTime.isUtc(value)) {
          return Result.fail(Node.illTyped('held.timestamp', 'DateTime.Utc', value))
        }
        return readEpochMillis('DateTime.Utc', DateTime.toEpochMillis(value))
      }
      if (!(value instanceof Date)) {
        return Result.fail(Node.illTyped('held.timestamp', 'Date', value))
      }
      return readEpochMillis('Date', value.getTime())
    },
    Duration: () => readDuration(value),
    BigDecimal: ({ scale }) => readBigDecimal(scale, value),
    Set: ({ kind, element }) => readSet(kind, element, value),
    Refused: ({ name, reason }) =>
      Result.fail(
        new Node.Refusal({
          reason: 'unsupported',
          at: 'held.refused',
          detail: `${name} is not supported: ${reason}`,
        }),
      ),
  })
