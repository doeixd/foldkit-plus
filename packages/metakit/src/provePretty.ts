/**
 * `Prove.pretty`: a proof or a machine's proof report as text, and the text of
 * `MachineProofReport.format()`. A counterexample's values pass through the
 * machine's Schemas (`valueScrub.ts`): given no machine, every value is
 * withheld; a raw `reproducer` is never printed, only one rebuilt from the
 * scrubbed values. It prints the verdicts and judges nothing again.
 */
import { Option, type Schema } from 'effect'
import type { AnyMachine } from './historyTypes.js'
import * as Verdict from './verdict.js'
import { NO_MACHINE, scrubFlatWitness, scrubWitnessReport, withheld } from './valueScrub.js'
import { safeJsonStringify } from './valueJson.js'
import type { MachineProofEntry, MachineProofReport, Proof } from './prove.js'

const VACUOUS = 'true because no step can commit: the Schemas, the guard and the writes contradict'

const isVacuous = (verdict: Proof): boolean =>
  Verdict.isTrue(verdict) && Option.exists(verdict.evidence, e => e.vacuous === true)

/** The tier that proved it, and the solver as ` [backend, encoding]` when one did. */
const provedBy = (verdict: Proof): { readonly tier: string; readonly source: string } => {
  const evidence = Verdict.isTrue(verdict) ? verdict.evidence : Option.none()
  return Option.match(evidence, {
    onNone: () => ({ tier: 'proved', source: '' }),
    onSome: e => ({
      tier: e.tier,
      source: e.solver === undefined ? '' : ` [${e.solver.backend}, ${e.solver.encoding}]`,
    }),
  })
}

const inputSchemaOf = (machine: AnyMachine, tag: string): Option.Option<Schema.Top> =>
  Object.hasOwn(machine.transitions, tag) ? machine.transitions[tag].inputSchema : Option.none()

const entryLines = (
  entry: MachineProofEntry,
  machine: Option.Option<AnyMachine>,
): ReadonlyArray<string> => {
  let pin = ''
  if (entry.pinBroken) pin = ' [PIN BROKEN]'
  else if (entry.pinned) pin = ' [pinned]'
  const reused = entry.reused ? ' [reused]' : ''
  if (entry.status === 'proved') {
    const { tier, source } = provedBy(entry.verdict)
    return [
      isVacuous(entry.verdict)
        ? `VACUOUS ${entry.tag}${pin}${reused}: ${VACUOUS}`
        : `PROVED (${tier}) ${entry.tag}${pin}${source}${reused}`,
    ]
  }
  if (entry.status === 'undecided') {
    const reason = Verdict.isUnknown(entry.verdict) ? entry.verdict.reason : 'unknown'
    const allow = Option.match(entry.allowedReason, {
      onNone: () => 'disallowed',
      onSome: why => `allowed: ${why}`,
    })
    return [`UNDECIDED (${allow}) ${entry.tag}${pin}: ${reason}`]
  }
  const lines = [`REFUTED ${entry.tag}${pin}`]
  if (Option.isSome(entry.witness)) {
    const w = entry.witness.value
    lines.push(`  violated: ${w.violated.join(' ; ')}`)
    Option.match(machine, {
      onNone: () => {
        const mark = withheld(NO_MACHINE)
        lines.push(
          `  before:   ${mark}`,
          `  input:    ${mark}`,
          `  after:    ${mark}`,
          `  repro:    ${mark}`,
        )
      },
      onSome: m => {
        const scrubbed = scrubWitnessReport(
          entry.tag,
          w,
          m.stateSchema,
          inputSchemaOf(m, entry.tag),
        )
        lines.push(
          `  before:   ${safeJsonStringify(scrubbed.witness.before, 0)}`,
          `  input:    ${safeJsonStringify(scrubbed.witness.input, 0)}`,
          `  after:    ${safeJsonStringify(scrubbed.witness.after, 0)}`,
          `  repro:    ${scrubbed.reproducer}`,
        )
      },
    })
  }
  return lines
}

const reportText = (
  report: Omit<MachineProofReport, 'format'>,
  machine: Option.Option<AnyMachine>,
): string =>
  [
    ...(report.startChecked ? ['START checked against the state Schema'] : []),
    ...report.entries.flatMap(entry => entryLines(entry, machine)),
    ...report.obligations.map(owed => `OBLIGATION (walk) ${owed.name}: ${owed.detail}`),
  ].join('\n')

const proofText = (proof: Proof, machine: Option.Option<AnyMachine>): string =>
  Verdict.match<Readonly<Record<string, unknown>>, string>(proof, {
    True: () => {
      const { tier, source } = provedBy(proof)
      return isVacuous(proof) ? `VACUOUS: ${VACUOUS}` : `PROVED (${tier})${source}`
    },
    Unknown: ({ reason }) => `UNDECIDED: ${reason}`,
    False: ({ witness }) =>
      [
        'REFUTED',
        ...Option.match(witness, {
          onNone: () => ['  (no witness)'],
          onSome: flat => {
            const slices = Option.match(machine, {
              onNone: (): Readonly<Record<string, Schema.Top>> => ({}),
              onSome: m => ({ state: m.stateSchema }),
            })
            const scrubbed = scrubFlatWitness(flat, slices)
            return Object.keys(flat).map(key =>
              Option.isNone(machine)
                ? `  ${key}  ${withheld(NO_MACHINE)}`
                : `  ${key}  ${safeJsonStringify(scrubbed[key], 0)}`,
            )
          },
        }),
      ].join('\n'),
  })

/**
 * A proof (`Prove.transition`, `Prove.invariant`) or a machine's proof report
 * as text. Given `machine`, a counterexample's values print through its
 * Schemas; without it, they are withheld.
 */
export const pretty = (subject: Proof | MachineProofReport, machine?: AnyMachine): string => {
  const m = Option.fromUndefinedOr(machine)
  return 'entries' in subject ? reportText(subject, m) : proofText(subject, m)
}

/** The text of `MachineProofReport.format()`, values printed through `machine`. */
export const formatReport = (
  report: Omit<MachineProofReport, 'format'>,
  machine: AnyMachine,
): string => reportText(report, Option.some(machine))
