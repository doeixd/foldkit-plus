/** Whether what one Schema asks of a value beside its type, another asks too: how a foreign operator's operand is shown to fit its argument. */
import type { SchemaAST } from 'effect'
import { SameValues, sameCheck } from './checkSame.js'
import { flatChecks } from './flatChecks.js'

/** Whether each check of `target` is known to be one of `source`'s: `Sku` narrowed further is a `Sku`. */
export const holdsChecks = (source: SchemaAST.AST, target: SchemaAST.AST): boolean => {
  const have = flatChecks(source.checks)
  return flatChecks(target.checks).every(need =>
    have.some(check =>
      SameValues.$is('Same')(sameCheck({ check, on: source }, { check: need, on: target })),
    ),
  )
}
