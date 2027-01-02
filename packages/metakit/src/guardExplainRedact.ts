/** Schema-guided redaction for developer explanations. */
import { Option, SchemaAST } from 'effect'
import { hashSetItems, isEffectHashSet, isEffectOption, isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import * as Node from './node.js'
import { keyedListOf } from './pathSchemaLists.js'
import { isHeldList } from './pathStore.js'
import type { Place } from './place.js'
import { setElementOf } from './setElement.js'
import { mapOf, redactedInner } from './wholeCheckForms.js'
import { classFields } from './classFields.js'

const marker = (): { readonly _tag: 'Redacted' } => ({ _tag: 'Redacted' })

export type EnvAstRoots = Readonly<Record<string, Option.Option<SchemaAST.AST>>>

/** What a declaration's value is walked by: a class instance by its fields, a keyed list by its list. `elementAst` steps into a set. */
const readAs = (ast: SchemaAST.AST): SchemaAST.AST =>
  Option.getOrElse(classFields(ast), () =>
    Option.match(keyedListOf(ast), { onNone: () => ast, onSome: ({ list }) => list }),
  )

/** What a value at `ast` is walked by, under a Suspend. */
const unwrapAst = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): SchemaAST.AST => {
  let current = ast
  while (SchemaAST.isSuspend(current)) {
    if (seen.has(current)) return current
    seen.add(current)
    current = current.thunk()
  }
  return readAs(current)
}

const isRedactedDecl = (ast: SchemaAST.AST): boolean => Option.isSome(redactedInner(ast))

const matchTaggedUnionMember = (
  value: unknown,
  types: ReadonlyArray<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> => {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, '_tag')) {
    return Option.none()
  }
  // tag-check: open — matching an unknown runtime value against a Schema.Union's literal _tag signatures
  const tag = Reflect.get(value, '_tag')
  if (typeof tag !== 'string') return Option.none()
  let matched = Option.none<SchemaAST.AST>()
  for (const member of types) {
    const current = unwrapAst(member)
    if (SchemaAST.isNull(current) || SchemaAST.isUndefined(current)) continue
    if (!SchemaAST.isObjects(current)) return Option.none()
    const prop = current.propertySignatures.find(p => p.name === '_tag')
    if (prop === undefined || !SchemaAST.isLiteral(prop.type) || SchemaAST.isOptional(prop.type)) {
      return Option.none()
    }
    if (prop.type.literal !== tag) continue
    // A shared tag cannot tell us which member declared a field secret.
    if (Option.isSome(matched)) return Option.none()
    matched = Option.some(current)
  }
  return matched
}

const isValueRedactedByAst = (
  value: unknown,
  ast: SchemaAST.AST,
  seen = new Set<SchemaAST.AST>(),
): boolean => {
  const current = unwrapAst(ast, seen)
  if (seen.has(current)) return false
  seen.add(current)
  if (isRedactedDecl(current)) return true
  const inner = optionInner(current)
  if (Option.isSome(inner)) {
    if (value === null || value === undefined || isEffectOption(value)) return false
    return isValueRedactedByAst(value, inner.value, seen)
  }
  if (SchemaAST.isUnion(current)) {
    if (value === null || value === undefined) {
      const admitsAbsent = current.types.some(
        t => SchemaAST.isNull(t) || SchemaAST.isUndefined(t) || Option.isSome(optionInner(t)),
      )
      return !admitsAbsent && current.types.some(t => isValueRedactedByAst(value, t, new Set(seen)))
    }
    const matched = matchTaggedUnionMember(value, current.types)
    if (Option.isSome(matched)) return isValueRedactedByAst(value, matched.value, seen)
    return current.types.some(
      t =>
        !SchemaAST.isNull(t) &&
        !SchemaAST.isUndefined(t) &&
        isValueRedactedByAst(value, t, new Set(seen)),
    )
  }
  return false
}

const elementAst = (
  ast: SchemaAST.AST,
  position?: { readonly index: number; readonly length: number },
  seen = new Set<SchemaAST.AST>(),
): Option.Option<SchemaAST.AST> => {
  const current = unwrapAst(ast, seen)
  if (seen.has(current)) return Option.none()
  seen.add(current)
  const inner = optionInner(current)
  if (Option.isSome(inner)) return elementAst(inner.value, position, seen)
  const member = setElementOf(current)
  if (Option.isSome(member)) return member
  if (SchemaAST.isArrays(current)) {
    const { elements, rest } = current
    if (position === undefined) return union([...elements, ...rest])
    if (position.index < elements.length) return Option.some(elements[position.index]!)
    const tail = position.index - (position.length - rest.length + 1)
    return Option.fromUndefinedOr(rest[Math.max(0, tail + 1)])
  }
  if (SchemaAST.isUnion(current)) {
    return union(current.types.flatMap(t => Option.toArray(elementAst(t, position, new Set(seen)))))
  }
  return Option.none()
}

const union = (types: ReadonlyArray<SchemaAST.AST>): Option.Option<SchemaAST.AST> => {
  const [first] = types
  if (first === undefined) return Option.none()
  return Option.some(types.length === 1 ? first : new SchemaAST.Union(types))
}

/** What `select` finds in `ast`: in a union's members, and in what an Option holds where it is no answer itself, since a term holds the value alone. */
const memberAst = (
  ast: SchemaAST.AST,
  select: (member: SchemaAST.AST) => Option.Option<SchemaAST.AST>,
  seen = new Set<SchemaAST.AST>(),
): Option.Option<SchemaAST.AST> => {
  const current = unwrapAst(ast, seen)
  if (seen.has(current)) return Option.none()
  seen.add(current)
  if (SchemaAST.isUnion(current)) {
    return union(current.types.flatMap(member => Option.toArray(memberAst(member, select, seen))))
  }
  return Option.orElse(select(current), () =>
    Option.flatMap(optionInner(current), inner => memberAst(inner, select, seen)),
  )
}

/** A declaration that may hold a secret and that nothing here opens: a `HashMap`, a `Chunk`. */
const unopened = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  Option.isNone(optionInner(ast)) &&
  Option.isNone(mapOf(ast)) &&
  Option.isNone(setElementOf(ast)) &&
  holdsRedacted(ast)
    ? Option.some(ast)
    : Option.none()

const propertyAst = (
  ast: SchemaAST.AST,
  key: PropertyKey,
  value?: unknown,
  seen = new Set<SchemaAST.AST>(),
): Option.Option<SchemaAST.AST> => {
  const current = unwrapAst(ast, seen)
  if (seen.has(current)) return Option.none()
  seen.add(current)
  const inner = optionInner(current)
  if (Option.isSome(inner)) return propertyAst(inner.value, key, value, seen)
  if (SchemaAST.isObjects(current)) {
    const prop = current.propertySignatures.find(p => p.name === key)
    if (prop !== undefined) return Option.some(prop.type)
    return union(current.indexSignatures.map(sig => sig.type))
  }
  if (SchemaAST.isArrays(current) && typeof key === 'string') {
    const index = Number(key)
    if (!Number.isSafeInteger(index) || index < 0 || String(index) !== key) return Option.none()
    // A place can name a tuple index without the tuple's length. Consider any rest member.
    return Option.orElse(Option.fromUndefinedOr(current.elements[index]), () => union(current.rest))
  }
  if (SchemaAST.isUnion(current)) {
    if (value !== undefined) {
      const matched = matchTaggedUnionMember(value, current.types)
      if (Option.isSome(matched)) return propertyAst(matched.value, key, value, seen)
    }
    return union(
      current.types.flatMap(t => Option.toArray(propertyAst(t, key, undefined, new Set(seen)))),
    )
  }
  return Option.none()
}

export const astBelow = (root: Option.Option<SchemaAST.AST>, segments: Place) => {
  let current = root
  for (const segment of segments) {
    current =
      typeof segment === 'string'
        ? Option.flatMap(current, ast => propertyAst(ast, segment))
        : Option.flatMap(current, ast => elementAst(ast))
    if (Option.isNone(current)) return current
  }
  return current
}

export const astAtPlace = (roots: EnvAstRoots, [head, ...segments]: Place) =>
  typeof head === 'string' && Object.hasOwn(roots, head)
    ? astBelow(roots[head]!, segments)
    : Option.none()

export const scrubValue = (
  value: unknown,
  ast: Option.Option<SchemaAST.AST>,
  hidden: object = marker(),
  seen = new WeakSet<object>(),
): unknown => {
  if (isEffectRedacted(value)) return hidden
  if (Option.isSome(ast) && isValueRedactedByAst(value, ast.value)) return hidden
  if (Node.isRefusal(value)) return value
  if (value === null || typeof value !== 'object') return value
  // Returning an original object through a cycle would bypass its scrubbed copy.
  if (seen.has(value)) return hidden
  seen.add(value)
  try {
    if (isEffectOption(value)) {
      if (Option.isNone(value)) return value
      const inner = Option.flatMap(ast, schema => memberAst(schema, optionInner))
      const next = scrubValue(value.value, inner, hidden, seen)
      return Object.is(next, value.value) ? value : Option.some(next)
    }
    if (Option.isSome(Option.flatMap(ast, schema => memberAst(schema, unopened)))) return hidden
    if (isHeldList(value)) {
      const rows = value.toArray()
      const elem = Option.flatMap(ast, a => elementAst(a))
      let changed = false
      const scrubbed = rows.map(row => {
        const next = scrubValue(row, elem, hidden, seen)
        if (!Object.is(next, row)) changed = true
        return next
      })
      return changed ? scrubbed : value
    }
    if (Array.isArray(value)) {
      let changed = false
      const scrubbed = value.map((item, index) => {
        const elem = Option.flatMap(ast, a => elementAst(a, { index, length: value.length }))
        const next = scrubValue(item, elem, hidden, seen)
        if (!Object.is(next, item)) changed = true
        return next
      })
      return changed ? scrubbed : value
    }
    if (value instanceof Set || isEffectHashSet(value)) {
      const elem = Option.flatMap(ast, a => elementAst(a))
      let changed = false
      const items: Array<unknown> = []
      for (const item of value instanceof Set ? value : Array.from(hashSetItems(value))) {
        const next = scrubValue(item, elem, hidden, seen)
        if (!Object.is(next, item)) changed = true
        items.push(next)
      }
      return changed ? new Set(items) : value
    }
    if (value instanceof Map) {
      const entryAst = (part: 'key' | 'value') =>
        Option.flatMap(ast, schema =>
          memberAst(schema, member => Option.map(mapOf(member), form => form[part])),
        )
      const keyAst = entryAst('key')
      const valAst = entryAst('value')
      let changed = false
      const entries = new Map<unknown, unknown>()
      for (const [key, item] of value) {
        const nextKey = scrubValue(key, keyAst, hidden, seen)
        const nextItem = scrubValue(item, valAst, hidden, seen)
        if (!Object.is(nextKey, key) || !Object.is(nextItem, item)) changed = true
        entries.set(nextKey, nextItem)
      }
      return changed ? entries : value
    }
    let changed = false
    const entries = Reflect.ownKeys(value).map(key => {
      const item: unknown = Reflect.get(value, key)
      const fieldAst = Option.flatMap(ast, a => propertyAst(a, key, value))
      const next = scrubValue(item, fieldAst, hidden, seen)
      if (!Object.is(next, item)) changed = true
      return [key, next] as const
    })
    return changed ? Object.fromEntries(entries) : value
  } finally {
    seen.delete(value)
  }
}

const holding = new WeakMap<SchemaAST.AST, boolean>()

/** Whether `ast` has a `Schema.Redacted` anywhere in it: at its root, in a field, an element or a member. */
export const holdsRedacted = (ast: SchemaAST.AST): boolean => {
  const known = holding.get(ast)
  if (known !== undefined) return known
  const held = holdsWithin(ast, new Set())
  holding.set(ast, held)
  return held
}

/**
 * A member met again is either inside itself (a recursive Schema) or was
 * already found to hold none, since one that holds a secret ends the search.
 */
const holdsWithin = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const each = (asts: ReadonlyArray<SchemaAST.AST>) =>
    asts.some(member => holdsWithin(member, seen))
  return (
    isRedactedDecl(ast) ||
    (SchemaAST.isSuspend(ast) && each([ast.thunk()])) ||
    (SchemaAST.isDeclaration(ast) &&
      each([...ast.typeParameters, readAs(ast), ...Option.toArray(setElementOf(ast))])) ||
    (SchemaAST.isObjects(ast) &&
      each([
        ...ast.propertySignatures.map(property => property.type),
        ...ast.indexSignatures.flatMap(index => [index.parameter, index.type]),
      ])) ||
    (SchemaAST.isArrays(ast) && each([...ast.elements, ...ast.rest])) ||
    (SchemaAST.isUnion(ast) && each(ast.types))
  )
}

/**
 * A refusal with the same reason and place and no detail: a detail may quote
 * the value refused (`no case names "…"`), and in a term that reads a secret
 * that value may be the secret or derived from it.
 */
export const withholdRefusal = (refusal: Node.Refusal): Node.Refusal =>
  new Node.Refusal({
    reason: refusal.reason,
    at: refusal.at,
    detail: 'withheld: the term reads a Schema.Redacted place',
  })

/**
 * What a term that reads a secret evaluated to, as an explanation shows it: a
 * boolean or null as it is, since a guard is decided by them; a refusal
 * without its detail; anything else, text or a number derived from the
 * secret, as the marker.
 */
export const withholdDerived = (value: unknown): unknown =>
  typeof value === 'boolean' || value === null
    ? value
    : Node.isRefusal(value)
      ? withholdRefusal(value)
      : marker()

export const scrubOption = (
  value: Option.Option<unknown>,
  ast: Option.Option<SchemaAST.AST>,
): Option.Option<unknown> => Option.map(value, held => scrubValue(held, ast))
