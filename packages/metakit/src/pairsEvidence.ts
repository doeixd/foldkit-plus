import { readerOptions } from './optionReads.js'
import { Effect, Option } from 'effect'
import type { EvidenceKey } from './artifactEvidence.js'
import type { ReaderOptions } from './expr.js'
import type { Digest } from './hash.js'
import type { Machine } from './machine.js'
import { PACKAGE_VERSION } from './packageVersion.js'
import type { Pair } from './pairs.js'
import { settleWalk, type SettleWalks } from './pairsWalk.js'
import { proofKey } from './proofKey.js'
import { schemaFingerprint } from './schemaInterface.js'
import type { PairName } from './temporalObligations.js'
import { transitionHashes, type TransitionDefinition } from './transitionHash.js'
import { owedBeyond } from './transitionOwed.js'
import type { Transition } from './transitionShape.js'
import { ownTransition } from './transitionMade.js'

const reader = { id: '@doeixd/metakit/pairs', version: `${PACKAGE_VERSION}+pairs@7` }

type AnyTransition = Transition<unknown, unknown, unknown, unknown> & TransitionDefinition

const hasRecordedAdmission = (arm: AnyTransition): boolean =>
  Option.isSome(owedBeyond(ownTransition(arm), ['state', 'input', 'supplied']))

/** The reader options `Pairs.pairs` was given, and the walks `Pairs.settle` ran. */
export interface PairKeyOptions extends ReaderOptions {
  /** The options `Pairs.settle` was given; left out, the key is of `Pairs.declare`'s answer, which walks nothing. */
  readonly settled?: SettleWalks
}

/**
 * The evidence key of what `Pairs.declare` or `Pairs.settle` answered for each
 * of `pairs` (`Pairs.pairs(machine, options)`), by pair name: over both
 * transitions' contracts, the state Schema, the question asked (with a walk's
 * seed and runs) and the evaluator's version. None for a definition that does
 * not hash, for any transition carrying recorded admission obligations outside
 * its live Schemas, and for every pair while `foreign` or a `rewritePolicy` is
 * given, since table names identify neither the closures nor what they call.
 */
export const pairKeys = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  pairs: ReadonlyArray<Pair<keyof Transitions & string>>,
  options: PairKeyOptions = {},
): Readonly<Partial<Record<PairName<keyof Transitions & string>, Option.Option<EvidenceKey>>>> => {
  type Tag = keyof Transitions & string
  const { foreign, rewritePolicy } = readerOptions(options)
  const rawSettled = options.settled
  const identified = foreign === undefined && rewritePolicy === undefined
  const walk = rawSettled === undefined ? undefined : settleWalk(rawSettled)
  const pairSnapshots = Array.from(pairs, pair => {
    const over = pair.over
    return {
      name: pair.name,
      over: [over[0], over[1]] as readonly [Tag, Tag],
      verdict: pair.verdict,
      why: pair.why,
    }
  })
  const schema =
    identified && pairSnapshots.length > 0
      ? Effect.runSync(Effect.option(schemaFingerprint(machine.stateSchema)))
      : Option.none()
  const contracts = new Map<Tag, Option.Option<Digest>>()
  const contract = (tag: Tag): Option.Option<Digest> => {
    const known = contracts.get(tag)
    if (known) return known
    if (!Object.hasOwn(machine.transitions, tag)) {
      const none = Option.none<Digest>()
      contracts.set(tag, none)
      return none
    }
    const arm = machine.transitions[tag] as AnyTransition
    if (hasRecordedAdmission(arm)) {
      const none = Option.none<Digest>()
      contracts.set(tag, none)
      return none
    }
    const hash = Effect.runSync(Effect.option(Effect.map(transitionHashes(arm), h => h.contract)))
    contracts.set(tag, hash)
    return hash
  }
  const keys: Partial<Record<PairName<Tag>, Option.Option<EvidenceKey>>> = {}
  for (const pair of pairSnapshots) {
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
