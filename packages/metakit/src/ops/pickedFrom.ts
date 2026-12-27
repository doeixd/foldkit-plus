/**
 * The parts a term picks what it gives from: an element out of a list, a field out of a record. A
 * value made there is stored where the term's own is, so the walk that asks what a write would lose
 * (`passedOn.ts`) goes on into each.
 */
import { Option, SchemaAST } from 'effect'
import { declaresNothing } from '../declaresNothing.js'
import * as Node from '../node.js'
import { readerAst } from '../pathSchema.js'
import { fieldPlace, inOption } from '../placeParts.js'
import { givenFields } from '../recordFields.js'
import { flatUnion } from '../schemaUnion.js'
import { elementAstOfArray } from './termAst.js'

/** The place of a part of what is written to `place`: one that declares nothing says nothing of its parts. */
export const partPlace = (
  place: SchemaAST.AST,
  declared: () => Option.Option<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> =>
  declaresNothing(inOption(place)) ? Option.some(inOption(place)) : declared()

const listAt = (place: SchemaAST.AST): SchemaAST.AST => new SchemaAST.Arrays(false, [], [place])

const recordAt = (name: string, place: SchemaAST.AST): SchemaAST.AST =>
  new SchemaAST.Objects([new SchemaAST.PropertySignature(name, place)], [])

/**
 * The parts a term picks what it gives from, each with the place it would then stand at where what
 * is picked goes to `place`: an element picked for it comes of a list of such places, and a field of
 * a record that declares that field alone. None for a term that picks nothing.
 */
export const pickedFrom = (
  place: SchemaAST.AST,
  node: Node.Node,
): ReadonlyArray<readonly [place: SchemaAST.AST, part: Node.Node]> => {
  if (Node.$is('Call')(node) && !Node.isForeign(node.op)) {
    const [from, by, value] = node.args
    if (from === undefined) return []
    switch (node.op.id) {
      case 'arr.at':
        return [[listAt(place), from]]
      case 'arr.move':
        return [[place, from]]
      case 'arr.with':
        return value === undefined
          ? []
          : [[place, from], ...elementPlaces(place, by).map(to => [to, value] as const)]
      case 'rec.get': {
        if (by === undefined || !Node.$is('Lit')(by) || typeof by.value !== 'string') return []
        const name = by.value
        const given = Option.flatMap(givenFields(from), fields =>
          Option.fromUndefinedOr(fields.find(([own]) => own === name)),
        )
        // The field of a record made here is the term it was given: read alone, it is no part of the record.
        return Option.match(given, {
          onNone: () => [[recordAt(name, place), from]],
          onSome: ([, value]) => [[place, value]],
        })
      }
      default:
        return []
    }
  }
  if (!Node.$is('Rows')(node)) return []
  const source = Node.rowsSource(node.over)
  switch (node.fold.id) {
    case 'find':
    case 'the':
      return [
        Option.match(node.value, {
          onNone: () => [listAt(place), source] as const,
          onSome: value => [place, value] as const,
        }),
      ]
    case 'keep':
      return [[place, source]]
    case 'patch':
      return [
        [place, source],
        ...elementPlaces(place, undefined).flatMap(row =>
          node.set.flatMap(([name, value]) =>
            Option.toArray(partPlace(row, () => fieldPlace(Option.some(row), name))).map(
              to => [to, value] as const,
            ),
          ),
        ),
      ]
    default:
      return []
  }
}

/** The places an element written to the list at `place` may go to: the one `index` names where it is a literal, else each. */
const elementPlaces = (
  place: SchemaAST.AST,
  index: Node.Node | undefined,
): ReadonlyArray<SchemaAST.AST> => {
  if (declaresNothing(inOption(place))) return [inOption(place)]
  const at =
    index !== undefined && Node.$is('Lit')(index) && typeof index.value === 'number'
      ? index.value
      : undefined
  return flatUnion(inOption(place))
    .map(readerAst)
    .flatMap(member => {
      const named = elementAstOfArray(member, at)
      if (Option.isSome(named)) return [named.value]
      return at === undefined && SchemaAST.isArrays(member)
        ? [...member.elements, ...member.rest]
        : []
    })
}
