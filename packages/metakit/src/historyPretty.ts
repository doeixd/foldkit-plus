/**
 * `History.pretty`: a `Verification` as text a person reads in a failed test,
 * and the step printer `Temporal.pretty` shares. It prints what the result
 * holds and judges nothing again. Values pass through the machine's own
 * history codecs (`valueScrub.ts`'s rule): given no machine, or a machine
 * whose Schemas `History.schema` refuses, every runtime value is withheld.
 */
import { Match, Option, Result, type Schema } from 'effect'
import { encodeWriteTargetValue } from './historyEntryEncode.js'
import { astAtWritePath } from './historyFlow.js'
import { writtenBy } from './historyHidden.js'
import { childElementAst, childFieldAst } from './historyEscape.js'
import { getMachineCodecs } from './historySchema.js'
import type { AnyMachine, ExactEntry } from './historyTypes.js'
import type {
  Difference,
  Verification,
  VerificationIdentity,
  VerificationRun,
} from './historyVerdict.js'
import type { SegmentWire, WhyPattern, WhyWire } from './historyWire.js'
import { passed } from './historyWitness.js'
import { ObservedWrite } from './transitionObserveSchema.js'
import { safeJsonStringify } from './valueJson.js'
import { NO_MACHINE, withheld } from './valueScrub.js'

/** How a printer shows the runtime values of one machine. */
export interface ValuePrinter {
  readonly state: (value: unknown) => string
  readonly input: (arm: string, value: unknown) => string
  /** A key of a keyed list, or a key segment of a place. */
  readonly key: (value: unknown) => string
  readonly write: (write: ObservedWrite) => string
}

const MISFIT = 'the value does not fit its Schema'

const encodeWith = (codec: Schema.Codec<unknown, unknown>, value: unknown): string =>
  Result.match(writtenBy(codec, value), {
    onFailure: () => withheld(MISFIT),
    onSuccess: json => safeJsonStringify(json, 0),
  })

const writeTarget = (write: ObservedWrite, key: (value: unknown) => string): string =>
  ObservedWrite.match(write, {
    path: w => w.path.join('.'),
    delete: w => w.path.join('.'),
    membership: w => w.path.join('.'),
    'keyed-field': w => `${w.path.join('.')}[${key(w.key.value)}].${w.field}`,
    'keyed-field-delete': w => `${w.path.join('.')}[${key(w.key.value)}].${w.field}`,
    'keyed-remove': w => `${w.path.join('.')}[${key(w.key.value)}]`,
    'keyed-insert': w => `${w.path.join('.')}[${key(w.key.value)}]`,
  })

/** Prints every value as withheld, for `reason`. */
const withholding = (reason: string): ValuePrinter => {
  const mark = withheld(reason)
  const key = () => mark
  return {
    state: () => mark,
    input: () => mark,
    key,
    write: w =>
      ObservedWrite.match(w, {
        path: () => `${writeTarget(w, key)} := ${mark}`,
        membership: () => `${writeTarget(w, key)} := ${mark}`,
        'keyed-field': () => `${writeTarget(w, key)} := ${mark}`,
        'keyed-insert': () => `${writeTarget(w, key)} := ${mark}`,
        delete: () => `${writeTarget(w, key)} removed`,
        'keyed-field-delete': () => `${writeTarget(w, key)} removed`,
        'keyed-remove': () => `${writeTarget(w, key)} removed`,
      }),
  }
}

/**
 * The value printer for `machine`: each value encoded through the machine's
 * history codecs, or withheld, with the reason, where they cannot be built.
 */
export const valuePrinter = (machine: Option.Option<AnyMachine>): ValuePrinter => {
  if (Option.isNone(machine)) return withholding(NO_MACHINE)
  const built = getMachineCodecs(machine.value)
  if (Result.isFailure(built)) {
    const { reason, place } = built.failure
    return withholding(
      `History.schema refuses the machine (${reason} at ${place.length === 0 ? 'the root' : place.join('.')})`,
    )
  }
  const codecs = built.success
  const stateAst = machine.value.stateSchema.ast
  // As a history writes it: its secrets are the marker, and its values in the forms a write holds.
  const atAst = (ast: Schema.Top['ast'] | undefined, value: unknown): string =>
    ast === undefined
      ? withheld('no Schema for this place')
      : Result.match(
          Result.try(() => encodeWriteTargetValue(ast, value)),
          { onFailure: () => withheld(MISFIT), onSuccess: json => safeJsonStringify(json, 0) },
        )
  const key = (value: unknown) => safeJsonStringify(value, 0)
  const rowAst = (path: ReadonlyArray<string>) => {
    const list = astAtWritePath(stateAst, path)
    return list === undefined ? undefined : childElementAst(list, 0)
  }
  return {
    state: value => encodeWith(codecs.stateCodec, value),
    input: (arm, value) => {
      const arms = codecs.armCodec(arm)
      return Result.isSuccess(arms)
        ? encodeWith(arms.success.input, value)
        : withheld(`History.schema refuses ${arm} (${arms.failure.reason})`)
    },
    key,
    write: w =>
      ObservedWrite.match(w, {
        path: x => `${writeTarget(w, key)} := ${atAst(astAtWritePath(stateAst, x.path), x.value)}`,
        membership: x =>
          `${writeTarget(w, key)} := ${atAst(astAtWritePath(stateAst, x.path), x.value)}`,
        'keyed-field': x => {
          const row = rowAst(x.path)
          return `${writeTarget(w, key)} := ${atAst(row === undefined ? undefined : childFieldAst(row, x.field), x.value)}`
        },
        'keyed-insert': x => `${writeTarget(w, key)} := ${atAst(rowAst(x.path), x.value)}`,
        delete: () => `${writeTarget(w, key)} removed`,
        'keyed-field-delete': () => `${writeTarget(w, key)} removed`,
        'keyed-remove': () => `${writeTarget(w, key)} removed`,
      }),
  }
}

export const showPlace = (segments: ReadonlyArray<SegmentWire>, values: ValuePrinter): string =>
  segments.length === 0
    ? 'the root'
    : segments
        .map(segment =>
          Match.valueTags(segment, {
            Field: ({ name }) => `.${name}`,
            SymbolField: ({ key }) => `.[${key}]`,
            Index: ({ index }) => `[${index}]`,
            Key: ({ key }) => `[${values.key(key)}]`,
          }),
        )
        .join('')
        .replace(/^\./, '')

/** A refusal's reason as a clause: `Guard (false)`, `Invalid at board[0]`. */
const showWhy = (why: WhyWire, values: ValuePrinter): string =>
  Match.valueTags(why, {
    Input: () => 'Input: the input fails its Schema',
    Supplied: () => 'Supplied: a supplied value fails its Schema',
    State: ({ at }) => `State: the state Schema refuses the start at ${showPlace(at, values)}`,
    UnknownMessage: () => 'UnknownMessage: no arm has this name',
    Guard: ({ answer }) => `Guard: the guard is ${answer === null ? 'null' : 'false'}`,
    GuardRefused: ({ reason, at }) => `GuardRefused: the guard refused (${reason}) at ${at}`,
    Evaluation: ({ reason, at }) => `Evaluation: a term refused (${reason}) at ${at}`,
    Unwritable: ({ target }) => `Unwritable: ${target.join('.')} cannot be written`,
    Invalid: ({ at, origin }) =>
      `Invalid: the state Schema refuses ${showPlace(at, values)}${Match.valueTags(origin, {
        Write: ({ target }) => `, written at ${target.join('.')}`,
        Selection: ({ place }) => `, selected at ${showPlace(place, values)}`,
      })}`,
    Unreadable: ({ stage, at }) => `Unreadable: ${showPlace(at, values)} (${stage})`,
    Unavailable: ({ stage, at }) => `Unavailable: ${showPlace(at, values)} (${stage})`,
  })

const showPattern = (pattern: WhyWire | WhyPattern): string => pattern._tag

const pad = (label: string): string => `  ${label.padEnd(10)} `

/** One entry of a run as lines: the message, its outcome and its writes. */
const stepLines = (
  index: number,
  entry: ExactEntry<AnyMachine>,
  values: ValuePrinter,
): ReadonlyArray<string> => {
  const { arm, input } = entry.command
  const sent = `${arm} ${values.input(arm, input)}`
  return Match.valueTags(entry.outcome, {
    Admitted: ({ writes, emitted }) => [
      `${pad(`step ${index + 1}`)}${sent}   admitted${writes.length === 0 ? ', writing nothing' : `   ${writes.map(values.write).join('; ')}`}${emitted.length === 0 ? '' : ` (emits ${emitted.length})`}`,
    ],
    Refused: ({ why }) => [
      `${pad(`step ${index + 1}`)}${sent}   refused by ${showWhy(why, values)}`,
    ],
  })
}

/** A run's start and entries as lines. */
export const runLines = (
  start: unknown,
  entries: ReadonlyArray<ExactEntry<AnyMachine>>,
  values: ValuePrinter,
): ReadonlyArray<string> => [
  `${pad('start')}${values.state(start)}`,
  ...entries.flatMap((entry, i) => stepLines(i, entry, values)),
]

const stepName = (entry: 'start' | number): string =>
  entry === 'start' ? 'The start' : `Step ${entry + 1}`

const differenceLines = (field: Difference, values: ValuePrinter): ReadonlyArray<string> =>
  Match.valueTags(field, {
    OutcomeKind: ({ expected, actual }) => [
      `${pad('expected')}${expected.toLowerCase()}`,
      `${pad('actual')}${actual.toLowerCase()}`,
    ],
    Refusal: ({ expected, actual }) => [
      `${pad('expected')}refused by ${showPattern(expected)}`,
      `${pad('actual')}refused by ${showWhy(actual, values)}`,
    ],
    State: ({ place }) => [`${pad('state')}differs at ${place.join('.') || 'the root'}`],
    Emitted: ({ index }) => [`${pad('emitted')}record (${index + 1}) differs`],
    Predicate: ({ index }) => [`${pad('predicate')}(${index + 1}) is not true`],
    Invariant: ({ index }) => [`${pad('invariant')}(${index + 1}) is not true`],
    WitnessClaim: ({ claim }) => [`${pad('claim')}the witness's ${claim} claim does not stand`],
  })

const identityLines = (identity: VerificationIdentity): ReadonlyArray<string> =>
  Match.valueTags(identity, {
    Pinned: () => [],
    Unpinned: () => [],
    Unknown: ({ arms, foreign }) => [
      '  Unknown: neither the history nor the machine names a hash for these, so nothing says whether they changed',
      ...arms.map(arm => `    ${arm} has code no hash can be made of`),
      ...foreign.map(id => `    the foreign operation ${id} was given no identity`),
    ],
    Drifted: ({ state, arms, foreign }) => [
      '  Drifted: the machine is not the one the history pinned',
      ...Option.match(state, {
        onNone: () => [],
        onSome: ({ running, unidentified }) => [
          Option.isSome(running)
            ? '    the state Schema changed'
            : `    the running state Schema has no hash, so nothing says whether it changed${Option.match(
                unidentified,
                { onNone: () => '', onSome: what => `: it has ${what}` },
              )}`,
        ],
      }),
      ...arms.map(arm => `    ${arm.tag} changed`),
      ...foreign.map(op => `    the foreign operation ${op.id} changed`),
    ],
  })

const runLinesOf = (run: VerificationRun, values: ValuePrinter): ReadonlyArray<string> =>
  Match.valueTags(run, {
    Agreed: ({ compared, fidelity }) =>
      fidelity === 'full'
        ? [`  Every step agreed (${compared} compared).`]
        : [`  The steps agreed, but the runner compares state only (${compared} compared).`],
    Partial: ({ compared, skipped, passedOver }) => [
      `  Partial: ${compared} steps compared; skipped ${skipped.rejected} rejected, ${skipped.redacted} redacted and ${skipped.tainted} tainted.`,
      ...passedOver.flatMap(({ entry, because }) =>
        because === 'withheld'
          ? [`  ${stepName(entry)}: all but the content of a secret agreed.`]
          : [],
      ),
    ],
    Differs: ({ entry, fields }) => [
      `  ${stepName(entry)} differs.`,
      '',
      ...fields.flatMap(field => differenceLines(field, values)),
    ],
    Incomparable: ({ entry, fields }) => [
      `  Incomparable: ${stepName(entry)} answered a value that cannot be looked into.`,
      '',
      ...fields.map(field =>
        Match.valueTags(field, {
          State: ({ place }) =>
            `${pad('state')}cannot be compared at ${place.join('.') || 'the root'}`,
          Emitted: ({ index }) => `${pad('emitted')}record (${index + 1}) cannot be compared`,
        }),
      ),
    ],
    SpelledOtherwise: ({ detail }) => [`  Not compared: ${detail}.`],
    Unsupported: ({ refusal }) => [
      `  Unsupported: the runner cannot run it (${refusal.kind}: ${refusal.id}).`,
    ],
    Missing: ({ arm }) => [`  Missing: the machine has no arm ${arm} with the pinned hash.`],
    OtherDefinitions: ({ arms }) => [
      `  Not run: the runner was not made from the machine's own ${arms.join(', ')}.`,
    ],
    Exceeded: ({ budget, limit, entry, defaulted }) => [
      `  Exceeded: the ${defaulted ? 'default ' : ''}${budget} budget (${limit}) ran out at step ${entry + 1}.`,
    ],
    Failed: ({ entry, reason, faults = [] }) => [
      `  Failed: the runner failed at step ${entry + 1} (${[reason, ...faults.map(({ operation, fault }) => `${operation} ${fault}`)].join(', ')}).`,
    ],
  })

/** Why a run that passed gives no history to keep. */
const unstoredLines = ({ verified }: Verification<AnyMachine>): ReadonlyArray<string> =>
  Result.isSuccess(verified)
    ? []
    : Match.valueTags(verified.failure, {
        NotPassed: () => [],
        Unidentified: ({ operations }) => [
          `  Not one to keep: ${operations.join(', ')} was given no identity.`,
        ],
        Unstorable: ({ refusal }) => [`  Not one to store: ${refusal.message}`],
      })

/**
 * A `Verification` as text. Its verdict is `History.passed`'s; the text says
 * which step differed and how, or why the run was not judged.
 */
export const pretty = (verification: Verification<AnyMachine>): string => {
  const values = withholding(NO_MACHINE)
  return [
    passed(verification)
      ? 'History.verify: the history passed.'
      : 'History.verify: the history did not pass.',
    ...identityLines(verification.identity),
    ...runLinesOf(verification.run, values),
    ...unstoredLines(verification),
  ].join('\n')
}
