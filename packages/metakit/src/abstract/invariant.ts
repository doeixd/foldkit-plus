import type { Schema } from 'effect'
import type * as Expr from '../expr.js'
import type * as Node from '../node.js'
import type { AskedOptions } from '../optionReads.js'
import type * as Verdict from '../verdict.js'
import { fieldsOf } from './fields.js'
import { normalize } from './normalize.js'
import { invariantCounterexample, replayFalse, type Witness } from './replay.js'
import { AbstractState } from './state.js'
import { rulesUnder, unlessDropped } from './stepCheck.js'
import { provedVacuously } from './support.js'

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
  const fields = fieldsOf([[[], schema]])
  const hypotheses = [...rulesUnder(schema, []), ...assume].map(normalize)
  const target = normalize(goal.node)
  const state = new AbstractState([...hypotheses, target], fields, undefined, asked)
  for (const hypothesis of hypotheses) state.assume(hypothesis)
  if (!state.propagate()) return provedVacuously('zone')
  return replayFalse(unlessDropped(state, state.entails(target)), () =>
    invariantCounterexample(state, schema, assume, goal.node),
  )
}
