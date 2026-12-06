/**
 * Runtime reading, canonical ordering, rebuilding, equality, and transition
 * write-holding for sets declared with `Sets.of(Element)`. Carried on the
 * declaration's `metakit/set` annotation so pages that declare no set keep
 * none of this module.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { isRefusal } from './nodeOps.js'
import { setListOf, type SetListInfo } from './pathSchema.js'
import { isHeldList, readable, readAt, storeAt } from './pathStore.js'
import { taggedUnion } from './variantWrite.js'
import type { WriteHolds } from './writeHolds.js'

const compareCanonical = (a: unknown, b: unknown): number => {
  if (a === b) return 0
  if (a === null) return -1
  if (b === null) return 1
  const ta = typeof a
  const tb = typeof b
  if (ta !== tb) return ta < tb ? -1 : 1
  if (ta === 'number') {
    if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1
    if (Number.isNaN(b)) return -1
    return (a as number) < (b as number) ? -1 : 1
  }
  if (ta === 'string') {
    const left = a as string
    const right = b as string
    for (let i = 0, j = 0; ;) {
      const x = left.codePointAt(i)
      const y = right.codePointAt(j)
      if (x !== y) return x === undefined ? -1 : y === undefined ? 1 : x - y
      i += x! > 0xffff ? 2 : 1
      j += y! > 0xffff ? 2 : 1
    }
  }
  return ta === 'boolean' ? (a ? 1 : -1) : 0
}

/** Read a `ReadonlySet` as a canonical ascending array (numbers with `-0` as `0`, strings by code point, booleans `false < true`, `null` first). */
const setToArray = (value: ReadonlySet<unknown>): ReadonlyArray<unknown> => {
  const items = Array.from(value, item => (Object.is(item, -0) ? 0 : item))
  return items.length > 1 ? items.sort(compareCanonical) : items
}

const readSet = (value: unknown): unknown => (value instanceof Set ? setToArray(value) : value)

const fromArray = (items: ReadonlyArray<unknown>): ReadonlySet<unknown> => new Set(items)

/** Whether two values are identical, or two `Set`s with the same members. */
const sameSet = (held: unknown, next: unknown): boolean => {
  if (Object.is(held, next)) return true
  if (held instanceof Set && next instanceof Set) {
    if (held.size !== next.size) return false
    for (const item of held) if (!next.has(item)) return false
    return true
  }
  return false
}

const writeSet = (
  segments: ReadonlyArray<string>,
  env: unknown,
  value: unknown,
  option: boolean,
): unknown => {
  const empty = segments.length === 0
  const held = empty ? Option.some(env) : readAt(segments, env, false)
  const built = Array.isArray(value) ? new Set(value) : value
  const stored = option ? (value === null ? Option.none() : Option.some(built)) : built
  if (Option.exists(held, current => sameSet(option ? readable(current) : current, built))) {
    return env
  }
  return empty ? stored : storeAt(segments, env, stored)
}

type HoldFn = (value: unknown, previous?: unknown) => unknown

const holdSet: HoldFn = (value, previous) => {
  const prev = readable(readable(previous))
  if (Array.isArray(value)) {
    const next = new Set(value)
    return sameSet(prev, next) ? prev : next
  }
  return value instanceof Set && sameSet(prev, value) ? prev : value
}

const holdOptionSet: HoldFn = (value, previous) => {
  const raw = readable(value)
  if (raw === value || raw === null) return value
  const inner = holdSet(raw, previous)
  return Object.is(inner, raw) ? value : Option.some(inner)
}

const members = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const at = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isUnion(at)) return at.types.flatMap(members)
  return SchemaAST.isObjects(at) || SchemaAST.isDeclaration(at) ? [at] : []
}

const fieldsOf = (member: SchemaAST.Objects): Option.Option<HoldFn> => {
  const fields = member.propertySignatures.flatMap(property =>
    typeof property.name === 'string'
      ? Option.toArray(
          Option.map(holdsAt(property.type, false), fn => [property.name as string, fn] as const),
        )
      : [],
  )
  if (fields.length === 0) return Option.none()
  return Option.some((value, previous) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value) || isHeldList(value)) {
      return value
    }
    const record = value as Readonly<Record<string, unknown>>
    const prevRaw = readable(previous)
    const prevRecord =
      prevRaw !== null && typeof prevRaw === 'object'
        ? (prevRaw as Readonly<Record<string, unknown>>)
        : undefined
    let next: Record<string, unknown> | undefined
    for (const [field, fn] of fields) {
      if (!Object.hasOwn(record, field)) continue
      const prevField =
        prevRecord !== undefined && Object.hasOwn(prevRecord, field) ? prevRecord[field] : undefined
      const kept = fn(record[field], prevField)
      if (Object.is(kept, record[field])) continue
      next ??= { ...record }
      next[field] = kept
    }
    return next ?? record
  })
}

const holdsAt = (ast: SchemaAST.AST, atRoot: boolean): Option.Option<HoldFn> => {
  const opt = optionInner(ast)
  if (Option.isSome(opt)) {
    const inner = holdsAt(opt.value, false)
    if (Option.isNone(inner)) return Option.none()
    if (atRoot) return inner
    return inner.value === holdSet ? Option.some(holdOptionSet) : Option.none()
  }
  const present = members(ast)
  const [only] = present
  if (present.length === 1 && Option.isSome(setListOf(only!))) {
    return Option.some(holdSet)
  }
  const structs = present.filter(SchemaAST.isObjects)
  if (structs.length === 0) return Option.none()
  if (structs.length === 1) return fieldsOf(structs[0]!)
  return Option.flatMap(taggedUnion(structs), ({ members: variants, tag, tags }) => {
    const held = variants.flatMap((member, index) =>
      Option.toArray(Option.map(fieldsOf(member), fn => [tags[index]!, fn] as const)),
    )
    if (held.length === 0) return Option.none()
    return Option.some((value, previous) => {
      if (value === null || typeof value !== 'object') return value
      const currentTag = (value as Readonly<Record<string, unknown>>)[tag]
      const member = held.find(([each]) => Object.is(each, currentTag))
      return member === undefined ? value : member[1](value, previous)
    })
  })
}

const astAt = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  let ast = state
  for (const segment of target) {
    const declaring = members(ast)
      .filter(SchemaAST.isObjects)
      .flatMap(member => member.propertySignatures.filter(property => property.name === segment))
    const types = new Set(declaring.map(property => property.type))
    const [only] = types
    if (only === undefined || types.size > 1) return Option.none()
    ast = only
  }
  return Option.some(ast)
}

/** What the step does to a value written at `target` of `state` where declared sets sit, chained after `prior` where a keyed list also sits. */
export const setHoldsOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
  prior?: WriteHolds,
): Option.Option<WriteHolds> => {
  const found = Option.flatMap(astAt(state, target), ast => holdsAt(ast, true))
  if (Option.isNone(found)) return prior === undefined ? Option.none() : Option.some(prior)
  const setHold = found.value
  if (prior === undefined) return Option.some({ hold: setHold })
  return Option.some({
    plan: prior.plan,
    hold: (value, existing) => {
      const first = prior.hold(value, existing)
      return isRefusal(first) ? first : setHold(first, existing)
    },
  })
}

/** The descriptor attached to a `Sets.of(Element)` declaration's `metakit/set` annotation. */
export const setDeclaration = (element: SchemaAST.AST, list: SchemaAST.Arrays): SetListInfo => ({
  element,
  list,
  read: readSet,
  fromArray,
  write: writeSet,
  holdsOf: setHoldsOf,
})
