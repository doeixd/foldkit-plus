/**
 * The last look at what a history's codec wrote: a secret stands for each live
 * secret of the value, at its own place, and at no other. A codec that missed
 * one is refused, so a mistake in how a Schema is rewritten loses a write and
 * never a secret.
 */
import { Option, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { heldOption } from './heldOption.js'
import { HIDDEN } from './historyEscape.js'
import { isHeldList } from './pathStore.js'

type Place = ReadonlyArray<string>
type Part = readonly [key: string, held: unknown]

/** The parts of a value, or of what was written for it, by the keys both have them at. */
const partsOf = (value: object): ReadonlyArray<Part> => {
  const listed = (items: ReadonlyArray<unknown>) =>
    items.map((item, index): Part => [`${index}`, item])
  const option = heldOption(value)
  if (Option.isSome(option)) {
    return Option.match(option.value, {
      onNone: () => [],
      onSome: held => [['value', held] as const],
    })
  }
  if (Array.isArray(value)) return listed(value)
  if (isHeldList(value)) return listed(value.toArray())
  if (value instanceof Map || value instanceof Set) return listed([...value])
  if (ArrayBuffer.isView(value)) return []
  return Reflect.ownKeys(value).map((key): Part => [String(key), Reflect.get(value, key)])
}

/** The places of what `isSecret` takes in `value`, each list's items at one place: the order of a map is not that of its text. */
export const placesIn = (
  value: unknown,
  isSecret: (part: unknown) => boolean,
  within: ReadonlySet<unknown> = new Set(),
): ReadonlyArray<string> => {
  if (isSecret(value)) return ['']
  if (typeof value !== 'object' || value === null || within.has(value)) return []
  const under = new Set([...within, value])
  const oneByOne = !Array.isArray(value) && !(value instanceof Map) && !isHeldList(value)
  return partsOf(value).flatMap(([key, held]) =>
    placesIn(held, isSecret, under).map(place => JSON.stringify([oneByOne ? key : '*', place])),
  )
}

const isHidden = (part: unknown): boolean => part === HIDDEN

/**
 * The first place where `value` holds a secret and `wire` does not hide one, or
 * the other way round. A key of a record is named by `shown`, which knows what is data.
 */
const misplaced = (
  value: unknown,
  wire: unknown,
  shown: (key: string) => string,
  within: ReadonlySet<unknown> = new Set(),
): Option.Option<Place> => {
  if (isEffectRedacted(value) || isHidden(wire)) {
    return isEffectRedacted(value) && isHidden(wire) ? Option.none() : Option.some([])
  }
  // A value that holds itself: what is under it is looked into where it was met first.
  if (within.has(value)) return Option.none()
  if (value instanceof Map || value instanceof Set) {
    const held = [...placesIn([...value], isEffectRedacted)].sort()
    const written = [...placesIn(wire, isHidden)].sort()
    return held.length === written.length && held.every((each, at) => each === written[at])
      ? Option.none()
      : Option.some(['*'])
  }
  const parts = (from: unknown) =>
    new Map(typeof from === 'object' && from !== null ? partsOf(from) : [])
  const held = parts(value)
  const written = parts(wire)
  const ownPlace = Array.isArray(value) || isHeldList(value) || Option.isSome(heldOption(value))
  const under = new Set([...within, value])
  for (const key of new Set([...held.keys(), ...written.keys()])) {
    const found = misplaced(held.get(key), written.get(key), shown, under)
    if (Option.isSome(found)) return Option.some([ownPlace ? key : shown(key), ...found.value])
  }
  return Option.none()
}

/** Every name `ast` declares a field by, and no key that is data. */
const fieldNames = (
  ast: SchemaAST.AST,
  names = new Set<string>(),
  seen = new Set<SchemaAST.AST>(),
): ReadonlySet<string> => {
  if (seen.has(ast)) return names
  seen.add(ast)
  const under = (each: SchemaAST.AST) => void fieldNames(each, names, seen)
  if (SchemaAST.isSuspend(ast)) under(ast.thunk())
  else if (SchemaAST.isUnion(ast)) ast.types.forEach(under)
  else if (SchemaAST.isArrays(ast)) [...ast.elements, ...ast.rest].forEach(under)
  else if (SchemaAST.isDeclaration(ast)) ast.typeParameters.forEach(under)
  else if (SchemaAST.isObjects(ast)) {
    for (const { name, type } of ast.propertySignatures) {
      names.add(String(name))
      under(type)
    }
    ast.indexSignatures.forEach(({ type }) => under(type))
  }
  return names
}

/**
 * Where `wire`, what a codec wrote of `value`, does not hide exactly the
 * secrets of it. A key is named where `ast` declares a field of that name, and
 * is `*` where it may be data.
 */
export const misplacedSecret = (
  value: unknown,
  wire: unknown,
  ast: SchemaAST.AST,
): Option.Option<string> =>
  Option.map(
    misplaced(value, wire, key => (fieldNames(ast).has(key) ? key : '*')),
    place => (place.length === 0 ? 'the root' : place.join('.')),
  )
