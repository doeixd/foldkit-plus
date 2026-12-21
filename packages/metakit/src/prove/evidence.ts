/**
 * Proofs kept in an `EvidenceStore`: a proof is keyed by the contract
 * hash of what it proves, the prover's, the solver's and the evaluator's
 * identity, the Schema it assumes and what else its prover says it depends
 * on, and only a proof is kept, so an `Unknown` or a timeout is asked again
 * on the next run.
 */
import { Effect, Option, Schema } from 'effect'
import type { EvidenceKey } from '../artifactEvidence.js'
import { EvidenceStore, keep, recall } from '../evidenceStore.js'
import type { Digest } from '../hash.js'
import { PACKAGE_VERSION } from '../packageVersion.js'
import * as Front from '../passes/front.js'
import * as Pipeline from '../passes/pipeline.js'
import { proofKey } from '../proofKey.js'
import { schemaFingerprint } from '../schemaInterface.js'
import * as Verdict from '../verdict.js'
import { Solver, type Proof } from './solve.js'

/**
 * The prover's reader version, in every kept proof's key. Bump the `prove@`
 * part where a change to the prover could change what one of its proofs
 * answers or means, so a proof kept before it is not served after it;
 * `test/version-keys.test.ts` fails on a change to the prover's code
 * until the change is recorded in `test/version-keys.table.ts`.
 *
 * 3: about twenty fixes to the solver's encodings and to the checker since 2
 * withdrew `True`s that proofs kept under 2 may hold. 5: a goal's read of the
 * state after a step keeps how each place is read, and the checker's replay
 * admits only values of the domain (`covers`) and counts every refusal of
 * one against a goal.
 */
export const PROVER = {
  id: '@doeixd/metakit/prove',
  version: `${PACKAGE_VERSION}+prove@8`,
} as const

const StoredAssumption = Schema.Struct({
  kind: Schema.Literals(['whole-slot', 'declared', 'trusted']),
  detail: Schema.String,
})

/** A kept proof: the tier, solver and assumptions that proved it, `null` where its `True` named none. */
const StoredProof = Schema.Struct({
  proved: Schema.NullOr(
    Schema.Struct({
      tier: Schema.Literals(['concrete', 'interval', 'zone', 'z3', 'solver']),
      solver: Schema.optional(Schema.Struct({ backend: Schema.String, encoding: Schema.String })),
      assumptions: Schema.optional(Schema.Array(StoredAssumption)),
      vacuous: Schema.optional(Schema.Literal(true)),
    }),
  ),
})

/** What a proof is of: its definition's contract hash, the Schema a proof of it also assumes, the front it runs through, and what else it depends on. */
export interface ProofSubject {
  readonly contract: Effect.Effect<Digest, unknown>
  readonly schema: Option.Option<Schema.Top>
  readonly front?: Front.Front
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly factAssumptions?: Effect.Effect<
    Readonly<Record<string, string | number | boolean>>,
    unknown
  >
}

/** The key of a proof of `subject`; none where it has no hash or the solver names no version. */
const solverKey = (subject: ProofSubject): Effect.Effect<Option.Option<EvidenceKey>> =>
  Effect.gen(function* () {
    const backend = yield* Solver
    if (backend.version === undefined) return Option.none()
    const version = yield* backend.version
    const contract = yield* subject.contract
    const schema = yield* Option.match(subject.schema, {
      onNone: () => Effect.succeed(undefined),
      onSome: schemaFingerprint,
    })
    const extra = subject.factAssumptions === undefined ? undefined : yield* subject.factAssumptions
    const front = Pipeline.identity(subject.front ?? Front.standard)
    const base = {
      fingerprint: contract,
      reader: PROVER,
      profile: `${backend.name}/${backend.encoding}@${version}`,
      ...(schema === undefined ? {} : { schemaFingerprint: schema }),
      assumptions: { ...subject.assumptions, front },
    }
    return yield* proofKey(
      extra === undefined ? base : { ...base, assumptions: { ...base.assumptions, ...extra } },
    )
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
    const key = yield* solverKey(subject)
    if (Option.isNone(key)) return { value: yield* prove, reused: false }
    const kept = yield* recall(store.value, key.value, StoredProof)
    if (Option.isSome(kept)) {
      const evidence = Option.map(
        Option.fromNullOr(kept.value.proved),
        ({ tier, solver, assumptions, vacuous }) => ({
          ...Verdict.Proved(tier, solver, assumptions),
          ...(vacuous === undefined ? {} : { vacuous }),
        }),
      )
      return { value: fromProof(Verdict.True(evidence)), reused: true }
    }
    const value = yield* prove
    const verdict = verdictOf(value)
    if (Verdict.isTrue(verdict)) {
      yield* keep(store.value, key.value, StoredProof, {
        proved: Option.match(verdict.evidence, {
          onNone: () => null,
          onSome: ({ tier, solver, assumptions, vacuous }) => ({
            tier,
            ...(solver === undefined ? {} : { solver }),
            ...(assumptions === undefined || assumptions.length === 0 ? {} : { assumptions }),
            ...(vacuous === undefined ? {} : { vacuous }),
          }),
        }),
      })
    }
    return { value, reused: false }
  })
