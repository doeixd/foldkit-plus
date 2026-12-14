/**
 * `History.passed`, `History.witness`, `History.projectBundleOutcome`, and
 * verification helper routines (comparison, taint tracking, identity checks).
 */
import { Effect, Option, Redacted, Result, Schema, SchemaAST } from 'effect'
import * as Footprint from './footprint.js'
import { canonical, type Digest, type Hashable } from './hash.js'
import { isRefusal } from './nodeOps.js'
import { evalNode } from './ops/eval.js'
import { schemaFingerprint } from './schemaInterface.js'
import { transitionFingerprint } from './transitionHash.js'
import { stepObserved } from './transitionObserve.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { collectRedactedPaths } from './historyFlow.js'
import { escapeWireValue, WIRE_REDACTED_ID } from './historyRedact.js'
import { computePins } from './historyRecord.js'
import {
  brandHistory,
  FORMAT,
  WitnessError,
  type AnyMachine,
  type HistoryMode,
  type Outcome,
  type Pins,
  type SentCommand,
  type StateOf,
  type TagOf,
  type Verification,
  type VerificationIdentity,
  type Witness,
  type WitnessClaim,
} from './historyTypes.js'
import { stopStringPathAtRedacted, whyToWire, type WhyWire } from './historyWire.js'

/** Strict CI pass check: `Pinned` or `Unpinned` with `Agreed` at `full` fidelity. */
export const passed = <M>(verification: Verification<M>): boolean =>
  (verification.identity._tag === 'Pinned' || verification.identity._tag === 'Unpinned') &&
  verification.run._tag === 'Agreed' &&
  verification.run.fidelity === 'full'

export const encodeForCompare = (
  codec: Schema.Codec<unknown, unknown> | undefined,
  value: unknown,
): string => {
  const wire = escapeWireValue(
    codec !== undefined ? Schema.encodeSync(codec)(value) : value,
  ) as Hashable
  const canon = canonical(wire)
  return Result.isSuccess(canon) ? canon.success : JSON.stringify(wire)
}

export const sameInMemoryRedacted = (a: unknown, b: unknown): boolean => {
  if (Redacted.isRedacted(a) && Redacted.isRedacted(b)) {
    return Object.is(Redacted.value(a), Redacted.value(b))
  }
  if (Option.isOption(a) && Option.isOption(b)) {
    if (Option.isNone(a) && Option.isNone(b)) return true
    if (Option.isSome(a) && Option.isSome(b)) return sameInMemoryRedacted(a.value, b.value)
    return false
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameInMemoryRedacted(item, b[i]))
  }
  if (isPlainRecord(a) && isPlainRecord(b)) {
    const keys = Object.keys(a)
    if (keys.length !== Object.keys(b).length) return false
    return keys.every(k => Object.hasOwn(b, k) && sameInMemoryRedacted(a[k], b[k]))
  }
  return true
}

export const findDiffPlaces = (
  expected: unknown,
  actual: unknown,
  stateAst: SchemaAST.AST,
  prefix: ReadonlyArray<string> = [],
): ReadonlyArray<ReadonlyArray<string>> => {
  if (isPlainRecord(expected) && isPlainRecord(actual)) {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)])
    const diffs: Array<ReadonlyArray<string>> = []
    for (const k of [...keys].sort()) {
      const ev = expected[k]
      const av = actual[k]
      const ec = canonical(escapeWireValue(ev) as Hashable)
      const ac = canonical(escapeWireValue(av) as Hashable)
      const same =
        Result.isSuccess(ec) && Result.isSuccess(ac)
          ? ec.success === ac.success
          : JSON.stringify(ev) === JSON.stringify(av)
      if (!same) diffs.push(stopStringPathAtRedacted(stateAst, [...prefix, k]))
    }
    if (diffs.length > 0) return diffs
  }
  return [stopStringPathAtRedacted(stateAst, prefix)]
}

export const pathKey = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)

const pathOverlapsTaint = (
  readPath: ReadonlyArray<string>,
  tainted: ReadonlySet<string>,
): boolean => {
  for (const key of tainted) {
    const tPath = JSON.parse(key) as ReadonlyArray<string>
    const len = Math.min(readPath.length, tPath.length)
    let match = true
    for (let i = 0; i < len; i++) {
      const a = readPath[i]!
      const b = tPath[i]!
      if (a !== '*' && b !== '*' && a !== b) {
        match = false
        break
      }
    }
    if (match) return true
  }
  return false
}

export const commandHasRedacted = (
  arm: Transition<unknown, unknown, unknown, unknown>,
  command: { readonly input: unknown; readonly supplied: unknown },
): boolean => {
  const hasRedInSchema = (s: Option.Option<Schema.Top>): boolean =>
    Option.exists(s, sch => collectRedactedPaths(SchemaAST.toType(sch.ast), []).length > 0)
  if (!hasRedInSchema(arm.inputSchema) && !hasRedInSchema(arm.suppliedSchema)) return false
  const hasMarker = (v: unknown): boolean => {
    if (Redacted.isRedacted(v)) return true
    if (Option.isOption(v)) return Option.isNone(v) || hasMarker(v.value)
    if (v === null || v === undefined) return true
    if (isPlainRecord(v)) {
      if (v._id === WIRE_REDACTED_ID) return true
      return Object.values(v).some(hasMarker)
    }
    if (Array.isArray(v)) return v.some(hasMarker)
    return false
  }
  return (
    (hasRedInSchema(arm.inputSchema) && hasMarker(command.input)) ||
    (hasRedInSchema(arm.suppliedSchema) && hasMarker(command.supplied))
  )
}

export const armReadsTainted = (
  arm: Transition<unknown, unknown, unknown, unknown>,
  tainted: ReadonlySet<string>,
): boolean => {
  if (tainted.size === 0) return false
  const fp = Footprint.ofState(Footprint.of(arm))
  return Option.match(Footprint.readPaths(fp.reads), {
    onNone: () => true,
    onSome: paths => paths.some(p => pathOverlapsTaint(p, tainted)),
  })
}

export const writeTargetPaths = (
  writes: ReadonlyArray<ObservedWrite>,
): ReadonlyArray<ReadonlyArray<string>> =>
  writes.map(w =>
    w.kind === 'keyed-field' || w.kind === 'keyed-field-delete'
      ? [...w.path, String(w.key.value), w.field]
      : w.kind === 'keyed-remove' || w.kind === 'keyed-insert'
        ? [...w.path, String(w.key.value)]
        : w.path,
  )

export const clearTaintForWrites = (
  tainted: Set<string>,
  writes: ReadonlyArray<ObservedWrite>,
): void => {
  const targets = writeTargetPaths(writes)
  for (const key of [...tainted]) {
    const tPath = JSON.parse(key) as ReadonlyArray<string>
    for (const wPath of targets) {
      if (wPath.length <= tPath.length && wPath.every((seg, i) => seg === tPath[i])) {
        tainted.delete(key)
        break
      }
    }
  }
}

export const checkIdentity = (
  machine: AnyMachine,
  pins: Pins,
  usedArms: ReadonlyArray<string>,
  foreignIdentities: Readonly<Record<string, Option.Option<string>>>,
): Effect.Effect<
  | { readonly _tag: 'Identity'; readonly identity: VerificationIdentity }
  | {
      readonly _tag: 'Missing'
      readonly arm: string
      readonly hash: Option.Option<Digest<'transition'>>
    },
  never
> =>
  Effect.gen(function* () {
    const allArmTags = [...new Set([...usedArms, ...Object.keys(pins.arms)])].sort()
    for (const tag of allArmTags) {
      if (!Object.hasOwn(machine.transitions, tag)) {
        return { _tag: 'Missing' as const, arm: tag, hash: pins.arms[tag] ?? Option.none() }
      }
    }

    const runningStateHash = yield* schemaFingerprint(machine.stateSchema).pipe(
      Effect.map(Option.some),
      Effect.catch(() => Effect.succeed(Option.none<Digest<'schema'>>())),
    )

    const stateDrift =
      Option.isSome(runningStateHash) && runningStateHash.value !== pins.stateSchema
        ? Option.some({ pinned: pins.stateSchema, running: runningStateHash.value })
        : Option.none()

    const armDrifts: Array<{
      readonly tag: string
      readonly pinned: Option.Option<Digest<'transition'>>
      readonly running: Option.Option<Digest<'transition'>>
    }> = []
    const unhashableArms: Array<string> = []

    for (const tag of allArmTags) {
      const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
      const running = yield* transitionFingerprint(arm).pipe(
        Effect.map(Option.some),
        Effect.catch(() => Effect.succeed(Option.none<Digest<'transition'>>())),
      )
      const pinned = pins.arms[tag] ?? Option.none()
      if (Option.isNone(pinned) && Option.isNone(running)) {
        unhashableArms.push(tag)
      } else if (
        Option.isSome(pinned) !== Option.isSome(running) ||
        (Option.isSome(pinned) && Option.isSome(running) && pinned.value !== running.value)
      ) {
        armDrifts.push({ tag, pinned, running })
      }
    }

    const foreignDrifts: Array<{
      readonly id: string
      readonly pinned: Option.Option<string>
      readonly running: Option.Option<string>
    }> = []
    for (const [id, pinned] of Object.entries(pins.foreign)) {
      const running = foreignIdentities[id] ?? Option.none()
      const same =
        Option.isNone(pinned) && Option.isNone(running)
          ? true
          : Option.isSome(pinned) && Option.isSome(running) && pinned.value === running.value
      if (!same) foreignDrifts.push({ id, pinned, running })
    }

    if (Option.isSome(stateDrift) || armDrifts.length > 0 || foreignDrifts.length > 0) {
      return {
        _tag: 'Identity' as const,
        identity: { _tag: 'Drifted', state: stateDrift, arms: armDrifts, foreign: foreignDrifts },
      }
    }
    if (unhashableArms.length > 0) {
      return { _tag: 'Identity' as const, identity: { _tag: 'Unhashable', arms: unhashableArms } }
    }
    return { _tag: 'Identity' as const, identity: { _tag: 'Pinned' } }
  })

/** Structural shape of a prover witness report (type-only; never loads the solver). */
export interface ProverWitnessInput<State> {
  readonly before: State
  readonly input: unknown
  readonly supplied?: unknown
}

/**
 * Build a branded `Witness<M>` from a prover counterexample, confirming at the
 * reference that the claim actually stands. Fails with `WitnessError` if the
 * step does not break `claim`.
 */
export const witness = <M extends AnyMachine>(
  machine: M,
  arm: M['transitions'][TagOf<M>],
  input: ProverWitnessInput<StateOf<M>>,
  claim: WitnessClaim<M>,
  options?: { readonly mode?: HistoryMode; readonly reached?: boolean },
): Effect.Effect<Witness<M>, WitnessError> =>
  Effect.gen(function* () {
    let tag: TagOf<M> | undefined
    for (const [k, candidate] of Object.entries(machine.transitions)) {
      if (candidate === arm) {
        tag = k as TagOf<M>
        break
      }
    }
    if (tag === undefined) {
      return yield* new WitnessError({ reason: 'no-witness', arm: '<unknown>' })
    }

    const tr = arm as Transition<StateOf<M>, unknown, unknown, unknown>
    const supplied = (input.supplied ?? {}) as Readonly<Record<string, unknown>>
    const stepped = stepObserved(
      tr,
      input.before,
      input.input,
      ...([supplied] as unknown as Parameters<
        typeof stepObserved<StateOf<M>, unknown, unknown, unknown>
      > extends [any, any, any, ...infer Rest]
        ? Rest
        : never),
    )

    let outcome: Outcome<M>
    let stands = false

    if (Result.isFailure(stepped)) {
      const wire = whyToWire(stepped.failure.why, machine.stateSchema.ast)
      if (Result.isFailure(wire)) {
        return yield* new WitnessError({ reason: 'claim-did-not-stand', arm: tag })
      }
      outcome = { _tag: 'Refused', why: wire.success }
      if (claim._tag === 'StateInvariant') {
        stands =
          wire.success._tag === 'Invalid' &&
          wire.success.origin._tag === claim.origin &&
          JSON.stringify(wire.success.at) === JSON.stringify(claim.at)
      }
    } else {
      outcome = {
        _tag: 'Admitted',
        writes: stepped.success.writes,
        emitted: stepped.success.emitted as ReadonlyArray<any>,
      }
      if (claim._tag === 'Ensures' && Option.isSome(tr.ensures)) {
        const val = evalNode(tr.ensures.value.node, {
          state: input.before,
          next: stepped.success.state,
          input: input.input,
          supplied,
        })
        stands = val === false || val === null || isRefusal(val)
      } else if (claim._tag === 'Predicate') {
        const val = evalNode(claim.expr.node, stepped.success.state)
        stands = val === false || val === null || isRefusal(val)
      }
    }

    if (!stands) {
      return yield* new WitnessError({ reason: 'claim-did-not-stand', arm: tag })
    }

    const pins = yield* computePins(machine, [tag]).pipe(
      Effect.mapError(() => new WitnessError({ reason: 'unhashable', arm: tag })),
    )

    const command = { _tag: 'Sent', arm: tag, input: input.input, supplied } as SentCommand<M>

    return brandHistory({
      _tag: 'Witness' as const,
      format: FORMAT,
      mode: options?.mode ?? 'host',
      pins,
      claim,
      reached: options?.reached ?? false,
      start: input.before,
      entries: [{ command, outcome }],
    })
  })

/** Project a one-entry history's outcome into a portable `BundleOutcome`-shaped record. */
export const projectBundleOutcome = <M extends AnyMachine>(
  outcome: Outcome<M>,
):
  | {
      readonly _tag: 'Admitted'
      readonly writes: ReadonlyArray<ObservedWrite>
      readonly emitted: ReadonlyArray<unknown>
    }
  | { readonly _tag: 'Refused'; readonly why: WhyWire } =>
  outcome._tag === 'Admitted'
    ? { _tag: 'Admitted', writes: outcome.writes, emitted: outcome.emitted }
    : { _tag: 'Refused', why: outcome.why }
