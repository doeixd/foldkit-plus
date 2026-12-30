import { sameRead } from './readPlan.js'
import type * as Node from './node.js'
import { isForeign } from './nodeOps.js'
import { sameItems } from './listItems.js'
import { every } from './platform.js'

const isRows = (node: Node.Node): node is Node.Rows => node._tag === 'Rows'

/** List edits keep the first operand's key declaration. Set operations only keep its element type. */
export const preservesKey = (id: Node.CoreOpId): boolean =>
  id === 'arr.append' || id === 'arr.move' || id === 'arr.with'

export const preservesElement = (id: Node.CoreOpId): boolean =>
  preservesKey(id) ||
  id === 'arr.include' ||
  id === 'arr.exclude' ||
  id === 'set.union' ||
  id === 'set.intersect' ||
  id === 'set.difference'

const keepsList = (node: Node.Rows): boolean => node.fold.id === 'keep' || node.fold.id === 'patch'

/** Follow only edits that preserve the key. Each reader decides which branches may supply it. */
export const unwrapKeyedSource = (node: Node.Node): Node.Node => {
  if (isRows(node)) {
    if (keepsList(node) && node.over._tag === 'List') return unwrapKeyedSource(node.over.list)
    return node
  }
  if (
    node._tag === 'Call' &&
    !isForeign(node.op) &&
    preservesKey(node.op.id) &&
    node.args.length > 0
  ) {
    return unwrapKeyedSource(node.args[0]!)
  }
  return node
}

/** A conditional append reads the same stored list in its no-op arm. */
export const listCall = (node: Node.Node): Node.Call | undefined => {
  let call: Node.Node = node
  let unchanged: Node.Node | undefined
  if (node._tag === 'If') {
    call = node.otherwise
    unchanged = node.then
    if (node.then._tag === 'Call') {
      call = node.then
      unchanged = node.otherwise
    }
  }
  if (call._tag !== 'Call' || isForeign(call.op)) return undefined
  const id = call.op.id
  if (!preservesKey(id)) return undefined
  if (call.args.length < 2 || (unchanged !== undefined && id !== 'arr.append')) return undefined
  const source = call.args[0]!
  if (source._tag !== 'Path' || (source.bound === undefined && source.segments[0] !== 'state'))
    return undefined
  if (
    unchanged !== undefined &&
    unchanged !== source &&
    (unchanged._tag !== 'Path' ||
      unchanged.bound !== source.bound ||
      !sameItems(unchanged.segments, source.segments) ||
      !sameRead(unchanged.forms, source.forms))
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
    if (!keepsList(node) || node.over._tag !== 'List') return false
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
