/** The first part of a value that a place it goes to cannot be given as the value held it. */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { optionInner } from '../absenceShape.js'
import { heldTwoWays } from '../collapsedAbsence.js'
import { collapsedIn } from '../collapsedWithin.js'
import { declaresNothing } from '../declaresNothing.js'
import { heldAs } from '../pathSchemaLists.js'
import { fieldPlace, inOption, partsOf } from '../placeParts.js'
import { matchesTag } from '../portable.js'
import { propertyOf } from '../schemaAdmits.js'
import { flatUnion } from '../schemaUnion.js'
import { setElementOf } from '../setElement.js'
import { literalTagOf } from '../variantTags.js'

/** A part of a value that a place cannot be given as it was held, and what the part is. */
export interface Lost {
  readonly at: ReadonlyArray<string>
  readonly why: string
}

/** The pairs of places met already: one met again inside itself says nothing new. */
type Within = ReadonlyArray<readonly [SchemaAST.AST, SchemaAST.AST]>

/** Whether both are records that give one field, which neither may leave out, two literals: no value of one is of the other. */
const tagsDiffer = (a: SchemaAST.AST, b: SchemaAST.AST): boolean => {
  const [left, right] = [partsOf(a), partsOf(b)]
  if (left.kind !== 'record' || right.kind !== 'record') return false
  return left.record.propertySignatures.some(({ name, type }) =>
    Option.exists(
      Option.all([
        literalTagOf(type),
        Option.flatMap(propertyOf(right.record, String(name)), other => literalTagOf(other.type)),
      ]),
      ([one, other]) => !matchesTag(one, other),
    ),
  )
}

/** What a place is that may hold nothing in two ways, by one of the readings of `collapsedAbsence.ts`. */
export type Says = (ast: SchemaAST.AST) => string | undefined

/** What a part of a value of `ast` is that a place which says nothing of it is not given as the value held it. */
export const heldOtherwise: Says = ast =>
  Option.isSome(optionInner(ast))
    ? 'an Option'
    : Option.isSome(setElementOf(ast))
      ? 'a set'
      : undefined

/** What a part of a value is that may hold nothing by no null, which a term reads as one. */
export const absentOtherwise: Says = ast => {
  const { declaresUndefined, forms } = absenceOf(ast)
  return forms.omitted ? LEFT_OUT : declaresUndefined ? UNDEFINED : undefined
}
const LEFT_OUT = 'a key that may be left out'
const UNDEFINED = 'a value that may be undefined'
export const absences: ReadonlySet<string> = new Set([LEFT_OUT, UNDEFINED])

/** Whether `to` declares the absence `from` does, and holds it by its own Schema. */
export const saysAbsence = (from: SchemaAST.AST, to: SchemaAST.AST): boolean => {
  const { declaresUndefined, forms } = absenceOf(to)
  switch (absentOtherwise(from)) {
    case LEFT_OUT:
      return forms.omitted
    case UNDEFINED:
      return declaresUndefined
    default:
      return true
  }
}

/** The first part of a value of `from` that holds nothing in two ways, as `says` finds one, where `to` does too, or says nothing of it. */
export const lostAt = (
  from: SchemaAST.AST,
  to: SchemaAST.AST,
  says: Says,
  /** Whether the value is one a term makes, which declares its Options itself. */
  made = false,
  within: Within = [],
): Option.Option<Lost> => {
  if (within.some(([a, b]) => a === from && b === to)) return Option.none()
  const goes = flatUnion(inOption(to)).map(heldAs)
  // An Option the place declares too is held as one, whatever it says of what is inside.
  if (goes.some(saysNothing)) {
    const root = made && !declaresNothing(to) ? inOption(from) : from
    const isSaid = made && saysAbsence(root, to)
    return collapsedIn(root, ast => (isSaid && ast === root ? heldOtherwise(ast) : says(ast)))
  }
  const why = says(from)
  if (why !== undefined && !made)
    return heldTwoWays(to) === undefined ? Option.none() : Option.some({ at: [], why })
  const met: Within = [...within, [from, to]]
  const under = (name: string, part: SchemaAST.AST, place: Option.Option<SchemaAST.AST>) =>
    Option.map(
      Option.flatMap(place, into => lostAt(part, into, says, made, met)),
      ({ at, why: what }): Lost => ({ at: [name, ...at], why: what }),
    )
  return Option.firstSomeOf(
    flatUnion(inOption(from))
      .map(heldAs)
      .flatMap(member =>
        goes
          .filter(into => !tagsDiffer(member, into))
          .map(into => [partsOf(member), into] as const),
      )
      .map(([parts, into]) => {
        switch (parts.kind) {
          case 'none':
          case 'option':
            return Option.none()
          case 'set': {
            const taken = partsOf(into)
            return taken.kind === 'set'
              ? under('*', parts.element, Option.some(taken.element))
              : Option.none()
          }
          case 'list': {
            const taken = partsOf(into)
            if (taken.kind !== 'list') return Option.none()
            const { elements, rest } = parts.list
            // A part of no fixed position may stand at any the other list has from there on.
            return Option.firstSomeOf([
              ...elements.map((part, at) =>
                under(`${at}`, part, Option.fromUndefinedOr(taken.list.elements[at])),
              ),
              ...[...elements.slice(taken.list.elements.length), ...rest].flatMap(part =>
                taken.list.rest.map(to => under('*', part, Option.some(to))),
              ),
              ...rest.flatMap(part =>
                taken.list.elements
                  .slice(elements.length)
                  .map(to => under('*', part, Option.some(to))),
              ),
            ])
          }
          case 'record':
            return Option.firstSomeOf([
              ...parts.record.propertySignatures.map(({ name, type }) =>
                under(String(name), type, fieldPlace(Option.some(into), String(name))),
              ),
              ...parts.record.indexSignatures.map(({ type }) => {
                const taken = partsOf(into)
                return Option.firstSomeOf(
                  taken.kind === 'record'
                    ? taken.record.indexSignatures.map(each =>
                        under('*', type, Option.some(each.type)),
                      )
                    : [],
                )
              }),
            ])
        }
      }),
  )
}

const saysNothing = (member: SchemaAST.AST): boolean => {
  const parts = partsOf(member)
  return parts.kind === 'none' && parts.any
}
