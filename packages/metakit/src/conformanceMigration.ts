/**
 * `checkMachineMigration` (of `@doeixd/metakit/conformance`): what a machine
 * migration's `commutes: true` claims, tried on sampled cases.
 *
 * The claim is that two routes from an old state and command end alike: step
 * the old machine and migrate what it leaves, or migrate the state, upcast the
 * command against the old state, and step the new machine. Each route runs the
 * code a journal runs (`Transition.step`, `Migration.run`, the history's
 * upcast), so the check holds no second reading of any of them.
 */
import { Option, Result, type Schema } from 'effect'
import { claimOf } from './comparedCases.js'
import { valuesForSchema } from './conformanceValues.js'
import { givenBound } from './givenBound.js'
import { snapshotPayloadOnce } from './historyBudget.js'
import { upcastCommand, type UpcastRefused } from './historyMigrate.js'
import { hosted } from './historyRecord.js'
import type { SentCommand } from './historyTypes.js'
import { foreignOf, prepareRun } from './migrationRun.js'
import type {
  AnyMachine,
  MachineArmOf,
  MachineMigration,
  MachineStateOf,
  MigrationRefused,
} from './migrationTypes.js'
import type { ForeignImplementations } from './ops/eval.js'
import { sameStored } from './storedSame.js'
import { generator } from './temporal.js'
import { evaluateStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import type { Refused, StepResult } from './transitionStep.js'

export interface MachineMigrationCheckOptions {
  /** Draws the values and picks the cases; the report gives it back. Default 1. */
  readonly seed?: number
  /** The most cases tried for one arm's claim, or `Infinity` for every combination of the values drawn. Default 200. */
  readonly samples?: number
  /** Implementations of the foreign operations either machine or the migration calls. */
  readonly foreign?: ForeignImplementations
}

/** Where one route ends: what the new machine holds and emits, or whichever step refused. */
export type MigrationRoute<State> = Result.Result<
  StepResult<State, unknown>,
  Refused | MigrationRefused | UpcastRefused
>

/** A case on which the two routes end differently. */
export interface MigrationCounterexample<M1, M2, Supplied> {
  /** The old state both routes start from. */
  readonly state: MachineStateOf<M1>
  /** The old command's input. */
  readonly input: unknown
  /** The values the old command was supplied. */
  readonly supplied: unknown
  /** The values the state migration was supplied. */
  readonly migrationSupplied: Supplied
  readonly stepThenMigrate: MigrationRoute<MachineStateOf<M2>>
  readonly migrateThenStep: MigrationRoute<MachineStateOf<M2>>
}

export interface MigrationArmReport<M1, M2, Supplied> {
  /** The old machine's arm, by value: `report.arms.find(a => a.arm === Old.transitions.Inc)`. */
  readonly arm: MachineArmOf<M1>
  /** Cases on which both routes were run and ended alike or not. */
  readonly compared: number
  /** Cases both routes accepted with one state and one list of records. */
  readonly accepted: number
  /** Cases both routes refused, for whatever reason each gave. */
  readonly refused: number
  /** Why the arm's claim was not tried enough to hold. */
  readonly untested: Option.Option<string>
  readonly counterexample: Option.Option<MigrationCounterexample<M1, M2, Supplied>>
}

export interface MachineMigrationReport<M1, M2, Supplied> {
  /** Some arm claims to commute, each such arm was tried, and none has a counterexample. */
  readonly ok: boolean
  readonly seed: number
  /** Why nothing was checked at all: no arm claims to commute. */
  readonly untested: Option.Option<string>
  /** One report for each arm that claims `commutes: true`. */
  readonly arms: ReadonlyArray<MigrationArmReport<M1, M2, Supplied>>
}

type RuntimeArm = Transition<unknown, unknown, unknown, unknown>

/** Every position of each pool once, then seeded picks, or the whole product where it is small. */
const picks = (
  sizes: ReadonlyArray<number>,
  most: number,
  next: () => number,
): ReadonlyArray<ReadonlyArray<number>> => {
  const product = sizes.reduce((total, size) => total * size, 1)
  if (product <= most) {
    return Array.from({ length: product }, (_, at) => {
      let rest = at
      return sizes.map(size => {
        const index = rest % size
        rest = Math.floor(rest / size)
        return index
      })
    })
  }
  const spread = Math.min(most, Math.max(...sizes))
  return Array.from({ length: most }, (_, at) =>
    sizes.map(size => (at < spread ? at % size : Math.floor(next() * size))),
  )
}

/**
 * Try each arm of `migration` that claims `commutes: true`, with one set of
 * supplied values for both routes. The routes agree where both refuse, or
 * both accept and leave one state, as stored, and one list of emitted records.
 * One route accepting what the other refuses is a counterexample, whichever it
 * is. Where and why each refused is not compared, since the new machine names
 * its own fields. Each route reads its own copy of the values and calls
 * `options.foreign` as the other does. Values come from the Schemas (`valuesForSchema`), so a Schema's
 * `examples` reach a case random draws miss. A pass is sampled evidence, not
 * a proof. An arm no case of which both routes accepted is not `ok`, and nor
 * is a migration none of whose arms claims to commute.
 */
export const checkMachineMigration = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  migration: MachineMigration<M1, M2, Supplied>,
  options?: MachineMigrationCheckOptions,
): MachineMigrationReport<M1, M2, Supplied> => {
  const seed = options?.seed ?? 1
  const most = givenBound('samples', options?.samples ?? 200)
  const asked = foreignOf(options)
  if (Result.isFailure(asked)) {
    throw new Error(`[metakit] checkMachineMigration: ${asked.failure.reason}`)
  }
  const next = generator(seed)

  const drawn = (
    schema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
    absent: unknown,
  ) =>
    Option.match(schema, {
      onNone: () => [absent],
      // cast: a Schema a machine or migration keeps needs no service
      onSome: some => valuesForSchema(some as Schema.Codec<unknown>, { seed }).values,
    })
  const states = drawn(Option.some(migration.from.stateSchema), undefined)
  const migrationValues = drawn(migration.state.suppliedSchema, undefined)

  const arms = [...migration.dispositions.values()].flatMap(disposition => {
    if (disposition._tag === 'Retire' || !disposition.commutes) return []
    const { fromTag, toTag } = disposition
    // cast: `Migration.machine` took both tags from these machines' own arms
    const oldArm = migration.from.transitions[fromTag] as RuntimeArm & MachineArmOf<M1>
    const newArm = migration.to.transitions[toTag] as RuntimeArm
    const inputs = drawn(oldArm.inputSchema, undefined)
    const supplies = drawn(oldArm.suppliedSchema, {})
    const pools = [states, inputs, supplies, migrationValues]

    const claim = claimOf(['a case both routes accept'])
    let refused = 0
    let counterexample = Option.none<MigrationCounterexample<M1, M2, Supplied>>()
    let fault = Option.none<string>()
    const empty = pools.some(pool => pool.length === 0)
    const cases = empty
      ? []
      : picks(
          pools.map(pool => pool.length),
          most,
          next,
        )

    for (const [atState, atInput, atSupplied, atMigration] of cases) {
      const state = states[atState!]
      const input = inputs[atInput!]
      const supplied = supplies[atSupplied!]
      const migrationSupplied = migrationValues[atMigration!]
      // A foreign operation may change what it is handed: no two readers share a value.
      const own = snapshotPayloadOnce
      const ran = hosted(asked.success, foreign => {
        const carry = () => prepareRun(migration.state, own(migrationSupplied))
        const stepThenMigrate: MigrationRoute<unknown> = Result.flatMap(
          evaluateStep(oldArm, own(state), own(input), [own(supplied), { foreign }]),
          ({ state: after, emitted }) =>
            Result.map(carry()(after, foreign), moved => ({ state: moved, emitted })),
        )
        const migrateThenStep: MigrationRoute<unknown> = Result.flatMap(
          carry()(own(state), foreign),
          moved =>
            Result.flatMap(
              upcastCommand(
                migration,
                // cast: drawn from the old state's Schema and this arm's own
                own(state) as never,
                {
                  _tag: 'Sent',
                  arm: fromTag,
                  input: own(input),
                  supplied: own(supplied),
                } as SentCommand<M1>,
                { foreign },
              ),
              sent => evaluateStep(newArm, moved, sent.input, [sent.supplied, { foreign }]),
            ),
        )
        return { stepThenMigrate, migrateThenStep }
      })
      if (Result.isFailure(ran)) {
        fault = Option.some(ran.failure.message)
        break
      }
      const { stepThenMigrate, migrateThenStep } = ran.success
      if (Result.isFailure(stepThenMigrate) && Result.isFailure(migrateThenStep)) {
        refused++
        continue
      }
      if (
        Result.isSuccess(stepThenMigrate) &&
        Result.isSuccess(migrateThenStep) &&
        sameStored(stepThenMigrate.success.state, migrateThenStep.success.state) &&
        sameStored(stepThenMigrate.success.emitted, migrateThenStep.success.emitted)
      ) {
        claim.compared(0)
        continue
      }
      // cast: each value was drawn from the Schema its type is of, and each route ends in `migration.to`
      counterexample = Option.some({
        state,
        input,
        supplied,
        migrationSupplied,
        stepThenMigrate,
        migrateThenStep,
      } as MigrationCounterexample<M1, M2, Supplied>)
      break
    }

    const settled = claim.settle()
    const accepted = claim.casesOf(0)
    const untested = Option.isSome(counterexample)
      ? Option.none<string>()
      : Option.orElse(fault, () =>
          Result.isSuccess(settled)
            ? Option.none<string>()
            : Option.some(
                empty
                  ? 'no value could be drawn from a Schema the arm reads'
                  : `no case was accepted by both routes (${refused} refused by both)`,
              ),
        )
    return [
      {
        arm: oldArm,
        compared: accepted + refused + (Option.isSome(counterexample) ? 1 : 0),
        accepted,
        refused,
        untested,
        counterexample,
      },
    ]
  })

  const untested =
    arms.length === 0 ? Option.some('no arm claims to commute') : Option.none<string>()
  return {
    ok:
      Option.isNone(untested) &&
      arms.every(arm => Option.isNone(arm.counterexample) && Option.isNone(arm.untested)),
    seed,
    untested,
    arms,
  }
}
