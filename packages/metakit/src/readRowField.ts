import { EACH_ROW_KEY, type RowAdmission, type RowWrites } from './machineEachRow.js'
import { readFields } from './loweredTable.js'
import { isForeign, Refusal } from './nodeOps.js'
import { sameItems } from './listItems.js'
import { concat, descriptorOf, hasOwn, map, put } from './platform.js'
import * as Node from './node.js'
import { fieldTakes } from './listEdit.js'

import { Option } from 'effect'
import { isRecord, readAt } from './pathStore.js'
import { madeOf } from './termValue.js'
import { ifArm } from './ifArm.js'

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

const isOpaque = /*#__PURE__*/ Node.$is('Opaque')

const selectedArm = (result: ReturnType<typeof ifArm>): result is { readonly arm: Node.Node } =>
  hasOwn(result, 'arm')

export const runRowField = (
  rows: Node.Rows,
  field: string,
  value: Node.Node,
  element: unknown,
  env: unknown,
  run: Node.Evaluate,
): unknown =>
  readRowField<unknown>(rows, field, value, {
    write: (node, _, takes) => run(node, env, takes),
    whole: node => {
      if (isOpaque(node)) return run(node, env, 'state')
      return run(node, env)
    },
    inherit: path => Option.getOrNull(readAt(path.segments, element)),
    build: (_, fields, path) => {
      // The synthesized record names only explicit properties. Its write plan decides which other keys the Schema declares.
      const held = Option.getOrNull(readAt(path, element))
      const refused = fields.find(([, given]) => Node.isRefusal(given))
      if (refused !== undefined) return refused[1]
      return madeOf(
        fields.map(([name]) => name),
        fields.map(([, given]) => given),
        parts => {
          const record = isRecord(held) ? { ...held } : {}
          parts.forEach((part, at) => put(record, fields[at]![0], part))
          return record
        },
      )
    },
    branch: (node, arm) => {
      const selected = ifArm(node, run(node.cond, env))
      return selectedArm(selected) ? arm(selected.arm) : selected.value
    },
  })
