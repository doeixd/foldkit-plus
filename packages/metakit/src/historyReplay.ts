/**
 * Replaying (`History.replay`) and slicing (`History.cut`) run-produced
 * histories without running any rule.
 *
 * Both accept only `Recorded<M>` and `Generated<M>` constructed in-process:
 * `Decoded<M>`, `Authored<M>`, `Witness<M>`, `Verified<M>`, and plain object
 * literals are compile errors.
 */
import {
  BigDecimal,
  Match,
  Option,
  Redacted,
  Result,
  Schema,
  SchemaAST,
  SchemaTransformation,
} from 'effect'
import { optionInner } from './absenceShape.js'
import { readHeld } from './build.js'
import { records as recordsSchemaOf } from './machineRecords.js'
import { isRefusal } from './nodeOps.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { applyObserved } from './transitionObserve.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { classFields, mapOf, representationOf } from './wholeCheckForms.js'
import { childElementAst, childFieldAst } from './historyEscape.js'
import { writeValueAst } from './historyFlow.js'
import { makeSnapshotExpr } from './historyRecord.js'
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

interface ArmSnapshotAsts {
  readonly input: SchemaAST.AST | undefined
  readonly supplied: SchemaAST.AST | undefined
  readonly emitted: SchemaAST.AST | undefined
}

const restoreClassStrict = (cur: SchemaAST.Declaration, inner: unknown): unknown => {
  const describe = cur.annotations?.['~constructor']
  const link =
    typeof describe === 'function'
      ? (describe(cur.typeParameters) as { readonly link?: unknown } | undefined)?.link
      : undefined
  if (
    !(link instanceof SchemaAST.Link) ||
    !(link.transformation instanceof SchemaTransformation.Transformation)
  ) {
    throw new Error('[metakit/history] Schema.Class cannot be restored without a constructor link')
  }
  const schema = Schema.make(
    SchemaAST.decodeTo(SchemaAST.unknown, SchemaAST.unknown, link.transformation),
  ) as Schema.Codec<unknown, unknown>
  return Object.freeze(Schema.decodeUnknownSync(schema)(inner))
}

const findKeyedRowAst = (
  ast: SchemaAST.AST | undefined,
  seen = new Set<SchemaAST.AST>(),
): SchemaAST.AST | undefined => {
  if (ast === undefined || seen.has(ast)) return undefined
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return findKeyedRowAst(opt.value, seen)
  const keyed = keyedListOf(cur)
  if (Option.isSome(keyed)) return keyed.value.list.rest[0]
  if (SchemaAST.isUnion(cur)) {
    for (const m of cur.types) {
      const row = findKeyedRowAst(m, new Set(seen))
      if (row !== undefined) return row
    }
  }
  return undefined
}

const findClassMatchInUnion = (
  union: SchemaAST.Union,
  value: object,
): { readonly decl: SchemaAST.Declaration; readonly fields: SchemaAST.AST } | undefined => {
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) return undefined
  for (const m of union.types) {
    const cur = SchemaAST.isSuspend(m) ? m.thunk() : m
    if (!SchemaAST.isDeclaration(cur)) continue
    const cls = classFields(cur)
    if (Option.isNone(cls)) continue
    if (Schema.is(Schema.make(cur))(value)) return { decl: cur, fields: cls.value }
  }
  return undefined
}

const armAstsOf = (
  machine: AnyMachine | undefined,
  armTag: string | undefined,
  cache: Map<string, ArmSnapshotAsts>,
): ArmSnapshotAsts | undefined => {
  if (
    machine === undefined ||
    armTag === undefined ||
    !Object.hasOwn(machine.transitions, armTag)
  ) {
    return undefined
  }
  const existing = cache.get(armTag)
  if (existing !== undefined) return existing
  const arm = machine.transitions[armTag] as Transition<unknown, unknown, unknown, unknown>
  let emitted: SchemaAST.AST | undefined
  if (arm.emits.length > 0) {
    try {
      emitted = SchemaAST.toType(recordsSchemaOf(arm).ast)
    } catch {
      emitted = undefined
    }
  }
  const built: ArmSnapshotAsts = {
    input: Option.isSome(arm.inputSchema) ? SchemaAST.toType(arm.inputSchema.value.ast) : undefined,
    supplied: Option.isSome(arm.suppliedSchema)
      ? SchemaAST.toType(arm.suppliedSchema.value.ast)
      : undefined,
    emitted,
  }
  cache.set(armTag, built)
  return built
}

/**
 * Deep-clone and freeze values reading each own enumerable property once,
 * integrating schema-aware `BigDecimal` and `Schema.Class` restoration directly
 * into the immutable snapshot boundary (failing loudly on Class restoration failure).
 */
const deepFreezeClone = (
  value: unknown,
  seen = new Map<object, unknown>(),
  ast?: SchemaAST.AST,
): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (Redacted.isRedacted(value)) return value
  const cur = ast !== undefined && SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (isHeldList(value)) {
    const rowAst = findKeyedRowAst(cur)
    if (rowAst === undefined) return value
    const rebuilt = value.rebuild(value.toArray().map(r => deepFreezeClone(r, seen, rowAst)))
    return isRefusal(rebuilt) ? value : rebuilt
  }
  const existing = seen.get(value)
  if (existing !== undefined) return existing
  if (BigDecimal.isBigDecimal(value)) {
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
  if (!(value instanceof Set)) {
    const held = readHeld(value)
    if (held !== value) {
      const optAst = cur !== undefined ? Option.getOrUndefined(optionInner(cur)) : undefined
      const cloned =
        held === null ? Option.none() : Option.some(deepFreezeClone(held, seen, optAst))
      seen.set(value, cloned)
      return cloned
    }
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
  const out: Record<string, unknown> = {}
  seen.set(value, out)
  const rec = value as Readonly<Record<string, unknown>>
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
  return Object.freeze(out)
}

const snapshotExpr = makeSnapshotExpr(deepFreezeClone)

const snapshotCommand = (
  rawCmd: unknown,
  machine: AnyMachine | undefined,
  armCache: Map<string, ArmSnapshotAsts>,
): { readonly command: unknown; readonly armTag: string | undefined } => {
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
  const path = deepFreezeClone(rec.path) as ReadonlyArray<string>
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
    const rawWrites = rec.writes
    const rawEmitted = rec.emitted
    const writes = Object.freeze(
      Array.isArray(rawWrites) ? rawWrites.map(w => snapshotWriteFrozen(w, stateAst)) : [],
    )
    const emitted = Object.freeze(
      Array.isArray(rawEmitted)
        ? rawEmitted.map(item => deepFreezeClone(item, new Map(), emittedAst))
        : [],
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
        const predsRaw = expRec.predicates
        const predicates = Object.freeze(Array.isArray(predsRaw) ? predsRaw.map(snapshotExpr) : [])
        const emRaw = expRec.emitted
        let emitted: unknown
        if (emRaw !== null && typeof emRaw === 'object' && !(emRaw instanceof Set)) {
          const held = readHeld(emRaw)
          if (held !== emRaw) {
            emitted =
              held === null
                ? Option.none()
                : Option.some(
                    Object.freeze(
                      Array.isArray(held)
                        ? held.map(item => deepFreezeClone(item, new Map(), emittedAst))
                        : [],
                    ),
                  )
          } else {
            emitted = deepFreezeClone(emRaw)
          }
        } else {
          emitted = deepFreezeClone(emRaw)
        }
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
    Object.freeze(Array.isArray(entRaw) ? entRaw.map(snapshotExactEntry) : [])

  const start = deepFreezeClone(raw.start, new Map(), stateAst)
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
