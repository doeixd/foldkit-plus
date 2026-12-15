/**
 * `History.passed`, `History.witness`, `History.projectBundleOutcome`, and
 * verification helper routines (comparison, taint tracking, identity checks).
 */
import { Effect, Match, Option, Redacted, Result, Schema, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { absenceOf, readHeld } from './build.js'
import * as Footprint from './footprint.js'
import { canonical, type Digest, type Hashable } from './hash.js'
import { isRefusal } from './nodeOps.js'
import { evalNode } from './ops/eval.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { schemaFingerprint } from './schemaInterface.js'
import { transitionFingerprint, transitionParts } from './transitionHash.js'
import { stepObserved } from './transitionObserve.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { mapOf } from './wholeCheckForms.js'
import { collectRedactedPaths } from './historyFlow.js'
import {
  childElementAst,
  escapeWireValue,
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
  WIRE_REDACTED_ID,
} from './historyEscape.js'
import { collectForeignOps, computePins } from './historyRecord.js'
import {
  brandHistory,
  FORMAT,
  WitnessError,
  type AnyMachine,
  type Decoded,
  type Difference,
  type History,
  type HistoryMode,
  type Outcome,
  type Pins,
  type SentCommand,
  type StateOf,
  type TagOf,
  type Verification,
  type VerificationIdentity,
  type VerificationRun,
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

export const compareEmitted = (
  expected: ReadonlyArray<unknown>,
  actual: ReadonlyArray<unknown>,
): Option.Option<ReadonlyArray<Difference>> => {
  if (expected.length !== actual.length) {
    return Option.some([{ _tag: 'Emitted', index: Math.min(expected.length, actual.length) }])
  }
  for (let i = 0; i < expected.length; i++) {
    if (encodeForCompare(undefined, expected[i]) !== encodeForCompare(undefined, actual[i])) {
      return Option.some([{ _tag: 'Emitted', index: i }])
    }
  }
  return Option.none()
}

export const sameInMemoryRedacted = (a: unknown, b: unknown): boolean => {
  if (Redacted.isRedacted(a) || Redacted.isRedacted(b)) {
    return (
      Redacted.isRedacted(a) &&
      Redacted.isRedacted(b) &&
      Object.is(Redacted.value(a), Redacted.value(b))
    )
  }
  const isObj = (v: unknown): v is object =>
    typeof v === 'object' && v !== null && !(v instanceof Set)
  if (isObj(a) && isObj(b)) {
    const ha = readHeld(a)
    const hb = readHeld(b)
    if (ha !== a && hb !== b) {
      return ha === null && hb === null
        ? true
        : ha !== null && hb !== null && sameInMemoryRedacted(ha, hb)
    }
  }
  if (isHeldList(a) || isHeldList(b)) {
    const la = isHeldList(a) ? a.toArray() : Array.isArray(a) ? a : undefined
    const lb = isHeldList(b) ? b.toArray() : Array.isArray(b) ? b : undefined
    if (la === undefined || lb === undefined) return false
    return la.length === lb.length && la.every((item, i) => sameInMemoryRedacted(item, lb[i]))
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameInMemoryRedacted(item, b[i]))
  }
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false
    for (const [k, va] of a.entries()) {
      if (!b.has(k) || !sameInMemoryRedacted(va, b.get(k))) return false
    }
    return true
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
      if (readPath[i] !== '*' && tPath[i] !== '*' && readPath[i] !== tPath[i]) {
        match = false
        break
      }
    }
    if (match) return true
  }
  return false
}

const valueHasRedactedForAst = (
  ast: SchemaAST.AST,
  value: unknown,
  visiting = new Set<SchemaAST.AST>(),
): boolean => {
  if (visiting.has(ast)) return false
  visiting.add(ast)
  try {
    const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
    if (isRedactedAst(cur) || isOptionOfRedacted(cur) || Option.isSome(isNullOrRedacted(cur))) {
      // Any value (live Redacted, marker, or decoded absence) at a redacted schema position counts as redacted.
      const held = readHeld(value)
      return (
        held === null ||
        Redacted.isRedacted(held) ||
        (isPlainRecord(held) && held._id === WIRE_REDACTED_ID)
      )
    }
    const opt = optionInner(cur)
    if (Option.isSome(opt)) {
      const held = readHeld(value)
      return held !== null && valueHasRedactedForAst(opt.value, held, visiting)
    }
    const map = mapOf(cur)
    if (Option.isSome(map) && value instanceof Map) {
      for (const v of value.values()) {
        if (valueHasRedactedForAst(map.value.value, v, visiting)) return true
      }
      return false
    }
    const keyed = keyedListOf(cur)
    if (Option.isSome(keyed)) {
      const rowAst = keyed.value.list.rest[0]
      if (rowAst !== undefined) {
        const rows = isHeldList(value) ? value.toArray() : Array.isArray(value) ? value : []
        for (let i = 0; i < rows.length; i++) {
          if (valueHasRedactedForAst(rowAst, rows[i], visiting)) return true
        }
      }
      return false
    }
    if (SchemaAST.isObjects(cur) && isPlainRecord(value)) {
      for (const prop of cur.propertySignatures) {
        if (typeof prop.name !== 'string') continue
        // An omitted optionalKey(Redacted) was stripped on decode; treat it as redacted.
        if (absenceOf(prop.type).forms.omitted && isRedactedAst(prop.type)) {
          return true
        }
        if (
          Object.hasOwn(value, prop.name) &&
          valueHasRedactedForAst(prop.type, value[prop.name], visiting)
        ) {
          return true
        }
      }
      if (cur.indexSignatures.length > 0) {
        const valAst = cur.indexSignatures[0]!.type
        for (const k of Object.keys(value)) {
          if (valueHasRedactedForAst(valAst, value[k], visiting)) return true
        }
      }
      return false
    }
    if (SchemaAST.isArrays(cur) && Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const elemAst = childElementAst(cur, i)
        if (elemAst !== undefined && valueHasRedactedForAst(elemAst, value[i], visiting)) {
          return true
        }
      }
      return false
    }
    if (SchemaAST.isUnion(cur)) {
      return cur.types.some(member => valueHasRedactedForAst(member, value, visiting))
    }
    return false
  } finally {
    visiting.delete(ast)
  }
}

export const commandHasRedacted = (
  arm: Transition<unknown, unknown, unknown, unknown>,
  command: { readonly input: unknown; readonly supplied: unknown },
): boolean => {
  const check = (opt: Option.Option<Schema.Top>, v: unknown) =>
    Option.exists(opt, sch => {
      const ast = SchemaAST.toType(sch.ast)
      return collectRedactedPaths(ast, []).length > 0 && valueHasRedactedForAst(ast, v)
    })
  return check(arm.inputSchema, command.input) || check(arm.suppliedSchema, command.supplied)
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
    const ownPin = <A>(
      rec: Readonly<Record<string, Option.Option<A>>>,
      k: string,
    ): Option.Option<A> => (Object.hasOwn(rec, k) ? rec[k]! : Option.none())
    const allArmTags = [...new Set([...usedArms, ...Object.keys(pins.arms)])].sort()
    for (const tag of allArmTags) {
      if (!Object.hasOwn(machine.transitions, tag)) {
        return { _tag: 'Missing' as const, arm: tag, hash: ownPin(pins.arms, tag) }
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
      const pinned = ownPin(pins.arms, tag)
      if (Option.isNone(pinned) && Option.isNone(running)) {
        unhashableArms.push(tag)
      } else if (
        Option.isSome(pinned) !== Option.isSome(running) ||
        (Option.isSome(pinned) && Option.isSome(running) && pinned.value !== running.value)
      ) {
        armDrifts.push({ tag, pinned, running })
      }
    }

    const requiredForeign = new Set<string>(Object.keys(pins.foreign))
    for (const tag of allArmTags) {
      const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
      for (const part of transitionParts({ ...arm, ensures: Option.none() })) {
        collectForeignOps(part.node, requiredForeign)
      }
    }

    const foreignDrifts: Array<{
      readonly id: string
      readonly pinned: Option.Option<string>
      readonly running: Option.Option<string>
    }> = []
    for (const id of [...requiredForeign].sort()) {
      const pinned = ownPin(pins.foreign, id)
      const running = ownPin(foreignIdentities, id)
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

/** Build a branded `Witness<M>` from a prover counterexample, confirming it breaks `claim`. */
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
      stands = Match.valueTags(claim, {
        StateInvariant: () => false,
        Ensures: ({ arm: claimArm }) => {
          if (claimArm !== tag || Option.isNone(tr.ensures)) return false
          const val = evalNode(tr.ensures.value.node, {
            state: input.before,
            next: stepped.success.state,
            input: input.input,
            supplied,
          })
          return val === false || val === null || isRefusal(val)
        },
        Predicate: ({ expr }) => {
          const val = evalNode(expr.node, stepped.success.state)
          return val === false || val === null || isRefusal(val)
        },
      })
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

/** Evaluate whether a `WitnessClaim` still stands on the final step of a verified run. */
export const checkWitnessClaim = <M extends AnyMachine>(
  machine: M,
  claim: WitnessClaim<M>,
  lastAnswer:
    | {
        readonly _tag: 'Admitted'
        readonly next: StateOf<M>
        readonly emitted: ReadonlyArray<unknown>
      }
    | { readonly _tag: 'Refused'; readonly why: WhyWire },
  prevState: StateOf<M>,
  lastCommand: SentCommand<M> | undefined,
  lastIdx: number,
  evalBool: (
    node: import('./node.js').Node,
    env: unknown,
    entry: 'start' | number,
  ) => Result.Result<boolean, VerificationRun>,
): Result.Result<boolean, VerificationRun> =>
  Match.valueTags(claim, {
    StateInvariant: ({ at, origin }) =>
      Result.succeed(
        lastAnswer._tag === 'Refused' &&
          lastAnswer.why._tag === 'Invalid' &&
          lastAnswer.why.origin._tag === origin &&
          JSON.stringify(lastAnswer.why.at) === JSON.stringify(at),
      ),
    Ensures: ({ arm }) => {
      if (lastAnswer._tag !== 'Admitted' || lastCommand === undefined || lastCommand.arm !== arm) {
        return Result.succeed(false)
      }
      const tr = Object.hasOwn(machine.transitions, arm)
        ? (machine.transitions[arm] as Transition<unknown, unknown, unknown, unknown>)
        : undefined
      if (tr === undefined || Option.isNone(tr.ensures)) return Result.succeed(false)
      const env = {
        state: prevState,
        next: lastAnswer.next,
        input: lastCommand.input,
        supplied: lastCommand.supplied,
      }
      return Result.map(evalBool(tr.ensures.value.node, env, lastIdx), ok => !ok)
    },
    Predicate: ({ expr }) =>
      Match.valueTags(lastAnswer, {
        Admitted: ({ next }) => Result.map(evalBool(expr.node, next, lastIdx), ok => !ok),
        Refused: () => Result.succeed(false),
      }),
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
  Match.valueTags(outcome, {
    Admitted: ({ writes, emitted }) => ({ _tag: 'Admitted' as const, writes, emitted }),
    Refused: ({ why }) => ({ _tag: 'Refused' as const, why }),
  })
