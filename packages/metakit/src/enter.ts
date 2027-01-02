/**
 * What a term gives once it is put in a place with a Schema: exactly the
 * fields the Schema declares, as a read of the place gives. Every term put
 * where a declared read was enters here, whatever kind of term it is; the
 * conversion is left out only where the term is known to give those fields.
 */
import { Option, Result, type SchemaAST } from 'effect'
import { guideAgainOf } from './guideOnce.js'
import { openedAt } from './logicalGuide.js'
import * as Node from './node.js'
import { elementAstOfList } from './listElement.js'
import { asOp } from './ops/valueAs.js'
import { readTextOf, SCALARS } from './readText.js'
import { readTwice } from './readTwice.js'

/**
 * The Schema whose fields every value of `term` gives, and no others; none
 * where nothing says. A list a term adds to is not known: what is added may
 * hold more than the list declares.
 */
const givesFieldsOf = (term: Node.Node): Option.Option<SchemaAST.AST> =>
  Node.$match(term, {
    Lit: () => Option.none(),
    Opaque: () => Option.none(),
    Path: ({ ast, forms }) => (forms.terminal === 'declared' ? ast : Option.none()),
    If: () => Option.none(),
    Match: () => Option.none(),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.none()
      switch (op.id) {
        case 'arr.move':
        case 'arr.exclude':
        case 'set.difference':
        case 'set.intersect':
          return givesFieldsOf(args[0]!)
        case 'arr.at': {
          const at = args[1]!
          const index = Node.$is('Lit')(at) && typeof at.value === 'number' ? at.value : undefined
          return Option.flatMap(givesFieldsOf(args[0]!), list => elementAstOfList(list, index))
        }
        default:
          return Option.none()
      }
    },
    Rows: ({ fold, over, value }) => {
      if (fold.id !== 'keep' && fold.id !== 'find') return Option.none()
      if (Option.isSome(value)) return givesFieldsOf(value.value)
      if (!Node.RowsOver.$is('List')(over)) return Option.none()
      const list = givesFieldsOf(over.list)
      return fold.id === 'keep' ? list : Option.flatMap(list, each => elementAstOfList(each))
    },
  })

/** `term` read as a place of `declared` reads it, or why a term cannot say that read. */
export const enter = (
  term: Node.Node,
  declared: SchemaAST.AST,
): Result.Result<Node.Node, string> => {
  const gives = givesFieldsOf(term)
  if (
    readTextOf(declared) === SCALARS ||
    Option.exists(gives, own => readTwice(own, declared).first)
  )
    return Result.succeed(term)
  return readAs(term, declared)
}

/** `term` read again by a place of `declared`, though the term is known to give what that reads. */
export const readAs = (
  term: Node.Node,
  declared: SchemaAST.AST,
): Result.Result<Node.Node, string> =>
  Result.flatMap(guideAgainOf(declared), ({ guide, at }) => {
    const place = { guide, at }
    const inner = openedAt(place)
    // A scalar once read is read again as itself: an Option of one is a scalar by then.
    if (inner === 'any' || guide[inner]!._tag === 'Scalar') return Result.succeed(term)
    if (!Node.$is('Lit')(term))
      return Result.succeed(Node.Call({ op: asOp, args: [term, Node.Lit({ value: place })] }))
    // A value known here is read here: evaluation would do the same with it each time.
    const value = Node.apply(asOp, [term.value, place])
    return Node.isRefusal(value) ? Result.fail(value.detail) : Result.succeed(Node.Lit({ value }))
  })
