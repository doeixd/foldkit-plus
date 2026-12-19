import { Effect, Option } from 'effect'
import type { ArmOf, Machine } from '../machine.js'
import { memberName } from '../member.js'
import type { ProveOptions } from '../prove.js'
import * as Temporal from '../temporal.js'
import type * as Transition from '../transition.js'
import * as Verdict from '../verdict.js'
import { DEFAULT_TIMEOUT_MS, type Proof, type SolverUnavailableError } from './solve.js'
import { proveTransition } from './transition.js'
import { witnessReport, type WitnessReport } from './witness.js'
import { throughStore } from './evidence.js'
import { factAssumptionsKey } from './facts.js'
import { transitionHashes } from '../transitionHash.js'

export interface MachineProofEntry<Tag extends string = string> {
  readonly tag: Tag
  readonly status: 'proved' | 'refuted' | 'undecided'
  readonly pinned: boolean
  readonly pinBroken: boolean
  readonly allowedReason: Option.Option<string>
  readonly verdict: Proof
  /** The replayed counterexample of a refuted transition. */
  readonly witness: Option.Option<WitnessReport>
  /** Whether the proof was taken from the `EvidenceStore` in context instead of proved again. */
  readonly reused: boolean
}

export interface MachineProofReport<Tag extends string = string> {
  readonly ok: boolean
  /** Whether the machine has a start, which `Machine.make` checked against the state Schema (the first half of the induction). */
  readonly startChecked: boolean
  readonly entries: ReadonlyArray<MachineProofEntry<Tag>>
  /**
   * What no entry proves: each pair of transitions whose order matters, to be
   * shown by a walk (`Temporal.discharge`). They do not move `ok`; assert
   * `Temporal.undischarged(report.obligations, discharges)` is empty.
   */
  readonly obligations: ReadonlyArray<Temporal.WalkObligation<`${Tag}/${Tag}`, Tag>>
  /** Human-readable multi-line verification summary. */
  readonly format: () => string
}

const formatEntry = (entry: MachineProofEntry): string => {
  let pinLabel = ''
  if (entry.pinBroken) {
    pinLabel = ' [PIN BROKEN]'
  } else if (entry.pinned) {
    pinLabel = ' [pinned]'
  }
  if (entry.status === 'proved') {
    const evidence = Verdict.isTrue(entry.verdict)
      ? Option.getOrUndefined(entry.verdict.evidence)
      : undefined
    const solver = evidence?.solver
    const source = solver === undefined ? '' : ` [${solver.backend}, ${solver.encoding}]`
    return `PROVED (${evidence?.tier ?? 'proved'}) ${entry.tag}${pinLabel}${source}${entry.reused ? ' [reused]' : ''}`
  }
  if (entry.status === 'undecided') {
    const reason = Verdict.isUnknown(entry.verdict) ? entry.verdict.reason : 'unknown'
    const allow = Option.match(entry.allowedReason, {
      onNone: () => 'disallowed',
      onSome: why => `allowed: ${why}`,
    })
    return `UNDECIDED (${allow}) ${entry.tag}${pinLabel}: ${reason}`
  }
  const lines = [`REFUTED ${entry.tag}${pinLabel}`]
  if (Option.isSome(entry.witness)) {
    const w = entry.witness.value
    lines.push(`  before:   ${JSON.stringify(w.before)}`)
    lines.push(`  input:    ${JSON.stringify(w.input)}`)
    lines.push(`  after:    ${JSON.stringify(w.after)}`)
    lines.push(`  violated: ${w.violated.join(' ; ')}`)
    lines.push(`  repro:    ${w.reproducer}`)
  }
  return lines.join('\n')
}

/**
 * Verify every transition in a `Machine` under strict/pinned CI discipline:
 *   - `strict` (default `true`): fails if any transition is `refuted`, or
 *     `undecided` without a non-empty reason in `allowUnknown`.
 *   - `pin`: arms of `m` that must remain `proved` (degrading to `undecided`
 *     or `refuted` fails the report with `pinBroken: true`).
 *   - `allowUnknown`: `[arm, reason]` pairs, each an arm of `m` left undecided for that reason.
 *
 * An arm of another machine throws. The report is keyed by tag.
 *
 * With an `Artifact.EvidenceStore` provided, an arm whose proof is kept under
 * its key (the arm's contract hash, the state Schema, the solver's name,
 * encoding and version, the prover's and the evaluator's versions and
 * `timeoutMs`) is not proved
 * again (`reused`), and a new proof is kept. Only a proof is kept: an arm
 * left undecided or refuted is asked again on every run.
 */
export const machine = <State, Transitions extends Readonly<Record<string, unknown>>>(
  m: Machine<State, Transitions>,
  options?: ProveOptions & {
    readonly pin?: ReadonlyArray<NoInfer<ArmOf<Transitions>>>
    readonly allowUnknown?: ReadonlyArray<readonly [NoInfer<ArmOf<Transitions>>, string]>
    readonly strict?: boolean
  },
): Effect.Effect<MachineProofReport<keyof Transitions & string>, SolverUnavailableError> => {
  type Tag = keyof Transitions & string
  const pinnedSet = new Set<string>()
  for (const arm of options?.pin ?? []) {
    pinnedSet.add(memberName(m.transitions, arm, 'Prove.machine pin', 'transition'))
  }
  const allowedMap = new Map<string, string>()
  for (const [arm, reason] of options?.allowUnknown ?? []) {
    const tag = memberName(m.transitions, arm, 'Prove.machine allowUnknown', 'transition')
    // A record could not name a key twice; a pair list can, and the second reason would hide the first.
    if (allowedMap.has(tag)) {
      throw new Error(`[metakit] Prove.machine allowUnknown names transition "${tag}" twice`)
    }
    if (pinnedSet.has(tag)) {
      throw new Error(
        `[metakit] Prove.machine transition "${tag}" cannot appear in both pin and allowUnknown`,
      )
    }
    if (reason.trim().length === 0) {
      throw new Error(
        `[metakit] Prove.machine allowUnknown for "${tag}" requires a non-empty reason`,
      )
    }
    allowedMap.set(tag, reason.trim())
  }
  const strict = options?.strict ?? true

  return Effect.gen(function* () {
    const entries: Array<MachineProofEntry<Tag>> = []
    let ok = true
    for (const [rawTag, rawTr] of Object.entries(m.transitions)) {
      const tag = rawTag as Tag
      const tr = rawTr as Transition.Transition<State, unknown, unknown>
      const {
        value: { verdict, replay },
        reused,
      } = yield* throughStore(
        {
          contract: Effect.map(transitionHashes(tr), ({ contract }) => contract),
          schema: Option.some(m.stateSchema),
          ...(options?.front === undefined ? {} : { front: options.front }),
          assumptions: { timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS },
          ...(options?.facts === undefined || options.facts.length === 0
            ? {}
            : { factAssumptions: factAssumptionsKey(options.facts) }),
        },
        Effect.suspend(() => proveTransition(m.stateSchema, tr, options)),
        ({ verdict }) => verdict,
        proof => ({ verdict: proof, replay: Option.none() }),
      )
      const pinned = pinnedSet.has(tag)
      const allowedReason = Option.fromUndefinedOr(allowedMap.get(tag))
      const status: MachineProofEntry<Tag>['status'] = Verdict.match(verdict, {
        True: () => 'proved',
        False: () => 'refuted',
        Unknown: () => 'undecided',
      })
      const pinBroken = pinned && status !== 'proved'
      const witness = Option.map(replay, replayed => witnessReport(tag, m.stateSchema, replayed))

      if (
        pinBroken ||
        status === 'refuted' ||
        (strict && status === 'undecided' && Option.isNone(allowedReason))
      ) {
        ok = false
      }

      entries.push({ tag, status, pinned, pinBroken, allowedReason, verdict, witness, reused })
    }
    const obligations = Temporal.obligations(m)
    return {
      ok,
      startChecked: Option.isSome(m.start),
      entries,
      obligations,
      format: () =>
        [
          ...(Option.isSome(m.start) ? ['START checked against the state Schema'] : []),
          ...entries.map(formatEntry),
          ...obligations.map(owed => `OBLIGATION (walk) ${owed.name}: ${owed.detail}`),
        ].join('\n'),
    }
  })
}
