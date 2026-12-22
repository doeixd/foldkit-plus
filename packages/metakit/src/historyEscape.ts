/**
 * Strict `metakit/` wire envelope escaping, unescaping, bounded value
 * sanitization, and hostile-input snapshotting for MetaKit histories.
 *
 * Only preserves `{ _id: 'metakit/Redacted' }` unescaped at schema positions
 * that are explicitly redacted; everywhere else (including untyped positions),
 * any plain object whose `_id` starts with `metakit/` is wrapped in
 * `{ _id: 'metakit/Escape', value }`. Defines `__proto__` via
 * `Object.defineProperty` so decoding can never pollute prototypes.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { absenceOf } from './absence.js'
import { signaturesOf } from './indexSignatures.js'
import {
  decodeWireLeaf,
  encodeNonFinite,
  isWireEscape,
  WIRE_ESCAPE_ID,
  WIRE_NON_FINITE_ID,
  WIRE_NOT_SENTINEL,
  WIRE_UNDEFINED,
  WIRE_UNDEFINED_ID,
} from './loweredObservedTable.js'
import { keyedListOf, SET_ANNOTATION_KEY, setListOf } from './pathSchema.js'
import { plainOption } from './plainOption.js'
import { isNullOrRedacted, isOptionOfRedacted, isRedactedAst } from './redactedFlow.js'
import {
  isRedactedMarker,
  REDACTED_ID as WIRE_REDACTED_ID,
  REDACTED_MARKER,
} from './redactedMarker.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import { classFields, mapOf, representationOf } from './wholeCheckForms.js'
import { HistoryDecodeError } from './historyTypes.js'

/** The wire marker written in place of any `Schema.Redacted` value, and its `_id`. */
export { isNullOrRedacted, isOptionOfRedacted, isRedactedAst, REDACTED_MARKER, WIRE_REDACTED_ID }

export const MAX_WIRE_DEPTH = 128

const WIRE_NAN = encodeNonFinite(Number.NaN)!
const WIRE_POS_INF = encodeNonFinite(Number.POSITIVE_INFINITY)!
const WIRE_NEG_INF = encodeNonFinite(Number.NEGATIVE_INFINITY)!
const WIRE_NEG_ZERO = encodeNonFinite(-0)!

/** Exact frozen singletons emitted by the numeric history codec and trusted across the escape boundary. */
export const NON_FINITE_TOKENS: ReadonlySet<object> = new Set([
  WIRE_NAN,
  WIRE_POS_INF,
  WIRE_NEG_INF,
  WIRE_NEG_ZERO,
])

const tokenForNonFinite = (raw: unknown): object | undefined => {
  if (raw === 'NaN') return WIRE_NAN
  if (raw === 'Infinity') return WIRE_POS_INF
  if (raw === '-Infinity') return WIRE_NEG_INF
  if (raw === '-0') return WIRE_NEG_ZERO
  return undefined
}

const allowsNumberAst = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isNumber(cur)) return true
  if (SchemaAST.isUnion(cur)) return cur.types.some(member => allowsNumberAst(member, seen))
  return false
}

export const mergeUnionMatches = (
  matches: ReadonlyArray<SchemaAST.AST>,
): SchemaAST.AST | undefined => {
  if (matches.length === 0) return undefined
  if (matches.length === 1) return matches[0]
  return new SchemaAST.Union(matches)
}

/** Step a state-path field segment through `ast` (unwraps `Option` transparently, never exposing wire `'value'`). */
export const childFieldAst = (
  ast: SchemaAST.AST,
  field: string,
  seen = new Set<SchemaAST.AST>(),
): SchemaAST.AST | undefined => {
  if (seen.has(ast)) return undefined
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return childFieldAst(opt.value, field, seen)
  if (SchemaAST.isObjects(cur)) {
    const prop = cur.propertySignatures.find(p => p.name === field)
    if (prop !== undefined) return prop.type
    return mergeUnionMatches(signaturesOf(cur, field).map(({ type }) => type))
  }
  if (SchemaAST.isUnion(cur)) {
    const matches: Array<SchemaAST.AST> = []
    for (const member of cur.types) {
      const found = childFieldAst(member, field, new Set(seen))
      if (found !== undefined) matches.push(found)
    }
    return mergeUnionMatches(matches)
  }
  const cls = classFields(cur)
  if (Option.isSome(cls)) return childFieldAst(cls.value, field, seen)
  return undefined
}

/** Step a JSON-wire key through `ast` (handles `Option`'s wire `{ _tag: 'Some', value }` wrapper). */
const wireChildFieldAst = (
  ast: SchemaAST.AST,
  field: string,
  record?: Readonly<Record<string, unknown>>,
  seen = new Set<SchemaAST.AST>(),
): SchemaAST.AST | undefined => {
  if (seen.has(ast)) return undefined
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return field === 'value' ? opt.value : undefined
  if (SchemaAST.isObjects(cur)) {
    const prop = cur.propertySignatures.find(p => p.name === field)
    if (prop !== undefined) return prop.type
    return mergeUnionMatches(signaturesOf(cur, field).map(({ type }) => type))
  }
  if (SchemaAST.isUnion(cur)) {
    const narrowed =
      record !== undefined ? cur.types.filter(m => memberMatchesRecord(m, record)) : []
    const candidates = narrowed.length > 0 ? narrowed : cur.types
    const matches: Array<SchemaAST.AST> = []
    for (const member of candidates) {
      const found = wireChildFieldAst(member, field, record, new Set(seen))
      if (found !== undefined) matches.push(found)
    }
    return mergeUnionMatches(matches)
  }
  const cls = classFields(cur)
  if (Option.isSome(cls)) return wireChildFieldAst(cls.value, field, record, seen)
  return undefined
}

/** Step an array/list/set/map element segment through `ast` (descends through `Option` and `Union`). */
export const childElementAst = (
  ast: SchemaAST.AST,
  index: number,
  seen = new Set<SchemaAST.AST>(),
): SchemaAST.AST | undefined => {
  if (seen.has(ast)) return undefined
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return childElementAst(opt.value, index, seen)
  const keyed = keyedListOf(cur)
  if (Option.isSome(keyed)) return keyed.value.list.rest[0]
  if (
    SchemaAST.isDeclaration(cur) &&
    cur.annotations !== undefined &&
    Object.hasOwn(cur.annotations, SET_ANNOTATION_KEY)
  ) {
    const setList = setListOf(cur)
    if (Option.isSome(setList)) return setList.value.element
  } else if (
    SchemaAST.isDeclaration(cur) &&
    representationOf(cur) === 'effect/schema/ReadonlySet' &&
    cur.typeParameters.length === 1
  ) {
    return cur.typeParameters[0]
  }
  const map = mapOf(cur)
  if (Option.isSome(map)) {
    return Schema.Tuple([Schema.make(map.value.key), Schema.make(map.value.value)]).ast
  }
  if (SchemaAST.isArrays(cur)) {
    return index < cur.elements.length ? cur.elements[index] : cur.rest[0]
  }
  if (SchemaAST.isUnion(cur)) {
    const matches: Array<SchemaAST.AST> = []
    for (const member of cur.types) {
      const found = childElementAst(member, index, new Set(seen))
      if (found !== undefined) matches.push(found)
    }
    if (matches.length === 0) return undefined
    if (matches.length === 1) return matches[0]
    return new SchemaAST.Union(matches)
  }
  return undefined
}

const KNOWN_METAKIT_IDS = new Set([
  WIRE_REDACTED_ID,
  WIRE_UNDEFINED_ID,
  WIRE_NON_FINITE_ID,
  WIRE_ESCAPE_ID,
])

const isMetakitId = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('metakit/')

export const setOwnSafe = (target: Record<string, unknown>, key: string, value: unknown): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  } else {
    target[key] = value
  }
}

/** A wire `Some` (the one plain form `plainOption` knows) holding the marker. */
const isWireSomeRedacted = (value: unknown): boolean => {
  const read = plainOption(value)
  return read?.read === 'some' && isRedactedMarker(read.held)
}

const memberMatchesRecord = (
  ast: SchemaAST.AST,
  record: Readonly<Record<string, unknown>>,
): boolean => {
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isObjects(cur)) {
    for (const prop of cur.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      const has = Object.hasOwn(record, prop.name)
      if (!has && !absenceOf(prop.type).forms.omitted) return false
      if (has && SchemaAST.isLiteral(prop.type) && record[prop.name] !== prop.type.literal) {
        return false
      }
    }
    return true
  }
  if (SchemaAST.isUnion(cur)) return cur.types.some(member => memberMatchesRecord(member, record))
  const cls = classFields(cur)
  return Option.isSome(cls) ? memberMatchesRecord(cls.value, record) : true
}

const isOptionalRedactedProp = (
  ast: SchemaAST.AST,
  field: string,
  record: Readonly<Record<string, unknown>>,
): boolean => {
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isObjects(cur)) {
    const prop = cur.propertySignatures.find(p => p.name === field)
    return prop !== undefined && absenceOf(prop.type).forms.omitted && isRedactedAst(prop.type)
  }
  if (SchemaAST.isUnion(cur)) {
    const candidates = cur.types.filter(member => memberMatchesRecord(member, record))
    return (
      candidates.length > 0 &&
      candidates.every(member => isOptionalRedactedProp(member, field, record))
    )
  }
  const cls = classFields(cur)
  return Option.isSome(cls) && isOptionalRedactedProp(cls.value, field, record)
}

const WIRE_SOME_REDACTED_SAMPLE: Readonly<Record<string, unknown>> = {
  _tag: 'Some',
  value: REDACTED_MARKER,
}

const couldMatchPlainRecord = (
  ast: SchemaAST.AST,
  record: Readonly<Record<string, unknown>>,
  seen = new Set<SchemaAST.AST>(),
): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isObjects(cur)) return memberMatchesRecord(cur, record)
  if (SchemaAST.isUnknown(cur) || SchemaAST.isAny(cur) || SchemaAST.isObjectKeyword(cur)) {
    return true
  }
  if (SchemaAST.isUnion(cur)) {
    return cur.types.some(member => couldMatchPlainRecord(member, record, new Set(seen)))
  }
  const cls = classFields(cur)
  return Option.isSome(cls) && memberMatchesRecord(cls.value, record)
}

/** Whether `ast` unambiguously admits an unescaped `REDACTED_MARKER` leaf. */
const allowsRedactedMarkerAst = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (isRedactedAst(cur) || Option.isSome(isNullOrRedacted(cur))) return true
  if (!SchemaAST.isUnion(cur)) return false
  return (
    cur.types.some(m => allowsRedactedMarkerAst(m, new Set(seen))) &&
    !cur.types.some(
      m =>
        !allowsRedactedMarkerAst(m, new Set(seen)) &&
        couldMatchPlainRecord(m, REDACTED_MARKER as unknown as Readonly<Record<string, unknown>>),
    )
  )
}

const allowsOptionRedactedAst = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (isOptionOfRedacted(cur)) return true
  if (!SchemaAST.isUnion(cur)) return false
  return (
    cur.types.some(m => allowsOptionRedactedAst(m, new Set(seen))) &&
    !cur.types.some(
      m =>
        !allowsOptionRedactedAst(m, new Set(seen)) &&
        couldMatchPlainRecord(m, WIRE_SOME_REDACTED_SAMPLE),
    )
  )
}

/**
 * Escape real JSON values whose `_id` starts with `metakit/` and lossless
 * non-finite / undefined leaves. Only preserves `{ _id: 'metakit/Redacted' }`
 * unescaped when `ast` is explicitly a redacted schema position, and rejects
 * non-plain objects unless `allowNonPlain` is set (for in-memory comparison).
 */
export const escapeWireValue = (
  value: unknown,
  ast?: SchemaAST.AST,
  depth = 0,
  ancestors = new Set<object>(),
  allowNonPlain = false,
): unknown => {
  if (value === undefined) return WIRE_UNDEFINED
  if (typeof value === 'number') return encodeNonFinite(value) ?? value
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
    throw new Error(`non-JSON value (${typeof value}) cannot be wire-encoded`)
  }
  if (value === null || typeof value !== 'object') return value
  if (NON_FINITE_TOKENS.has(value)) return value
  if (depth > MAX_WIRE_DEPTH) throw new Error('value exceeds maximum wire nesting depth')
  if (ancestors.has(value)) throw new Error('cyclic value cannot be wire-encoded')

  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      if (!allowNonPlain && Object.getPrototypeOf(value) !== Array.prototype) {
        throw new Error('non-plain array cannot be wire-encoded')
      }
      const len = value.length
      const out: Array<unknown> = []
      for (let i = 0; i < len; i++) {
        out.push(
          escapeWireValue(
            value[i],
            ast !== undefined ? childElementAst(ast, i) : undefined,
            depth + 1,
            ancestors,
            allowNonPlain,
          ),
        )
      }
      return out
    }
    if (!isPlainRecord(value)) {
      if (allowNonPlain) return value
      throw new Error('non-plain object cannot be wire-encoded')
    }

    const curAst = ast !== undefined && SchemaAST.isSuspend(ast) ? ast.thunk() : ast
    if (
      curAst !== undefined &&
      isRedactedMarker(value) &&
      (isRedactedAst(curAst) || Option.isSome(isNullOrRedacted(curAst)))
    ) {
      return value
    }
    if (curAst !== undefined && isRedactedMarker(value) && allowsRedactedMarkerAst(curAst)) {
      return value
    }
    if (curAst !== undefined && allowsOptionRedactedAst(curAst) && isWireSomeRedacted(value)) {
      return value
    }

    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      const childAst = curAst !== undefined ? wireChildFieldAst(curAst, key, value) : undefined
      setOwnSafe(
        out,
        key,
        escapeWireValue(value[key], childAst, depth + 1, ancestors, allowNonPlain),
      )
    }
    if (Object.hasOwn(value, '_id') && isMetakitId(value._id)) {
      return { _id: WIRE_ESCAPE_ID, value: out }
    }
    return out
  } finally {
    ancestors.delete(value)
  }
}

/**
 * Unescape `metakit/` envelopes strictly, refusing malformed or unexpected
 * markers, cycles, excessive depth, or unreadable accessors, omitting
 * `optionalKey(Redacted)` markers so absence is installed, and defining
 * `__proto__` safely via `Object.defineProperty`.
 */
export const unescapeWireValue = (
  value: unknown,
  ast?: SchemaAST.AST,
  depth = 0,
  ancestors = new Set<object>(),
): Result.Result<unknown, HistoryDecodeError> => {
  if (depth > MAX_WIRE_DEPTH) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'depth', detail: 'value exceeds maximum wire depth' }),
    )
  }
  if (value === null || typeof value !== 'object') return Result.succeed(value)
  if (ancestors.has(value)) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'envelope', detail: 'cyclic value is not allowed' }),
    )
  }

  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      const out: Array<unknown> = []
      for (let i = 0; i < value.length; i++) {
        const elemAst = ast !== undefined ? childElementAst(ast, i) : undefined
        const decoded = unescapeWireValue(value[i], elemAst, depth + 1, ancestors)
        if (Result.isFailure(decoded)) return Result.fail(decoded.failure)
        out.push(decoded.success)
      }
      return Result.succeed(out)
    }
    if (!isPlainRecord(value)) return Result.succeed(value)

    const curAst = ast !== undefined && SchemaAST.isSuspend(ast) ? ast.thunk() : ast
    const keys = Object.keys(value)
    const id = Object.hasOwn(value, '_id') ? value._id : undefined

    if (isMetakitId(id)) {
      if (!KNOWN_METAKIT_IDS.has(id)) {
        return Result.fail(
          new HistoryDecodeError({ phase: 'envelope', detail: `unknown metakit envelope "${id}"` }),
        )
      }
      if (id === WIRE_REDACTED_ID) {
        if (keys.length !== 1) {
          return Result.fail(
            new HistoryDecodeError({
              phase: 'envelope',
              detail: 'metakit/Redacted envelope must have only _id',
            }),
          )
        }
        if (curAst === undefined || !allowsRedactedMarkerAst(curAst)) {
          return Result.fail(
            new HistoryDecodeError({
              phase: 'envelope',
              detail: 'unescaped metakit/Redacted marker at a non-redacted schema position',
            }),
          )
        }
        return Result.succeed(value)
      }
      if (id === WIRE_NON_FINITE_ID) {
        const token =
          keys.length === 2 && Object.hasOwn(value, 'value')
            ? tokenForNonFinite(value.value)
            : undefined
        if (token === undefined) {
          return Result.fail(
            new HistoryDecodeError({
              phase: 'envelope',
              detail: 'malformed metakit/NonFinite envelope',
            }),
          )
        }
        if (curAst === undefined) return Result.succeed(decodeWireLeaf(value))
        if (!allowsNumberAst(curAst)) {
          return Result.fail(
            new HistoryDecodeError({
              phase: 'envelope',
              detail: 'unescaped metakit/NonFinite marker at a non-number schema position',
            }),
          )
        }
        return Result.succeed(token)
      }
      const leaf = decodeWireLeaf(value)
      if (leaf !== WIRE_NOT_SENTINEL) return Result.succeed(leaf)
      if (isWireEscape(value)) {
        const inner = value.value
        if (!isPlainRecord(inner) || !Object.hasOwn(inner, '_id') || !isMetakitId(inner._id)) {
          return Result.fail(
            new HistoryDecodeError({
              phase: 'envelope',
              detail: 'metakit/Escape must wrap a plain object whose _id starts with "metakit/"',
            }),
          )
        }
        const out: Record<string, unknown> = {}
        for (const k of Object.keys(inner)) {
          if (
            curAst !== undefined &&
            isOptionalRedactedProp(curAst, k, inner) &&
            isRedactedMarker(inner[k])
          ) {
            continue
          }
          const sub = unescapeWireValue(
            inner[k],
            curAst !== undefined ? wireChildFieldAst(curAst, k, inner) : undefined,
            depth + 1,
            ancestors,
          )
          if (Result.isFailure(sub)) return Result.fail(sub.failure)
          setOwnSafe(out, k, sub.success)
        }
        return Result.succeed(out)
      }
      return Result.fail(
        new HistoryDecodeError({ phase: 'envelope', detail: `malformed metakit envelope "${id}"` }),
      )
    }

    if (curAst !== undefined && allowsOptionRedactedAst(curAst) && isWireSomeRedacted(value)) {
      return Result.succeed(value)
    }

    const out: Record<string, unknown> = {}
    for (const k of keys) {
      if (
        curAst !== undefined &&
        isOptionalRedactedProp(curAst, k, value) &&
        isRedactedMarker(value[k])
      ) {
        continue
      }
      const sub = unescapeWireValue(
        value[k],
        curAst !== undefined ? wireChildFieldAst(curAst, k, value) : undefined,
        depth + 1,
        ancestors,
      )
      if (Result.isFailure(sub)) return Result.fail(sub.failure)
      setOwnSafe(out, k, sub.success)
    }
    return Result.succeed(out)
  } catch {
    return Result.fail(
      new HistoryDecodeError({ phase: 'envelope', detail: 'unreadable wire value' }),
    )
  } finally {
    ancestors.delete(value)
  }
}
