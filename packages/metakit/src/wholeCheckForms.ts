/**
 * The known forms the whole check (`wholeCheck.ts`) walks inside, read off a
 * declaration's AST (a `Schema.Class`'s fields, a `Schema.Redacted`'s value,
 * a map's keys and values), and where a value holds an accessor, which a
 * state never holds and the whole check refuses before it reads any part of
 * the value.
 */
import { Option, Predicate, Redacted, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { inherited } from './loweredRules.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { contentsOf, isHashMap, membersOf, isObject, priorAt, type Contents } from './seal.js'
import { Segment } from './storedPath.js'
import { indexKeys, positionAst, unwrap } from './wholeCheckPath.js'

/** The field struct a `Schema.Class` declaration holds; none for any other AST. */
export const classFields = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  ast.annotations?.['~constructor'] !== undefined &&
  ast.typeParameters.length === 1
    ? Option.some(SchemaAST.toType(ast.typeParameters[0]!))
    : Option.none()

/**
 * The Schema a `Schema.Redacted` declaration holds its value under; none for
 * any other AST. Effect's parse of a Redacted checks the value it hides, so
 * decoded form walks that value too: a Redacted is a known form, as an
 * `Option` is.
 */
export const redactedInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  Predicate.isObject(ast.annotations?.representation) &&
  ast.annotations.representation['id'] === 'effect/schema/Redacted' &&
  ast.typeParameters.length === 1
    ? Option.some(ast.typeParameters[0]!)
    : Option.none()

/** The parts a seal (`seal.ts`) looks at in a value of a known form that is not plain data: a keyed list's rows, what a `Redacted` hides. */
export const formParts: Contents = value => {
  if (isHeldList(value)) return value.toArray()
  return Redacted.isRedacted(value) ? [Redacted.value(value)] : undefined
}

/** Key, value, key, value as `[key, value]` entries. */
const pairs = (flat: ReadonlyArray<unknown>): ReadonlyArray<readonly [unknown, unknown]> => {
  const out: Array<readonly [unknown, unknown]> = []
  for (let at = 0; at < flat.length; at += 2) out.push([flat[at], flat[at + 1]])
  return out
}

interface MapForm {
  readonly key: SchemaAST.AST
  readonly value: SchemaAST.AST
  /** The entries of a value the parse accepted, as the parse reads them; none where it is not of this form. */
  readonly entries: (value: unknown) => Option.Option<Iterable<readonly [unknown, unknown]>>
}

/**
 * The key and value Schemas of a `Schema.ReadonlyMap` or `Schema.HashMap`
 * declaration; none for any other AST. Effect's parse of either checks its
 * entries as a list of `[key, value]` pairs, so decoded form walks each key
 * and value too, read as the check first read them (`entriesOf`). A
 * `HashMap` is found by the type id `HashMap.isHashMap` tests:
 * `test/whole-check.test.ts` walks a `Schema.HashMap`, so a renamed id fails
 * there.
 */
export const mapOf = (ast: SchemaAST.AST): Option.Option<MapForm> => {
  if (
    !SchemaAST.isDeclaration(ast) ||
    !Predicate.isObject(ast.annotations?.representation) ||
    ast.typeParameters.length !== 2
  ) {
    return Option.none()
  }
  const [key, value] = ast.typeParameters as readonly [SchemaAST.AST, SchemaAST.AST]
  switch (ast.annotations.representation['id']) {
    case 'effect/schema/ReadonlyMap':
      return Option.some({
        key,
        value,
        entries: held =>
          held instanceof Map ? Option.some(pairs(contentsOf(held))) : Option.none(),
      })
    case 'effect/schema/HashMap':
      return Option.some({
        key,
        value,
        entries: held =>
          isObject(held) && isHashMap(held)
            ? Option.fromUndefinedOr(membersOf(held)).pipe(Option.map(pairs))
            : Option.none(),
      })
    default:
      return Option.none()
  }
}

type Found = Option.Option<ReadonlyArray<Segment>>

const beneath = (segment: Segment, found: Found): Found => Option.map(found, at => [segment, ...at])

/** `key` as a position of an array, where it is one. */
const positionOf = (key: PropertyKey): number | undefined => {
  if (typeof key !== 'string') return undefined
  const at = Number(key)
  return Number.isInteger(at) && at >= 0 && String(at) === key ? at : undefined
}

/**
 * The place of the first accessor (a getter or a setter) `value` holds under
 * the type-side `ast`, read by property descriptors so none runs: a walk in
 * own-key order, depth first, through every object's own properties, a
 * set's elements, a map's entries, a keyed list's rows (by their keys) and a
 * `Redacted`'s value, where a step's seal looks (`seal.ts`). An own property
 * of a `Set` or a `Map` counts as one (a state holds none), and so does a
 * field a struct or a class declares that `value` holds only by inheritance,
 * which the parse would read (`inherited`). A part `ast` declares is named
 * as decoded form names it (a struct's field, a list's position, an `Option`
 * through its value); any other by its key or position. The lowered check
 * finds the same (`loweredPlaces.ts`).
 */
export const accessorAt = (
  ast: SchemaAST.AST | undefined,
  value: unknown,
  open: Set<object> = new Set(),
): Found => {
  if (!isObject(value) || open.has(value)) return Option.none()
  open.add(value)
  const found = partsAt(ast === undefined ? undefined : unwrap(ast), value, open)
  open.delete(value)
  return found
}

const partsAt = (node: SchemaAST.AST | undefined, value: object, open: Set<object>): Found => {
  const declared = node !== undefined && SchemaAST.isDeclaration(node) ? node : undefined
  let parts: ReadonlyArray<unknown> | undefined
  try {
    parts = membersOf(value)
  } catch {
    return ownAt(undefined, value, open)
  }
  if (parts !== undefined) {
    // A Set or a Map holds its members only (a HashMap's own properties are its nodes).
    const own = isHashMap(value) ? undefined : Reflect.ownKeys(value)[0]
    if (own !== undefined) return Option.some([Segment.Key({ key: own })])
    if (!(value instanceof Set)) {
      const map = declared === undefined ? undefined : Option.getOrUndefined(mapOf(declared))
      for (let at = 0; at < parts.length; at += 2) {
        const found = Option.orElse(accessorAt(map?.key, parts[at], open), () =>
          accessorAt(map?.value, parts[at + 1], open),
        )
        if (Option.isSome(found)) return beneath(Segment.Key({ key: parts[at] }), found)
      }
      return Option.none()
    }
    const set = declared === undefined ? undefined : Option.getOrUndefined(setListOf(declared))
    for (let index = 0; index < parts.length; index++) {
      const found = accessorAt(set?.element, parts[index], open)
      if (Option.isSome(found)) return beneath(Segment.Index({ index }), found)
    }
    return Option.none()
  }
  if (isHeldList(value)) {
    const keyed = declared === undefined ? undefined : Option.getOrUndefined(keyedListOf(declared))
    const rows = value.toArray()
    for (let at = 0; at < rows.length; at++) {
      const row = rows[at]
      const type =
        keyed === undefined
          ? undefined
          : Option.getOrUndefined(positionAst(keyed.list, at, rows.length))
      const found = accessorAt(type, row, open)
      if (Option.isSome(found)) {
        return beneath(Segment.Key({ key: priorAt(row, String(value.keyField)) }), found)
      }
    }
    return Option.none()
  }
  if (Redacted.isRedacted(value)) {
    const hidden =
      declared === undefined ? undefined : Option.getOrUndefined(redactedInner(declared))
    return accessorAt(hidden, Redacted.value(value), open)
  }
  if (declared !== undefined) {
    const inner = optionInner(declared)
    // An `Option`'s value is its own `value`, as the lowered check reads a plain one.
    if (Option.isSome(inner)) return ownAt(declared, value, open, inner.value)
    const fields = classFields(declared)
    if (Option.isSome(fields)) return ownAt(unwrap(fields.value), value, open)
  }
  return ownAt(node, value, open)
}

/** The first accessor among `value`'s own properties, or below one of them, then the first field `node` declares that `value` only inherits; `held` the type an `Option`'s value is read under. */
const ownAt = (
  node: SchemaAST.AST | undefined,
  value: object,
  open: Set<object>,
  held?: SchemaAST.AST,
): Found => {
  const list = Array.isArray(value)
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined) continue
    const index = list ? positionOf(key) : undefined
    let segment: Segment | undefined =
      index === undefined ? Segment.Key({ key }) : Segment.Index({ index })
    let part: SchemaAST.AST | undefined
    if (held !== undefined && key === 'value') {
      // An `Option` is named through the value it holds.
      segment = undefined
      part = held
    } else if (node !== undefined && SchemaAST.isObjects(node)) {
      const property = node.propertySignatures.find(each => each.name === key)
      if (property !== undefined) {
        segment = Segment.Field({ name: key })
        part = property.type
      } else {
        part = node.indexSignatures.find(each =>
          indexKeys(value, each.parameter).includes(key),
        )?.type
      }
    } else if (node !== undefined && SchemaAST.isArrays(node) && index !== undefined) {
      part = Option.getOrUndefined(
        positionAst(node, index, (value as ReadonlyArray<unknown>).length),
      )
    }
    if (!('value' in descriptor)) return Option.some(segment === undefined ? [] : [segment])
    const found = accessorAt(part, descriptor.value, open)
    if (Option.isSome(found)) return segment === undefined ? found : beneath(segment, found)
  }
  const unowned =
    node !== undefined && SchemaAST.isObjects(node)
      ? node.propertySignatures.find(each => inherited(value, each.name))
      : undefined
  if (unowned === undefined) return Option.none()
  const { name } = unowned
  return Option.some([Segment.Field({ name: typeof name === 'number' ? String(name) : name })])
}
