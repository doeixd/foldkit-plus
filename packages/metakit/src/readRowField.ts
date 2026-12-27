import { EACH_ROW_KEY, type RowAdmission, type RowWrites } from './machineEachRow.js'
import { readFields } from './loweredTable.js'
import { isForeign, Refusal } from './nodeOps.js'
import { sameItems } from './listItems.js'
import { concat, descriptorOf, hasOwn, map } from './platform.js'
import type * as Node from './node.js'
import { fieldTakes } from './listEdit.js'

interface FieldUse<A> {
  readonly write: (
    value: Node.Node,
    target: string | ReadonlyArray<string>,
    takes: Node.OpaqueGives['kind'],
  ) => A
  readonly whole: (value: Node.Node) => A
  readonly inherit: (source: Node.PathNode) => A
  readonly build: (
    call: Node.Call,
    fields: ReadonlyArray<readonly [name: string, value: A]>,
    path: ReadonlyArray<string>,
  ) => A
  readonly branch: (node: Node.If, arm: (part: Node.Node) => A) => A
}

const refuse = (): never => {
  throw new Refusal({
    reason: 'unsupported',
    at: 'Machine.each',
    detail: 'a changed record reconstruction',
  })
}

/** A child can write a record expression indistinguishable from the expression
 * each built for edits below a record. Only the child's targets tell them apart. */
export const readRowField = <A>(
  rows: Node.Rows,
  field: string,
  value: Node.Node,
  view: FieldUse<A>,
): A => {
  const binder = rows.binder
  const admission: RowAdmission | undefined = descriptorOf(rows.fold, EACH_ROW_KEY)?.value
  const write = (node: Node.Node, target: string | ReadonlyArray<string>) =>
    view.write(node, target, fieldTakes(node, target, binder))
  if (!admission) return write(value, field)
  const root = admission.writes
  if (root === true || value._tag === 'Opaque') return view.whole(value)
  if (!hasOwn(root, field)) return refuse()
  if (root[field] === true) return write(value, field)
  const visit = (
    node: Node.Node,
    path: ReadonlyArray<string>,
    writes: RowWrites | undefined,
  ): A => {
    if (writes === true) return write(node, path)
    if (node._tag === 'Path' && node.bound === binder && sameItems(node.segments, path))
      return view.inherit(node)
    if (writes === undefined) return refuse()
    if (node._tag === 'If') return view.branch(node, arm => visit(arm, path, writes))
    if (node._tag !== 'Call' || isForeign(node.op) || node.op.id !== 'rec.make') return refuse()
    const spec = node.args[0]
    if (spec?._tag !== 'Lit') return refuse()
    const record = readFields(spec.value, 'rec.make', node.args.length - 1)
    if (!record.ok) return refuse()
    return view.build(
      node,
      map(record.fields, (name, i) => {
        const child = hasOwn(writes, name) ? writes[name] : undefined
        // The record built for edits below one lists every field with its value.
        const given = node.args[i + 1]
        return [
          name,
          given === undefined ? refuse() : visit(given, concat(path, [name]), child),
        ] as const
      }),
      path,
    )
  }
  return visit(value, [field], root[field])
}
