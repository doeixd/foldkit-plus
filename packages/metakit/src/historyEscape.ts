/**
 * The JSON of a history's values, and back: what is a secret, a number JSON has
 * no form for or `undefined` stands in an envelope whose `_id` starts with
 * `metakit/`, and a record of the caller's that starts so is wrapped in
 * `{ _id: 'metakit/Escape', value }`. No Schema is asked: a secret comes as
 * `HIDDEN`, and data never does. Defines `__proto__` via
 * `Object.defineProperty` so decoding can never pollute prototypes.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { isEffectOption, isEffectRedacted } from './effectValue.js'
import { isRelationSlot } from './foldMade.js'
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
import { historySetOf } from './collectionOrigin.js'
import { keyedListOf } from './pathSchema.js'
import { isNullOrRedacted, isOptionOfRedacted, isRedactedAst } from './redactedFlow.js'
import {
  isRedactedMarker,
  REDACTED_ID as WIRE_REDACTED_ID,
  REDACTED_MARKER,
} from './redactedMarker.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import { mapOf } from './wholeCheckForms.js'
import { classFields } from './classFields.js'
import { HistoryDecodeError } from './historyTypes.js'

/** The wire marker written in place of any `Schema.Redacted` value, and its `_id`. */
export { isNullOrRedacted, isOptionOfRedacted, isRedactedAst, REDACTED_MARKER, WIRE_REDACTED_ID }

export const MAX_WIRE_DEPTH = 128

/**
 * What stands for a secret between Effect's codec and the text: no caller is
 * given it, and no Schema of a caller's takes it (`historyHidden.ts`).
 */
export const HIDDEN: unique symbol = Symbol('a hidden secret')

/**
 * What stands for a `null` at a place where a bare one is read as `undefined`
 * (`historyHidden.ts`), as `HIDDEN` does for a secret.
 */
export const HELD_NULL: unique symbol = Symbol('a null that is not undefined')

const WIRE_NULL_ID = 'metakit/Null'
const WIRE_MEMBER_ID = 'metakit/Member'

/** What a union's codec hands on where its text alone does not say which `member` wrote it (`historyMember.ts`). */
export class Said {
  constructor(
    /** The member's place among those the Schema declares. */
    readonly member: number,
    readonly text: unknown,
  ) {}
}

/** What `is` takes, handed on as it is by a codec on its way to the text. */
export const wireLeaf = <A>(is: (u: unknown) => u is A): Schema.Codec<A> =>
  Schema.declare(is, { toCodecJson: () => undefined })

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
  field: string | symbol,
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
  const set = historySetOf(cur)
  if (set !== undefined) return set.element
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
  WIRE_NULL_ID,
  WIRE_MEMBER_ID,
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

/**
 * Whether `value` holds something under a symbol, which no text can say. The rows
 * `Relation.withRows` gave a row are no part of it: a history leaves them out, and a
 * journal refuses them by name (`historyRelated.ts`).
 */
export const hasSymbolKey = (value: object): boolean => symbolKeysOf(value).length > 0

/** The symbols `value` holds data under; the slot of a relation is ours, and no data. */
export const symbolKeysOf = (value: object): ReadonlyArray<symbol> =>
  Object.getOwnPropertySymbols(value).filter(
    key => !isRelationSlot(key) && Object.getOwnPropertyDescriptor(value, key)?.enumerable === true,
  )

/**
 * A value on its way to a text, as JSON: a hidden secret is the marker, a number
 * JSON has no form for, `undefined`, a `null` that could be taken for it and a
 * text two members of a union read apart are an envelope, and a record whose
 * `_id` starts with `metakit/` is escaped, so what is data never reads as one.
 */
export const escapeWireValue = (
  value: unknown,
  depth = 0,
  ancestors = new Set<object>(),
): unknown => {
  if (value === undefined) return WIRE_UNDEFINED
  if (value === HIDDEN) return REDACTED_MARKER
  if (value === HELD_NULL) return { _id: WIRE_NULL_ID }
  if (typeof value === 'number') return encodeNonFinite(value) ?? value
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
    throw new Error(`non-JSON value (${typeof value}) cannot be wire-encoded`)
  }
  if (value === null || typeof value !== 'object') return value
  // No codec leaves one: this is a value no Schema was asked of, and its text could not be read back.
  if (isEffectRedacted(value)) throw new Error('a secret no Schema declares cannot be written')
  if (depth > MAX_WIRE_DEPTH) throw new Error('value exceeds maximum wire nesting depth')
  if (ancestors.has(value)) throw new Error('cyclic value cannot be wire-encoded')

  ancestors.add(value)
  try {
    if (value instanceof Said) {
      const { member, text } = value
      return { _id: WIRE_MEMBER_ID, member, value: escapeWireValue(text, depth + 1, ancestors) }
    }
    if (isEffectOption(value)) {
      return Option.match(value, {
        onNone: () => ({ _tag: 'None' }),
        onSome: held => ({ _tag: 'Some', value: escapeWireValue(held, depth + 1, ancestors) }),
      })
    }
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        throw new Error('non-plain array cannot be wire-encoded')
      }
      const len = value.length
      const out: Array<unknown> = []
      for (let i = 0; i < len; i++) out.push(escapeWireValue(value[i], depth + 1, ancestors))
      return out
    }
    if (!isPlainRecord(value)) throw new Error('non-plain object cannot be wire-encoded')
    if (hasSymbolKey(value)) throw new Error('a symbol key cannot be wire-encoded')

    const out: Record<string, unknown> = {}
    let isEnvelope = false
    for (const key of Object.keys(value)) {
      const held = value[key]
      if (key === '_id' && isMetakitId(held)) isEnvelope = true
      setOwnSafe(out, key, escapeWireValue(held, depth + 1, ancestors))
    }
    return isEnvelope ? { _id: WIRE_ESCAPE_ID, value: out } : out
  } finally {
    ancestors.delete(value)
  }
}

const envelope = (detail: string): Result.Result<never, HistoryDecodeError> =>
  Result.fail(new HistoryDecodeError({ phase: 'envelope', detail }))

/**
 * What `escapeWireValue` wrote, read back strictly: a malformed or unexpected
 * envelope, a cycle, excessive depth and an unreadable accessor are refused. A
 * marker outside an envelope is a `hidden` secret, which only a codec with a
 * secret at that place takes; where no Schema reads the value it is `refused`.
 */
export const unescapeWireValue = (
  value: unknown,
  marker: Set<unknown> | 'refused' = 'refused',
  depth = 0,
  ancestors = new Set<object>(),
): Result.Result<unknown, HistoryDecodeError> => {
  if (depth > MAX_WIRE_DEPTH) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'depth', detail: 'value exceeds maximum wire depth' }),
    )
  }
  if (value === null || typeof value !== 'object') return Result.succeed(value)
  if (ancestors.has(value)) return envelope('cyclic value is not allowed')

  const read = (each: unknown) => unescapeWireValue(each, marker, depth + 1, ancestors)
  const fields = (
    record: Readonly<Record<string, unknown>>,
  ): Result.Result<unknown, HistoryDecodeError> => {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(record)) {
      const held = read(record[key])
      if (Result.isFailure(held)) return Result.fail(held.failure)
      setOwnSafe(out, key, held.success)
    }
    return Result.succeed(out)
  }
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      const out: Array<unknown> = []
      for (let i = 0; i < value.length; i++) {
        const held = read(value[i])
        if (Result.isFailure(held)) return Result.fail(held.failure)
        out.push(held.success)
      }
      return Result.succeed(out)
    }
    if (!isPlainRecord(value)) return envelope('expected a plain wire object')

    const id = Object.hasOwn(value, '_id') ? value._id : undefined
    if (!isMetakitId(id)) return fields(value)
    if (!KNOWN_METAKIT_IDS.has(id)) return envelope('unknown metakit envelope')
    if (id === WIRE_REDACTED_ID) {
      if (!isRedactedMarker(value)) return envelope('metakit/Redacted envelope must have only _id')
      return marker === 'refused'
        ? envelope('unescaped metakit/Redacted marker at a non-redacted schema position')
        : Result.succeed(HIDDEN)
    }
    if (id === WIRE_NULL_ID) {
      if (Object.keys(value).length !== 1)
        return envelope('metakit/Null envelope must have only _id')
      return marker === 'refused'
        ? envelope('metakit/Null envelope where no schema reads it')
        : Result.succeed(HELD_NULL)
    }
    if (id === WIRE_MEMBER_ID) {
      const { member } = value
      if (
        Object.keys(value).length !== 3 ||
        typeof member !== 'number' ||
        !Object.hasOwn(value, 'value')
      )
        return envelope('metakit/Member envelope must have a member and a value')
      return marker === 'refused'
        ? envelope('metakit/Member envelope where no schema reads it')
        : Result.map(read(value.value), text => new Said(member, text))
    }
    const leaf = decodeWireLeaf(value)
    if (leaf !== WIRE_NOT_SENTINEL) return Result.succeed(leaf)
    if (!isWireEscape(value)) return envelope(`malformed metakit envelope "${id}"`)
    const inner = value.value
    if (!isPlainRecord(inner) || !Object.hasOwn(inner, '_id') || !isMetakitId(inner._id)) {
      return envelope('metakit/Escape must wrap a plain object whose _id starts with "metakit/"')
    }
    const data = fields(inner)
    if (
      marker !== 'refused' &&
      Result.isSuccess(data) &&
      isRedactedMarker(inner) &&
      isRedactedMarker(data.success)
    ) {
      marker.add(data.success)
    }
    return data
  } catch {
    return envelope('unreadable wire value')
  } finally {
    ancestors.delete(value)
  }
}

/** What the formats before each envelope have no way to say, by the envelope that says it. */
const SAID_SINCE: ReadonlyArray<{
  readonly ids: ReadonlyArray<string>
  readonly notIn: ReadonlyArray<string>
  readonly what: string
}> = [
  {
    ids: [WIRE_NULL_ID, WIRE_UNDEFINED_ID],
    notIn: ['metakit-history@1', 'metakit-journal@2'],
    what: 'write a null and an undefined apart',
  },
  {
    ids: [WIRE_MEMBER_ID],
    notIn: ['metakit-history@1', 'metakit-history@2', 'metakit-journal@2', 'metakit-journal@3'],
    what: 'say which member of a union wrote a text',
  },
]

/** Why `texts`, histories or segments of a journal, are none of `format`: they hold an envelope that began after it. */
export const notSaidIn = (format: string, texts: ReadonlyArray<unknown>): Option.Option<string> => {
  const later = SAID_SINCE.find(
    ({ ids, notIn }) => notIn.includes(format) && texts.some(text => spells(text, ids)),
  )
  return Option.map(
    Option.fromUndefinedOr(later),
    ({ what }) => `"${format}" has no way to ${what}; a later format does`,
  )
}

/**
 * Whether the text of a history, or of a segment of a journal, holds an envelope of `ids`. Only
 * what a Schema reads is asked: `metakit/Undefined` in a raw command is as old as raw commands are.
 */
const spells = (text: unknown, ids: ReadonlyArray<string>): boolean => {
  const within = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(within)
    if (!isPlainRecord(value)) return false
    const id = value['_id']
    if (typeof id === 'string' && ids.includes(id)) return true
    // Data that spells an envelope is under an escape, where only its fields may hold one.
    const data = isWireEscape(value) ? value.value : value
    return isPlainRecord(data) && Object.values(data).some(within)
  }
  const ofStep = (entry: unknown): boolean => {
    if (!isPlainRecord(entry)) return false
    const { command, outcome, expect } = entry
    // tag-check: open — the text of an entry before any Schema has read it
    const sent = isPlainRecord(command) && command['_tag'] === 'Sent'
    if (sent && (within(command['input']) || within(command['supplied']))) return true
    const answers = [outcome, expect, isPlainRecord(expect) ? expect['outcome'] : undefined]
    return answers.some(
      answer => isPlainRecord(answer) && (within(answer['writes']) || within(answer['emitted'])),
    )
  }
  if (!isPlainRecord(text)) return false
  const { start, entries } = text
  return within(start) || (Array.isArray(entries) && entries.some(ofStep))
}
