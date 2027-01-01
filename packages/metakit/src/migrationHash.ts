/**
 * Content hashes for `@doeixd/metakit/migration`: executable and contract hashes
 * for `Migration`, contract hash for `ReversibleMigration`, and executable and
 * contract hashes for `MachineMigration`.
 *
 * Adding or changing `ensures` or `commutes` changes only the contract hash,
 * never the executable hash.
 */
import { nodeOf } from './term.js'
import { Effect, Match, Option } from 'effect'
import { rootHashes } from './artifactCalls.js'
import { exprHash } from './artifactCanonical.js'
import type { EncodeError } from './artifactSchema.js'
import { machineExecutable } from './definitionHash.js'
import { domains, type Digest, type Hashable, type Unhashable } from './hash.js'
import type {
  AnyMachine,
  CompiledArmMigration,
  MachineMigration,
  Migration,
  ReversibleMigration,
} from './migrationTypes.js'
import { interfaceOfAst } from './schemaInterface.js'
import {
  hashed,
  type DefinitionHashes,
  type Hashed,
  type TransitionPart,
} from './transitionHash.js'

type Failure = Unhashable | EncodeError

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** A migration's expressions in order: `when`, `transform`, and optional `ensures`. */
export const migrationParts = (
  m: Migration<unknown, unknown, unknown>,
): ReadonlyArray<TransitionPart> => [
  { label: 'when', node: nodeOf(m.when) },
  { label: 'transform', node: nodeOf(m.transform) },
  ...Option.toArray(m.ensures).map(ensured => ({ label: 'ensures', node: nodeOf(ensured) })),
]

/** The executable payload and hash of a `Migration` (`metakit/migration@1`). */
export const migrationExecutable = <From, To, Supplied>(
  m: Migration<From, To, Supplied>,
): Effect.Effect<Hashed<'migration'>, Failure> =>
  Effect.gen(function* () {
    const from = yield* interfaceOfAst(m.fromSchema.ast, 'from')
    const to = yield* interfaceOfAst(m.toSchema.ast, 'to')
    const supplied = yield* Option.match(m.suppliedSchema, {
      onNone: () => Effect.succeed<Hashable>(null),
      onSome: schema => interfaceOfAst(schema.ast, 'supplied'),
    })
    const [when, transform] = yield* rootHashes([nodeOf(m.when), nodeOf(m.transform)])
    return yield* hashed(domains.migration, {
      from,
      to,
      supplied,
      when: when!,
      transform: transform!,
    })
  })

/** The contract payload and hash of a `Migration` whose executable hash is `executable` (`metakit/migration-contract@1`). */
export const migrationContract = <From, To, Supplied>(
  m: Migration<From, To, Supplied>,
  executable: Digest<'migration'>,
): Effect.Effect<Hashed<'migration-contract'>, Failure> =>
  Effect.gen(function* () {
    const ensures = yield* Option.match(m.ensures, {
      onNone: () => Effect.succeed<Hashable>(null),
      onSome: expr => exprHash(nodeOf(expr)),
    })
    return yield* hashed(domains.migrationContract, { executable, ensures })
  })

/**
 * A migration's executable and contract hashes.
 *
 * The executable hash (`metakit/migration@1`) covers `from`, `to`, `supplied`
 * Schema interfaces, `when`, and `transform`. The contract hash
 * (`metakit/migration-contract@1`) adds `ensures`, so adding or changing
 * `ensures` changes only `contract`, never `executable`.
 */
export const migrationHashes = <From, To, Supplied>(
  m: Migration<From, To, Supplied>,
): Effect.Effect<DefinitionHashes<'migration'>, Failure> =>
  Effect.gen(function* () {
    const executable = yield* migrationExecutable(m)
    const contract = yield* migrationContract(m, executable.hash)
    return { executable: executable.hash, contract: contract.hash }
  })

/**
 * The contract payload and hash of a `ReversibleMigration`
 * (`metakit/reversible-migration-contract@1`): `up` and `down` contract hashes
 * plus optional `equivalence` expression hash.
 */
export const reversibleMigrationContract = <From, To, SupUp, SupDown>(
  rev: ReversibleMigration<From, To, SupUp, SupDown>,
): Effect.Effect<Hashed<'reversible-migration-contract'>, Failure> =>
  Effect.gen(function* () {
    const up = yield* migrationHashes(rev.up)
    const down = yield* migrationHashes(rev.down)
    const equivalence = yield* Option.match(rev.equivalence, {
      onNone: () => Effect.succeed<Hashable>(null),
      onSome: expr => exprHash(nodeOf(expr)),
    })
    return yield* hashed(domains.reversibleMigrationContract, {
      up: up.contract,
      down: down.contract,
      equivalence,
    })
  })

const hashDisposition = (disp: CompiledArmMigration): Effect.Effect<Hashable, Failure> =>
  Match.valueTags(disp, {
    Keep: ({ fromTag, toTag, origin }) =>
      Effect.succeed<Hashable>({ _tag: 'Keep', fromTag, toTag, origin }),
    Upcast: ({ fromTag, toTag, origin, when, input, supplied }) =>
      Effect.gen(function* () {
        const [whenHash, inputHash] = yield* rootHashes([nodeOf(when), nodeOf(input)])
        const suppliedHash = yield* Option.match(supplied, {
          onNone: () => Effect.succeed<Hashable>(null),
          onSome: expr => exprHash(nodeOf(expr)),
        })
        return {
          _tag: 'Upcast',
          fromTag,
          toTag,
          origin,
          when: whenHash!,
          input: inputHash!,
          supplied: suppliedHash,
        }
      }),
    Retire: ({ fromTag, origin, reason }) =>
      Effect.succeed<Hashable>({ _tag: 'Retire', fromTag, origin, reason }),
  })

/** The executable payload and hash of a `MachineMigration` (`metakit/machine-migration@1`). */
const machineMigrationExecutable = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
): Effect.Effect<Hashed<'machine-migration'>, Failure> =>
  Effect.gen(function* () {
    const from = yield* machineExecutable(mm.from)
    const to = yield* machineExecutable(mm.to)
    const state = yield* migrationExecutable(mm.state)
    const sorted = [...mm.dispositions.entries()].sort(([a], [b]) => byCodeUnits(a, b))
    const commands = yield* Effect.forEach(sorted, ([, disp]) => hashDisposition(disp))
    return yield* hashed(domains.machineMigration, {
      from: from.hash,
      to: to.hash,
      state: state.hash,
      commands,
    })
  })

/** The contract payload and hash of a `MachineMigration` (`metakit/machine-migration-contract@1`). */
export const machineMigrationContract = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  executable: Digest<'machine-migration'>,
): Effect.Effect<Hashed<'machine-migration-contract'>, Failure> =>
  Effect.gen(function* () {
    const stateHashes = yield* migrationHashes(mm.state)
    const commutes: Array<string> = []
    for (const [fromTag, disp] of mm.dispositions) {
      const isCommuting = Match.valueTags(disp, {
        Keep: k => k.commutes,
        Upcast: u => u.commutes,
        Retire: () => false,
      })
      if (isCommuting) commutes.push(fromTag)
    }
    commutes.sort(byCodeUnits)
    return yield* hashed(domains.machineMigrationContract, {
      executable,
      stateContract: stateHashes.contract,
      commutes,
    })
  })

/**
 * A machine migration's executable and contract hashes.
 *
 * The executable hash (`metakit/machine-migration@1`) covers the `from` and
 * `to` machine executable hashes, the state migration executable hash, and the
 * sorted arm dispositions. The contract hash (`metakit/machine-migration-contract@1`)
 * adds the state migration's contract hash and the sorted tags of arms marked `commutes`.
 */
export const machineMigrationHashes = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
): Effect.Effect<DefinitionHashes<'machine-migration'>, Failure> =>
  Effect.gen(function* () {
    const executable = yield* machineMigrationExecutable(mm)
    const contract = yield* machineMigrationContract(mm, executable.hash)
    return { executable: executable.hash, contract: contract.hash }
  })
