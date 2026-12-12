import { Option, Result } from 'effect'
import { expect } from 'vitest'
import type { Node } from '@doeixd/metakit'
import { bottomUp } from '../../src/passes/bottomUp.js'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { explain } from '../../src/passes/error.js'

export const expectRefusedNode = (result: Result.Result<unknown, unknown>, root: Node.Node) => {
  if (Result.isSuccess(result) || !(result.failure instanceof LowerUnsupportedError))
    throw new Error('expected a lowering refusal')
  const nodes = new Set<Node.Node>()
  bottomUp(node => {
    nodes.add(node)
    return node
  })(root)
  for (const part of result.failure.parts) {
    expect(nodes.has(Option.getOrThrow(part.node)), part.detail).toBe(true)
  }
  return explain(result.failure)
}

/** What a refusal says without its target and pass, as a reader names its parts; '' where `result` succeeded. */
export const reasonOf = (result: Result.Result<unknown, unknown>): string => {
  if (Result.isSuccess(result)) return ''
  const failure = result.failure
  if (failure instanceof LowerUnsupportedError) return explain(failure)
  return failure instanceof Error ? failure.message : String(failure)
}
