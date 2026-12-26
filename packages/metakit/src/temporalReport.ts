/** Evidence of what each owner owed and discharged, and the report over it (`@doeixd/metakit/temporal`). */
import { Data } from 'effect'
import type { Discharge } from './temporalDischarge.js'
import { broke, closes } from './temporalDischarge.js'
import type { WalkObligation } from './temporalObligations.js'
import { WalkResult } from './temporalWalk.js'

/** Where an obligation belongs: `owner` names the machine or protocol, `where` the place that declared it. */
export interface Scope {
  readonly owner: string
  /** `file:line` of the declaring code; read from the call stack when left out. */
  readonly where?: string
}

/** An obligation no walk that held covers, and why it is open. */
export interface OpenObligation {
  readonly owner: string
  readonly where: string
  readonly obligation: WalkObligation
  readonly why: string
}

/** An obligation a walk covers, and what the walk found. */
export interface DischargedObligation {
  readonly owner: string
  readonly where: string
  readonly obligation: WalkObligation
  readonly discharge: Discharge
}

/**
 * Whether a walk checked a pair decided without a test, and what it found.
 * Plain data, so `Evidence` keeps it across `structuredClone` (a worker or a
 * process): an Effect `Option` loses what it is there, and a refuted decision
 * read back would count as unrefuted.
 */
export type PairCheck = Data.TaggedEnum<{
  readonly Unchecked: {}
  readonly Walked: { readonly result: WalkResult }
}>
export const PairCheck = Data.taggedEnum<PairCheck>()

/** A pair decided without a test, why, and whether a walk checked the decision. */
export interface DecidedPair {
  readonly owner: string
  readonly where: string
  readonly name: string
  readonly reason: string
  readonly checked: PairCheck
}

/** What some evidence shows: open and discharged obligations, and the pairs decided without a test. */
export interface ObligationReport {
  readonly open: ReadonlyArray<OpenObligation>
  readonly discharged: ReadonlyArray<DischargedObligation>
  readonly decided: ReadonlyArray<DecidedPair>
  /** The decided pairs a walk showed the two orders of to differ (state, records or refusals): each is a wrong decision. */
  readonly refuted: ReadonlyArray<DecidedPair>
  /** No obligation is open and no decision is refuted. */
  readonly ok: boolean
  /** The report as text: open first, then discharged, then decided with the reason. */
  readonly format: () => string
}

/**
 * One owner's account of its obligations, as plain data: what it owes, the
 * walks that ran for them, and the pairs it decided without a test. Made by
 * `evidence`; `report` reads any number of them.
 */
export interface Evidence {
  readonly owner: string
  /** `file:line` of the code that made it. */
  readonly where: string
  readonly owed: ReadonlyArray<WalkObligation>
  readonly discharges: ReadonlyArray<Discharge>
  /** The pairs decided without a test: the rule that decided each, and whether a walk checked it. */
  readonly decided: ReadonlyArray<{
    readonly name: string
    readonly reason: string
    readonly checked: PairCheck
  }>
}

/** The first frame of the call stack outside metakit itself, as `file:line`. */
const callerOf = (): string => {
  const frame = (new Error().stack ?? '')
    .split('\n')
    .slice(1)
    .find(
      line => !/[\\/]metakit[\\/](?:src|dist)[\\/]/.test(line) && !line.includes('node:internal'),
    )
  return /([^\s()]+:\d+):\d+\)?\s*$/.exec(frame ?? '')?.[1]?.replace(/^file:\/+/, '') ?? 'unknown'
}

const describeResult = (result: WalkResult): string =>
  WalkResult.$match(result, {
    Held: ({ seed, runs }) => `held over ${runs} runs from seed ${seed}`,
    Unwitnessed: ({ seed, reason }) => `compared nothing from seed ${seed}: ${reason}`,
    Broken: ({ seed, minimal, reason }) =>
      `broke at seed ${seed} in the order ${minimal.join(', ')}: ${reason}`,
  })

const describeDischarge = ({ result, coverage }: Discharge): string => {
  if (coverage === undefined) return describeResult(result)
  const [first, second] = coverage.steps
  return `${describeResult(result)} (sampled orders: ${first} before ${second}: ${coverage.forward}; ${second} before ${first}: ${coverage.reverse})`
}

/** The case a walk found where the order matters: its seed, and what differed. */
const describeAnswer = (result: WalkResult): string =>
  WalkResult.$match(result, {
    Held: () => 'the walk held',
    Unwitnessed: ({ reason }) => `the walk compared nothing: ${reason}`,
    Broken: ({ seed, reason }) => `seed ${seed}: ${reason}`,
  })

/**
 * The walks of `account` by the obligation each names. Throws, naming `by`, for
 * a name the account lists twice (owed or decided) and for a walk of a name it
 * does not owe.
 */
const walksOf = (account: Evidence, by: string): ReadonlyMap<string, ReadonlyArray<Discharge>> => {
  const listed = new Set<string>()
  for (const { name } of [...account.owed, ...account.decided]) {
    if (listed.has(name)) {
      throw new Error(`[metakit] Temporal.${by}: ${account.owner} lists "${name}" twice`)
    }
    listed.add(name)
  }
  const walks = new Map<string, Array<Discharge>>(account.owed.map(({ name }) => [name, []]))
  for (const discharge of account.discharges) {
    const found = walks.get(discharge.obligation)
    if (found === undefined) {
      throw new Error(
        `[metakit] Temporal.${by}: ${account.owner} owes no obligation "${discharge.obligation}"`,
      )
    }
    found.push(discharge)
  }
  return walks
}

/** A walk's result rebuilt from its declared fields. */
const walkResultOf = (result: WalkResult): WalkResult =>
  WalkResult.$match(result, {
    Held: ({ seed, runs }) => WalkResult.Held({ seed, runs }),
    Unwitnessed: ({ seed, reason }) => WalkResult.Unwitnessed({ seed, reason }),
    Broken: ({ seed, interleaving, minimal, reason }) =>
      WalkResult.Broken({ seed, interleaving: [...interleaving], minimal: [...minimal], reason }),
  })

/**
 * One owner's account of its obligations, as a value: what it `owed`, the
 * walks that ran for them (`discharges`, any number per obligation) and the
 * pairs it `decided` without a test. Throws for a name listed twice and for a
 * discharge of a name `owed` does not list. `where` is read from the call
 * stack when `scope` leaves it out.
 */
export const evidence = <Name extends string, Over extends string>(
  scope: Scope,
  account: {
    readonly owed: ReadonlyArray<WalkObligation<Name, Over>>
    readonly discharges?: ReadonlyArray<Discharge<NoInfer<Name>>>
    readonly decided?: ReadonlyArray<{
      readonly name: string
      readonly reason: string
      readonly checked?: WalkResult
    }>
  },
): Evidence => {
  // Built from the declared fields alone, so whatever else a caller's objects carry
  // (a callback, a class instance) never stops the evidence crossing `structuredClone`.
  const made: Evidence = {
    owner: scope.owner,
    where: scope.where ?? callerOf(),
    owed: account.owed.map(({ kind, detail, name, over, eitherOrder }) => ({
      kind,
      detail,
      name,
      over: [...over],
      ...(eitherOrder === undefined ? {} : { eitherOrder }),
    })),
    discharges: (account.discharges ?? []).map(({ obligation, result, answer, coverage }) => ({
      obligation,
      result: walkResultOf(result),
      ...(answer === undefined ? {} : { answer }),
      ...(coverage === undefined
        ? {}
        : {
            coverage: {
              steps: [coverage.steps[0], coverage.steps[1]] as const,
              forward: coverage.forward,
              reverse: coverage.reverse,
            },
          }),
    })),
    decided: (account.decided ?? []).map(({ name, reason, checked }) => ({
      name,
      reason,
      checked:
        checked === undefined
          ? PairCheck.Unchecked()
          : PairCheck.Walked({ result: walkResultOf(checked) }),
    })),
  }
  walksOf(made, 'evidence')
  return made
}

/**
 * What `evidence` shows, together: each obligation is open while a walk of it
 * broke or none closes it, whatever order the walks ran in, and a decided pair
 * whose check broke is refuted. Throws when two values share an owner and a
 * name, naming both places. The report reads only what it is given.
 */
export const report = (...evidence: ReadonlyArray<Evidence>): ObligationReport => {
  const placed = new Map<string, string>()
  const open: Array<OpenObligation> = []
  const discharged: Array<DischargedObligation> = []
  const all: Array<DecidedPair> = []
  for (const account of evidence) {
    const { owner, where } = account
    const scope = { owner, where }
    const claim = (name: string): void => {
      const key = `${owner}\u0000${name}`
      const before = placed.get(key)
      if (before !== undefined) {
        throw new Error(
          `[metakit] Temporal.report: ${owner} declares "${name}" at ${before} and again at ${where}`,
        )
      }
      placed.set(key, where)
    }
    const shown = walksOf(account, 'report')
    for (const { name, reason, checked } of account.decided) {
      claim(name)
      all.push({ ...scope, name, reason, checked })
    }
    for (const obligation of account.owed) {
      claim(obligation.name)
      const walks = shown.get(obligation.name) ?? []
      const failure = broke(walks)
      if (failure !== undefined) {
        open.push({ ...scope, obligation, why: describeDischarge(failure) })
        continue
      }
      const closing = walks.reduce<Discharge | undefined>(
        (found, walk) => (closes(obligation, walk) ? walk : found),
        undefined,
      )
      if (closing !== undefined) {
        discharged.push({ ...scope, obligation, discharge: closing })
        continue
      }
      const last = walks.at(-1)
      open.push({
        ...scope,
        obligation,
        why: last === undefined ? 'no walk has covered it' : describeDischarge(last),
      })
    }
  }
  const refuted = all.filter(({ checked }) =>
    PairCheck.$match(checked, {
      Unchecked: () => false,
      Walked: ({ result }) => WalkResult.$is('Broken')(result),
    }),
  )
  const lines = (title: string, rows: ReadonlyArray<string>) =>
    [`${title} (${rows.length})`, ...rows.map(row => `  ${row}`)].join('\n')
  return {
    open,
    discharged,
    decided: all,
    refuted,
    ok: open.length === 0 && refuted.length === 0,
    format: () =>
      [
        lines(
          'open',
          open.map(
            ({ owner, obligation, where, why }) =>
              `${owner} ${obligation.name} (declared at ${where}): ${why}`,
          ),
        ),
        lines(
          'discharged',
          discharged.map(({ owner, obligation, discharge }) =>
            discharge.answer === undefined
              ? `${owner} ${obligation.name}: ${describeDischarge(discharge)}`
              : `${owner} ${obligation.name}: the order matters (${describeAnswer(discharge.result)})`,
          ),
        ),
        lines(
          'decided without a test',
          all.map(({ owner, name, reason, checked }) =>
            PairCheck.$match(checked, {
              Unchecked: () => `${owner} ${name}: ${reason}`,
              Walked: ({ result }) =>
                `${owner} ${name}: ${reason}; checked by a walk that ${describeResult(result)}`,
            }),
          ),
        ),
        ...(refuted.length === 0
          ? []
          : [
              lines(
                'decided wrongly (a walk found the two orders differ)',
                refuted.map(({ owner, name, reason }) => `${owner} ${name}: ${reason}`),
              ),
            ]),
      ].join('\n'),
  }
}
