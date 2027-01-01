import { nodeOf } from '../term.js'
import type { Schema } from 'effect'
import type * as Expr from '../expr.js'
import * as Node from '../node.js'
import { isExpr } from '../term.js'
import type { AskedOptions } from '../optionReads.js'
import type * as Verdict from '../verdict.js'
import { fieldsOf } from './fields.js'
import { normalize } from './normalize.js'
import { invariantCounterexample, replayFalse, type Witness } from './replay.js'
import { AbstractState } from './state.js'
import { rulesUnder, unlessDropped } from './stepCheck.js'
import { provedVacuously } from './support.js'

export const goalNode = (value: unknown) => {
  if (!isExpr(value)) throw Node.unmadePart('goal', 'an expression')
  return nodeOf(value)
}

/**
 * Does `goal` hold of every value `schema` admits where each of `assume`
 * holds? `True` marked vacuous where the rules and `assume` contradict, so no
 * value is asked about (`ProofEvidence.vacuous`).
 */
export const invariantUnder = <S extends Schema.Top>(
  schema: S,
  goal: Expr.Expr<S['Type'], boolean | null>,
  assume: ReadonlyArray<Node.Node>,
  asked?: AskedOptions,
): Verdict.Verdict<Witness> => {
  const original = goalNode(goal)
  const fields = fieldsOf([[[], schema]])
  const hypotheses = [...rulesUnder(schema, []), ...assume].map(normalize)
  const target = normalize(original)
  const state = new AbstractState([...hypotheses, target], fields, undefined, asked)
  for (const hypothesis of hypotheses) state.assume(hypothesis)
  if (!state.propagate()) return provedVacuously('zone')
  return replayFalse(unlessDropped(state, state.entails(target)), () =>
    invariantCounterexample(state, schema, assume, original),
  )
}
