/**
 * What a read gives of a value that is known when a term is built, as the
 * literal that stands in the read's place. A literal is given back as it is,
 * while a read takes what its place holds by its forms (an `Option` opened, a
 * set as a list), so a value put in place of a read is read first, by
 * evaluation's own reader, and the rest of the path is read out of it.
 */
import { unheld } from './nodeText.js'
import * as Node from './node.js'
import { readSegments } from './pathRead.js'
import { reading } from './copyWalk.js'

/** The literal, or the refusal, `path` reads where its first `at` segments reach `value`. */
export const readLiteral = (
  path: Node.PathNode,
  at: number,
  value: unknown,
): Node.Lit | Node.Refusal => {
  const env = path.segments
    .slice(0, at)
    .reduceRight<unknown>((held, segment) => ({ [segment]: held }), value)
  const reads = reading(true)
  const read = readSegments(env, path.segments, reads, path.forms)
  return Node.isRefusal(read) ? read : Node.Lit({ value: unheld(read, reads, 'literal') })
}
