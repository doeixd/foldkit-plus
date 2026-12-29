import { Option } from 'effect'
import { copied } from './copiedWith.js'
import type * as Node from './node.js'
import type { EmitSpec } from './transitionShape.js'

/** Only the terms of an admitted emit move. Its other properties travel with it. */
export const mapEmit = (entry: EmitSpec, visit: (node: Node.Node) => Node.Node): EmitSpec =>
  copied(entry, {
    fields: entry.fields.map(([name, node]) => [name, visit(node)] as const),
    when: Option.map(entry.when, visit),
  })
