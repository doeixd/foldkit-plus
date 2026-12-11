/**
 * Proofs kept in an `EvidenceStore`: a proof is keyed by the contract
 * hash of what it proves, the prover's, the solver's and the evaluator's
 * identity, the Schema it assumes and what else its prover says it depends
 * on, and only a proof is kept, so an `Unknown` or a timeout is asked again
 * on the next run.
 */
import { Effect, Option, Schema } from 'effect'
import { evidenceKey, type EvidenceKey } from '../artifactEvidence.js'
import { EvidenceStore, keep, PACKAGE_VERSION, recall } from '../evidenceStore.js'
import type { Digest } from '../hash.js'
import { EVALUATION_VERSION } from '../ops/eval.js'
import { schemaFingerprint } from '../schemaInterface.js'
import * as Verdict from '../verdict.js'
import { Solver, type Proof } from './solve.js'

/** Bump the `prove@` part where a change to the prover could change what one of its proofs means. */
const PROVER = { id: '@doeixd/metakit/prove', version: `${PACKAGE_VERSION}+prove@1` } as const

/** A kept proof: the tier and solver that proved it, `null` where its `True` named none. */
const StoredProof = Schema.Struct({
  proved: Schema.NullOr(
    Schema.Struct({
      tier: Schema.Literals(['concrete', 'interval', 'zone', 'z3', 'solver']),
      solver: Schema.optional(Schema.Struct({ backend: Schema.String, encoding: Schema.String })),
    }),
  ),
})

/** What a proof is of: its definition's contract hash, the Schema a proof of it also assumes, and what else it depends on. */
export interface ProofSubject {
  readonly contract: Effect.Effect<Digest, unknown>
  readonly schema: Option.Option<Schema.Top>
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
}

/** The key of a proof of `subject`; none where it has no hash or the solver names no version. */
const proofKey = (subject: ProofSubject): Effect.Effect<Option.Option<EvidenceKey>> =>
  Effect.gen(function* () {
    const backend = yield* Solver
    if (backend.version === undefined) return Option.none()
    const version = yield* backend.version
    const contract = yield* subject.contract
    const schema = yield* Option.match(subject.schema, {
      onNone: () => Effect.succeed(undefined),
      onSome: schemaFingerprint,
    })
    return yield* evidenceKey({
      fingerprint: contract,
      reader: PROVER,
      profile: `${backend.name}/${backend.encoding}@${version}`,
      ...(schema === undefined ? {} : { schemaFingerprint: schema }),
      // Every kept proof is of outcomes evaluation gives, so none is served for another evaluator.
      assumptions: { ...subject.assumptions, evaluation: EVALUATION_VERSION },
    })
    // A definition with no hash, or a solver whose version cannot be read, keeps no proof.
  }).pipe(Effect.catch(() => Effect.succeed(Option.none<EvidenceKey>())))

/**
 * Run `prove` through the `EvidenceStore` in context, where there is one: a
 * kept proof under the key is returned as `reused` without running `prove`,
 * and a `True` that `prove` returns is kept. With no store, or no key, `prove`
 * runs and nothing is kept.
 */
export const throughStore = <A, E>(
  subject: ProofSubject,
  prove: Effect.Effect<A, E>,
  verdictOf: (proved: A) => Proof,
  fromProof: (proof: Proof) => A,
): Effect.Effect<{ readonly value: A; readonly reused: boolean }, E> =>
  Effect.gen(function* () {
    const store = yield* Effect.serviceOption(EvidenceStore)
    if (Option.isNone(store)) return { value: yield* prove, reused: false }
    const key = yield* proofKey(subject)
    if (Option.isNone(key)) return { value: yield* prove, reused: false }
    const kept = yield* recall(store.value, key.value, StoredProof)
    if (Option.isSome(kept)) {
      const evidence = Option.map(Option.fromNullOr(kept.value.proved), ({ tier, solver }) =>
        Verdict.Proved(tier, solver),
      )
      return { value: fromProof(Verdict.True(evidence)), reused: true }
    }
    const value = yield* prove
    const verdict = verdictOf(value)
    if (Verdict.isTrue(verdict)) {
      yield* keep(store.value, key.value, StoredProof, {
        proved: Option.match(verdict.evidence, {
          onNone: () => null,
          onSome: ({ tier, solver }) => ({ tier, ...(solver === undefined ? {} : { solver }) }),
        }),
      })
    }
    return { value, reused: false }
  })
