/** Schema-guided redaction for developer explanations. */
import { Option, Redacted, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import * as Node from './node.js'
import { readerAst } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import type { Place } from './place.js'

const marker = (): { readonly _tag: 'Redacted' } => ({ _tag: 'Redacted' })

export type EnvAstRoots = Readonly<Record<string, Option.Option<SchemaAST.AST>>>

const representationId = (ast: SchemaAST.AST): unknown => {
  const representation: unknown = ast.annotations?.['representation']
  return typeof representation === 'object' && representation !== null && 'id' in representation
    ? representation.id
    : undefined
}

const unwrapAst = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): SchemaAST.AST => {
  let current = ast
  while (SchemaAST.isSuspend(current)) {
    if (seen.has(current)) return current
    seen.add(current)
    current = current.thunk()
  }
  return SchemaAST.isDeclaration(current) ? readerAst(current) : current
}

const isRedactedDecl = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isDeclaration(ast) && representationId(ast) === 'effect/schema/Redacted'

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
    if (value === null || value === undefined || Option.isOption(value)) return false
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
  return select(current)
}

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
  seen = new WeakSet<object>(),
): unknown => {
  if (Redacted.isRedacted(value)) return marker()
  if (Option.isSome(ast) && isValueRedactedByAst(value, ast.value)) return marker()
  if (Node.isRefusal(value)) return value
  if (value === null || typeof value !== 'object') return value
  // Returning an original object through a cycle would bypass its scrubbed copy.
  if (seen.has(value)) return marker()
  seen.add(value)
  try {
    if (Option.isOption(value)) {
      if (Option.isNone(value)) return value
      const inner = Option.flatMap(ast, schema => memberAst(schema, optionInner))
      const next = scrubValue(value.value, inner, seen)
      return Object.is(next, value.value) ? value : Option.some(next)
    }
    if (isHeldList(value)) {
      const rows = value.toArray()
      const elem = Option.flatMap(ast, a => elementAst(a))
      let changed = false
      const scrubbed = rows.map(row => {
        const next = scrubValue(row, elem, seen)
        if (!Object.is(next, row)) changed = true
        return next
      })
      return changed ? scrubbed : value
    }
    if (Array.isArray(value)) {
      let changed = false
      const scrubbed = value.map((item, index) => {
        const elem = Option.flatMap(ast, a => elementAst(a, { index, length: value.length }))
        const next = scrubValue(item, elem, seen)
        if (!Object.is(next, item)) changed = true
        return next
      })
      return changed ? scrubbed : value
    }
    if (value instanceof Set) {
      const elem = Option.flatMap(ast, a => elementAst(a))
      let changed = false
      const items: Array<unknown> = []
      for (const item of value) {
        const next = scrubValue(item, elem, seen)
        if (!Object.is(next, item)) changed = true
        items.push(next)
      }
      return changed ? new Set(items) : value
    }
    if (value instanceof Map) {
      const entryAst = (index: number) =>
        Option.flatMap(ast, schema =>
          memberAst(schema, member =>
            SchemaAST.isDeclaration(member) &&
            representationId(member) === 'effect/schema/ReadonlyMap'
              ? Option.fromUndefinedOr(member.typeParameters[index])
              : Option.none(),
          ),
        )
      const keyAst = entryAst(0)
      const valAst = entryAst(1)
      let changed = false
      const entries = new Map<unknown, unknown>()
      for (const [key, item] of value) {
        const nextKey = scrubValue(key, keyAst, seen)
        const nextItem = scrubValue(item, valAst, seen)
        if (!Object.is(nextKey, key) || !Object.is(nextItem, item)) changed = true
        entries.set(nextKey, nextItem)
      }
      return changed ? entries : value
    }
    let changed = false
    const entries = Reflect.ownKeys(value).map(key => {
      const item: unknown = Reflect.get(value, key)
      const fieldAst = Option.flatMap(ast, a => propertyAst(a, key, value))
      const next = scrubValue(item, fieldAst, seen)
      if (!Object.is(next, item)) changed = true
      return [key, next] as const
    })
    return changed ? Object.fromEntries(entries) : value
  } finally {
    seen.delete(value)
  }
}

export const scrubOption = (
  value: Option.Option<unknown>,
  ast: Option.Option<SchemaAST.AST>,
): Option.Option<unknown> => Option.map(value, held => scrubValue(held, ast))
