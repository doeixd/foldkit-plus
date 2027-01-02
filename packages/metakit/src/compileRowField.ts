import type { Option, SchemaAST } from 'effect'
import type { LowerInto } from './compileRows.js'
import type * as Node from './node.js'
import * as J from './compileJs.js'
import { use, lowerBranch, type Scope } from './compileScope.js'
import { readRowField } from './readRowField.js'

export const lowerRowField = (
  inner: Scope,
  rows: Node.Rows,
  field: string,
  value: Node.Node,
  elem: J.Js,
  lower: LowerInto,
  /** The place of the field. */
  into: Option.Option<SchemaAST.AST>,
): J.Js => {
  const unit = inner.unit
  return readRowField<J.Js>(rows, field, value, {
    write: (node, _, takes) => lower(inner, node, takes, into),
    whole: node => lower(inner, node, undefined, into),
    inherit: path =>
      path.segments.reduce<J.Js>(
        (from, name) => J.invoke(use(unit, 'at'), [from, J.value(name)]),
        elem,
      ),
    build: (_, fields) => J.record(fields),
    branch: (node, arm) =>
      lowerBranch(inner, lower(inner, node.cond), arm(node.then), arm(node.otherwise)),
  })
}
