/** The checks of a column that `Check` states no way SQL can write, and that a term over core operators does. */
import { Option, Schema, SchemaAST } from 'effect'
import { flatChecks } from './flatChecks.js'
import type * as Node from './node.js'
import { CheckMeaning, readCheck } from './schemaChecks.js'
import { NUMERIC_CHECKS, WELL_FORMED_ID } from './schemaNumericChecks.js'

/** A Schema's checks parted: the Schema with those no term states, and the terms of the others. */
interface ChecksApart {
  readonly rest: Schema.Top
  readonly terms: ReadonlyArray<Node.Node>
}

const partedFrom = <S extends typeof Schema.String | typeof Schema.Number>(
  base: S,
  ast: SchemaAST.AST,
  term: Node.Node,
): Option.Option<ChecksApart> => {
  const terms: Array<Node.Node> = []
  let parted = false
  let rest: Schema.Top = base
  for (const check of flatChecks(ast.checks)) {
    // A database holds and computes well-formed text alone, so this check asks nothing of it.
    if (check.annotations?.representation?.id === WELL_FORMED_ID) {
      parted = true
      continue
    }
    const meaning = readCheck(check, term, ast)
    // A number's bounds stay: what a bound says of a NaN is the fit's to state.
    if (CheckMeaning.$is('Term')(meaning) && !Object.hasOwn(NUMERIC_CHECKS, meaning.id)) {
      parted = true
      terms.push(meaning.expr)
    } else rest = Schema.check(check)(rest)
  }
  return parted ? Option.some({ rest, terms }) : Option.none()
}

/**
 * The checks of a text or number Schema, asked of a value `term` written to
 * its column: each with a term (`readCheck`: a multiple, a prefix, a count of
 * code points) as that term, the others left on the Schema. None for any
 * other Schema, and where every check is left.
 */
export const checksApart = (ast: SchemaAST.AST, term: Node.Node): Option.Option<ChecksApart> =>
  SchemaAST.isString(ast)
    ? partedFrom(Schema.String, ast, term)
    : SchemaAST.isNumber(ast)
      ? partedFrom(Schema.Number, ast, term)
      : Option.none()
