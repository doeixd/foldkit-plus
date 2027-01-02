/**
 * Whether a value read at one place is stored at another as it is held there. Two places may read
 * alike and hold nothing in two ways, so each part the second declares is asked for.
 */
import { SchemaAST } from 'effect'
import { heldAs } from './pathSchemaLists.js'
import { signaturesOf } from './indexSignatures.js'
import { mayHold } from './mayHold.js'
import { inOption, mayBeObject, partsOf } from './placeParts.js'
import { memoized } from './memoized.js'
import { every, find, map, some } from './platform.js'
import { readTextOf, storedTextOf } from './readText.js'
import { flatUnion, holdsNothing } from './schemaUnion.js'

interface Asked {
  readonly from: SchemaAST.AST
  readonly to: SchemaAST.AST
  readonly before: Asked | undefined
}

const wasAsked = (asked: Asked | undefined, from: SchemaAST.AST, to: SchemaAST.AST): boolean => {
  for (let at = asked; at !== undefined; at = at.before)
    if (at.from === from && at.to === to) return true
  return false
}

const membersOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => map(flatUnion(ast), heldAs)

/** Whether what stands under a key neither record names is held alike: it may be of any signature of either. */
const unnamedAlike = (
  from: SchemaAST.Objects,
  to: SchemaAST.Objects,
  asked: Asked | undefined,
): boolean =>
  every(from.indexSignatures, own =>
    every(to.indexSignatures, each => partAlike(own.type, each.type, asked)),
  )

const recordAlike = (
  from: SchemaAST.Objects,
  to: SchemaAST.Objects,
  asked: Asked | undefined,
): boolean => {
  const own = (name: PropertyKey) => find(from.propertySignatures, field => field.name === name)
  const fields = to.propertySignatures
  // A record that lacks a field it must hold does not take the value at all.
  if (some(fields, ({ name, type }) => own(name) === undefined && !mayHold(type).noValue))
    return true
  if (
    !unnamedAlike(from, to, asked) ||
    !every(
      from.propertySignatures,
      ({ name, type }) =>
        some(fields, field => field.name === name) ||
        every(signaturesOf(to, name), each => partAlike(type, each.type, asked)),
    )
  )
    return false
  return every(fields, ({ name, type }) => {
    const held = own(name)?.type
    const mayMiss = SchemaAST.isOptional(type)
    return held === undefined
      ? mayMiss && every(signaturesOf(from, name), each => partAlike(each.type, type, asked))
      : (mayMiss || !SchemaAST.isOptional(held)) && partAlike(held, type, asked)
  })
}

/** Whether what `member` of `own` holds is held so by each of `into`, the members of the other place, that may take it. */
const memberAlike = (
  member: SchemaAST.AST,
  own: ReadonlyArray<SchemaAST.AST>,
  into: ReadonlyArray<SchemaAST.AST>,
  asked: Asked | undefined,
): boolean => {
  const taking = map(into, partsOf)
  // A member that declares nothing takes what comes as it is held, whatever the others would make of it.
  if (some(taking, to => to.kind === 'none' && to.any)) return true
  const text = storedTextOf(member)
  const isHere = some(into, to => storedTextOf(to) === text)
  // Read, an `undefined` is a null; every other scalar is what it was.
  if (!mayBeObject(member)) return isHere || !SchemaAST.isUndefined(member)
  const parts = partsOf(member)
  // What no Schema describes was passed on as it is held.
  if (parts.kind === 'none' && parts.any) return true
  switch (parts.kind) {
    case 'none':
      return isHere
    case 'option':
      // Beside an Option a null is another way to hold nothing, and a term reads the two alike.
      return (
        some(own, holdsNothing) === some(into, holdsNothing) &&
        every(taking, to => to.kind !== 'option' || partAlike(parts.inner, to.inner, asked))
      )
    case 'set':
      return every(taking, to => to.kind !== 'set' || partAlike(parts.element, to.element, asked))
    case 'list':
      return every(taking, (to, at) => {
        if (to.kind !== 'list' || storedTextOf(into[at]!) === text) return true
        const [held, other] = [parts.list, to.list]
        // A keyed list is held as a table, and a position of its own may hold what the rest does not.
        return (
          held === member &&
          other === into[at] &&
          held.elements.length === 0 &&
          other.elements.length === 0 &&
          every(held.rest, each => every(other.rest, to => partAlike(each, to, asked)))
        )
      })
    case 'record':
      return every(
        taking,
        (to, at) =>
          to.kind !== 'record' ||
          storedTextOf(into[at]!) === text ||
          (!parts.instance && !to.instance && recordAlike(parts.record, to.record, asked)),
      )
  }
}

const partAlike = (from: SchemaAST.AST, to: SchemaAST.AST, before: Asked | undefined): boolean => {
  if (from === to || wasAsked(before, from, to)) return true
  const asked = { from, to, before }
  const [own, into] = [membersOf(from), membersOf(to)]
  return every(own, member => memberAlike(member, own, into, asked))
}

const known = /* @__PURE__ */ memoized((from: SchemaAST.AST) =>
  memoized((to: SchemaAST.AST) => partAlike(from, inOption(to), undefined)),
) // state: answers live only while both Schema nodes do

/**
 * Whether every part `to` declares of a value read at `from`, its Option opened, is held at the two
 * alike: `movesAsHeld` (`placeGuide.ts`) of a value `to` declares less of.
 */
export const partsMoveAsHeld = (from: SchemaAST.AST, to: SchemaAST.AST): boolean => known(from)(to)

/** A record read at `from` (its Option already opened), then written to `to`. */
export const recordMovement = (
  from: SchemaAST.AST,
  to: SchemaAST.AST,
): 'alike' | 'parts' | 'read' => {
  if (readTextOf(inOption(to)) === readTextOf(from)) return 'alike'
  return partsMoveAsHeld(from, to) ? 'parts' : 'read'
}
