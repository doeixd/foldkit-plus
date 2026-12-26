import { Option } from 'effect'
import { readRowField } from './readRowField.js'
import * as Node from './node.js'
import { isRecord, readAt } from './pathStore.js'
import { hasOwn, put } from './platform.js'
import { ifArm } from './ifArm.js'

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
      const record = isRecord(held) ? { ...held } : {}
      for (let i = 0; i < fields.length; i++) {
        const entry = fields[i]!
        const given = entry[2]
        if (Node.isRefusal(given)) return given
        put(record, entry[0], entry[1] ? Option.fromNullOr(given) : given)
      }
      return record
    },
    branch: (node, arm) => {
      const selected = ifArm(node, run(node.cond, env))
      return selectedArm(selected) ? arm(selected.arm) : selected.value
    },
  })
