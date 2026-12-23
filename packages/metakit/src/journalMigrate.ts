/**
 * Cross-version journal migration (`Journal.migrate`), and the check that the
 * migrations at hand give the starts the log holds (`Journal.replayAcross`).
 */
import { Effect, identity, Match, Option, Result, SchemaAST } from 'effect'
import { compareHash, type HashAnswer } from './hashAnswer.js'
import type { Digest } from './hash.js'
import { CrossSegmentError, prepareUpcast } from './historyMigrate.js'
import type { ImplementationError } from './historyFault.js'
import { hosted } from './historyRecord.js'
import { findNonIdentityRedactedRead } from './historyRedactedMarkers.js'
import { getMachineCodecs } from './historySchema.js'
import {
  HistoryEncodeError,
  type AnyMachine,
  type HistorySchemaError,
  type SentCommand,
} from './historyTypes.js'
import { startOf, type StateSchema } from './journalFold.js'
import { headOf, schemaHash, settledState, stateDifference, writeStart } from './journalHead.js'
import { followed, openLog, readHead } from './journalOps.js'
import { pinnedAs, pinsOf } from './journalPins.js'
import { fromLog, inLog, readSegments } from './journalSegment.js'
import {
  requestedIds,
  requestedFlight,
  requestedRevision,
  ownList,
  ownStream,
  type ForeignIds,
} from './journalTake.js'
import {
  JournalFoldError,
  JournalLogError,
  type JournalLog,
  type StreamId,
} from './journalTypes.js'
import { machineMigrationHashes } from './migrationHash.js'
import { foreignOf, run as runMigration, suppliedOf } from './migrationRun.js'
import type { MachineMigration, MigrationRefused } from './migrationTypes.js'
import type { ForeignImplementations } from './ops/eval.js'
import { collectRedactedPaths } from './redactedFlow.js'

/** The migration's own hash; none where it holds code no hash covers. */
const migrationHash = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
): Effect.Effect<Option.Option<Digest<'machine-migration'>>, HistoryEncodeError> =>
  machineMigrationHashes(mm).pipe(
    Effect.map(({ executable }) => Option.some(executable)),
    Effect.catchTag('Unhashable', () => Effect.succeed(Option.none())),
    Effect.mapError(error => new HistoryEncodeError({ phase: 'hash', detail: String(error) })),
  )

/**
 * A secret's place the migration reads and does not only copy. It is asked of
 * the Schemas, never of a state, so a migration is refused or allowed alike
 * whether or not the secret is there. A guard or an `ensures` that reads one
 * is refused where the migration is defined.
 */
const secretRead = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
): Option.Option<ReadonlyArray<string>> => {
  const { transform } = mm.state
  const secrets = collectRedactedPaths(SchemaAST.toType(mm.from.stateSchema.ast), ['from'])
  return findNonIdentityRedactedRead(transform.node, secrets)
}

// cast: whether a migration takes supplied values is known only when it is run here, and picks the overload
const runMigrationRaw = runMigration as (
  ...args: ReadonlyArray<unknown>
) => Result.Result<unknown, MigrationRefused>

/** `mm` run on `state`, which holds no secret. */
const migrated = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  state: unknown,
  supplied: unknown,
  options: unknown,
): Result.Result<unknown, MigrationRefused> =>
  Option.isSome(mm.state.suppliedSchema)
    ? runMigrationRaw(mm.state, state, supplied, options)
    : runMigrationRaw(mm.state, state, options)

/** Migrate a stream across `mm`: its head's state begins a new segment, and any commands in flight are carried over. */
export const migrate = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  stream: StreamId,
  mm: MachineMigration<M1, M2, Supplied>,
  options?: {
    readonly expectedRevision?: number
    readonly supplied?: Supplied
    readonly foreign?: ForeignImplementations
    readonly foreignIdentities?: ForeignIds
    readonly inFlight?: ReadonlyArray<SentCommand<M1>>
  },
) => {
  const asked = foreignOf(options)
  const given = suppliedOf(options)
  const ids = requestedIds(options)
  const revision = requestedRevision(options)
  const flight = requestedFlight(options, command => prepareUpcast(mm, command))
  return Effect.gen(function* () {
    yield* Effect.fromResult(getMachineCodecs(mm.to))
    const identities = yield* ids
    const { value: inFlight } = yield* flight
    const { store, log } = yield* openLog(stream, yield* revision)
    const { segment: head, state } = yield* readHead(log, mm.from)

    const now = yield* pinsOf(mm.from, Object.keys(head.pins.arms), identities)
    const drifted = pinnedAs(head.pins, now, 'Changed', 'Gone', 'Missing')
    const names = [...drifted.arms, ...drifted.foreign]
    if (names.length > 0) {
      return yield* new CrossSegmentError({
        reason: 'drifted-pins',
        detail: `the log does not pin "${names[0]}" as the migration's machine defines it`,
      })
    }
    const read = secretRead(mm)
    if (Option.isSome(read)) {
      return yield* new CrossSegmentError({
        reason: 'redacted-read',
        detail: `the migration reads the secret at "${read.value.join('.')}", which the log does not hold`,
      })
    }

    const supplied = yield* Effect.fromResult(given)
    // cast: a machine's state Schema decodes its state
    const schema = mm.to.stateSchema as StateSchema<unknown>
    const implementations = yield* Effect.fromResult(asked)
    const ran = hosted(implementations, foreign => migrated(mm, state, supplied, { foreign }))
    const result = yield* Effect.fromResult(Result.flatMap(ran, identity))
    const start = yield* writeStart(schema, result)
    const hash = yield* migrationHash(mm)
    const pins = yield* pinsOf(mm.to, [], identities)
    const segment = yield* followed(head, schema, start, {
      boundary: {
        _tag: 'Migration',
        migration: inLog(hash),
        fromStateSchema: head.pins.stateSchema,
        toStateSchema: pins.stateSchema,
      },
      pins,
    })
    // Once the migration is in the log, a command its host failed could not be carried over again.
    const upcast = yield* Effect.fromResult(
      hosted(implementations, foreign =>
        inFlight.map(command =>
          command(state, {
            ...(Option.isNone(hash) ? {} : { migrationDigest: hash.value }),
            foreign,
          }),
        ),
      ),
    )
    yield* store.commit(log.stream, log.version, {
      extended: Option.none(),
      opened: [segment],
      dropBefore: Option.none(),
      entriesSinceCompact: log.entriesSinceCompact,
    })
    // cast: a migration's result is of `mm.to`'s own Schema
    return { segment, finalStateV1: state, startV2: result as MachineState<M2>, upcast }
  })
}

type MachineState<M extends AnyMachine> = Parameters<typeof readHead<M>>[1]['stateSchema']['Type']

/** How a migration at hand stands to the start the log holds after it. */
export type Crossing = {
  readonly segmentIndex: number
  /**
   * Whether the migration at hand is the one the log names, by its hash:
   * `Changed`, another one; `Unknown`, neither has a hash, as with opaque code.
   */
  readonly migration: HashAnswer
} & (
  | /** It gives that start now. Only a `Same` migration that calls no foreign operation shows that it is what ran then. */
    { readonly _tag: 'Agreed' }
  | { readonly _tag: 'Differs' }
  /** It refuses the state now (what it was supplied is not at hand, for one), an implementation failed it, or its answer cannot be compared. */
  | { readonly _tag: 'Unknown'; readonly refused: Option.Option<MigrationRefused> }
)

/** Result of `Journal.replayAcross`. */
export interface AcrossResult {
  /** The head's state, from the starts the log holds. */
  readonly state: unknown
  /** One for each migration in the log, in order. */
  readonly crossings: ReadonlyArray<Crossing>
}

/**
 * Replay a log across the migrations it holds, given in order, running each
 * again on the state before it, comparing its result with the start the log
 * holds and its hash with the one the log names. It goes on from the stored start, so a wrong one is reported and not
 * hidden by what follows. Run it before a compaction that drops the segments
 * before a migration (`Journal.compact`'s `acceptMigrations`).
 */
export const replayAcross = (
  log: JournalLog,
  migrations: ReadonlyArray<MachineMigration<any, any, any>>,
  options?: {
    /** What each migration was supplied, by its position in `migrations`. */
    readonly supplied?: ReadonlyArray<unknown>
    readonly foreign?: ForeignImplementations
  },
): Effect.Effect<
  AcrossResult,
  JournalLogError | JournalFoldError | HistorySchemaError | HistoryEncodeError
> => {
  const foreign = foreignOf(options)
  const asked = suppliedOf(options)
  return Effect.gen(function* () {
    const crossings: Array<Crossing> = []
    const { stream, segments } = log
    const { value: named } = ownStream(stream)
    const { value: held } = ownList('migrations', migrations)
    const given = Result.map(
      asked,
      // cast: a list, as the options type it; `ownList` refuses any other value
      list => ownList('supplied', list as ReadonlyArray<unknown> | undefined).value,
    )
    let state: unknown = undefined
    let previous: Option.Option<JournalLog['segments'][number]> = Option.none()
    let schema: StateSchema<unknown> | undefined = held[0]?.from.stateSchema
    const refused = (segmentIndex: number, reason: JournalLogError['reason']) =>
      new JournalLogError({ stream: named.name, segmentIndex, reason })
    for (const segment of yield* Effect.fromResult(readSegments(named.name, segments))) {
      const segmentIndex = segment.index
      const refuse = (reason: JournalLogError['reason']) => refused(segmentIndex, reason)
      const { boundary } = segment
      if (Option.isSome(previous) && boundary._tag === 'Migration') {
        const mm = held[crossings.length]
        if (
          mm === undefined ||
          (yield* schemaHash(mm.from.stateSchema)) !== boundary.fromStateSchema
        ) {
          return yield* refuse('schema-changed')
        }
        const each = crossings.length
        const again = Result.flatMap(foreign, implementations =>
          Result.flatMap(given, supplied =>
            Result.flatMap(
              hosted(implementations, table =>
                migrated(mm, state, supplied[each], { foreign: table }),
              ),
              identity,
            ),
          ),
        )
        schema = mm.to.stateSchema as StateSchema<unknown>
        const start = yield* startOf(segment, schema)
        crossings.push({
          segmentIndex,
          migration: compareHash(fromLog(boundary.migration), yield* migrationHash(mm)),
          ...(yield* crossed(schema, again, start)),
        })
      }
      if (schema === undefined || (yield* schemaHash(schema)) !== segment.pins.stateSchema) {
        return yield* refuse('schema-changed')
      }
      state = yield* headOf(segment, schema)
      previous = Option.some(segment)
    }
    return { state, crossings }
  })
}

const crossed = (
  schema: StateSchema<unknown>,
  again: Result.Result<unknown, MigrationRefused | ImplementationError>,
  start: unknown,
) =>
  Effect.gen(function* () {
    if (Result.isFailure(again)) {
      return {
        _tag: 'Unknown' as const,
        refused: Match.valueTags(again.failure, {
          MigrationRefused: Option.some,
          ImplementationError: () => Option.none(),
        }),
      }
    }
    const absent = yield* Effect.option(settledState(schema, again.success))
    const parted = Option.isNone(absent)
      ? Option.none()
      : yield* stateDifference(schema, absent.value, start)
    if (Option.isNone(parted)) return { _tag: 'Unknown' as const, refused: Option.none() }
    return { _tag: parted.value.length === 0 ? ('Agreed' as const) : ('Differs' as const) }
  })
