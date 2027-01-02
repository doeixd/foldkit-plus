/**
 * What a constructor that names a Schema puts at a place of it: what a read
 * of the place gives. A literal is written so as the term is built; a term
 * given for a place that holds a set may give any list, so it is read as the
 * place declares it (`enter.ts`). A place that holds no set takes a term as it
 * is: only a set has two lists that are one value.
 */
import { Option, Result, type SchemaAST } from 'effect'
import { enter } from '../enter.js'
import * as Node from '../node.js'
import { openedAt, placedEntry } from '../logicalGuide.js'
import { placeGuideOf } from '../placeGuideData.js'
import { readTextOf, SCALARS } from '../readText.js'
import { readTwice } from '../readTwice.js'
import { writtenBeside } from './writtenBeside.js'
import { nodeOf, isExpr } from './core.js'
import { astOf } from './termAst.js'

const holdsSet = (place: SchemaAST.AST): boolean =>
  readTextOf(place) !== SCALARS && placeGuideOf(place).guide.some(entry => entry._tag === 'Set')

/** Whether the place is a set of texts or of numbers, and nothing else that has parts. */
const isScalarSet = (place: SchemaAST.AST): boolean => {
  const { guide, at } = placeGuideOf(place)
  const set = placedEntry({ guide, at: openedAt({ guide, at }) })
  return set?._tag === 'Set' && set.each !== 'any' && guide[set.each]!._tag === 'Scalar'
}

const SET_OPS: ReadonlySet<string> = new Set(['set.union', 'set.intersect', 'set.difference'])

/** `node` read as `place` declares it, each arm of a choice for itself. */
const readAs = (node: Node.Node, place: SchemaAST.AST, at: string): Node.Node => {
  const inside = (arm: Node.Node): Node.Node => readAs(arm, place, at)
  if (Node.$is('If')(node))
    return Node.If({ ...node, then: inside(node.then), otherwise: inside(node.otherwise) })
  if (Node.$is('Match')(node))
    return Node.Match({
      ...node,
      cases: node.cases.map(([when, arm]) => [when, inside(arm)] as const),
      otherwise: Option.map(node.otherwise, inside),
    })
  // A literal was written as the place declares it before it came here.
  if (Node.$is('Lit')(node)) return node
  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    SET_OPS.has(node.op.id) &&
    isScalarSet(place)
  )
    return node
  return Result.getOrElse(enter(node, place), why => {
    throw new Error(`[metakit] ${at}: a term given for a place that holds a set: ${why}`)
  })
}

/** Whether `value` is a record or a list a constructor made by the Schema of `place`, or by one that reads alike. */
const madeAs = (value: unknown, place: SchemaAST.AST): boolean => {
  if (!isExpr(value)) return false
  const node = nodeOf(value)
  return (
    Node.$is('Call')(node) &&
    node.op.id === 'rec.make' &&
    Option.exists(astOf(value), own => readTwice(own, place).first)
  )
}

/** The node of `value`, given to the constructor `at` for a part whose place is `place`. */
export const madeBeside = (
  place: Option.Option<SchemaAST.AST>,
  value: unknown,
  at: string,
): Node.Node => {
  const node = writtenBeside(place, value, at)
  return Option.match(place, {
    onNone: () => node,
    onSome: ast =>
      Node.$is('Lit')(node) || madeAs(value, ast) || !holdsSet(ast) ? node : readAs(node, ast, at),
  })
}
