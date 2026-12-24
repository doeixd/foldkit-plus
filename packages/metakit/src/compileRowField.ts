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
  lower: (scope: Scope, node: Node.Node, takes?: Node.OpaqueGives['kind']) => J.Js,
): J.Js => {
  const unit = inner.unit
  return readRowField<J.Js>(rows, field, value, {
    write: (node, _, takes) => lower(inner, node, takes),
    whole: node => lower(inner, node),
    inherit: path =>
      path.segments.reduce<J.Js>(
        (from, name) => J.invoke(use(unit, 'at'), [from, J.value(name)]),
        elem,
      ),
    build: (_, fields) =>
      J.record(
        fields.map(
          ([name, option, item]) =>
            [name, option ? J.invoke(use(unit, 'toOption'), [item]) : item] as const,
        ),
      ),
    branch: (node, arm) =>
      lowerBranch(inner, lower(inner, node.cond), arm(node.then), arm(node.otherwise)),
  })
}
