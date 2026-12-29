import { Option } from 'effect'
import { copied } from './copiedWith.js'
import { made } from './made.js'
import type * as Node from './node.js'
import { hasOwn, map } from './platform.js'
import type { EmitDestination } from './transitionDestination.js'
import type { EmitSpec } from './transitionShape.js'

export const destinationOf = (entry: EmitSpec): EmitDestination | undefined =>
  hasOwn(entry, 'destination') ? entry.destination : undefined

/** Only the declaring contract and the seal of an authenticated destination can bind one. */
export const bindDestination = (
  parts: Pick<EmitDestination, 'schema' | 'hold' | 'check' | 'place' | 'recordFor'>,
  entry: EmitSpec,
): EmitDestination => made('emit-destination', { ...parts, record: parts.recordFor(entry) })

/** Only the terms of an admitted emit move. Its other properties travel with it. */
export const mapEmit = (entry: EmitSpec, visit: (node: Node.Node) => Node.Node): EmitSpec =>
  copied(entry, {
    fields: map(entry.fields, field => [field[0], visit(field[1])] as const),
    when: Option.map(entry.when, visit),
  })
