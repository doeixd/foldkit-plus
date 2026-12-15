/**
 * Witness redaction scrubbing (`redactedJson(schema)` + AST redacted-path
 * masking + rebuilt `reproducer`), `Verdict` -> `ClaimStatus` conversion, and
 * `Temporal.discharge` over verified histories for `@doeixd/metakit/tooling/verify`.
 */
import { Duration, Effect, Match, Option, Result, Schema } from 'effect'
import type * as Artifact from './artifact.js'
import * as History from './history.js'
import type * as Prove from './prove.js'
import { collectRedactedPaths } from './redactedFlow.js'
import { redactedJson } from './redactedJson.js'
import * as Temporal from './temporal.js'
import type { IndexedHistory } from './toolingDefinitions.js'
import { REDACTED_MARKER, safeJsonStringify, sanitizeForJson } from './toolingFormat.js'
import { ClaimStatus } from './toolingObligations.js'
import * as Transition from './transition.js'
import * as Verdict from './verdict.js'

const isAtOrUnderRedacted = (
  segments: ReadonlyArray<string>,
  prefix: ReadonlyArray<string>,
): boolean =>
  segments.length >= prefix.length &&
  prefix.every((seg, i) => seg === '*' || segments[i] === '*' || segments[i] === seg)

const maskRedactedPaths = (
  value: unknown,
  segments: ReadonlyArray<string>,
  redactedPaths: ReadonlyArray<ReadonlyArray<string>>,
): unknown => {
  if (redactedPaths.length === 0) return value
  if (redactedPaths.some(prefix => isAtOrUnderRedacted(segments, prefix))) {
    return REDACTED_MARKER
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      maskRedactedPaths(item, [...segments, String(idx)], redactedPaths),
    )
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = maskRedactedPaths(v, [...segments, k], redactedPaths)
    }
    return out
  }
  return value
}

/**
 * Scrub a witness value through `redactedJson(schema)` when `schema` is in scope,
 * falling back to `sanitizeForJson` + AST redacted-path masking when the value
 * violates a Schema refinement (e.g. a counterexample's `after` state).
 */
export const scrubValue = (value: unknown, schema: Option.Option<Schema.Top>): unknown => {
  if (Option.isSome(schema)) {
    const encoded = Schema.encodeUnknownOption(redactedJson(schema.value))(value)
    if (Option.isSome(encoded)) {
      return sanitizeForJson(encoded.value)
    }
    const sanitized = sanitizeForJson(value)
    const redactedPaths = collectRedactedPaths(schema.value.ast, [])
    return maskRedactedPaths(sanitized, [], redactedPaths)
  }
  return sanitizeForJson(value)
}

/**
 * Scrub a flat `path -> value` Z3 witness map against the slice Schemas in scope,
 * encoding whole slices through `redactedJson(schema)` and masking any path at
 * or beneath a `Schema.Redacted` leaf.
 */
export const scrubFlatWitness = (
  flat: Readonly<Record<string, unknown>>,
  sliceSchemas: Readonly<Record<string, Schema.Top>>,
): Readonly<Record<string, unknown>> => {
  const redactedPaths: Array<ReadonlyArray<string>> = []
  for (const [slice, schema] of Object.entries(sliceSchemas)) {
    const prefix = slice === '' ? [] : [slice]
    redactedPaths.push(...collectRedactedPaths(schema.ast, prefix))
  }
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(flat)) {
    const segments = key === '' ? [] : key.split('.')
    if (redactedPaths.some(prefix => isAtOrUnderRedacted(segments, prefix))) {
      out[key] = REDACTED_MARKER
      continue
    }
    if (segments.length === 1 && Object.hasOwn(sliceSchemas, segments[0]!)) {
      out[key] = scrubValue(value, Option.some(sliceSchemas[segments[0]!]!))
      continue
    }
    out[key] = maskRedactedPaths(sanitizeForJson(value), segments, redactedPaths)
  }
  return out
}

/**
 * Scrub a `WitnessReport` (`before`, `input`, `after`) through `redactedJson(schema)`
 * and rebuild `reproducer` exclusively from the scrubbed JSON values — never
 * forwarding raw `report.reproducer`.
 */
export const scrubWitnessReport = (
  tag: string,
  report: Prove.WitnessReport,
  stateSchema: Schema.Top,
  inputSchema: Option.Option<Schema.Top>,
): {
  readonly witness: Readonly<Record<string, unknown>>
  readonly reproducer: string
  readonly violated: ReadonlyArray<string>
} => {
  const before = scrubValue(report.before, Option.some(stateSchema))
  const input = scrubValue(report.input, inputSchema)
  const after = scrubValue(report.after, Option.some(stateSchema))
  const reproducer = `Transition.run(${tag}, ${safeJsonStringify(before, 0)}, ${safeJsonStringify(input, 0)})`
  return {
    witness: { before, input, after },
    reproducer,
    violated: report.violated,
  }
}

/** Convert a prover `Verdict` into a unified `ClaimStatus`, scrubbing any flat witness. */
export const proofToClaimStatus = (
  verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>,
  sliceSchemas: Readonly<Record<string, Schema.Top>>,
  reused = false,
  allowedReason: Option.Option<string> = Option.none(),
): ClaimStatus =>
  Verdict.match<Readonly<Record<string, unknown>>, ClaimStatus>(verdict, {
    True: ({ evidence }) =>
      ClaimStatus.Proven({
        tier: Option.match(evidence, { onNone: () => 'solver' as const, onSome: e => e.tier }),
        solver: Option.flatMap(evidence, e => Option.fromUndefinedOr(e.solver)),
        reused,
        assumptions: Option.match(evidence, {
          onNone: () => [],
          onSome: e => e.assumptions ?? [],
        }),
      }),
    False: ({ witness }) =>
      ClaimStatus.Refuted({
        witness: Option.map(witness, w => scrubFlatWitness(w, sliceSchemas)),
        reproducer: Option.none(),
        violated: [],
      }),
    Unknown: ({ reason, obligation }) =>
      ClaimStatus.Unknown({
        reason,
        obligation,
        allowedReason,
      }),
  })

interface SentCmd {
  readonly arm: string
  readonly input: unknown
  readonly supplied: unknown
}

const extractSentCommands = (history: IndexedHistory): ReadonlyArray<SentCmd> => {
  const out: Array<SentCmd> = []
  for (const entry of history.entries) {
    if (entry === null || typeof entry !== 'object' || !('command' in entry)) continue
    const cmd = (entry as { readonly command: unknown }).command
    if (cmd === null || typeof cmd !== 'object') continue
    const rec = cmd as Record<string, unknown>
    // tag-check: open — IndexedHistory erases History<M> entries across arbitrary machines
    if (rec['_tag'] === 'Sent' && typeof rec['arm'] === 'string') {
      out.push({
        arm: rec['arm'],
        input: rec['input'],
        supplied: rec['supplied'],
      })
    }
  }
  return out
}

const coversObligation = (
  commands: ReadonlyArray<SentCmd>,
  over: ReadonlyArray<string>,
): boolean => {
  const needed = new Map<string, number>()
  for (const tag of over) needed.set(tag, (needed.get(tag) ?? 0) + 1)
  const available = new Map<string, number>()
  for (const cmd of commands) available.set(cmd.arm, (available.get(cmd.arm) ?? 0) + 1)
  for (const [tag, count] of needed) {
    if ((available.get(tag) ?? 0) < count) return false
  }
  return true
}

/**
 * Discharge a machine's `Temporal.WalkObligation`s over verified histories.
 * Discharged walks become `ClaimStatus.Tested`; broken walks fail `Tested`;
 * remaining undischarged walks become `ClaimStatus.Unknown` with
 * `allowedReason: Option.some('walk-obligation')` unless `strictWalks: true`.
 */
export const dischargeWalkObligations = (
  machine: Artifact.MachineDefinition,
  walkObligations: ReadonlyArray<Temporal.WalkObligation>,
  verifiedHistories: ReadonlyArray<{ readonly label: string; readonly history: IndexedHistory }>,
  strictWalks: boolean,
): ReadonlyArray<{ readonly claim: string; readonly status: ClaimStatus }> => {
  const results: Array<{ readonly claim: string; readonly status: ClaimStatus }> = []
  const prepared = verifiedHistories.map(({ label, history }) => ({
    label,
    start: history.start,
    commands: extractSentCommands(history),
  }))

  for (const walkObl of walkObligations) {
    const claim = `walk:${walkObl.name}`
    let decided: ClaimStatus | undefined

    for (const candidate of prepared) {
      if (!coversObligation(candidate.commands, walkObl.over)) continue
      const scenario: Temporal.Scenario<unknown, string, string> = {
        initial: () => candidate.start,
        steps: candidate.commands.map((cmd, idx) => ({
          name: `${cmd.arm}#${idx}`,
          of: cmd.arm,
          run: state => {
            const arm = machine.transitions[cmd.arm]
            if (arm === undefined) return state
            // cast: machine transitions are erased in Artifact.MachineDefinition
            const stepped = Transition.step(
              arm as unknown as Transition.Transition<unknown, unknown, unknown, unknown>,
              state,
              cmd.input,
              cmd.supplied,
            )
            return Result.isSuccess(stepped) ? stepped.success.state : state
          },
        })),
        holds: state =>
          Schema.is(machine.stateSchema)(state)
            ? Option.none()
            : Option.some('state Schema invariant violated during walk'),
      }
      const d = Temporal.discharge(walkObl, scenario, { seed: 1, runs: 50 })
      if (Temporal.WalkResult.$is('Broken')(d.result)) {
        decided = ClaimStatus.Tested({
          histories: [candidate.label],
          seeds: [d.result.seed],
          passed: false,
          detail: Option.some(d.result.reason),
        })
        break
      }
      if (Temporal.undischarged([walkObl], [d]).length === 0) {
        decided = ClaimStatus.Tested({
          histories: [candidate.label],
          seeds: [1],
          passed: true,
          detail: Option.some(walkObl.name),
        })
        break
      }
    }

    results.push({
      claim,
      status:
        decided ??
        ClaimStatus.Unknown({
          reason: 'undischarged-walk-obligation',
          obligation: Option.some(walkObl),
          allowedReason: strictWalks ? Option.none() : Option.some('walk-obligation'),
        }),
    })
  }

  return results
}

/** Shared wall-clock and history budget state for one `verify` run. */
export interface VerifyBudgetState {
  timedOut: boolean
  readonly nextTimeout: () => Option.Option<number>
  readonly historyBudget: History.VerifyBudget
}

export const timeoutClaimStatus = (detail: string): ClaimStatus =>
  ClaimStatus.Unknown({
    reason: 'verify total timeout exhausted',
    obligation: Option.some({ kind: 'budget', detail }),
    allowedReason: Option.none(),
  })

export const historyModeLabel = (h: IndexedHistory): string =>
  Match.valueTags(h, {
    Authored: () => 'authored',
    Recorded: () => 'recorded',
    Generated: () => 'generated',
    Witness: () => 'witness',
  })

export const claimFails = (status: ClaimStatus, strict: boolean): boolean =>
  ClaimStatus.$match(status, {
    Refuted: () => true,
    Tested: ({ passed }) => !passed,
    Unsupported: () => strict,
    Unimplemented: () => strict,
    Unknown: ({ allowedReason }) => strict && Option.isNone(allowedReason),
    Proven: () => false,
    Trusted: () => false,
  })

/** Run `History.verify` over attached histories under a clamped timeout budget. */
export const verifyAttachedHistories = (
  machine: unknown,
  histories: ReadonlyArray<IndexedHistory>,
  budget: VerifyBudgetState,
): Effect.Effect<{
  readonly claims: ReadonlyArray<{ readonly claim: string; readonly status: ClaimStatus }>
  readonly verified: ReadonlyArray<{ readonly label: string; readonly history: IndexedHistory }>
}> =>
  Effect.gen(function* () {
    const claims: Array<{ readonly claim: string; readonly status: ClaimStatus }> = []
    const verified: Array<{ readonly label: string; readonly history: IndexedHistory }> = []
    for (let hi = 0; hi < histories.length; hi++) {
      const h = histories[hi]!
      const claim = `history:${hi}`
      const label = `attached:${historyModeLabel(h)}:${hi}`
      const hTimeout = budget.nextTimeout()
      if (Option.isNone(hTimeout)) {
        claims.push({ claim, status: timeoutClaimStatus(claim) })
        continue
      }
      const timed = yield* History.verify(
        machine as History.AnyMachine,
        h as unknown as History.Decoded<History.AnyMachine>,
        History.runner,
        { budget: budget.historyBudget },
      ).pipe(Effect.timeoutOption(Duration.millis(hTimeout.value)))
      if (Option.isNone(timed)) {
        budget.timedOut = true
        claims.push({ claim, status: timeoutClaimStatus(claim) })
        continue
      }
      const ok = History.passed(timed.value)
      claims.push({
        claim,
        status: ClaimStatus.Tested({
          histories: [label],
          seeds: [],
          passed: ok,
          detail: ok ? Option.none() : Option.some(timed.value.run._tag),
        }),
      })
      if (ok) verified.push({ label, history: h })
    }
    return { claims, verified }
  })
