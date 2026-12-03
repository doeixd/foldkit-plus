/**
 * Kernel table of Effect Schema check representation identities.
 *
 * Every standard Effect 4.1.4 check representation ID (plus MetaKit's domain
 * check IDs) is classified here as one of:
 * - `Kind`: refines the value's sort (`int`, `finite`, `noNul`),
 * - `Term`: lowers to a `Node.Node` predicate over core operators,
 * - `Refused`: named refusal with the reason MetaKit's operators do not match.
 */
import { Data, Option, Predicate, SchemaAST } from 'effect'
import * as Node from './node.js'
import { countOp } from './ops/arrOps.js'
import { andOp } from './ops/bool.js'
import { remOp } from './ops/divRem.js'
import { isOp } from './ops/eq.js'
import { gtOp, gteOp, ltOp, lteOp } from './ops/ord.js'
import { containsOp, endsWithOp, lenOp, startsWithOp } from './ops/str.js'
import { optionInner } from './path.js'

/** Value sort refined by a `Kind` check. */
export type CheckKind = 'int' | 'finite' | 'noNul'

/** Meaning of a Schema check for every MetaKit reader. */
export type CheckMeaning = Data.TaggedEnum<{
  readonly Kind: { readonly id: string; readonly kind: CheckKind }
  readonly Term: { readonly id: string; readonly expr: Node.Node }
  readonly Refused: { readonly id: string; readonly reason: string }
}>

export const CheckMeaning = Data.taggedEnum<CheckMeaning>()

/** Handler for one registered check representation ID. */
export type CheckHandler = (
  id: string,
  payload: Readonly<Record<string, unknown>>,
  subject: Node.Node,
  ast: SchemaAST.AST,
) => CheckMeaning

const call = (op: Node.Op, args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

const finiteNum = (payload: Readonly<Record<string, unknown>>, key: string): number | undefined => {
  const value = payload[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

const presentMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(presentMembers)
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return presentMembers(inner.value)
  return SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) ? [] : [ast]
}

const hasCheckId = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  target: string,
): boolean =>
  (checks ?? []).some(
    check =>
      check.annotations?.representation?.id === target ||
      (check._tag === 'FilterGroup' && hasCheckId(check.checks, target)),
  )

const isIntAst = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNumber(ast) && hasCheckId(ast.checks, 'effect/schema/isInt')

const kind =
  (checkKind: CheckKind): CheckHandler =>
  id =>
    CheckMeaning.Kind({ id, kind: checkKind })

const refused =
  (detail: string): CheckHandler =>
  id =>
    CheckMeaning.Refused({ id, reason: `${id}: ${detail}` })

const numericBound =
  (op: Node.Op, key: string): CheckHandler =>
  (id, payload, subject) => {
    const value = finiteNum(payload, key)
    return value === undefined
      ? CheckMeaning.Refused({ id, reason: `${id}: expected finite numeric "${key}" in payload` })
      : CheckMeaning.Term({ id, expr: call(op, [subject, lit(value)]) })
  }

// Lowered `str.*` terms assume well-formed NUL-free text (matching SQLite/Postgres drivers).
const textTest =
  (op: Node.Op, key: string): CheckHandler =>
  (id, payload, subject) => {
    const value = payload[key]
    if (typeof value !== 'string') {
      return CheckMeaning.Refused({ id, reason: `${id}: expected string "${key}" in payload` })
    }
    if (Node.holdsNul([value])) {
      return CheckMeaning.Refused({
        id,
        reason: `${id}: text containing a NUL character is not portable across readers`,
      })
    }
    if (Node.wellFormed(value) !== value) {
      return CheckMeaning.Refused({
        id,
        reason: `${id}: text containing a lone surrogate is not portable across readers`,
      })
    }
    return CheckMeaning.Term({ id, expr: call(op, [subject, lit(value)]) })
  }

const measureBound = (
  id: string,
  measure: Node.Node,
  payload: Readonly<Record<string, unknown>>,
  mode: 'min' | 'max' | 'between',
  key: string,
): CheckMeaning => {
  if (mode === 'between') {
    const min = finiteNum(payload, 'minimum')
    const max = finiteNum(payload, 'maximum')
    if (min === undefined || max === undefined) {
      return CheckMeaning.Refused({
        id,
        reason: `${id}: expected finite numeric "minimum" and "maximum" in payload`,
      })
    }
    return CheckMeaning.Term({
      id,
      expr: call(andOp, [call(gteOp, [measure, lit(min)]), call(lteOp, [measure, lit(max)])]),
    })
  }
  const bound = finiteNum(payload, key)
  if (bound === undefined) {
    return CheckMeaning.Refused({
      id,
      reason: `${id}: expected finite numeric "${key}" in payload`,
    })
  }
  return CheckMeaning.Term({
    id,
    expr: call(mode === 'min' ? gteOp : lteOp, [measure, lit(bound)]),
  })
}

const lengthCheck =
  (mode: 'min' | 'max' | 'between', key: string): CheckHandler =>
  (id, payload, subject, ast) => {
    const members = presentMembers(ast)
    if (members.length > 0 && members.every(SchemaAST.isArrays)) {
      return measureBound(id, call(countOp, [subject]), payload, mode, key)
    }
    if (members.length > 0 && members.every(SchemaAST.isString)) {
      return CheckMeaning.Refused({
        id,
        reason: `${id}: counts UTF-16 code units (string.length) while str.len counts Unicode code points; use isMinCodePoints/isMaxCodePoints/isBetweenCodePoints for code-point length`,
      })
    }
    return CheckMeaning.Refused({
      id,
      reason: `${id}: only lowers on array Schemas (arr.count)`,
    })
  }

// Lowered `str.*` terms (`str.len`) assume well-formed NUL-free text.
const codePointCheck =
  (mode: 'min' | 'max' | 'between', key: string): CheckHandler =>
  (id, payload, subject) =>
    measureBound(id, call(lenOp, [subject]), payload, mode, key)

const PATTERN_REASON =
  'regular expressions have no portable core operator across JS, SQLite, Postgres, and Z3'
const CASE_REASON =
  'checks full Unicode casing while MetaKit only provides ASCII case operators (str.lowerAscii/str.upperAscii)'
const DATE_REASON = 'Date comparisons have no core operator in MetaKit'
const BIGINT_REASON = 'BigInt comparisons have no core operator in MetaKit'
const SIZE_REASON = 'Set/Map size checks have no core operator in MetaKit'
const PROPS_REASON = 'dynamic object property-count and key-schema checks have no core operator'

/** Table mapping every known Effect 4.1.4 and MetaKit check representation ID to its handler. */
export const SCHEMA_CHECKS: Readonly<Record<string, CheckHandler>> = {
  // Kind checks
  'effect/schema/isInt': kind('int'),
  'effect/schema/isFinite': kind('finite'),
  'metakit/text/noNul': kind('noNul'),

  // Numeric bounds
  'effect/schema/isGreaterThan': numericBound(gtOp, 'exclusiveMinimum'),
  'effect/schema/isGreaterThanOrEqualTo': numericBound(gteOp, 'minimum'),
  'effect/schema/isLessThan': numericBound(ltOp, 'exclusiveMaximum'),
  'effect/schema/isLessThanOrEqualTo': numericBound(lteOp, 'maximum'),
  'effect/schema/isBetween': (id, payload, subject) => {
    const min = finiteNum(payload, 'minimum')
    const max = finiteNum(payload, 'maximum')
    if (min === undefined || max === undefined) {
      return CheckMeaning.Refused({
        id,
        reason: `${id}: expected finite numeric "minimum" and "maximum" in payload`,
      })
    }
    const loOp = payload['exclusiveMinimum'] === true ? gtOp : gteOp
    const hiOp = payload['exclusiveMaximum'] === true ? ltOp : lteOp
    return CheckMeaning.Term({
      id,
      expr: call(andOp, [call(loOp, [subject, lit(min)]), call(hiOp, [subject, lit(max)])]),
    })
  },
  'effect/schema/isMultipleOf': (id, payload, subject, ast) => {
    const divisor = payload['divisor']
    if (typeof divisor !== 'number' || !Number.isSafeInteger(divisor) || divisor <= 0) {
      return CheckMeaning.Refused({
        id,
        reason: `${id}: divisor must be a safe positive integer; non-integer or non-positive divisors rely on floating-point remainder precision`,
      })
    }
    const members = presentMembers(ast)
    if (members.length === 0 || !members.every(isIntAst)) {
      return CheckMeaning.Refused({
        id,
        reason: `${id}: requires an integer Schema (Schema.Int); non-integer subjects rely on floating-point remainder precision`,
      })
    }
    return CheckMeaning.Term({
      id,
      expr: call(isOp, [call(remOp, [subject, lit(divisor), lit('refuse')]), lit(0)]),
    })
  },

  // Text substring tests
  'effect/schema/isStartingWith': textTest(startsWithOp, 'startsWith'),
  'effect/schema/isEndingWith': textTest(endsWithOp, 'endsWith'),
  'effect/schema/isIncluding': textTest(containsOp, 'includes'),

  // Length checks (arrays lower via arr.count; strings refuse due to UTF-16 vs code points)
  'effect/schema/isMinLength': lengthCheck('min', 'minLength'),
  'effect/schema/isMaxLength': lengthCheck('max', 'maxLength'),
  'effect/schema/isBetweenLength': lengthCheck('between', ''),

  // Code-point length checks (lower via str.len)
  'effect/schema/isMinCodePoints': codePointCheck('min', 'minCodePoints'),
  'effect/schema/isMaxCodePoints': codePointCheck('max', 'maxCodePoints'),
  'effect/schema/isBetweenCodePoints': codePointCheck('between', ''),

  // Text format and casing checks (refused)
  'effect/schema/isPattern': refused(PATTERN_REASON),
  'effect/schema/isTrimmed': refused(
    'JavaScript String.prototype.trim removes Unicode whitespace (such as NBSP) that str.trim keeps',
  ),
  'effect/schema/isUUID': refused(PATTERN_REASON),
  'effect/schema/isGUID': refused(PATTERN_REASON),
  'effect/schema/isULID': refused(PATTERN_REASON),
  'effect/schema/isAscii': refused(PATTERN_REASON),
  'effect/schema/isBase64': refused(PATTERN_REASON),
  'effect/schema/isBase64Url': refused(PATTERN_REASON),
  'effect/schema/isUppercased': refused(CASE_REASON),
  'effect/schema/isLowercased': refused(CASE_REASON),
  'effect/schema/isCapitalized': refused(CASE_REASON),
  'effect/schema/isUncapitalized': refused(CASE_REASON),
  'effect/schema/isStringFinite': refused(
    'parsing finite numbers from strings has no core operator',
  ),
  'effect/schema/isStringBigInt': refused(
    'parsing BigInt values from strings has no core operator',
  ),
  'effect/schema/isStringSymbol': refused('Symbol format validation has no core operator'),

  // Date bounds (refused)
  'effect/schema/isGreaterThanDate': refused(DATE_REASON),
  'effect/schema/isGreaterThanOrEqualToDate': refused(DATE_REASON),
  'effect/schema/isLessThanDate': refused(DATE_REASON),
  'effect/schema/isLessThanOrEqualToDate': refused(DATE_REASON),
  'effect/schema/isBetweenDate': refused(DATE_REASON),

  // BigInt bounds (refused)
  'effect/schema/isGreaterThanBigInt': refused(BIGINT_REASON),
  'effect/schema/isGreaterThanOrEqualToBigInt': refused(BIGINT_REASON),
  'effect/schema/isLessThanBigInt': refused(BIGINT_REASON),
  'effect/schema/isLessThanOrEqualToBigInt': refused(BIGINT_REASON),
  'effect/schema/isBetweenBigInt': refused(BIGINT_REASON),

  // Collection size checks (refused)
  'effect/schema/isMinSize': refused(SIZE_REASON),
  'effect/schema/isMaxSize': refused(SIZE_REASON),
  'effect/schema/isBetweenSize': refused(SIZE_REASON),

  // Object property checks (refused)
  'effect/schema/isMinProperties': refused(PROPS_REASON),
  'effect/schema/isMaxProperties': refused(PROPS_REASON),
  'effect/schema/isBetweenProperties': refused(PROPS_REASON),
  'effect/schema/isPropertyNames': refused(PROPS_REASON),

  // Uniqueness checks (refused)
  'effect/schema/isUnique': refused('element uniqueness waits for set-based array operators'),
  'effect/schema/isUniqueKey': refused('keyed element uniqueness waits for keyed list operators'),

  // MetaKit domain checks (refused as composite domain rules)
  'metakit/ordinal': refused('base-62 character-set validation has no portable pattern operator'),
  'metakit/id': refused('composite identifier check combines prefix, UTF-16 length, and NUL rules'),
  'metakit/uniqueBy': refused(
    'uniqueness across elements of a list is checked at the Schema boundary and not expressed as a scalar term',
  ),
}

/** Set of all check representation IDs registered in `SCHEMA_CHECKS`. */
export const KNOWN_CHECK_IDS: ReadonlySet<string> = new Set(Object.keys(SCHEMA_CHECKS)) // state: immutable set of registered check representation ids, never mutated after module load

/**
 * Classify `check` for `subject` (whose Schema AST is `ast`) using `SCHEMA_CHECKS`.
 * Unregistered or representation-less checks return `CheckMeaning.Refused`.
 */
export const readCheck = (
  check: SchemaAST.Check<any>,
  subject: Node.Node,
  ast: SchemaAST.AST,
): CheckMeaning => {
  const ann = check.annotations
  const rep = ann?.representation
  if (rep === undefined) {
    const label =
      typeof ann?.expected === 'string'
        ? ann.expected
        : typeof ann?.title === 'string'
          ? ann.title
          : 'custom filter'
    return CheckMeaning.Refused({
      id: 'unknown',
      reason: `check "${label}" has no registered representation identity`,
    })
  }
  const { id, payload } = rep
  if (!Object.prototype.hasOwnProperty.call(SCHEMA_CHECKS, id)) {
    return CheckMeaning.Refused({
      id,
      reason: `${id}: check representation identity is not registered in SCHEMA_CHECKS`,
    })
  }
  const handler = SCHEMA_CHECKS[id]!
  const fields: Readonly<Record<string, unknown>> = Predicate.isObject(payload) ? payload : {}
  return handler(id, fields, subject, ast)
}
