/**
 * Replaying (`History.replay`) and slicing (`History.cut`) run-produced
 * histories without running any rule.
 *
 * Both accept only `Recorded<M>` and `Generated<M>` constructed in-process:
 * `Decoded<M>`, `Authored<M>`, `Witness<M>`, `Verified<M>`, and plain object
 * literals are compile errors.
 */
import { Match, Option, Redacted, Result, type SchemaAST } from 'effect'
import { readHeld } from './build.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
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

/**
 * Deep-clone and freeze values reading each own enumerable property once,
 * cloning `Date`, `URL`, `Option`, `Array`, `Map`, and `Set`, and converting
 * any other object (including non-plain prototypes) into a fresh frozen plain
 * object while preserving immutable `Redacted` and `HeldList` references.
 */
const deepFreezeClone = (value: unknown, seen = new Map<object, unknown>()): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (Redacted.isRedacted(value) || isHeldList(value)) return value
  const existing = seen.get(value)
  if (existing !== undefined) return existing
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

const ROWS_OVER_TAGS = new Set<Node.RowsOver['_tag']>(['List', 'Related'])
const NODE_TAGS = new Set<Node.Node['_tag']>([
  'Lit',
  'Path',
  'Call',
  'If',
  'Match',
  'Opaque',
  'Rows',
])

const snapshotRowsOver = (over: unknown, seen: Map<object, unknown>): Node.RowsOver => {
  if (over === null || typeof over !== 'object') return over as Node.RowsOver
  const raw = over as Readonly<Record<string, unknown>>
  const tag = raw._tag
  if (typeof tag !== 'string' || !ROWS_OVER_TAGS.has(tag as Node.RowsOver['_tag'])) {
    return deepFreezeClone(over, seen) as Node.RowsOver
  }
  return Object.freeze(
    Node.RowsOver.$match({ ...raw, _tag: tag } as Node.RowsOver, {
      List: ({ list }) => Node.RowsOver.List({ list: snapshotNode(list, seen) }),
      Related: ({ of: ofNode, relation, ref, id, cardinality }) =>
        Node.RowsOver.Related({
          of: snapshotNode(ofNode, seen),
          relation,
          ...(ref !== undefined ? { ref } : {}),
          ...(id !== undefined ? { id } : {}),
          ...(cardinality !== undefined ? { cardinality } : {}),
        }),
    }),
  )
}

const readOption = <A>(value: unknown): Option.Option<A> => {
  if (value === null || typeof value !== 'object' || value instanceof Set) return Option.none()
  const held = readHeld(value)
  return held !== value && held !== null ? Option.some(held as A) : Option.none()
}

const snapshotNode = (node: unknown, seen = new Map<object, unknown>()): Node.Node => {
  if (node === null || typeof node !== 'object') return node as Node.Node
  const existing = seen.get(node)
  if (existing !== undefined) return existing as Node.Node
  const raw = node as Readonly<Record<string, unknown>>
  const tag = raw._tag
  if (typeof tag !== 'string' || !NODE_TAGS.has(tag as Node.Node['_tag'])) {
    return deepFreezeClone(node, seen) as Node.Node
  }
  const snap = { ...raw, _tag: tag } as Node.Node
  const labelProp = snap.label !== undefined ? { label: snap.label } : {}
  const out = Node.$match(snap, {
    Lit: ({ value }) => Node.Lit({ value: deepFreezeClone(value, seen), ...labelProp }),
    Path: ({ segments, ast, bound, set, root, forms }) =>
      Node.Path({
        segments: deepFreezeClone(segments, seen) as ReadonlyArray<string>,
        ast: readOption<SchemaAST.AST>(ast),
        ...(bound !== undefined ? { bound } : {}),
        ...(set !== undefined ? { set } : {}),
        ...(root !== undefined ? { root } : {}),
        ...(forms !== undefined ? { forms: Object.freeze([...forms]) } : {}),
        ...labelProp,
      }),
    Call: ({ op, args }) =>
      Node.Call({
        op,
        args: Array.isArray(args)
          ? Object.freeze(args.map(a => snapshotNode(a, seen)))
          : Object.freeze([]),
        ...labelProp,
      }),
    If: ({ cond, then: thenNode, otherwise }) =>
      Node.If({
        cond: snapshotNode(cond, seen),
        then: snapshotNode(thenNode, seen),
        otherwise: snapshotNode(otherwise, seen),
        ...labelProp,
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on: snapshotNode(on, seen),
        cases: Array.isArray(cases)
          ? Object.freeze(
              cases.map(c =>
                Array.isArray(c)
                  ? (Object.freeze([c[0] as string, snapshotNode(c[1], seen)]) as readonly [
                      string,
                      Node.Node,
                    ])
                  : (deepFreezeClone(c, seen) as readonly [string, Node.Node]),
              ),
            )
          : Object.freeze([]),
        otherwise: Option.map(readOption<unknown>(otherwise), o => snapshotNode(o, seen)),
        ...labelProp,
      }),
    Opaque: ({ name, reads, run }) =>
      Node.Opaque({
        name,
        reads: Option.map(
          readOption<unknown>(reads),
          r => deepFreezeClone(r, seen) as ReadonlyArray<ReadonlyArray<string>>,
        ),
        run,
        ...labelProp,
      }),
    Rows: ({ fold, over, where, value, set, op, binder }) =>
      Node.Rows({
        fold,
        over: snapshotRowsOver(over, seen),
        where: Option.map(readOption<unknown>(where), w => snapshotNode(w, seen)),
        value: Option.map(readOption<unknown>(value), v => snapshotNode(v, seen)),
        set: Array.isArray(set)
          ? Object.freeze(
              set.map(s =>
                Array.isArray(s)
                  ? (Object.freeze([s[0] as string, snapshotNode(s[1], seen)]) as readonly [
                      string,
                      Node.Node,
                    ])
                  : (deepFreezeClone(s, seen) as readonly [string, Node.Node]),
              ),
            )
          : Object.freeze([]),
        ...(op !== undefined ? { op } : {}),
        binder,
        ...labelProp,
      }),
  })
  Object.freeze(out)
  seen.set(node, out)
  return out
}

const snapshotExpr = (expr: unknown): unknown => {
  const node =
    typeof expr === 'object' && expr !== null
      ? snapshotNode((expr as Readonly<Record<string, unknown>>).node)
      : undefined
  return Object.freeze(wrap(node as Node.Node))
}

const snapshotAuthoredEntry = (entry: unknown): unknown => {
  if (entry === null || typeof entry !== 'object') return deepFreezeClone(entry)
  const raw = entry as Readonly<Record<string, unknown>>
  const command = deepFreezeClone(raw.command)
  const exp = raw.expect
  if (exp !== null && typeof exp === 'object') {
    const expRec = exp as Readonly<Record<string, unknown>>
    // tag-check: open — snapshotting an untrusted Expectation object at the verify boundary
    if (expRec._tag === 'Admitted') {
      const predsRaw = expRec.predicates
      const predicates = Object.freeze(Array.isArray(predsRaw) ? predsRaw.map(snapshotExpr) : [])
      const emitted = deepFreezeClone(expRec.emitted)
      return Object.freeze({
        command,
        expect: Object.freeze({ _tag: 'Admitted' as const, predicates, emitted }),
      })
    }
  }
  return Object.freeze({ command, expect: deepFreezeClone(exp) })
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
 * Deeply snapshot a history into a frozen plain value once at entry to `verify`,
 * preventing both synchronous getter TOCTOU and async mutation TOCTOU.
 */
export const snapshotHistory = <M extends AnyMachine>(
  history: History<M> | Decoded<M>,
): Decoded<M> => {
  const raw = history as Decoded<M>
  const start = deepFreezeClone(raw.start)
  const base = Match.valueTags(raw, {
    Authored: h => {
      const invRaw = h.invariants
      const entRaw = h.entries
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
      entries: deepFreezeClone(h.entries),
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
      entries: deepFreezeClone(h.entries),
    }),
    Witness: h => ({
      _tag: 'Witness' as const,
      format: h.format,
      mode: h.mode,
      pins: deepFreezeClone(h.pins) as Pins,
      claim: snapshotWitnessClaim(h.claim),
      reached: h.reached,
      start,
      entries: deepFreezeClone(h.entries),
    }),
  })
  return Object.freeze(base) as unknown as Decoded<M>
}
