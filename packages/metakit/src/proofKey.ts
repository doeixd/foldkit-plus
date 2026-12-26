import { Effect, Option } from 'effect'
import { evidenceKey, type EvidenceKey, type EvidenceKeyInput } from './artifactEvidence.js'
import { EVALUATION_VERSION } from './ops/eval.js'

/** A proof is about the outcomes of one evaluator, even when no solver ran. */
export const proofKey = (subject: EvidenceKeyInput): Effect.Effect<Option.Option<EvidenceKey>> =>
  evidenceKey({
    ...subject,
    assumptions: { ...subject.assumptions, evaluation: EVALUATION_VERSION },
  }).pipe(Effect.catch(() => Effect.succeed(Option.none<EvidenceKey>())))
