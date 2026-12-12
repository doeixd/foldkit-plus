import { Effect, Option } from 'effect'
import type { EvidenceKey } from './artifactEvidence.js'
import { PACKAGE_VERSION } from './evidenceStore.js'
import type { ReaderOptions } from './expr.js'
import type { Digest } from './hash.js'
import type { Machine } from './machine.js'
import type { Pair } from './pairs.js'
import { proofKey } from './proofKey.js'
import { schemaFingerprint } from './schemaInterface.js'
import type { Evidence, WalkOptions } from './temporal.js'
import { transitionHashes, type TransitionDefinition } from './transitionHash.js'

const reader = { id: '@doeixd/metakit/pairs', version: `${PACKAGE_VERSION}+pairs@1` }

export interface PairEvidence<Tag extends string> extends Evidence {
  /** By pair name. None for unhashable definitions and unversioned implementations or policies. */
  readonly evidenceKeys: Readonly<Partial<Record<Pair<Tag>['name'], Option.Option<EvidenceKey>>>>
}

export const evidenceKeys = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  all: ReadonlyArray<Pair<keyof Transitions & string>>,
  options: ReaderOptions,
  walk?: (pair: Pair<keyof Transitions & string>) => Required<WalkOptions>,
): PairEvidence<keyof Transitions & string>['evidenceKeys'] => {
  type Tag = keyof Transitions & string
  // Table names identify neither the closures nor their transitive dependencies.
  const identified = options.foreign === undefined && options.rewritePolicy === undefined
  const schema =
    identified && all.length > 0
      ? Effect.runSync(Effect.option(schemaFingerprint(machine.stateSchema)))
      : Option.none()
  const contracts = new Map<Tag, Option.Option<Digest>>()
  const contract = (tag: Tag) => {
    const known = contracts.get(tag)
    if (known) return known
    const arm = machine.transitions[tag] as TransitionDefinition
    const hash = Effect.runSync(Effect.option(Effect.map(transitionHashes(arm), h => h.contract)))
    contracts.set(tag, hash)
    return hash
  }
  const keys: Partial<Record<Pair<Tag>['name'], Option.Option<EvidenceKey>>> = {}
  for (const pair of all) {
    const [first, second] = pair.over
    keys[pair.name] = Option.gen(function* () {
      const state = yield* schema
      const fingerprint = yield* contract(first)
      const other = yield* contract(second)
      const question = walk ? { operation: 'walkPair', ...walk(pair) } : { operation: 'commutes' }
      return yield* Effect.runSync(
        proofKey({
          fingerprint,
          reader,
          schemaFingerprint: state,
          assumptions: { first, second, other, ...question },
        }),
      )
    })
  }
  return keys
}
