import { Option, Result, SchemaAST } from 'effect'
import { isStop, reading, type Copying } from './copyWalk.js'
import { same } from './platform.js'
import { aliases } from './stateCopy.js'
import * as Node from './node.js'

import { apart } from './rebuiltAround.js'
import { copyUnder } from './stateCopyForms.js'
import { receiverPlanOf } from './writeHoldsOf.js'

/** A receiver shares descriptors with the reader, never a mutable copy. */
const snapshot = (ast: SchemaAST.AST, value: unknown, prior?: Copying): unknown => {
  const reads = prior?.reads ?? reading().reads
  const state: Copying = {
    ...apart(),
    reads: { ...reads, snapshots: undefined, options: undefined },
  }
  const copied = copyUnder(ast, value, undefined, state, aliases(state))
  return isStop(copied)
    ? new Node.Refusal({
        reason: 'unsupported',
        at: 'receiver',
        detail: copied.kind ?? 'a field that is not own data',
      })
    : copied
}

/** Prepare a terminal value for the recipient's check. The caller owns top-level null policy. */
export const compileReceiver = (declaration: SchemaAST.AST) => {
  let ast: SchemaAST.AST
  let plan: ReturnType<typeof receiverPlanOf>
  try {
    ast = SchemaAST.toType(declaration)
    plan = receiverPlanOf(ast)
  } catch (error) {
    if (Node.isRefusal(error)) return Result.fail(error)
    throw error
  }
  return Result.succeed((value: unknown, prior?: Copying): unknown => {
    if (Node.isRefusal(value)) return value
    const input = snapshot(ast, value, prior)
    if (Node.isRefusal(input) || Option.isNone(plan)) return input
    const stored = plan.value(input)
    return same(input, stored) || Node.isRefusal(stored) ? stored : snapshot(ast, stored)
  })
}

/** A reader that needs only the answer can return the same refusal at every invocation. */
export const receiverOf = (declaration: SchemaAST.AST) =>
  Result.match(compileReceiver(declaration), {
    onFailure: refusal => (value: unknown) => (Node.isRefusal(value) ? value : refusal),
    onSuccess: receive => receive,
  })
