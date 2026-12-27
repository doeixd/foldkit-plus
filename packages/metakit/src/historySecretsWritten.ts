/**
 * The last look at what a history's codec wrote: a secret stands for each live
 * secret of the value, at its own place, and at no other. A codec that missed
 * one is refused, so a mistake in how a Schema is rewritten loses a write and
 * never a secret.
 */
import { Option, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { partsOf } from './heldParts.js'
import { optionInner } from './absenceShape.js'
import { childElementAst, childFieldAst, HIDDEN, Said } from './historyEscape.js'
import { isHeldList } from './pathStore.js'

type Place = ReadonlyArray<PropertyKey>

/** The places of what `isSecret` takes in `value`, each list's items at one place: the order of a map is not that of its text. */
export const placesIn = (
  value: unknown,
  isSecret: (part: unknown) => boolean,
  within: ReadonlySet<unknown> = new Set(),
): ReadonlyArray<string> => {
  if (isSecret(value)) return ['']
  if (value instanceof Said) return placesIn(value.text, isSecret, within)
  if (typeof value !== 'object' || value === null || within.has(value)) return []
  const under = new Set([...within, value])
  const oneByOne = !Array.isArray(value) && !(value instanceof Map) && !isHeldList(value)
  return partsOf(value).flatMap(([key, held]) =>
    placesIn(held, isSecret, under).map(place =>
      JSON.stringify([oneByOne ? String(key) : '*', place]),
    ),
  )
}

const isHidden = (part: unknown): boolean => part === HIDDEN

/**
 * The first place where `value` holds a secret and `wire` does not hide one, or
 * the other way round.
 */
const misplaced = (
  value: unknown,
  wire: unknown,
  within: ReadonlySet<unknown> = new Set(),
): Option.Option<Place> => {
  if (wire instanceof Said) return misplaced(value, wire.text, within)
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
  const indexed = Array.isArray(value) || isHeldList(value)
  const under = new Set([...within, value])
  for (const key of new Set([...held.keys(), ...written.keys()])) {
    const found = misplaced(held.get(key), written.get(key), under)
    if (Option.isSome(found)) return Option.some([indexed ? Number(key) : key, ...found.value])
  }
  return Option.none()
}

/** A field name is public only where it is declared. A record key can
 * happen to spell a field declared elsewhere in the same Schema. */
export const shownPath = (ast: SchemaAST.AST, place: Place): ReadonlyArray<string> => {
  let current: SchemaAST.AST | undefined = ast
  return place.map(key => {
    if (typeof key === 'number') {
      if (current !== undefined) current = childElementAst(current, key)
      return String(key)
    }
    if (current === undefined || typeof key === 'symbol') return '*'
    const node: SchemaAST.AST = SchemaAST.isSuspend(current) ? current.thunk() : current
    const option = optionInner(node)
    if (key === 'value' && Option.isSome(option)) {
      current = option.value
      return key
    }
    const declared = SchemaAST.isObjects(node) && node.propertySignatures.some(p => p.name === key)
    current = childFieldAst(node, key)
    return declared ? key : '*'
  })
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
  Option.map(misplaced(value, wire), place =>
    place.length === 0 ? 'the root' : shownPath(ast, place).join('.'),
  )
