/**
 * Wire type and Effect `Schema` for `ObservedWrite` and `ObservedKey`.
 *
 * Every observed write is plain JSON-serializable data with no `undefined`
 * anywhere: removing an optional key or row field is its own variant
 * (`delete` / `keyed-field-delete`) so journals round-trip through JSON
 * without loss and `applyObserved` rebuilds the stepped state exactly.
 */
import { Option, Schema } from 'effect'
import type { Json } from './keyCodec.js'
import { decodeWireLeaf, isWireEscape, WIRE_NOT_SENTINEL } from './loweredObservedTable.js'
import { isRefusal } from './nodeOps.js'
import { isHeldList } from './pathStore.js'

/** Whether `value` is a plain record (`Object.prototype` or `null` prototype). */
export const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Whether `value` is `undefined` or holds an `undefined` anywhere inside plain records, arrays, `Set`s, `Option`s or held lists. */
export const hasUndefined = (value: unknown, seen: Set<object> = new Set()): boolean => {
  if (value === undefined) return true
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some(item => hasUndefined(item, seen))
  if (value instanceof Set) {
    for (const item of value) {
      if (hasUndefined(item, seen)) return true
    }
    return false
  }
  if (Option.isOption(value)) return Option.isSome(value) && hasUndefined(value.value, seen)
  if (isHeldList(value)) return value.toArray().some(row => hasUndefined(row, seen))
  if (isPlainRecord(value)) {
    return Object.keys(value).some(key => hasUndefined(value[key], seen))
  }
  return false
}

/** Whether `value` holds a non-finite number (`NaN`, `Infinity`, `-Infinity`) or `-0` anywhere inside plain records, arrays, `Set`s, `Option`s or held lists. */
export const hasNonFinite = (value: unknown, seen: Set<object> = new Set()): boolean => {
  if (typeof value === 'number') return !Number.isFinite(value) || Object.is(value, -0)
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some(item => hasNonFinite(item, seen))
  if (value instanceof Set) {
    for (const item of value) {
      if (hasNonFinite(item, seen)) return true
    }
    return false
  }
  if (Option.isOption(value)) return Option.isSome(value) && hasNonFinite(value.value, seen)
  if (isHeldList(value)) return value.toArray().some(row => hasNonFinite(row, seen))
  if (isPlainRecord(value)) {
    return Object.keys(value).some(key => hasNonFinite(value[key], seen))
  }
  return false
}

const KeyJson: Schema.Codec<Json, Json> = Schema.suspend(() =>
  Schema.Union([
    Schema.String,
    Schema.Number.check(
      Schema.isFinite(),
      Schema.makeFilter(n =>
        !Object.is(n, -0) ? undefined : 'negative zero (-0) is not portable',
      ),
    ),
    Schema.Boolean,
    Schema.Array(KeyJson),
    Schema.Record(Schema.String, KeyJson),
  ]),
)

const DefinedValue = Schema.Unknown.check(
  Schema.makeFilter(
    value =>
      hasUndefined(value)
        ? 'an observed write carries no undefined value; use kind "delete" or "keyed-field-delete"'
        : hasNonFinite(value)
          ? 'an observed write carries no non-finite number or -0; encode with metakit/NonFinite'
          : undefined,
    { title: 'DefinedValue' },
  ),
)

const PathSegments = Schema.Array(Schema.String)
const NonEmptyPath = Schema.Array(Schema.String).check(Schema.isMinLength(1))
const NonNegativeIndex = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** The declared key naming one row of a keyed list in an observed write. */
export const ObservedKey = Schema.Struct({
  field: Schema.String,
  value: KeyJson,
})
export type ObservedKey = Schema.Schema.Type<typeof ObservedKey>

/**
 * An observed change under a state path, with the value the place now holds
 * as the step computed it; reading it evaluates nothing. A keyed field names
 * the domain key, not a list index. Carries no `undefined` anywhere.
 *
 * - `path`: the subtree written.
 * - `delete`: an own key removed at a non-empty path (e.g. an `optionalKey`).
 * - `membership`: the whole list as it now stands, by reference, so the order
 *   a change gave it is kept.
 * - `keyed-field`: the field's value in the row at the key.
 * - `keyed-field-delete`: an own field removed from the row at the key.
 * - `keyed-remove`, `keyed-insert`: a row removed or inserted by key (e.g.
 *   when a structured key changes). Replay removes the old key, then inserts
 *   the new row at its index.
 */
export const ObservedWrite = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('path'),
    path: PathSegments,
    value: DefinedValue,
  }),
  Schema.Struct({
    kind: Schema.Literal('delete'),
    path: NonEmptyPath,
  }),
  Schema.Struct({
    kind: Schema.Literal('membership'),
    path: PathSegments,
    value: DefinedValue,
  }),
  Schema.Struct({
    kind: Schema.Literal('keyed-field'),
    path: PathSegments,
    key: ObservedKey,
    field: Schema.String,
    value: DefinedValue,
  }),
  Schema.Struct({
    kind: Schema.Literal('keyed-field-delete'),
    path: PathSegments,
    key: ObservedKey,
    field: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal('keyed-remove'),
    path: PathSegments,
    key: ObservedKey,
  }),
  Schema.Struct({
    kind: Schema.Literal('keyed-insert'),
    path: PathSegments,
    key: ObservedKey,
    index: NonNegativeIndex,
    value: DefinedValue,
  }),
]).pipe(Schema.toTaggedUnion('kind'))

export type ObservedWrite = Schema.Schema.Type<typeof ObservedWrite>

export const isJsonEffectNone = Schema.is(
  Schema.Struct({ _id: Schema.Literal('Option'), _tag: Schema.Literal('None') }),
)
export const isJsonEffectSome = Schema.is(
  Schema.Struct({
    _id: Schema.Literal('Option'),
    _tag: Schema.Literal('Some'),
    value: Schema.Unknown,
  }),
)
export const isPlainNone = Schema.is(Schema.Struct({ _tag: Schema.Literal('None') }))
export const isPlainSome = Schema.is(
  Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Unknown }),
)

const sameVariant = (
  prior: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
): boolean =>
  !(
    Object.hasOwn(prior, '_tag') &&
    Object.hasOwn(next, '_tag') &&
    !Object.is(prior._tag, next._tag)
  )

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  } else {
    target[key] = value
  }
}

const MAX_OBSERVED_DEPTH = 128

const guardTraversal = (depth: number, value: object, ancestors: Set<object>): void => {
  if (depth > MAX_OBSERVED_DEPTH) {
    throw new Error('[metakit] applyObserved: value exceeds maximum traversal depth')
  }
  if (ancestors.has(value)) {
    throw new Error('[metakit] applyObserved: cyclic value is not supported')
  }
}

const reviveEscaped = (
  inner: unknown,
  convertJsonOptions: boolean,
  depth: number,
  ancestors: Set<object>,
): unknown => {
  if (!isPlainRecord(inner)) return decodeWireValue(inner, convertJsonOptions, depth, ancestors)
  guardTraversal(depth, inner, ancestors)
  ancestors.add(inner)
  try {
    let next: Record<string, unknown> | undefined
    for (const key of Object.keys(inner)) {
      const revived = decodeWireValue(inner[key], convertJsonOptions, depth + 1, ancestors)
      if (!Object.is(revived, inner[key])) {
        next ??= { ...inner }
        setOwn(next, key, revived)
      }
    }
    return next ?? inner
  } finally {
    ancestors.delete(inner)
  }
}

const decodeWireValue = (
  value: unknown,
  convertJsonOptions: boolean,
  depth = 0,
  ancestors: Set<object> = new Set(),
): unknown => {
  if (value === null || typeof value !== 'object') return value
  guardTraversal(depth, value, ancestors)
  ancestors.add(value)
  try {
    if (Option.isOption(value)) {
      if (Option.isNone(value)) return value
      const revived = decodeWireValue(value.value, convertJsonOptions, depth + 1, ancestors)
      return Object.is(revived, value.value) ? value : Option.some(revived)
    }
    if (isHeldList(value)) {
      const rows = value.toArray()
      let next: Array<unknown> | undefined
      for (let i = 0; i < rows.length; i++) {
        const revived = decodeWireValue(rows[i], convertJsonOptions, depth + 1, ancestors)
        if (!Object.is(revived, rows[i])) {
          next ??= rows.slice()
          next[i] = revived
        }
      }
      if (next === undefined) return value
      const rebuilt = value.rebuild(next)
      if (isRefusal(rebuilt)) throw rebuilt
      return rebuilt
    }
    if (Array.isArray(value)) {
      let next: Array<unknown> | undefined
      for (let i = 0; i < value.length; i++) {
        const revived = decodeWireValue(value[i], convertJsonOptions, depth + 1, ancestors)
        if (!Object.is(revived, value[i])) {
          next ??= value.slice()
          next[i] = revived
        }
      }
      return next ?? value
    }
    if (!isPlainRecord(value)) return value
    const leaf = decodeWireLeaf(value)
    if (leaf !== WIRE_NOT_SENTINEL) return leaf
    if (isWireEscape(value))
      return reviveEscaped(value.value, convertJsonOptions, depth + 1, ancestors)
    const keys = Object.keys(value)
    if (convertJsonOptions) {
      if (keys.length === 2 && isJsonEffectNone(value)) return Option.none()
      if (keys.length === 3 && isJsonEffectSome(value)) {
        return Option.some(decodeWireValue(value.value, true, depth + 1, ancestors))
      }
    }
    let next: Record<string, unknown> | undefined
    for (const key of keys) {
      const revived = decodeWireValue(value[key], convertJsonOptions, depth + 1, ancestors)
      if (!Object.is(revived, value[key])) {
        next ??= { ...value }
        setOwn(next, key, revived)
      }
    }
    return next ?? value
  } finally {
    ancestors.delete(value)
  }
}

/** Decode lossless wire sentinels (`undefined`, `NaN`, `Infinity`, `-0`, `metakit/Escape`) without sniffing `{ _id: 'Option' }`. */
export const decodeWire = (value: unknown): unknown => decodeWireValue(value, false)

/** Revive Effect `Option.toJSON()` objects and lossless wire sentinels (`undefined`, `NaN`, `Infinity`, `-0`). */
export const reviveOptions = (value: unknown): unknown => decodeWireValue(value, true)

const optionShapeKey = (value: unknown, depth = 0): string | undefined => {
  if (depth > 8 || value === null || typeof value !== 'object') return undefined
  if (Option.isOption(value)) {
    if (Option.isNone(value)) return 'O'
    const inner = optionShapeKey(value.value, depth + 1)
    return inner === undefined ? 'O' : `O(${inner})`
  }
  if (isHeldList(value)) {
    const inner =
      value.size > 0 ? optionShapeKey(Option.getOrUndefined(value.at(0)), depth + 1) : undefined
    return inner === undefined ? undefined : `K:${value.keyField}(${inner})`
  }
  if (Array.isArray(value)) {
    const parts: Array<string> = []
    for (let i = 0; i < value.length; i++) {
      const inner = optionShapeKey(value[i], depth + 1)
      if (inner !== undefined) parts.push(`${i}:${inner}`)
    }
    return parts.length === 0 ? undefined : `[${value.length}:${parts.join(',')}]`
  }
  if (!isPlainRecord(value)) return undefined
  const parts: Array<string> = []
  for (const key of Object.keys(value)) {
    const inner = optionShapeKey(value[key], depth + 1)
    if (inner !== undefined) parts.push(`${key}:${inner}`)
  }
  if (parts.length === 0) return undefined
  const tag = Object.hasOwn(value, '_tag') ? `@${String(value._tag)}:` : ''
  return `{${tag}${parts.join(',')}}`
}

const templatesByKey = (
  items: ReadonlyArray<unknown>,
  keyOf: (value: unknown) => string | undefined,
): ReadonlyArray<unknown> => {
  const seen = new Set<string>()
  const templates: Array<unknown> = []
  for (const item of items) {
    const key = keyOf(item)
    if (key === undefined || seen.has(key)) continue
    seen.add(key)
    templates.push(item)
  }
  return templates
}

const sameTagTemplate = (template: unknown, item: unknown): boolean =>
  isPlainRecord(template) &&
  isPlainRecord(item) &&
  Object.hasOwn(template, '_tag') &&
  Object.hasOwn(item, '_tag') &&
  Object.is(template._tag, item._tag)

const revivePlainOptionsAgainst = (
  prior: unknown,
  value: unknown,
  depth = 0,
  ancestors: Set<object> = new Set(),
): unknown => {
  if (value === null || typeof value !== 'object') return value
  guardTraversal(depth, value, ancestors)
  ancestors.add(value)
  try {
    if (Option.isOption(prior)) {
      if (Option.isOption(value)) {
        if (Option.isNone(value)) return value
        const inner = Option.isSome(prior)
          ? revivePlainOptionsAgainst(prior.value, value.value, depth + 1, ancestors)
          : value.value
        return Object.is(inner, value.value) ? value : Option.some(inner)
      }
      if (isPlainRecord(value)) {
        const count = Object.keys(value).length
        if (count === 1 && isPlainNone(value)) return Option.none()
        if (count === 2 && isPlainSome(value)) {
          const inner = Option.isSome(prior)
            ? revivePlainOptionsAgainst(prior.value, value.value, depth + 1, ancestors)
            : value.value
          return Option.some(inner)
        }
        if (count === 2 && isJsonEffectNone(value)) return Option.none()
        if (count === 3 && isJsonEffectSome(value)) {
          const inner = Option.isSome(prior)
            ? revivePlainOptionsAgainst(prior.value, value.value, depth + 1, ancestors)
            : value.value
          return Option.some(inner)
        }
      }
      return value
    }
    if (Array.isArray(prior) && Array.isArray(value) && prior.length === value.length) {
      let next: Array<unknown> | undefined
      for (let i = 0; i < value.length; i++) {
        const revived = revivePlainOptionsAgainst(prior[i], value[i], depth + 1, ancestors)
        if (!Object.is(revived, value[i])) {
          next ??= value.slice()
          next[i] = revived
        }
      }
      return next ?? value
    }
    if (isPlainRecord(prior) && isPlainRecord(value) && sameVariant(prior, value)) {
      let next: Record<string, unknown> | undefined
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(prior, key)) continue
        const revived = revivePlainOptionsAgainst(prior[key], value[key], depth + 1, ancestors)
        if (!Object.is(revived, value[key])) {
          next ??= { ...value }
          setOwn(next, key, revived)
        }
      }
      return next ?? value
    }
    return value
  } finally {
    ancestors.delete(value)
  }
}

/** Revive `value` against `prior`: decodes wire sentinels everywhere, and revives `Option` encodings only where `prior` holds an `Option`. */
export const reviveAgainst = (
  prior: unknown,
  value: unknown,
  depth = 0,
  ancestors: Set<object> = new Set(),
): unknown => {
  if (value === null || typeof value !== 'object') return value
  guardTraversal(depth, value, ancestors)
  ancestors.add(value)
  try {
    if (Option.isOption(prior)) {
      if (Option.isOption(value)) {
        if (Option.isNone(value)) return value
        const inner = Option.isSome(prior)
          ? reviveAgainst(prior.value, value.value, depth + 1, ancestors)
          : decodeWireValue(value.value, false, depth + 1, ancestors)
        return Object.is(inner, value.value) ? value : Option.some(inner)
      }
      if (isPlainRecord(value)) {
        const leaf = decodeWireLeaf(value)
        if (leaf !== WIRE_NOT_SENTINEL) return leaf
        if (isWireEscape(value)) return reviveEscaped(value.value, false, depth + 1, ancestors)
        const keys = Object.keys(value)
        if (keys.length === 1 && isPlainNone(value)) return Option.none()
        if (keys.length === 2 && isPlainSome(value)) {
          const inner = Option.isSome(prior)
            ? reviveAgainst(prior.value, value.value, depth + 1, ancestors)
            : decodeWireValue(value.value, false, depth + 1, ancestors)
          return Option.some(inner)
        }
        if (keys.length === 2 && isJsonEffectNone(value)) return Option.none()
        if (keys.length === 3 && isJsonEffectSome(value)) {
          const inner = Option.isSome(prior)
            ? reviveAgainst(prior.value, value.value, depth + 1, ancestors)
            : decodeWireValue(value.value, false, depth + 1, ancestors)
          return Option.some(inner)
        }
      }
      ancestors.delete(value)
      return decodeWireValue(value, false, depth, ancestors)
    }
    const priorItems = isHeldList(prior)
      ? prior.toArray()
      : Array.isArray(prior)
        ? prior
        : undefined
    if (priorItems !== undefined && Array.isArray(value)) {
      if (priorItems.length === value.length) {
        let next: Array<unknown> | undefined
        let templates: ReadonlyArray<unknown> | undefined
        for (let i = 0; i < value.length; i++) {
          const priorItem = priorItems[i]
          const nextItem = value[i]
          let revived = reviveAgainst(priorItem, nextItem, depth + 1, ancestors)
          if (
            isPlainRecord(priorItem) &&
            isPlainRecord(nextItem) &&
            !sameVariant(priorItem, nextItem)
          ) {
            templates ??= templatesByKey(priorItems, optionShapeKey)
            for (const template of templates) {
              if (sameTagTemplate(template, revived)) {
                revived = revivePlainOptionsAgainst(template, revived, depth + 1, ancestors)
              }
            }
          }
          if (!Object.is(revived, nextItem)) {
            next ??= value.slice()
            next[i] = revived
          }
        }
        return next ?? value
      }
      if (priorItems.length > 0) {
        const templates = templatesByKey(priorItems, optionShapeKey)
        if (templates.length > 0) {
          let next: Array<unknown> | undefined
          for (let i = 0; i < value.length; i++) {
            let current = decodeWireValue(value[i], false, depth + 1, ancestors)
            for (const template of templates) {
              current = revivePlainOptionsAgainst(template, current, depth + 1, ancestors)
            }
            if (!Object.is(current, value[i])) {
              next ??= value.slice()
              next[i] = current
            }
          }
          return next ?? value
        }
      }
    }
    if (isPlainRecord(prior) && isPlainRecord(value) && sameVariant(prior, value)) {
      const leaf = decodeWireLeaf(value)
      if (leaf !== WIRE_NOT_SENTINEL) return leaf
      if (isWireEscape(value)) return reviveEscaped(value.value, false, depth + 1, ancestors)
      const keys = Object.keys(value)
      let next: Record<string, unknown> | undefined
      for (const key of keys) {
        const revived = Object.hasOwn(prior, key)
          ? reviveAgainst(prior[key], value[key], depth + 1, ancestors)
          : decodeWireValue(value[key], false, depth + 1, ancestors)
        if (!Object.is(revived, value[key])) {
          next ??= { ...value }
          setOwn(next, key, revived)
        }
      }
      return next ?? value
    }
    ancestors.delete(value)
    return decodeWireValue(value, false, depth, ancestors)
  } finally {
    ancestors.delete(value)
  }
}

const heldShapeKey = (value: unknown, depth = 0): string | undefined => {
  if (depth > 8 || value === null || typeof value !== 'object') return undefined
  if (value instanceof Set) return 'S'
  if (isHeldList(value)) {
    const inner =
      value.size > 0 ? heldShapeKey(Option.getOrUndefined(value.at(0)), depth + 1) : undefined
    return inner === undefined ? `K:${value.keyField}` : `K:${value.keyField}(${inner})`
  }
  if (Option.isOption(value)) {
    if (Option.isNone(value)) return undefined
    const inner = heldShapeKey(value.value, depth + 1)
    return inner === undefined ? undefined : `O(${inner})`
  }
  if (Array.isArray(value)) {
    const parts: Array<string> = []
    for (let i = 0; i < value.length; i++) {
      const inner = heldShapeKey(value[i], depth + 1)
      if (inner !== undefined) parts.push(`${i}:${inner}`)
    }
    return parts.length === 0 ? undefined : `[${value.length}:${parts.join(',')}]`
  }
  if (!isPlainRecord(value)) return undefined
  const parts: Array<string> = []
  for (const key of Object.keys(value)) {
    const inner = heldShapeKey(value[key], depth + 1)
    if (inner !== undefined) parts.push(`${key}:${inner}`)
  }
  if (parts.length === 0) return undefined
  const tag = Object.hasOwn(value, '_tag') ? `@${String(value._tag)}:` : ''
  return `{${tag}${parts.join(',')}}`
}

const heldTemplatesOfRows = (rows: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  templatesByKey(rows, heldShapeKey)

const heldTemplatesOf = (list: import('./pathStore.js').HeldList): ReadonlyArray<unknown> =>
  heldTemplatesOfRows(list.toArray())

/** Rebuild a single row using `priorRow` when known, falling back to held-form templates from `list`. */
export const rebuildHeldRowFromList = (list: unknown, priorRow: unknown, row: unknown): unknown => {
  let current = priorRow === undefined ? row : rebuildHeld(priorRow, row)
  if (priorRow === undefined && isHeldList(list) && list.size > 0) {
    for (const template of heldTemplatesOf(list)) {
      current = rebuildHeld(template, current)
    }
  }
  return current
}

const rebuildHeldListRows = (
  prior: import('./pathStore.js').HeldList,
  rows: ReadonlyArray<unknown>,
  depth: number,
  ancestors: Set<object>,
): ReadonlyArray<unknown> => {
  let out: Array<unknown> | undefined
  let templates: ReadonlyArray<unknown> | undefined
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (typeof row !== 'object' || row === null) continue
    const rawKey =
      prior.structured !== undefined
        ? prior.structured.read(row)
        : Object.hasOwn(row, prior.keyField)
          ? (row as Readonly<Record<string, unknown>>)[prior.keyField]
          : undefined
    const priorRow = Option.flatMap(prior.keyOf(rawKey), k => prior.get(k))
    let rebuilt: unknown
    if (Option.isSome(priorRow)) {
      rebuilt = rebuildHeld(priorRow.value, row, depth + 1, ancestors)
    } else if (prior.size > 0) {
      let current: unknown = row
      if (rows.length === prior.size) {
        const atSame = prior.at(i)
        if (Option.isSome(atSame))
          current = rebuildHeld(atSame.value, current, depth + 1, ancestors)
      }
      templates ??= heldTemplatesOf(prior)
      for (const template of templates) {
        current = rebuildHeld(template, current, depth + 1, ancestors)
      }
      rebuilt = current
    } else {
      continue
    }
    if (!Object.is(rebuilt, row)) {
      out ??= rows.slice()
      out[i] = rebuilt
    }
  }
  return out ?? rows
}

/** Rebuild JSON-parsed arrays back into held lists and `Set`s where `prior` holds them, recursively. */
export const rebuildHeld = (
  prior: unknown,
  next: unknown,
  depth = 0,
  ancestors: Set<object> = new Set(),
): unknown => {
  if (next === null || typeof next !== 'object') return next
  guardTraversal(depth, next, ancestors)
  ancestors.add(next)
  try {
    if (
      Option.isOption(prior) &&
      Option.isSome(prior) &&
      Option.isOption(next) &&
      Option.isSome(next)
    ) {
      const rebuilt = rebuildHeld(prior.value, next.value, depth + 1, ancestors)
      return Object.is(rebuilt, next.value) ? next : Option.some(rebuilt)
    }
    if (isHeldList(prior) && Array.isArray(next)) {
      const rebuilt = prior.rebuild(rebuildHeldListRows(prior, next, depth, ancestors))
      if (isRefusal(rebuilt)) throw rebuilt
      return rebuilt
    }
    if (isHeldList(prior) && isHeldList(next)) {
      const rows = next.toArray()
      const rebuiltRows = rebuildHeldListRows(prior, rows, depth, ancestors)
      if (rebuiltRows === rows) return next
      const rebuilt = next.rebuild(rebuiltRows)
      if (isRefusal(rebuilt)) throw rebuilt
      return rebuilt
    }
    if (prior instanceof Set && Array.isArray(next)) return new Set(next)
    if (Array.isArray(prior) && Array.isArray(next)) {
      if (prior.length === next.length) {
        let out: Array<unknown> | undefined
        let templates: ReadonlyArray<unknown> | undefined
        for (let i = 0; i < next.length; i++) {
          const priorItem = prior[i]
          const nextItem = next[i]
          let rebuilt = rebuildHeld(priorItem, nextItem, depth + 1, ancestors)
          if (
            isPlainRecord(priorItem) &&
            isPlainRecord(nextItem) &&
            !sameVariant(priorItem, nextItem)
          ) {
            templates ??= heldTemplatesOfRows(prior)
            for (const template of templates) {
              if (sameTagTemplate(template, rebuilt)) {
                rebuilt = rebuildHeld(template, rebuilt, depth + 1, ancestors)
              }
            }
          }
          if (!Object.is(rebuilt, nextItem)) {
            out ??= next.slice()
            out[i] = rebuilt
          }
        }
        return out ?? next
      }
      if (prior.length > 0) {
        const templates = heldTemplatesOfRows(prior).filter(template => {
          if (template instanceof Set) return prior.every(item => item instanceof Set)
          if (isHeldList(template)) return prior.every(isHeldList)
          return true
        })
        if (templates.length === 0) return next
        let out: Array<unknown> | undefined
        for (let i = 0; i < next.length; i++) {
          let current = next[i]
          for (const template of templates) {
            current = rebuildHeld(template, current, depth + 1, ancestors)
          }
          if (!Object.is(current, next[i])) {
            out ??= next.slice()
            out[i] = current
          }
        }
        return out ?? next
      }
    }
    if (isPlainRecord(prior) && isPlainRecord(next) && sameVariant(prior, next)) {
      let out: Record<string, unknown> | undefined
      for (const key of Object.keys(next)) {
        if (!Object.hasOwn(prior, key)) continue
        const rebuilt = rebuildHeld(prior[key], next[key], depth + 1, ancestors)
        if (!Object.is(rebuilt, next[key])) {
          out ??= { ...next }
          out[key] = rebuilt
        }
      }
      return out ?? next
    }
    return next
  } finally {
    ancestors.delete(next)
  }
}
