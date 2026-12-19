/**
 * `Expr.refine`: a rule written onto a Schema. The rule stays a term on the
 * Schema's AST, which `Expr.rulesOf` reads as a value; the Effect filter the
 * Schema also holds evaluates it, so building one is a reader applied to the
 * rule, as `Schema.decodeUnknownSync(schema)` is a reader applied to a Schema.
 */
import { Schema } from 'effect'
import { jsonSchemaForRefine, REFINEMENT_ANNOTATION_KEY } from './exprRules.js'
import { toNode, type ExprInput } from './ops/core.js'
import { evalNode } from './ops/eval.js'
import * as Path from './path.js'
import type { PathAccessor } from './path.js'

/**
 * Attach a symbolic `Expr` invariant to an Effect `Schema`.
 *
 * Compiles to a real `Schema.makeFilter` (so `Schema.decodeUnknownSync`
 * enforces it at runtime) AND stores the `Expr` `Node` in the filter's
 * `SchemaAST` annotations (so SQL, Zone, Z3, and Forms read the AST straight
 * off the Schema).
 */
export const refine =
  <S extends Schema.Top>(
    build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
    options?: { readonly message?: string },
  ) =>
  (schema: S): S['Rebuild'] => {
    const exprNode = toNode(build(Path.forSchema(schema)))
    const annotations: Record<string, unknown> = {
      [REFINEMENT_ANNOTATION_KEY]: exprNode,
      toJsonSchema: jsonSchemaForRefine(exprNode),
    }
    if (options?.message !== undefined) {
      annotations['message'] = options.message
    }
    const filter = Schema.makeFilter<S['Type']>(input => {
      // A rule holds only where it is true: null and a refusal do not pass.
      return evalNode(exprNode, input) === true
        ? undefined
        : (options?.message ?? 'Refinement failed')
    }, annotations as Schema.Annotations.Filter)
    return schema.check(filter) as S['Rebuild']
  }
