/**
 * Strict `metakit/` wire envelope escaping and unescaping for MetaKit histories.
 *
 * Only preserves `{ _id: 'metakit/Redacted' }` unescaped at schema positions
 * that are explicitly redacted; everywhere else (including untyped positions),
 * any plain object whose `_id` starts with `metakit/` is wrapped in
 * `{ _id: 'metakit/Escape', value }`. Defines `__proto__` via
 * `Object.defineProperty` so decoding can never pollute prototypes.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { absenceOf } from './build.js'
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
import { keyedListOf, setListOf } from './pathSchema.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import { classFields, mapOf, redactedInner } from './wholeCheckForms.js'
import { HistoryDecodeError } from './historyTypes.js'

import { REDACTED_ID as WIRE_REDACTED_ID, REDACTED_MARKER } from './redactedMarker.js'

/** The wire marker written in place of any `Schema.Redacted` value, and its `_id`. */
export { REDACTED_MARKER, WIRE_REDACTED_ID }

export const isRedactedAst = (ast: SchemaAST.AST): boolean => Option.isSome(redactedInner(ast))

export const isNullOrRedacted = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isUnion(ast) || ast.types.length !== 2) return Option.none()
  const info = absenceOf(ast)
  if (!info.forms.null || info.forms.undefined || info.present.length !== 1) return Option.none()
  const inner = info.present[0]!
  return isRedactedAst(inner) ? Option.some(inner) : Option.none()
}

export const isOptionOfRedacted = (ast: SchemaAST.AST): boolean =>
  Option.exists(optionInner(ast), isRedactedAst)

export const childFieldAst = (ast: SchemaAST.AST, field: string): SchemaAST.AST | undefined => {
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return field === 'value' ? opt.value : undefined
  if (SchemaAST.isObjects(cur)) {
    const prop = cur.propertySignatures.find(p => p.name === field)
    if (prop !== undefined) return prop.type
    if (cur.indexSignatures.length > 0) return cur.indexSignatures[0]!.type
  }
  if (SchemaAST.isUnion(cur)) {
    const matches: Array<SchemaAST.AST> = []
    for (const member of cur.types) {
      const found = childFieldAst(member, field)
      if (found !== undefined) matches.push(found)
    }
    if (matches.length === 0) return undefined
    if (matches.length === 1) return matches[0]
    // Only treat the union's field as redacted if EVERY matching variant redacts it.
    return matches.every(
      m => isRedactedAst(m) || isOptionOfRedacted(m) || Option.isSome(isNullOrRedacted(m)),
    )
      ? matches[0]
      : matches.find(
          m => !isRedactedAst(m) && !isOptionOfRedacted(m) && Option.isNone(isNullOrRedacted(m)),
        )
  }
  const cls = classFields(cur)
  if (Option.isSome(cls)) return childFieldAst(cls.value, field)
  return undefined
}

export const childElementAst = (ast: SchemaAST.AST, index: number): SchemaAST.AST | undefined => {
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const keyed = keyedListOf(cur)
  if (Option.isSome(keyed)) return keyed.value.list.rest[0]
  const setList = setListOf(cur)
  if (Option.isSome(setList)) return setList.value.element
  const map = mapOf(cur)
  if (Option.isSome(map)) {
    return Schema.Tuple([Schema.make(map.value.key), Schema.make(map.value.value)]).ast
  }
  if (SchemaAST.isArrays(cur)) {
    return index < cur.elements.length ? cur.elements[index] : cur.rest[0]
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

const setOwnSafe = (target: Record<string, unknown>, key: string, value: unknown): void => {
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

const isExactRedactedMarker = (value: unknown): boolean =>
  isPlainRecord(value) &&
  Object.keys(value).length === 1 &&
  Object.hasOwn(value, '_id') &&
  value._id === WIRE_REDACTED_ID

const isWireSomeRedacted = (value: Record<string, unknown>, keyCount: number): boolean =>
  keyCount === 2 &&
  // tag-check: open — raw JSON wire object checked for Option.Some encoding at the boundary
  value._tag === 'Some' &&
  isExactRedactedMarker(value.value)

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

/**
 * Escape real JSON values whose `_id` starts with `metakit/` and lossless
 * non-finite / undefined leaves. Only preserves `{ _id: 'metakit/Redacted' }`
 * unescaped when `ast` is explicitly a redacted schema position.
 */
export const escapeWireValue = (value: unknown, ast?: SchemaAST.AST): unknown => {
  if (value === undefined) return WIRE_UNDEFINED
  if (typeof value === 'number') return encodeNonFinite(value) ?? value
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.map((item, i) =>
      escapeWireValue(item, ast !== undefined ? childElementAst(ast, i) : undefined),
    )
  }
  if (!isPlainRecord(value)) return value

  const curAst = ast !== undefined && SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (
    curAst !== undefined &&
    isExactRedactedMarker(value) &&
    (isRedactedAst(curAst) || Option.isSome(isNullOrRedacted(curAst)))
  ) {
    return value
  }
  if (
    curAst !== undefined &&
    isOptionOfRedacted(curAst) &&
    isWireSomeRedacted(value, Object.keys(value).length)
  ) {
    return value
  }

  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    const childAst = curAst !== undefined ? childFieldAst(curAst, key) : undefined
    setOwnSafe(out, key, escapeWireValue(value[key], childAst))
  }
  if (Object.hasOwn(value, '_id') && isMetakitId(value._id)) {
    return { _id: WIRE_ESCAPE_ID, value: out }
  }
  return out
}

/**
 * Unescape `metakit/` envelopes strictly, refusing malformed or unexpected
 * markers, omitting `optionalKey(Redacted)` markers so absence is installed,
 * and defining `__proto__` safely via `Object.defineProperty`.
 */
export const unescapeWireValue = (
  value: unknown,
  ast?: SchemaAST.AST,
): Result.Result<unknown, HistoryDecodeError> => {
  if (value === null || typeof value !== 'object') return Result.succeed(value)
  if (Array.isArray(value)) {
    const out: Array<unknown> = []
    for (let i = 0; i < value.length; i++) {
      const elemAst = ast !== undefined ? childElementAst(ast, i) : undefined
      const decoded = unescapeWireValue(value[i], elemAst)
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
      if (
        curAst === undefined ||
        (!isRedactedAst(curAst) && !Option.isSome(isNullOrRedacted(curAst)))
      ) {
        return Result.fail(
          new HistoryDecodeError({
            phase: 'envelope',
            detail: 'unescaped metakit/Redacted marker at a non-redacted schema position',
          }),
        )
      }
      return Result.succeed(value)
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
          isExactRedactedMarker(inner[k])
        ) {
          continue
        }
        const sub = unescapeWireValue(
          inner[k],
          curAst !== undefined ? childFieldAst(curAst, k) : undefined,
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

  if (
    curAst !== undefined &&
    isOptionOfRedacted(curAst) &&
    isWireSomeRedacted(value, keys.length)
  ) {
    return Result.succeed(value)
  }

  const out: Record<string, unknown> = {}
  for (const k of keys) {
    if (
      curAst !== undefined &&
      isOptionalRedactedProp(curAst, k, value) &&
      isExactRedactedMarker(value[k])
    ) {
      continue
    }
    const sub = unescapeWireValue(
      value[k],
      curAst !== undefined ? childFieldAst(curAst, k) : undefined,
    )
    if (Result.isFailure(sub)) return Result.fail(sub.failure)
    setOwnSafe(out, k, sub.success)
  }
  return Result.succeed(out)
}
