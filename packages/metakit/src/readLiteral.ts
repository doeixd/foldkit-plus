/**
 * What a read gives of a value that is known when a term is built, as the
 * literal that stands in the read's place. A literal is given back as it is,
 * while a read takes what its place holds by its forms (an `Option` opened, a
 * set as a list), so a value put in place of a read is read first, by
 * evaluation's own reader, and the rest of the path is read out of it.
 */
import { Option } from 'effect'
import { unheldLiteral } from './unheld.js'
import { UNORDERED_MEMBER } from './loweredTable.js'
import * as Node from './node.js'
import { format } from './pathStore.js'
import { readSegments } from './pathRead.js'
import { reading } from './copyWalk.js'
import { effectOption } from './loweredOption.js'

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
  const read = readSegments(env, path.segments, reads, path)
  if (Node.isRefusal(read)) return read
  const projected = unheldLiteral(read, reads)
  if (Option.isNone(projected))
    return new Node.Refusal({ reason: 'unsupported', at: 'path', detail: UNORDERED_MEMBER })
  const plain = projected.value
  // A literal keeps an Option inside it, and opens one that is the whole of it: a term tells its none from a null.
  if (effectOption(plain) !== undefined)
    return new Node.Refusal({
      reason: 'unsupported',
      at: 'path',
      detail: `the read carries no Schema and gives an Effect Option as it is held, which no literal is. Read "${format(path.segments)}" through a Schema (\`Path.from\`)`,
    })
  return Node.Lit({ value: plain })
}
