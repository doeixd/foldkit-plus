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
import type { ProveOptions } from '../prove.js'
import { schemaFingerprint } from '../schemaInterface.js'
import * as Verdict from '../verdict.js'
import { snapshotFact, type ProveFact } from './facts.js'
import { Solver, type Proof } from './solve.js'

/**
 * Immutable snapshot of `ProveOptions` captured once at call time so evidence
 * key construction and deferred solver execution always observe the exact same
 * `front`, `timeoutMs`, and `facts`.
 */
export interface ProofRequest extends ProveOptions {
  readonly timeoutMs?: number
  readonly front?: Front.Front
  readonly facts?: ReadonlyArray<ProveFact<any>>
}

const readPropOnce = <T, K extends keyof T>(obj: T, key: K): T[K] => {
  const desc = Object.getOwnPropertyDescriptor(obj, key)
  if (desc !== undefined && 'value' in desc) return desc.value as T[K]
  return obj[key]
}

/** Snapshot `options` once (read-once, freezing `facts` and each fact) into an immutable `ProofRequest`. */
export const snapshotProofRequest = (options?: ProveOptions): ProofRequest => {
  if (options === undefined) return Object.freeze({})
  const timeoutMs = readPropOnce(options, 'timeoutMs')
  const front = readPropOnce(options, 'front')
  const rawFacts = readPropOnce(options, 'facts')
  let facts: ReadonlyArray<ProveFact<any>> | undefined
  if (rawFacts !== undefined) {
    const copied: Array<ProveFact<any>> = []
    const len = rawFacts.length
    for (let i = 0; i < len; i++) {
      copied.push(snapshotFact(rawFacts[i]!))
    }
    facts = Object.freeze(copied)
  }
  return Object.freeze({
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(front === undefined ? {} : { front }),
    ...(facts === undefined ? {} : { facts }),
  })
}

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
 * one against a goal. 9: proof options and facts are snapshotted once into an
 * immutable `ProofRequest` shared by cache keys and deferred execution, and
 * transition replay classifies `Invalid` provenance through the shared observer.
 * 11: a hand-built literal that is an `Option` itself is answered as the step
 * answers it, where the checker said Unknown; no True or False changed. 12: an
 * interrupt that found no check running no longer spoils the next solver, whose
 * `False` came out as Unknown.
 * 15: a place whose Schema takes a `null` itself may hold no value; every `True`
 * that rested on such a place holding one is withdrawn.
 * 19: coverage checks normalized record keys and rejects collisions before replay.
 * 24: a read with no Schema of a place that may hold a value outside the logical domain
 * is refused, not read; a read under a union, a record or a list is known again.
 * 25: every declared read of a place that gives one value is one term.
 * 26: a tagged union copied whole owes no value for a field the member held leaves out.
 * 27: a covered value is admitted as a whole read of it gives it too, not only as its fields are read.
 * 28: a named field beside an index signature is described by its own declaration.
 * 29: a read with no Schema that changes the value of its place is not proved as that value.
 * 35: a read by a Schema gives the fields it declares and no other, and a term put in place of one
 * is read so; two reads by one Schema are one term whatever form each says.
 * 38: named paths alone cannot prove copies into records with symbol or index constraints.
 * 37: a declared record is checked after placement at the emitting step's destination.
 * 36: a field outside every declared index signature refutes an emitted record on replay.
 */
export const PROVER = {
  id: '@doeixd/metakit/prove',
  version: `${PACKAGE_VERSION}+prove@39`,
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
