/**
 * Replaying (`History.replay`) and slicing (`History.cut`) run-produced
 * histories without running any rule.
 *
 * Both accept only `Recorded<M>` and `Generated<M>` constructed in-process:
 * `Decoded<M>`, `Authored<M>`, `Witness<M>`, `Verified<M>`, and plain object
 * literals are compile errors.
 */
import { Match, Option, Redacted, Result } from 'effect'
import { readHeld } from './build.js'
import { isHeldList } from './pathStore.js'
import { applyObserved } from './transitionObserve.js'
import {
  brandHistory,
  isBrandedHistory,
  ReplayError,
  type AnyMachine,
  type Decoded,
  type Generated,
  type History,
  type Pins,
  type Recorded,
  type Replayable,
  type StateOf,
} from './historyTypes.js'
import { stopStringPathAtRedacted } from './historyWire.js'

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
      current = applyObserved(current, writes, { schema: machine.stateSchema })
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
 * writes onto `history.start`, without running any transition rule.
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

const isExprLike = (value: object): boolean =>
  Object.hasOwn(value, 'node') &&
  typeof (value as Readonly<Record<string, unknown>>).node === 'object' &&
  'pipe' in value

/**
 * Deep-clone and freeze plain objects, arrays, `Option`, `Map`, and `Set`
 * reading each own enumerable property once, while preserving immutable
 * `Expr`, `Redacted`, and `HeldList` references.
 */
const deepFreezeClone = (value: unknown, seen = new Map<object, unknown>()): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (Redacted.isRedacted(value) || isHeldList(value) || isExprLike(value)) return value
  const existing = seen.get(value)
  if (existing !== undefined) return existing
  if (!(value instanceof Set)) {
    const held = readHeld(value)
    if (held !== value) {
      const cloned = held === null ? Option.none() : Option.some(deepFreezeClone(held, seen))
      seen.set(value, cloned)
      return cloned
    }
  }
  if (Array.isArray(value)) {
    const out: Array<unknown> = []
    seen.set(value, out)
    for (let i = 0; i < value.length; i++) out.push(deepFreezeClone(value[i], seen))
    return Object.freeze(out)
  }
  if (value instanceof Map) {
    const out = new Map<unknown, unknown>()
    seen.set(value, out)
    for (const [k, v] of value.entries()) {
      out.set(deepFreezeClone(k, seen), deepFreezeClone(v, seen))
    }
    return out
  }
  if (value instanceof Set) {
    const out = new Set<unknown>()
    seen.set(value, out)
    for (const item of value.values()) out.add(deepFreezeClone(item, seen))
    return out
  }
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) {
    const out: Record<string, unknown> = {}
    seen.set(value, out)
    const rec = value as Readonly<Record<string, unknown>>
    for (const k of Object.keys(rec)) {
      const cloned = deepFreezeClone(rec[k], seen)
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
    return Object.freeze(out)
  }
  return value
}

const copyPins = (pins: Pins): Pins =>
  Object.freeze({
    stateSchema: pins.stateSchema,
    arms: Object.freeze({ ...pins.arms }),
    foreign: Object.freeze({ ...pins.foreign }),
  })

/**
 * Deeply snapshot a history into a frozen plain value once at entry to `verify`,
 * preventing both synchronous getter TOCTOU and async mutation TOCTOU.
 */
export const snapshotHistory = <M extends AnyMachine>(
  history: History<M> | Decoded<M>,
): Decoded<M> => {
  const raw = history as Decoded<M>
  const entries = deepFreezeClone(raw.entries) as ReadonlyArray<unknown>
  const start = deepFreezeClone(raw.start)
  const base = Match.valueTags(raw, {
    Authored: h => ({
      _tag: 'Authored' as const,
      format: h.format,
      mode: h.mode,
      start,
      invariants: Object.freeze([...h.invariants]),
      entries,
    }),
    Recorded: h => ({
      _tag: 'Recorded' as const,
      format: h.format,
      mode: h.mode,
      pins: copyPins(h.pins),
      previous: h.previous,
      start,
      entries,
    }),
    Generated: h => ({
      _tag: 'Generated' as const,
      format: h.format,
      mode: h.mode,
      pins: copyPins(h.pins),
      seed: h.seed,
      bounds: Object.freeze({ ...h.bounds }),
      assumptions: Object.freeze({ ...h.assumptions }),
      start,
      entries,
    }),
    Witness: h => ({
      _tag: 'Witness' as const,
      format: h.format,
      mode: h.mode,
      pins: copyPins(h.pins),
      claim: deepFreezeClone(h.claim),
      reached: h.reached,
      start,
      entries,
    }),
  })
  return Object.freeze(base) as unknown as Decoded<M>
}
