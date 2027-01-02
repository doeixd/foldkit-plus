/**
 * What the test of one region of keys says its key's fields equal, put into the
 * test of another (`footprintApart.ts`): the two regions meet only where one key
 * passes both tests. Both tests read the key as a slice named `slice`.
 */
import { Option, type SchemaAST } from 'effect'
import { givesKey } from './keyRead.js'
import { flattenAnd } from './keyedRegion.js'
import * as Node from './node.js'
import { type ReadPlan, sameRead } from './readPlan.js'
import { replaceReads } from './replaceReads.js'

/** The key field `node` reads, where it reads one of the slice's. */
export const sliceField = (node: Node.Node, slice: string): string | undefined =>
  Node.$is('Path')(node) &&
  node.bound === undefined &&
  node.segments[0] === slice &&
  node.segments.length === 2
    ? node.segments[1]
    : undefined

/** What a test says a key field equals, as the read it makes of the field gives it. */
interface KeyEquality {
  readonly read: ReadPlan
  readonly equals: Node.Node
}

const equalitiesOf = (node: Node.Node, slice: string): ReadonlyMap<string, KeyEquality> => {
  const eqs = new Map<string, KeyEquality>()
  for (const part of flattenAnd(node)) {
    if (
      !Node.$is('Call')(part) ||
      Node.isForeign(part.op) ||
      part.op.id !== 'eq.is' ||
      part.args.length !== 2
    )
      continue
    const [a, b] = part.args as readonly [Node.Node, Node.Node]
    const fa = sliceField(a, slice)
    const fb = sliceField(b, slice)
    if (fa !== undefined && Node.$is('Path')(a)) eqs.set(fa, { read: a.forms, equals: b })
    else if (fb !== undefined && Node.$is('Path')(b)) eqs.set(fb, { read: b.forms, equals: a })
  }
  return eqs
}

/**
 * `test` with each read of a key field that `other` gives a term for replaced
 * by the term, where the two reads give the same.
 */
export const underEqualities = (
  test: Node.Node,
  other: Node.Node,
  slice: string,
  asts: ReadonlyMap<string, SchemaAST.AST>,
): Node.Node => {
  const eqs = equalitiesOf(other, slice)
  return replaceReads(test, read => {
    const field = sliceField(read, slice)
    const found = field === undefined ? undefined : eqs.get(field)
    if (field === undefined || found === undefined) return Option.none()
    const ast = Option.fromUndefinedOr(asts.get(field))
    const alike =
      sameRead(read.forms, found.read) || (givesKey(read.forms, ast) && givesKey(found.read, ast))
    return alike ? Option.some({ given: found.equals }) : Option.none()
  })
}
