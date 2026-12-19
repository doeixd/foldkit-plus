/** The operations a checked operation calls through, found in its tables and its derived body. */
import { Option } from 'effect'
import type { ForeignImplementation } from './build.js'
import * as Node from './node.js'
import {
  implementationsMeta,
  type Top as OperationTop,
  type Implementable,
  type Implementation,
  type OperationImplementations,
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
  table: OperationImplementations,
): Map<string, ForeignImplementation | undefined> => {
  const { entries } = implementationsMeta(table)
  const dependencies = new Map<string, ForeignImplementation | undefined>()
  const visited = new Set<string>([name])
  const queue: Array<string> = []

  const enqueueKey = (depKey: string): void => {
    if (visited.has(depKey)) return
    visited.add(depKey)
    const impl = Object.hasOwn(table, depKey) ? table[depKey] : undefined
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
      const depEntry = Object.hasOwn(table, depKey) ? table[depKey] : undefined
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
  Node.$match(node, {
    Lit: () => {},
    Path: () => {},
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) visitOp(op)
      for (const arg of args) collectNodeOps(arg, out)
    },
    If: ({ cond, then, otherwise }) => {
      collectNodeOps(cond, out)
      collectNodeOps(then, out)
      collectNodeOps(otherwise, out)
    },
    Match: ({ on, cases, otherwise }) => {
      collectNodeOps(on, out)
      for (const [, arm] of cases) collectNodeOps(arm, out)
      if (Option.isSome(otherwise)) collectNodeOps(otherwise.value, out)
    },
    Opaque: () => {},
    Rows: rows => {
      if (rows.op !== undefined) visitOp(rows.op)
      collectNodeOps(Node.rowsSource(rows.over), out)
      for (const body of Node.rowsBody(rows)) collectNodeOps(body, out)
    },
  })
}
