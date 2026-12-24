import type * as Node from './node.js'
import { isForeign } from './nodeOps.js'
import { sameItems } from './platform.js'

/** A nested write can take an opaque state or a fold but cannot claim to edit the outer list. */
export const fieldTakes = (node: Node.Node): Node.OpaqueGives['kind'] => {
  if (listCall(node)) return 'term'
  return 'state'
}

/** An edit reads its list by position. An insert also reads that list in its no-op arm. */
export const listCall = (node: Node.Node): Node.Call | undefined => {
  let call: Node.Node = node
  if (node._tag === 'If') call = node.otherwise
  if (call._tag !== 'Call' || isForeign(call.op)) return undefined
  const id = call.op.id
  if (id !== 'arr.append' && id !== 'arr.with' && id !== 'arr.move') return undefined
  if (call.args.length < 2 || (node._tag === 'If' && id !== 'arr.append')) return undefined
  const source = call.args[0]!
  if (source._tag !== 'Path' || source.bound !== undefined || source.segments[0] !== 'state')
    return undefined
  if (
    node._tag === 'If' &&
    node.then !== source &&
    (node.then._tag !== 'Path' ||
      node.then.bound !== source.bound ||
      !sameItems(node.then.segments, source.segments) ||
      !sameItems(node.then.forms, source.forms))
  )
    return undefined
  return call
}
