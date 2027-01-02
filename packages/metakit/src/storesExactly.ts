/** Whether a value is one the Schema of a place takes, as written and as the writer's plan stores it. */
import { Option, Result, Schema, type SchemaAST } from 'effect'
import * as Node from './node.js'
import { NothingStood } from './placeBefore.js'
import { writePlanOf } from './writeHoldsOf.js'

/**
 * Whether `written` is a value of Schema `ast` with no key it does not declare
 * (`Schema.is` ignores such a key).
 */
export const takesExactly = (ast: SchemaAST.AST, written: unknown): boolean =>
  Result.isSuccess(
    Schema.decodeUnknownResult(Schema.toType(Schema.make<Schema.Top>(ast)))(written, {
      onExcessProperty: 'error',
    }),
  )

/**
 * Whether a value written whole at a place of Schema `ast` is stored as one
 * `ast` takes exactly: asked of what the writer's plan stores, which leaves
 * out a key the place does not declare (`{ _tag: 'Closed', draft: 'x' }` is
 * stored as `{ _tag: 'Closed' }`), not of the value as written. A write
 * the plan refuses stores nothing, so it is not one.
 */
export const storesExactly = (ast: SchemaAST.AST, written: unknown): boolean => {
  const stored = Option.match(writePlanOf(ast, []), {
    onNone: () => written,
    onSome: ({ writeHolds }) => writeHolds.hold(written, NothingStood),
  })
  return !Node.isRefusal(stored) && takesExactly(ast, stored)
}
