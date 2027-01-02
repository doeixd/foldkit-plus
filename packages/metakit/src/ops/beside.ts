/**
 * What a Schema says of a literal, asked once, when the term is built. A literal
 * that stands beside a declared place is written whole as the place declares it,
 * so no reader completes one later.
 */
import { Option, SchemaAST } from 'effect'
import * as Node from '../node.js'
import type { SelectorShape } from '../keySelection.js'
import { labelled } from '../nodeWalks.js'
import { completedBy, type FilledIn } from '../literalWhole.js'
import { fieldPlace } from '../placeParts.js'
import { isExpr, toNode, type ExprInput } from './core.js'
import { astOf, heldAstOf, elementAstOfArray } from './termAst.js'

/** The Schema of what a term gives; none for a literal, and where no Schema describes it. */
export const placeOf = (input: unknown): Option.Option<SchemaAST.AST> =>
  isExpr(input) ? astOf(input) : Option.none()

/** The Schema of the place a term holds, for what stores its value (`heldAstOf`). */
export const heldPlaceOf = (input: unknown): Option.Option<SchemaAST.AST> =>
  isExpr(input) ? heldAstOf(input) : Option.none()

/** How a literal is completed for a place, and the term it is written as. */
interface Completing {
  readonly by: typeof completedBy
  readonly as: (whole: unknown, filledIn: FilledIn) => Node.Node
}

/** Whole, as a comparison reads it. */
const asWhole: Completing = { by: completedBy, as: whole => Node.Lit({ value: whole }) }

/** `node`, with each literal it may give completed as a place of `ast` declares it. */
const completeIn = (
  ast: SchemaAST.AST,
  node: Node.Node,
  at: string,
  how: Completing,
): Node.Node => {
  const inside = (each: Node.Node): Node.Node => completeIn(ast, each, at, how)
  switch (node._tag) {
    case 'Lit': {
      if (typeof node.value !== 'object' || node.value === null) return node
      const filledIn: FilledIn = new WeakMap()
      const whole = how.by(ast, node.value, filledIn)
      if (Node.isRefusal(whole)) throw new Error(`[metakit] ${at}: the literal ${whole.detail}`)
      return labelled(how.as(whole, filledIn), node.label)
    }
    case 'If': {
      const then = inside(node.then)
      const otherwise = inside(node.otherwise)
      return then === node.then && otherwise === node.otherwise
        ? node
        : Node.If({ ...node, then, otherwise })
    }
    case 'Match': {
      const cases = node.cases.map(([value, arm]) => [value, inside(arm)] as const)
      const otherwise = Option.map(node.otherwise, inside)
      return Node.Match({ ...node, cases, otherwise })
    }
    case 'Call': {
      const { op, args } = node
      if (Node.isForeign(op)) return node
      if (op.id === 'null.coalesce') return Node.Call({ ...node, args: args.map(inside) })
      if (op.id === 'arr.append' && args.length === 2) {
        const [list, item] = args
        const element = elementAstOfArray(ast, undefined)
        return Node.Call({
          ...node,
          args: [
            inside(list!),
            Option.match(element, {
              onNone: () => item!,
              onSome: each => completeIn(each, item!, at, how),
            }),
          ],
        })
      }
      return node
    }
    case 'Rows':
    case 'Path':
    case 'Opaque':
      return node
  }
}

/** The node of `input`, a literal in it completed as `place` declares it; `at` names the builder in a refusal. */
export const besidePlace = (
  place: Option.Option<SchemaAST.AST>,
  input: ExprInput<never, unknown>,
  at: string,
  how: Completing = asWhole,
): Node.Node => {
  const node = toNode(input)
  return Option.match(place, { onNone: () => node, onSome: ast => completeIn(ast, node, at, how) })
}

/** The place of the key `selector` reads of an element of `element`; none where a part has no Schema. */
export const keyPlace = (
  element: Option.Option<SchemaAST.AST>,
  selector: string | SelectorShape,
): Option.Option<SchemaAST.AST> => {
  const field = (name: string) => fieldPlace(element, name)
  if (typeof selector === 'string') return field(selector)
  if ('field' in selector) return field(selector.field)
  if ('tuple' in selector)
    return Option.map(
      Option.all(selector.tuple.map(field)),
      parts => new SchemaAST.Arrays(false, parts, []),
    )
  return Option.map(
    Option.all(
      selector.struct.map(([name, from]) =>
        Option.map(field(from), type => new SchemaAST.PropertySignature(name, type)),
      ),
    ),
    parts => new SchemaAST.Objects(parts, []),
  )
}
