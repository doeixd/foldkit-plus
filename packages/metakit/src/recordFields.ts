/**
 * The fields and values of a record written whole (`rec.make`), read by
 * `Rec.*` and by `Transition.insert`, which reads an element's key from it.
 * A leaf: it imports only the node types, so a page that writes a list loads
 * no record reader.
 */
import { Option } from 'effect'
import * as Node from './node.js'

/** The insert guard and its recognizer must project the same storage field. */
export const insertField = (record: Node.PathNode, key: string): Node.PathNode =>
  Node.Path({
    segments: [...record.segments, key],
    ast: Option.none(),
    ...(record.bound === undefined ? {} : { bound: record.bound }),
  })

/** The fields and values of a `rec.make` call, where `node` is one. */
export const recordFields = (
  node: Node.Node,
): Option.Option<ReadonlyArray<readonly [string, Node.Node]>> => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.id !== 'rec.make') {
    return Option.none()
  }
  const [spec, ...values] = node.args
  if (
    spec === undefined ||
    !Node.$is('Lit')(spec) ||
    !Array.isArray(spec.value) ||
    spec.value.length !== values.length
  ) {
    return Option.none()
  }
  return Option.some(
    spec.value.map((field, index) => [
      String((field as ReadonlyArray<unknown>)[0]),
      values[index]!,
    ]),
  )
}
