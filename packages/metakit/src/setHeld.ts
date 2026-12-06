/**
 * Runtime reading, canonical ordering, rebuilding, equality, and transition
 * write-holding for sets declared with `Sets.of(Element)`. Carried on the
 * declaration's `metakit/set` annotation so pages that declare no set keep
 * none of this module.
 */
import { Equal, Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { isRefusal } from './nodeOps.js'
import { textIdentity } from './nodeText.js'
import { setListOf, type SetListInfo } from './pathSchema.js'
import { isHeldList, readable, readAt, storeAt } from './pathStore.js'
import { taggedUnion } from './variantWrite.js'
import type { WriteHolds } from './writeHolds.js'

const readSet = (value: unknown): unknown => (value instanceof Set ? textIdentity(value) : value)

const fromArray = (items: ReadonlyArray<unknown>): ReadonlySet<unknown> => new Set(items)

/** Whether two values are identical, or two `Set`s with the same canonical members. */
const sameSet = (held: unknown, next: unknown): boolean => {
  if (Object.is(held, next)) return true
  if (held instanceof Set && next instanceof Set) {
    return Equal.equals(textIdentity(held), textIdentity(next))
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

const members = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const at = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isUnion(at)) return at.types.flatMap(members)
  return SchemaAST.isObjects(at) || SchemaAST.isDeclaration(at) || SchemaAST.isArrays(at)
    ? [at]
    : []
}

const arrayHold = (ast: SchemaAST.Arrays): Option.Option<HoldFn> => {
  const elementHolds = ast.elements.map(el => holdsAt(el, false))
  const restHold = ast.rest.length === 1 ? holdsAt(ast.rest[0]!, false) : Option.none()
  if (elementHolds.every(Option.isNone) && Option.isNone(restHold)) return Option.none()
  const holdFor = (index: number): Option.Option<HoldFn> =>
    index < elementHolds.length ? elementHolds[index]! : restHold
  return Option.some((value, previous) => {
    const held = isHeldList(value)
    if (!Array.isArray(value) && !held) return value
    const rows = held ? value.toArray() : value
    const prevRaw = readable(previous)
    const prevRows = Array.isArray(prevRaw)
      ? prevRaw
      : isHeldList(prevRaw)
        ? prevRaw.toArray()
        : undefined
    let next: Array<unknown> | undefined
    for (let i = 0; i < rows.length; i++) {
      const fn = holdFor(i)
      if (Option.isNone(fn)) continue
      const kept = fn.value(rows[i], prevRows?.[i])
      if (Object.is(kept, rows[i])) continue
      next ??= [...rows]
      next[i] = kept
    }
    if (next === undefined) return value
    return held ? value.rebuild(next) : next
  })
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
    return Option.some((value, previous) => {
      const raw = readable(value)
      if (raw === value || raw === null) return value
      const next = inner.value(raw, previous)
      return Object.is(next, raw) ? value : Option.some(next)
    })
  }
  const present = members(ast)
  const [only] = present
  if (present.length === 1 && Option.isSome(setListOf(only!))) {
    return Option.some(holdSet)
  }
  if (present.length === 1 && SchemaAST.isArrays(only!)) {
    return arrayHold(only!)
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
