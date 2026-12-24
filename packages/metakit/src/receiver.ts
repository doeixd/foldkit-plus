import { Option, SchemaAST } from 'effect'
import type { Nodes } from './stateCopyNodes.js'
import { isStop, isObject, reading, type Copying, type CopyMemo } from './copyWalk.js'
import { facts, same, add, scratch, every, type Scratch } from './platform.js'
import * as Node from './node.js'

import { apart } from './rebuiltAround.js'
import { copyUnder } from './stateCopyForms.js'
import { receiverPlanOf } from './writeHoldsOf.js'

/**
 * The first guide snapshots the source. An unfamiliar guide must admit that
 * snapshot independently, including its children. Associate both identities
 * with one entry so descending through a snapshot never splits an alias.
 */
const aliases = (): CopyMemo<Nodes> => {
  const seen = facts<
    object,
    { readonly snapshot: object; readonly first: Nodes; more?: Scratch<Nodes> }
  >()
  return (nodes, value, visit) => {
    const found = seen.get(value)
    if (found !== undefined) {
      const { first, more, snapshot } = found
      const admits = (known: Nodes) =>
        known === nodes ||
        (known.length === nodes.length && every(nodes, (node, i) => node === known[i]))
      if (admits(first)) return snapshot
      if (more !== undefined)
        for (let at = 0; at < more.length; at++) if (admits(more[at]!)) return snapshot
      const checked = visit(snapshot)
      if (isStop(checked)) return checked
      add((found.more ??= scratch()), nodes)
      return snapshot
    }
    const snapshot = visit(value)
    if (!isObject(snapshot) || isStop(snapshot)) return snapshot
    const entry = { snapshot, first: nodes }
    seen.set(value, entry)
    seen.set(snapshot, entry)
    return snapshot
  }
}

/** A receiver shares descriptors with the reader, never a mutable copy. */
const snapshot = (ast: SchemaAST.AST, value: unknown, prior?: Copying): unknown => {
  const reads = prior?.reads ?? reading().reads
  const state: Copying = {
    ...apart(),
    reads: { ...reads, snapshots: undefined, options: undefined },
  }
  const copied = copyUnder(ast, value, undefined, state, aliases())
  return isStop(copied)
    ? new Node.Refusal({
        reason: 'unsupported',
        at: 'receiver',
        detail: copied.kind ?? 'a field that is not own data',
      })
    : copied
}

/** Prepare a terminal value for the recipient's check. The caller owns top-level null policy. */
export const receiverOf = (declaration: SchemaAST.AST) => {
  const ast = SchemaAST.toType(declaration)
  let plan: ReturnType<typeof receiverPlanOf>
  try {
    plan = receiverPlanOf(ast)
  } catch (error) {
    // A declaration outside the operation domain is diagnosed by validate.
    if (Node.isRefusal(error)) return () => error
    throw error
  }
  return (value: unknown, prior?: Copying): unknown => {
    if (Node.isRefusal(value)) return value
    const input = snapshot(ast, value, prior)
    if (Node.isRefusal(input) || Option.isNone(plan)) return input
    const stored = plan.value(input)
    return same(input, stored) || Node.isRefusal(stored) ? stored : snapshot(ast, stored)
  }
}
