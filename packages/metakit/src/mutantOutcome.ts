/** Concrete reports and replayed prover witnesses must distinguish the same steps. */
import { Result, type SchemaAST } from 'effect'
import { equalWhyWire, whyToWire } from './historyWire.js'
import { isRefusal } from './node.js'
import { sameAnswer } from './ops/sameAnswer.js'
import { sameRead } from './readBySchema.js'
import { sameStored } from './storedSame.js'
import type * as Transition from './transition.js'

/** A mutant can leave a different stored form of one answer. If the comparison refuses, require the same storage. */
export const sameToReaders = (ast: SchemaAST.AST, left: unknown, right: unknown): boolean => {
  const answer = sameRead(ast, left, right)
  return isRefusal(answer) ? sameStored(left, right) : answer
}

type Outcome = Result.Result<
  { readonly state: unknown; readonly emitted: ReadonlyArray<unknown> },
  { readonly why: Transition.Why }
>

export const sameStepOutcome = (
  stateAst: SchemaAST.AST,
  left: Outcome,
  right: Outcome,
  fidelity: 'full' | 'state-only',
): boolean => {
  if (Result.isSuccess(left)) {
    return (
      Result.isSuccess(right) &&
      sameToReaders(stateAst, left.success.state, right.success.state) &&
      (fidelity === 'state-only' || sameAnswer(left.success.emitted, right.success.emitted))
    )
  }
  if (Result.isSuccess(right)) return false
  if (fidelity === 'state-only') return true
  const w1 = whyToWire(left.failure.why, stateAst)
  const w2 = whyToWire(right.failure.why, stateAst)
  return Result.isSuccess(w1) && Result.isSuccess(w2) && equalWhyWire(w1.success, w2.success)
}
