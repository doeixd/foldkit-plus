import { sameRead } from './readPlan.js'
import type * as Node from './node.js'
import { isForeign } from './nodeOps.js'
import { sameItems } from './listItems.js'
import { every } from './platform.js'

const isRows = (node: Node.Node): node is Node.Rows => node._tag === 'Rows'

/** An edit reads its list by position. An insert also reads that list in its no-op arm. */
export const listCall = (node: Node.Node): Node.Call | undefined => {
  let call: Node.Node = node
  if (node._tag === 'If') call = node.otherwise
  if (call._tag !== 'Call' || isForeign(call.op)) return undefined
  const id = call.op.id
  if (id !== 'arr.append' && id !== 'arr.with' && id !== 'arr.move') return undefined
  if (call.args.length < 2 || (node._tag === 'If' && id !== 'arr.append')) return undefined
  const source = call.args[0]!
  if (source._tag !== 'Path' || (source.bound === undefined && source.segments[0] !== 'state'))
    return undefined
  if (
    node._tag === 'If' &&
    node.then !== source &&
    (node.then._tag !== 'Path' ||
      node.then.bound !== source.bound ||
      !sameItems(node.then.segments, source.segments) ||
      !sameRead(node.then.forms, source.forms))
  )
    return undefined
  return call
}
/** Whether `node` reads the list at `target` from the state, which is what makes a write to it a rewrite of that list. */
export const readsTargetOf =
  (target: ReadonlyArray<string>) =>
  (node: Node.Node): boolean =>
    node._tag === 'Path' &&
    node.bound === undefined &&
    node.segments.length === target.length + 1 &&
    node.segments[0] === 'state' &&
    every(target, (segment, index) => node.segments[index + 1] === segment)

export const listEdit = (
  target: string | ReadonlyArray<string>,
  node: Node.Node,
  binder?: Node.Binder,
): boolean => {
  let source: Node.Node
  if (isRows(node)) {
    if (!(node.fold.id === 'keep' || node.fold.id === 'patch') || node.over._tag !== 'List')
      return false
    source = node.over.list
  } else {
    const call = listCall(node)
    if (call === undefined) return false
    source = call.args[0]!
  }
  if (binder === undefined) return typeof target !== 'string' && readsTargetOf(target)(source)
  if (source._tag !== 'Path' || source.bound !== binder) return false
  const { segments } = source
  if (typeof target === 'string') return segments.length === 1 && segments[0] === target
  return sameItems(target, segments)
}

export const fieldTakes = (
  node: Node.Node,
  target: string | ReadonlyArray<string>,
  binder?: Node.Binder,
): Node.OpaqueGives['kind'] => {
  if (listEdit(target, node, binder)) return 'state'
  switch (node._tag) {
    case 'Rows':
      return node.fold.id === 'keep' ? 'term' : 'state'
    case 'If':
    case 'Call':
      return 'term'
    case 'Path':
    case 'Lit':
    case 'Opaque':
    case 'Match':
      return 'state'
  }
}
