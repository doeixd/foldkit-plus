/**
 * Replaying (`History.replay`) and slicing (`History.cut`) run-produced
 * histories without running any rule.
 *
 * Both accept only `Recorded<M>` and `Generated<M>` constructed in-process:
 * `Decoded<M>`, `Authored<M>`, `Witness<M>`, `Verified<M>`, and plain object
 * literals are compile errors.
 */
import { BigDecimal, Match, Option, Result, type Schema, SchemaAST } from 'effect'
import { isEffectDecimal, isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import { rebuilt } from './schemaRebuild.js'
import { checkerOf } from './wholeCheck.js'
import { heldOption } from './heldOption.js'
import { isRefusal } from './nodeOps.js'
import { setListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { applyObserved } from './transitionObserve.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import { classFields, mapOf, representationOf } from './wholeCheckForms.js'
import { copyArrayOnce, makeSnapshotExpr } from './historyBudget.js'
import { childElementAst, childFieldAst, symbolKeysOf } from './historyEscape.js'
import { encodeWriteWire } from './historyEntryEncode.js'
import { placesIn } from './historySecretsWritten.js'
import { decodeWriteWire, withoutSecret } from './historyValueCodec.js'
import { isStandIn } from './redactedStandIn.js'
import { writeValueAst } from './historyFlow.js'
import {
  armAstsOf,
  findClassMatchInUnion,
  findKeyedRowAstForList,
  restoreClassStrict,
  type ArmSnapshotAsts,
} from './historySnapshot.js'
import {
  brandHistory,
  isBrandedHistory,
  ReplayError,
  type AnyMachine,
  type AuthoredCommand,
  type Decoded,
  type Generated,
  type History,
  type Pins,
  type Recorded,
  type Replayable,
  type StateOf,
} from './historyTypes.js'
import { stopStringPathAtRedacted } from './historyWire.js'

/** Whether `value` holds a secret whose content is gone. */
export const holdsStandIn = (value: unknown): boolean => placesIn(value, isStandIn).length > 0

/**
 * `state` with the writes of an entry applied. A secret whose content they do not hold is
 * absent there, as where the history was written as a text and read back. It throws on a write that does not fit.
 */
export const applyRecorded = <S>(
  schema: Schema.Codec<S, unknown, unknown, unknown>,
  state: S,
  writes: ReadonlyArray<ObservedWrite>,
): S => {
  const absent = holdsStandIn(writes)
    ? writes.map(write =>
        withoutSecret(
          // cast: an encoded write has the shape of a write
          Result.getOrThrow(
            decodeWriteWire(
              schema.ast,
              encodeWriteWire(schema.ast, write) as unknown as ObservedWrite,
            ),
          ),
        ),
      )
    : writes
  return applyObserved(state, absent, { schema })
}

const replayPrefix = <M extends AnyMachine>(
  machine: M,
  history: Replayable<M>,
  count: number,
): Result.Result<StateOf<M>, ReplayError> => {
  if (!isBrandedHistory(history)) {
    return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
  }
  if (history._tag !== 'Recorded' && history._tag !== 'Generated') {
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  }
  if (history._tag === 'Recorded' && Option.isSome(history.previous)) {
    return Result.fail(new ReplayError({ reason: 'has-previous', at: [] }))
  }
  let current: StateOf<M> = history.start
  const stateAst = machine.stateSchema.ast
  for (let i = 0; i < count; i++) {
    const entry = history.entries[i]!
    if (entry.command._tag === 'Rejected' || entry.outcome._tag === 'Refused') continue
    const { writes } = entry.outcome
    if (writes.length === 0) continue
    try {
      current = applyRecorded(machine.stateSchema, current, writes)
    } catch {
      const firstPath = writes[0]?.path ?? []
      return Result.fail(
        new ReplayError({
          reason: 'write-failed',
          entry: i,
          at: stopStringPathAtRedacted(stateAst, firstPath),
        }),
      )
    }
  }
  return Result.succeed(current)
}

/**
 * Rebuild the state of `machine` by folding every admitted entry's observed
 * writes onto `history.start`, without running any transition rule. A write
 * holds no secret's content, so a secret a step wrote is absent in the state.
 *
 * Accepts only an in-process `Recorded<M>` (with `previous: Option.none()`)
 * or `Generated<M>` history. Returns a typed `ReplayError` (with places
 * stopped at redacted ancestors) if a write does not fit.
 */
export const replay = <M extends AnyMachine>(
  machine: M,
  history: Replayable<M>,
): Result.Result<StateOf<M>, ReplayError> => replayPrefix(machine, history, history.entries.length)

/**
 * Return the suffix of `history` after its first `n` entries, starting at the
 * state `replay` reaches after entry `n - 1`. Fails with `ReplayError` if `n`
 * is negative, non-integer, or past the end.
 */
export const cut = <M extends AnyMachine, H extends Replayable<M>>(
  machine: M,
  history: H,
  n: number,
): Result.Result<H, ReplayError> => {
  if (!isBrandedHistory(history)) {
    return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
  }
  if (history._tag !== 'Recorded' && history._tag !== 'Generated') {
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  }
  if (!Number.isInteger(n) || n < 0 || n > history.entries.length) {
    return Result.fail(new ReplayError({ reason: 'out-of-range', at: [] }))
  }
  return Result.map(replayPrefix(machine, history, n), nextStart => {
    if (history._tag === 'Recorded') {
      const next: Recorded<M> = brandHistory({
        _tag: 'Recorded' as const,
        format: history.format,
        mode: history.mode,
        pins: history.pins,
        previous: Option.none(),
        start: nextStart,
        entries: history.entries.slice(n),
      })
      return next as H
    }
    const next: Generated<M> = brandHistory({
      _tag: 'Generated' as const,
      format: history.format,
      mode: history.mode,
      pins: history.pins,
      seed: history.seed,
      bounds: history.bounds,
      assumptions: history.assumptions,
      start: nextStart,
      entries: history.entries.slice(n),
    })
    return next as H
  })
}

/**
 * Deep-clone and freeze values reading each own enumerable property once,
 * integrating schema-aware `BigDecimal`, `Schema.Class`, and `Keyed` restoration
 * directly into the immutable snapshot boundary (failing loudly on refusal — H2/M2/L2).
 */
const deepFreezeClone = (
  value: unknown,
  seen = new Map<object, unknown>(),
  ast?: SchemaAST.AST,
): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (isEffectRedacted(value)) return value
  const cur = ast !== undefined && SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (isHeldList(value)) {
    const rowAst = cur !== undefined ? findKeyedRowAstForList(cur, value.keyField) : undefined
    if (cur !== undefined && rowAst === undefined) {
      throw new Error('[metakit/history] keyed list does not match declared schema')
    }
    const rows = value.toArray()
    const cloned: Array<unknown> = []
    for (let i = 0; i < rows.length; i++) cloned.push(deepFreezeClone(rows[i], seen, rowAst))
    const rebuilt = value.rebuild(cloned)
    if (isRefusal(rebuilt)) {
      throw new Error('[metakit/history] keyed list restoration refused')
    }
    return rebuilt
  }
  const existing = seen.get(value)
  if (existing !== undefined) return existing
  if (isEffectDecimal(value)) {
    const out = Object.freeze(BigDecimal.normalize(BigDecimal.make(value.value, value.scale)))
    seen.set(value, out)
    return out
  }
  if (value instanceof Date) {
    const out = new Date(value.getTime())
    seen.set(value, out)
    return out
  }
  if (value instanceof URL) {
    const out = new URL(value.href)
    seen.set(value, out)
    return out
  }
  const option = heldOption(value)
  if (Option.isSome(option)) {
    const optAst = cur !== undefined ? Option.getOrUndefined(optionInner(cur)) : undefined
    const cloned = Option.map(option.value, held => deepFreezeClone(held, seen, optAst))
    seen.set(value, cloned)
    return cloned
  }
  if (Array.isArray(value)) {
    const out: Array<unknown> = []
    seen.set(value, out)
    for (let i = 0; i < value.length; i++) {
      out.push(
        deepFreezeClone(value[i], seen, cur !== undefined ? childElementAst(cur, i) : undefined),
      )
    }
    return Object.freeze(out)
  }
  if (value instanceof Map) {
    const mapInfo = cur !== undefined ? Option.getOrUndefined(mapOf(cur)) : undefined
    const out = new Map<unknown, unknown>()
    seen.set(value, out)
    for (const [k, v] of value.entries()) {
      out.set(deepFreezeClone(k, seen, mapInfo?.key), deepFreezeClone(v, seen, mapInfo?.value))
    }
    return out
  }
  if (value instanceof Set) {
    const setInfo =
      cur !== undefined && SchemaAST.isDeclaration(cur)
        ? representationOf(cur) === 'effect/schema/ReadonlySet'
          ? cur.typeParameters[0]
          : Option.getOrUndefined(setListOf(cur))?.element
        : undefined
    const out = new Set<unknown>()
    seen.set(value, out)
    for (const item of value.values()) out.add(deepFreezeClone(item, seen, setInfo))
    return out
  }
  if (cur !== undefined && SchemaAST.isDeclaration(cur)) {
    const cls = classFields(cur)
    if (Option.isSome(cls)) {
      const fieldsObj = deepFreezeClone(value, new Map(seen), cls.value)
      const restored = restoreClassStrict(cur, fieldsObj)
      seen.set(value, restored)
      return restored
    }
  }
  if (cur !== undefined && SchemaAST.isUnion(cur)) {
    const matchedClass = findClassMatchInUnion(cur, value)
    if (matchedClass !== undefined) {
      const fieldsObj = deepFreezeClone(value, new Map(seen), matchedClass.fields)
      const restored = restoreClassStrict(matchedClass.decl, fieldsObj)
      seen.set(value, restored)
      return restored
    }
  }
  // Its keys are not all that an object of another kind holds: it stays itself, and is compared as one.
  const proto: unknown = Object.getPrototypeOf(value)
  const declared = cur !== undefined && SchemaAST.isObjects(cur)
  if (!declared && proto !== Object.prototype && proto !== null) return value
  const out: Record<PropertyKey, unknown> = {}
  seen.set(value, out)
  const rec = value as Readonly<Record<PropertyKey, unknown>>
  for (const k of Object.keys(rec)) {
    const childAst = cur !== undefined ? childFieldAst(cur, k) : undefined
    const cloned = deepFreezeClone(rec[k], seen, childAst)
    if (k === '__proto__') {
      Object.defineProperty(out, k, {
        value: cloned,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    } else {
      out[k] = cloned
    }
  }
  // No text holds one, but a history that is only run does, and its step reads it.
  for (const key of symbolKeysOf(value)) {
    out[key] = deepFreezeClone(rec[key], seen, cur && childFieldAst(cur, key))
  }
  return Object.freeze(out)
}

const snapshotExpr = makeSnapshotExpr(deepFreezeClone)

/** A runner gets its own copy of the command, including mutable input and supplied values. */
export function snapshotCommand<M extends AnyMachine>(
  rawCmd: AuthoredCommand<M>,
  machine: M,
  armCache: Map<string, ArmSnapshotAsts>,
): { readonly command: AuthoredCommand<M>; readonly armTag: string | undefined }
export function snapshotCommand(
  rawCmd: unknown,
  machine: AnyMachine | undefined,
  armCache: Map<string, ArmSnapshotAsts>,
): { readonly command: unknown; readonly armTag: string | undefined }
export function snapshotCommand(
  rawCmd: unknown,
  machine: AnyMachine | undefined,
  armCache: Map<string, ArmSnapshotAsts>,
): { readonly command: unknown; readonly armTag: string | undefined } {
  if (rawCmd === null || typeof rawCmd !== 'object') {
    return { command: deepFreezeClone(rawCmd), armTag: undefined }
  }
  const rec = rawCmd as Readonly<Record<string, unknown>>
  const tag = rec._tag
  // tag-check: open — snapshotting an untrusted Command object at the verify boundary
  if (tag === 'Sent') {
    const arm = rec.arm
    const armTag = typeof arm === 'string' ? arm : undefined
    const asts = armAstsOf(machine, armTag, armCache)
    return {
      command: Object.freeze({
        _tag: 'Sent' as const,
        arm,
        input: deepFreezeClone(rec.input, new Map(), asts?.input),
        supplied: deepFreezeClone(rec.supplied, new Map(), asts?.supplied),
      }),
      armTag,
    }
  }
  return { command: deepFreezeClone(rawCmd), armTag: undefined }
}

const snapshotWriteFrozen = (rawWrite: unknown, stateAst: SchemaAST.AST | undefined): unknown => {
  if (rawWrite === null || typeof rawWrite !== 'object') return deepFreezeClone(rawWrite)
  const rec = rawWrite as Readonly<Record<string, unknown>>
  const kind = rec.kind
  const path = Object.freeze(copyArrayOnce(rec.path, 'write.path')) as ReadonlyArray<string>
  const key = 'key' in rec ? deepFreezeClone(rec.key) : undefined
  const field = 'field' in rec ? rec.field : undefined
  const index = 'index' in rec ? rec.index : undefined
  const shell = {
    kind,
    path,
    ...(key !== undefined ? { key } : {}),
    ...(field !== undefined ? { field } : {}),
    ...(index !== undefined ? { index } : {}),
  } as ObservedWrite
  const targetAst = stateAst !== undefined ? writeValueAst(stateAst, shell) : undefined
  return Object.freeze(
    'value' in rec ? { ...shell, value: deepFreezeClone(rec.value, new Map(), targetAst) } : shell,
  )
}

const snapshotOutcomeFrozen = (
  rawOut: unknown,
  stateAst: SchemaAST.AST | undefined,
  emittedAst: SchemaAST.AST | undefined,
): unknown => {
  if (rawOut === null || typeof rawOut !== 'object') return deepFreezeClone(rawOut)
  const rec = rawOut as Readonly<Record<string, unknown>>
  // tag-check: open — snapshotting an untrusted Outcome object at the verify boundary
  if (rec._tag === 'Admitted') {
    const rawWrites = copyArrayOnce(rec.writes, 'outcome.writes')
    const rawEmitted = copyArrayOnce(rec.emitted, 'outcome.emitted')
    const writes = Object.freeze(rawWrites.map(w => snapshotWriteFrozen(w, stateAst)))
    const emitted = Object.freeze(
      rawEmitted.map(item => deepFreezeClone(item, new Map(), emittedAst)),
    )
    return Object.freeze({ _tag: 'Admitted' as const, writes, emitted })
  }
  return deepFreezeClone(rawOut)
}

const snapshotWitnessClaim = (claim: unknown): unknown => {
  if (claim !== null && typeof claim === 'object') {
    const rec = claim as Readonly<Record<string, unknown>>
    // tag-check: open — snapshotting an untrusted WitnessClaim object at the verify boundary
    if (rec._tag === 'Predicate') {
      return Object.freeze({ _tag: 'Predicate' as const, expr: snapshotExpr(rec.expr) })
    }
  }
  return deepFreezeClone(claim)
}

/**
 * Deeply snapshot a history into a frozen, schema-restored value once at entry
 * to `verify`, preventing getter TOCTOU, async mutation TOCTOU, and mutable
 * post-verification certificates (Row 298 / H2 / M3 / L2).
 */
export const snapshotHistory = <M extends AnyMachine>(
  history: History<M> | Decoded<M>,
  machine?: M,
): Decoded<M> => {
  const raw = history as Decoded<M>
  const stateAst = machine !== undefined ? SchemaAST.toType(machine.stateSchema.ast) : undefined
  const armCache = new Map<string, ArmSnapshotAsts>()
  const snapshotAuthoredEntry = (entry: unknown): unknown => {
    if (entry === null || typeof entry !== 'object') return deepFreezeClone(entry)
    const entryRec = entry as Readonly<Record<string, unknown>>
    const { command, armTag } = snapshotCommand(entryRec.command, machine, armCache)
    const emittedAst = armAstsOf(machine, armTag, armCache)?.emitted
    const exp = entryRec.expect
    if (exp !== null && typeof exp === 'object') {
      const expRec = exp as Readonly<Record<string, unknown>>
      // tag-check: open — snapshotting an untrusted Expectation object at the verify boundary
      if (expRec._tag === 'Admitted') {
        const predsRaw = copyArrayOnce(expRec.predicates, 'expect.predicates')
        const predicates = Object.freeze(predsRaw.map(snapshotExpr))
        const option = heldOption(expRec.emitted)
        if (Option.isNone(option)) throw new Error('expect.emitted must be an Option')
        const emitted = Option.map(option.value, held =>
          Object.freeze(
            copyArrayOnce(held, 'expect.emitted').map(item =>
              deepFreezeClone(item, new Map(), emittedAst),
            ),
          ),
        )
        return Object.freeze({
          command,
          expect: Object.freeze({ _tag: 'Admitted' as const, predicates, emitted }),
        })
      }
      // tag-check: open — snapshotting an untrusted Expectation object at the verify boundary
      if (expRec._tag === 'Exact') {
        return Object.freeze({
          command,
          expect: Object.freeze({
            _tag: 'Exact' as const,
            outcome: snapshotOutcomeFrozen(expRec.outcome, stateAst, emittedAst),
          }),
        })
      }
    }
    return Object.freeze({ command, expect: deepFreezeClone(exp) })
  }
  const snapshotExactEntry = (entry: unknown): unknown => {
    if (entry === null || typeof entry !== 'object') return deepFreezeClone(entry)
    const entryRec = entry as Readonly<Record<string, unknown>>
    const { command, armTag } = snapshotCommand(entryRec.command, machine, armCache)
    const emittedAst = armAstsOf(machine, armTag, armCache)?.emitted
    return Object.freeze({
      command,
      outcome: snapshotOutcomeFrozen(entryRec.outcome, stateAst, emittedAst),
    })
  }
  const snapshotExactEntries = (entRaw: unknown) =>
    Object.freeze(copyArrayOnce(entRaw, 'entries').map(snapshotExactEntry))

  const start = deepFreezeClone(raw.start, new Map(), stateAst)
  const base = Match.valueTags(raw, {
    Authored: h => {
      const invRaw = copyArrayOnce(h.invariants, 'invariants')
      const entRaw = copyArrayOnce(h.entries, 'entries')
      return {
        _tag: 'Authored' as const,
        format: h.format,
        mode: h.mode,
        start,
        invariants: Object.freeze(Array.isArray(invRaw) ? invRaw.map(snapshotExpr) : []),
        entries: Object.freeze(Array.isArray(entRaw) ? entRaw.map(snapshotAuthoredEntry) : []),
      }
    },
    Recorded: h => ({
      _tag: 'Recorded' as const,
      format: h.format,
      mode: h.mode,
      pins: deepFreezeClone(h.pins) as Pins,
      previous: deepFreezeClone(h.previous),
      start,
      entries: snapshotExactEntries(h.entries),
    }),
    Generated: h => ({
      _tag: 'Generated' as const,
      format: h.format,
      mode: h.mode,
      pins: deepFreezeClone(h.pins) as Pins,
      seed: h.seed,
      bounds: deepFreezeClone(h.bounds),
      assumptions: deepFreezeClone(h.assumptions),
      start,
      entries: snapshotExactEntries(h.entries),
    }),
    Witness: h => ({
      _tag: 'Witness' as const,
      format: h.format,
      mode: h.mode,
      pins: deepFreezeClone(h.pins) as Pins,
      claim: snapshotWitnessClaim(h.claim),
      reached: h.reached,
      start,
      entries: snapshotExactEntries(h.entries),
    }),
  })
  return Object.freeze(base) as unknown as Decoded<M>
}

/**
 * `snapshotHistory` for a run of the history: throws where nothing holds its
 * start to the state Schema. A step holds the state it runs from, so that is
 * a history with no step.
 */
export const startedHistory = <M extends AnyMachine>(
  history: History<M> | Decoded<M>,
  machine: M,
): Decoded<M> => {
  const snapshot = snapshotHistory(history, machine)
  if (
    snapshot.entries.length === 0 &&
    Result.isFailure(checkerOf(rebuilt(machine.stateSchema))(snapshot.start))
  ) {
    throw new Error('[metakit/history] the state Schema does not admit the start')
  }
  return snapshot
}
