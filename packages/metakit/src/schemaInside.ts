/** One walk over what a Schema holds, for a question asked of every part of it. */
import type { SchemaAST } from 'effect'
import { append, marks } from './platform.js'

/**
 * The parts a walk looks at before it gives up. A suspended Schema may build
 * a new one each time it is opened, so one that never ends holds no part twice.
 */
const PARTS = 20_000

/**
 * Asks `inside` of each of `asts` and of every part it answers with, each part
 * once: `'stopped'` where it answers undefined of one, `'endless'` where the
 * parts do not come to an end. A caller says which answer each of them is.
 */
export const walkSchema = (
  asts: ReadonlyArray<SchemaAST.AST>,
  inside: (ast: SchemaAST.AST) => ReadonlyArray<SchemaAST.AST> | undefined,
): 'all' | 'stopped' | 'endless' => {
  const asked = marks()
  const parts: Array<SchemaAST.AST> = []
  const add = (more: ReadonlyArray<SchemaAST.AST>): void => {
    for (let i = 0; i < more.length; i++) {
      if (asked.has(more[i]!)) continue
      asked.add(more[i]!)
      append(parts, more[i]!)
    }
  }
  add(asts)
  for (let at = 0; at < parts.length; at++) {
    if (at === PARTS) return 'endless'
    const more = inside(parts[at]!)
    if (more === undefined) return 'stopped'
    add(more)
  }
  return 'all'
}
