/** The operations a checked operation calls through, found in its tables and its derived body. */
import { foreignEntry } from './implementationTable.js'
import { Option } from 'effect'
import type { ForeignImplementation } from './build.js'
import type { Authentic } from './made.js'
import * as Node from './node.js'
import { foreignCallsIn } from './nodeReads.js'
import {
  implementationsMeta,
  type Top as OperationTop,
  type Implementable,
  type Implementation,
} from './operation.js'

const bodyNodeOf = (op: Implementable): Node.Node | undefined => {
  if (!('definition' in op)) return undefined
  const def = (op as { readonly definition?: unknown }).definition
  if ((typeof def !== 'object' && typeof def !== 'function') || def === null || !('body' in def)) {
    return undefined
  }
  const body = (def as { readonly body?: unknown }).body
  if (typeof body !== 'object' || body === null || !('node' in body)) return undefined
  const node = (body as { readonly node?: unknown }).node
  return typeof node === 'object' && node !== null && '_tag' in node
    ? (node as Node.Node)
    : undefined
}

const derivedImplementationOf = (op: Implementable): Implementation | undefined =>
  'implementation' in op
    ? (op as { readonly implementation?: Implementation }).implementation
    : undefined

export const collectDependencies = (
  op: OperationTop,
  name: string,
  boundImpl: ForeignImplementation | undefined,
  table: Authentic<Node.ForeignImplementations>,
): Map<string, ForeignImplementation | undefined> => {
  const { entries } = implementationsMeta(table)
  const dependencies = new Map<string, ForeignImplementation | undefined>()
  const visited = new Set<string>([name])
  const queue: Array<string> = []

  const enqueueKey = (depKey: string): void => {
    if (visited.has(depKey)) return
    visited.add(depKey)
    const impl = foreignEntry(table, depKey)
    dependencies.set(depKey, impl)
    queue.push(depKey)
  }

  const enqueueFrom = (
    targetOp: Implementable,
    targetEntry: ForeignImplementation | undefined,
    record: Implementation | undefined,
  ): void => {
    if (record?.requires !== undefined) {
      for (const depKey of Object.keys(record.requires)) enqueueKey(depKey)
    }
    const derivedImpl = derivedImplementationOf(targetOp)
    if (derivedImpl !== undefined && targetEntry === derivedImpl.entry) {
      if (derivedImpl.requires !== undefined) {
        for (const depKey of Object.keys(derivedImpl.requires)) enqueueKey(depKey)
      }
      const body = bodyNodeOf(targetOp)
      if (body !== undefined) {
        const innerOps = new Set<Node.ForeignOp>()
        collectNodeOps(body, innerOps)
        for (const inner of innerOps) enqueueKey(Node.foreignName(inner))
      }
    }
  }

  enqueueFrom(op, boundImpl, entries.get(name))
  // An `invertible` claim was checked through its inverse's implementation too.
  const inverse = op.descriptor.claims.invertible?.inverse
  if (inverse !== undefined && inverse !== 'self') enqueueKey(Node.foreignName(inverse))
  while (queue.length > 0) {
    const depKey = queue.shift()!
    const depRecord = entries.get(depKey)
    if (depRecord !== undefined) {
      const depEntry = foreignEntry(table, depKey)
      enqueueFrom(depRecord.op, depEntry, depRecord)
    }
  }
  return dependencies
}

/** The custom operations `node` calls, and their inverses, into `out`: each instantiation of a generic one apart. */
export const collectNodeOps = (node: Node.Node, out: Set<Node.ForeignOp>): void => {
  const visitOp = (op: Node.ForeignOp): void => {
    if (out.has(op)) return
    out.add(op)
    if (op.claims.invertible !== undefined && op.claims.invertible.inverse !== 'self') {
      visitOp(op.claims.invertible.inverse)
    }
    if (op.claims.retraction !== undefined) visitOp(op.claims.retraction.of)
  }
  foreignCallsIn(node).forEach(visitOp)
}
