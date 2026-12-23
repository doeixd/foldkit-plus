/**
 * `History.passed`, `History.projectBundleOutcome`, and verification helper
 * routines (comparison, taint tracking, identity checks, witness claim checks).
 */
import { Effect, Match, Option, Redacted, Result, Schema, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import { absenceOf } from './build.js'
import { readable } from './nodeText.js'
import * as Footprint from './footprint.js'
import type { Digest } from './hash.js'
import { signaturesOf } from './indexSignatures.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { schemaFingerprint } from './schemaInterface.js'
import { transitionFingerprint } from './transitionHash.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { mapOf } from './wholeCheckForms.js'
import { collectRedactedPaths } from './historyFlow.js'
import { nodeReadsRedacted } from './redactedFlow.js'
import {
  childElementAst,
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
  MAX_WIRE_DEPTH,
  setOwnSafe,
} from './historyEscape.js'
import { liveDifference, type Reading } from './journalSame.js'
import { isRedactedMarker } from './redactedMarker.js'
import { foreignNamesOf } from './historyRecord.js'
import {
  HistoryDecodeError,
  type AnyMachine,
  type Outcome,
  type Pins,
  type SentCommand,
  type StateOf,
  type WitnessClaim,
} from './historyTypes.js'
import type {
  Difference,
  Verification,
  VerificationIdentity,
  VerificationRun,
} from './historyVerdict.js'
import { sameSegments, stopStringPathAtRedacted, type WhyWire } from './historyWire.js'

/** Strict CI pass check: `Pinned` or `Unpinned` with `Agreed` at `full` fidelity. */
export const passed = <M>(verification: Verification<M>): boolean =>
  (verification.identity._tag === 'Pinned' || verification.identity._tag === 'Unpinned') &&
  verification.run._tag === 'Agreed' &&
  verification.run.fidelity === 'full'

/**
 * How a value a history holds and the one a step answered are unlike: another
 * value, or one of a kind that cannot be looked into, so neither the same nor
 * another.
 */
export type Unlike = 'Differs' | 'Incomparable'

/**
 * None only where every part of both was looked into and is the same. A
 * difference is said before a value that cannot be looked into, wherever each
 * is. No text stands for a value here: a Set, a Map and a bigint have none of
 * their own.
 */
export const answerUnlike = (expected: unknown, actual: unknown): Option.Option<Unlike> => {
  const found = (unread: Reading['unread']): boolean =>
    Option.isSome(liveDifference(expected, actual, { secrets: 'compared', unread }))
  if (!found('apart')) return Option.none()
  return Option.some(found('passed') ? 'Differs' : 'Incomparable')
}

/** What one step's answer was found to be, held against what the history says of it. */
export type Judged =
  Extract<VerificationRun, { readonly _tag: 'Differs' | 'Incomparable' }> extends infer Run
    ? Run extends { readonly entry: unknown }
      ? Omit<Run, 'entry'>
      : never
    : never

/** The one of these that speaks for all: a difference, or else what could not be compared. */
export const judgedOf = (...parts: ReadonlyArray<Option.Option<Judged>>): Option.Option<Judged> => {
  const found = parts.flatMap(part => Option.toArray(part))
  return Option.orElse(Option.fromUndefinedOr(found.find(({ _tag }) => _tag === 'Differs')), () =>
    Option.fromUndefinedOr(found[0]),
  )
}

/** The first emitted record that differs, or else the first that cannot be compared. */
export const compareEmitted = (
  expected: ReadonlyArray<unknown>,
  actual: ReadonlyArray<unknown>,
): Option.Option<Judged> => {
  const shared = Math.min(expected.length, actual.length)
  const at = (index: number): Option.Option<Judged> =>
    Option.map(answerUnlike(expected[index], actual[index]), _tag => ({
      _tag,
      fields: [{ _tag: 'Emitted', index }],
    }))
  return judgedOf(
    ...Array.from({ length: shared }, (_, index) => at(index)),
    expected.length === actual.length
      ? Option.none()
      : Option.some({ _tag: 'Differs', fields: [{ _tag: 'Emitted', index: shared }] }),
  )
}

/** The fields of a state that differ, or else those that cannot be compared; its root where no field says it. */
export const compareStates = (
  expected: unknown,
  actual: unknown,
  stateAst: SchemaAST.AST,
): Option.Option<Judged> =>
  Option.map(answerUnlike(expected, actual), _tag => {
    const unlike = (key: string): boolean =>
      Option.contains(
        answerUnlike(
          (expected as Record<string, unknown>)[key],
          (actual as Record<string, unknown>)[key],
        ),
        _tag,
      )
    const fields =
      isPlainRecord(expected) && isPlainRecord(actual)
        ? [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
            .sort()
            .filter(
              key => Object.hasOwn(expected, key) !== Object.hasOwn(actual, key) || unlike(key),
            )
        : []
    return {
      _tag,
      fields: (fields.length > 0 ? fields.map(key => [key]) : [[]]).map(place => ({
        _tag: 'State' as const,
        place: stopStringPathAtRedacted(stateAst, place),
      })),
    }
  })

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
      const held = readable(value)
      return held === null || isEffectRedacted(held) || isRedactedMarker(held)
    }
    const opt = optionInner(cur)
    if (Option.isSome(opt)) {
      const held = readable(value)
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
      return Object.keys(value).some(k =>
        signaturesOf(cur, k).some(({ type }) => valueHasRedactedForAst(type, value[k], visiting)),
      )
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

export const nodeReadsTainted = (
  node: import('./node.js').Node,
  tainted: ReadonlySet<string>,
): boolean => {
  if (tainted.size === 0) return false
  const paths = [...tainted].map(k => JSON.parse(k) as ReadonlyArray<string>)
  return Option.isSome(nodeReadsRedacted(node, paths))
}

export const nodeReadsPostTainted = (
  node: import('./node.js').Node,
  tainted: ReadonlySet<string>,
): boolean => {
  if (tainted.size === 0) return false
  const paths = [...tainted].flatMap(k => {
    const p = JSON.parse(k) as ReadonlyArray<string>
    return [
      ['state', ...p],
      ['next', ...p],
    ]
  })
  return Option.isSome(nodeReadsRedacted(node, paths))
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
      for (const name of foreignNamesOf(arm)) requiredForeign.add(name)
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
          sameSegments(lastAnswer.why.at, at),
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

/** Single-read snapshot of an untrusted wire object, refusing cycles, depth overflow, and accessors. */
export const snapshotJsonInput = (
  value: unknown,
  depth = 0,
  ancestors = new Set<object>(),
): Result.Result<unknown, HistoryDecodeError> => {
  if (depth > MAX_WIRE_DEPTH) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'depth', detail: 'input exceeds maximum nesting depth' }),
    )
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return Result.succeed(value)
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? Result.succeed(value)
      : Result.fail(
          new HistoryDecodeError({ phase: 'schema', detail: 'non-finite number in JSON wire' }),
        )
  }
  if (typeof value !== 'object') {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'schema',
        detail: `unsupported wire type "${typeof value}"`,
      }),
    )
  }
  if (ancestors.has(value)) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'schema', detail: 'cyclic object in wire input' }),
    )
  }
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      const out: Array<unknown> = []
      for (let i = 0; i < value.length; i++) {
        const desc = Object.getOwnPropertyDescriptor(value, i)
        if (desc !== undefined && ('get' in desc || 'set' in desc)) {
          return Result.fail(
            new HistoryDecodeError({ phase: 'schema', detail: 'accessor property in wire input' }),
          )
        }
        const elem = snapshotJsonInput(
          desc !== undefined ? desc.value : value[i],
          depth + 1,
          ancestors,
        )
        if (Result.isFailure(elem)) return elem
        out.push(elem.success)
      }
      return Result.succeed(out)
    }
    if (!isPlainRecord(value)) {
      return Result.fail(
        new HistoryDecodeError({ phase: 'schema', detail: 'wire object must be a plain record' }),
      )
    }
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (desc === undefined || 'get' in desc || 'set' in desc) {
        return Result.fail(
          new HistoryDecodeError({ phase: 'schema', detail: 'accessor property in wire input' }),
        )
      }
      const sub = snapshotJsonInput(desc.value, depth + 1, ancestors)
      if (Result.isFailure(sub)) return sub
      setOwnSafe(out, key, sub.success)
    }
    return Result.succeed(out)
  } catch {
    return Result.fail(new HistoryDecodeError({ phase: 'schema', detail: 'unreadable wire input' }))
  } finally {
    ancestors.delete(value)
  }
}
