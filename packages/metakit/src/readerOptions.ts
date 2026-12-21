/** Read-once ingress snapshotting for `options.foreign`, `options.rewritePolicy`, and foreign entries. */
import { Option } from 'effect'
import { type Copying, isStop, Stop } from './copyWalk.js'
import type * as Node from './node.js'
import type { ClaimRejection, ForeignClaimKind, ForeignRewritePolicy } from './ops/rewritePolicy.js'
import type { OptionRead as PlainOptionRead } from './plainOption.js'
import {
  append,
  apply,
  arrayProto,
  create,
  descriptorOf,
  facts,
  find,
  freeze,
  hasOwn,
  isArray,
  isInteger,
  objectProto,
  ownKeys,
  protoOf,
  put,
  same,
  table,
  type Table,
} from './platform.js'

/** Outcome of reading a caller-supplied reader option once by its own data property. */
export type OptionRead<A> =
  | { readonly ok: true; readonly value: A | undefined }
  | { readonly ok: false; readonly reason: 'threw' | 'invalid' }

/** A foreign implementation entry snapshotted once by own data descriptors. */
interface ResolvedForeignEntry {
  readonly identity: object
  readonly run: Function
  readonly mismatch: Function | undefined
}

interface PolicyObserver {
  readonly onClaimApplied: (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    assurance: 'claim' | 'tested' | 'proven' | 'builtin',
    evidence: Option.Option<never>,
  ) => void
  readonly onClaimLeftAlone: (
    reason: 'unverified-claim' | 'no-schema' | 'may-refuse',
    detail: string,
  ) => void
}

/** Snapshotted rewrite policy, keeping optional observation and diagnostic hooks when present. */
export interface SnapshotRewritePolicy extends ForeignRewritePolicy {
  readonly rewriteObserved?: <T>(
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Node.ForeignImplementations,
    observer: PolicyObserver,
  ) => Option.Option<Node.Rewrite<T>>
  readonly callCannotRefuseObserved?: <T>(
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Node.ForeignImplementations,
    observer: PolicyObserver,
  ) => boolean
  readonly diagnose?: (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    foreign: Node.ForeignImplementations,
  ) => ClaimRejection
}

const foreignSnapshots = /* @__PURE__ */ facts<
  object,
  {
    readonly table: Node.ForeignImplementations
    readonly entries: Table<string, ResolvedForeignEntry>
  }
>() // state: owned frozen foreign-table snapshots; dies with each table.
const policySnapshots = /* @__PURE__ */ facts<object, SnapshotRewritePolicy>() // state: owned frozen rewrite-policy snapshots; dies with each policy.
const someProto: object = /* @__PURE__ */ protoOf(Option.some(undefined))
const noneProto: object = /* @__PURE__ */ protoOf(Option.none())

/** Empty pre-snapshotted foreign implementation table shared as default. */
export const EMPTY_FOREIGN: Node.ForeignImplementations = /* @__PURE__ */ (() => {
  const empty: Node.ForeignImplementations = freeze(create(null))
  foreignSnapshots.set(empty, { table: empty, entries: table<string, ResolvedForeignEntry>() })
  return empty
})()

const isObj = (v: unknown): v is object => v !== null && typeof v === 'object'

const protoKind = (value: object): 'plain' | 'non-plain' | 'threw' => {
  try {
    const proto: object | null = protoOf(value)
    return proto === objectProto || proto === null ? 'plain' : 'non-plain'
  } catch {
    return 'threw'
  }
}

type OwnField =
  | { readonly state: 'absent' }
  | { readonly state: 'value'; readonly value: unknown }
  | { readonly state: 'invalid' | 'threw' }

const readOwnField = (owner: object, key: string): OwnField => {
  let descriptor: PropertyDescriptor | undefined
  try {
    descriptor = descriptorOf(owner, key)
  } catch {
    return { state: 'threw' }
  }
  if (descriptor === undefined) return { state: 'absent' }
  return hasOwn(descriptor, 'value')
    ? { state: 'value', value: descriptor.value }
    : { state: 'invalid' }
}

/** Decode an `Option` returned by a policy or mismatch callback without getters or `has` traps. */
export const readOptionResult = (
  value: unknown,
):
  | { readonly ok: true; readonly some: false }
  | { readonly ok: true; readonly some: true; readonly value: unknown }
  | { readonly ok: false } => {
  if (!isObj(value)) return { ok: false }
  let proto: object | null
  try {
    proto = protoOf(value)
  } catch {
    return { ok: false }
  }
  if (proto === noneProto) return { ok: true, some: false }
  if (proto === someProto) {
    const held = readOwnField(value, 'value')
    return held.state === 'value' ? { ok: true, some: true, value: held.value } : { ok: false }
  }
  return { ok: false }
}

/** Read one own data property of `options`, never invoking getters or throwing. */
export const ownDataOption = (options: unknown, key: string): OptionRead<unknown> => {
  if (!isObj(options)) return { ok: true, value: undefined }
  const read = readOwnField(options, key)
  if (read.state === 'absent') return { ok: true, value: undefined }
  return read.state === 'value'
    ? { ok: true, value: read.value }
    : { ok: false, reason: read.state }
}

const callMismatch = (
  fn: Function,
  receiver: object,
  op: Node.ForeignOp,
): Option.Option<string> => {
  const res = readOptionResult(apply(fn, receiver, [op]))
  if (!res.ok) return Option.some('invalid mismatch result')
  if (!res.some) return Option.none()
  return typeof res.value === 'string'
    ? Option.some(res.value)
    : Option.some('invalid mismatch result')
}

const resolveRawEntry = (raw: unknown): ResolvedForeignEntry | undefined => {
  if (!isObj(raw) || protoKind(raw) !== 'plain') return undefined
  const runRead = readOwnField(raw, 'run')
  if (runRead.state !== 'value' || typeof runRead.value !== 'function') return undefined
  const mm = readOwnField(raw, 'mismatch')
  if (mm.state === 'threw' || mm.state === 'invalid') return undefined
  let mismatch: Function | undefined
  if (mm.state === 'value' && mm.value !== undefined) {
    if (typeof mm.value !== 'function') return undefined
    mismatch = mm.value
  }
  return freeze({ identity: raw, run: runRead.value, mismatch })
}

const snapshotForeignTable = (raw: object): OptionRead<Node.ForeignImplementations> => {
  const existing = foreignSnapshots.get(raw)
  if (existing !== undefined) return { ok: true, value: existing.table }
  const kind = protoKind(raw)
  if (kind !== 'plain') return { ok: false, reason: kind === 'threw' ? 'threw' : 'invalid' }
  let keys: ReadonlyArray<PropertyKey>
  try {
    keys = ownKeys(raw)
  } catch {
    return { ok: false, reason: 'threw' }
  }
  const out: Record<string, Node.ForeignImplementation> = create(null)
  const entries = table<string, ResolvedForeignEntry>()
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (typeof key !== 'string') continue
    const read = readOwnField(raw, key)
    if (read.state !== 'value') continue
    const resolved = resolveRawEntry(read.value)
    if (resolved === undefined) continue
    entries.set(key, resolved)
    const { identity, run, mismatch } = resolved
    const runBound = (args: ReadonlyArray<unknown>, impls?: Node.ForeignImplementations) =>
      apply(run, identity, [args, impls])
    put(
      out,
      key,
      freeze<Node.ForeignImplementation>(
        mismatch === undefined
          ? { run: runBound }
          : {
              run: runBound,
              mismatch: (op: Node.ForeignOp) => callMismatch(mismatch, identity, op),
            },
      ),
    )
  }
  const frozen: Node.ForeignImplementations = freeze(out)
  foreignSnapshots.set(frozen, { table: frozen, entries })
  return { ok: true, value: frozen }
}

/** Snapshot a foreign table once for internal readers; O(1) when already snapshotted. */
export const snapshotForeign = (
  implementations: Node.ForeignImplementations | undefined,
): Node.ForeignImplementations => {
  if (!isObj(implementations)) return EMPTY_FOREIGN
  const snap = snapshotForeignTable(implementations)
  return snap.ok && snap.value !== undefined ? snap.value : EMPTY_FOREIGN
}

/** Read `options.foreign` once by own data descriptor and snapshot its entries. */
export const readForeignOption = (options: unknown): OptionRead<Node.ForeignImplementations> => {
  const read = ownDataOption(options, 'foreign')
  if (!read.ok || read.value === undefined) return read.ok ? { ok: true, value: undefined } : read
  return isObj(read.value) ? snapshotForeignTable(read.value) : { ok: false, reason: 'invalid' }
}

const ownMethod = (owner: object, key: string, optional: boolean): OptionRead<Function> => {
  const read = readOwnField(owner, key)
  if (read.state === 'absent')
    return optional ? { ok: true, value: undefined } : { ok: false, reason: 'invalid' }
  if (read.state !== 'value') return { ok: false, reason: read.state }
  if (read.value === undefined)
    return optional ? { ok: true, value: undefined } : { ok: false, reason: 'invalid' }
  return typeof read.value === 'function'
    ? { ok: true, value: read.value }
    : { ok: false, reason: 'invalid' }
}

const callRewrite = <T>(
  fn: Function,
  receiver: object,
  args: ReadonlyArray<T>,
  callArgs: ReadonlyArray<unknown>,
): Option.Option<Node.Rewrite<T>> => {
  let out: unknown
  try {
    out = apply(fn, receiver, callArgs)
  } catch {
    return Option.none()
  }
  const res = readOptionResult(out)
  if (!res.ok || !res.some || !isObj(res.value)) return Option.none()
  const val = readOwnField(res.value, 'value')
  if (val.state === 'value') return Option.some({ value: val.value })
  const opVal = readOwnField(res.value, 'operand')
  if (opVal.state !== 'value') return Option.none()
  const matched = find(args, arg => same(arg, opVal.value))
  return matched === undefined ? Option.none() : Option.some({ operand: matched })
}

const REJECTION_TAGS = [
  'NoEvidence',
  'WrongOperation',
  'WrongDefinition',
  'WrongImplementation',
  'MissingClaim',
  'InsufficientAssurance',
  'StaleEvidence',
  'PolicyRejected',
]

const isClaimRejection = (value: unknown): value is ClaimRejection => {
  if (!isObj(value)) return false
  const tag = readOwnField(value, '_tag')
  return (
    tag.state === 'value' &&
    typeof tag.value === 'string' &&
    find(REJECTION_TAGS, t => t === tag.value) !== undefined
  )
}

const callBool = (fn: Function, receiver: object, args: ReadonlyArray<unknown>): boolean => {
  try {
    return apply(fn, receiver, args) === true
  } catch {
    return false
  }
}

const snapshotRewritePolicy = (raw: object): OptionRead<SnapshotRewritePolicy> => {
  const existing = policySnapshots.get(raw)
  if (existing !== undefined) return { ok: true, value: existing }
  const kind = protoKind(raw)
  if (kind !== 'plain') return { ok: false, reason: kind === 'threw' ? 'threw' : 'invalid' }
  const a = ownMethod(raw, 'applies', false)
  if (!a.ok) return a
  const r = ownMethod(raw, 'rewrite', false)
  if (!r.ok) return r
  const t = ownMethod(raw, 'callCannotRefuse', false)
  if (!t.ok) return t
  const ro = ownMethod(raw, 'rewriteObserved', true)
  if (!ro.ok) return ro
  const to = ownMethod(raw, 'callCannotRefuseObserved', true)
  if (!to.ok) return to
  const dg = ownMethod(raw, 'diagnose', true)
  if (!dg.ok) return dg
  const built: SnapshotRewritePolicy = {
    applies: (op, claim, foreign) => callBool(a.value!, raw, [op, claim, foreign]),
    rewrite: (view, op, args, foreign) =>
      callRewrite(r.value!, raw, args, [view, op, args, foreign]),
    callCannotRefuse: (view, op, args, foreign) =>
      callBool(t.value!, raw, [view, op, args, foreign]),
    ...(ro.value === undefined
      ? {}
      : {
          rewriteObserved: (view, op, args, foreign, obs) =>
            callRewrite(ro.value!, raw, args, [view, op, args, foreign, obs]),
        }),
    ...(to.value === undefined
      ? {}
      : {
          callCannotRefuseObserved: (view, op, args, foreign, obs) =>
            callBool(to.value!, raw, [view, op, args, foreign, obs]),
        }),
    ...(dg.value === undefined
      ? {}
      : {
          diagnose: (op, claim, foreign) => {
            try {
              const out: unknown = apply(dg.value!, raw, [op, claim, foreign])
              if (isClaimRejection(out)) return out
            } catch {
              // Fall through to PolicyRejected.
            }
            return { _tag: 'PolicyRejected' as const }
          },
        }),
  }
  freeze(built)
  policySnapshots.set(built, built)
  return { ok: true, value: built }
}

/** Snapshot a rewrite policy once for internal readers; O(1) when already snapshotted. */
export const snapshotPolicy = (
  policy: ForeignRewritePolicy | undefined,
): SnapshotRewritePolicy | undefined => {
  if (!isObj(policy)) return undefined
  const snap = snapshotRewritePolicy(policy)
  return snap.ok ? snap.value : undefined
}

/** Read `options.rewritePolicy` once by own data descriptor and snapshot its callable members. */
export const readRewritePolicyOption = (options: unknown): OptionRead<SnapshotRewritePolicy> => {
  const read = ownDataOption(options, 'rewritePolicy')
  if (!read.ok || read.value === undefined) return read.ok ? { ok: true, value: undefined } : read
  return isObj(read.value) ? snapshotRewritePolicy(read.value) : { ok: false, reason: 'invalid' }
}

type ReaderOptionProblem =
  | { readonly option: 'options.foreign'; readonly message: 'unreadable foreign implementations' }
  | { readonly option: 'options.rewritePolicy'; readonly message: 'unreadable rewrite policy' }

/** Validated and snapshotted reader options, or the unreadable option problem. */
export type CheckedReaderOptions =
  | {
      readonly ok: true
      readonly foreign: Node.ForeignImplementations | undefined
      readonly rewritePolicy: SnapshotRewritePolicy | undefined
    }
  | { readonly ok: false; readonly problem: ReaderOptionProblem }

/** Read, validate, and snapshot `options.foreign` and `options.rewritePolicy` once. */
export const checkReaderOptions = (options: unknown): CheckedReaderOptions => {
  const foreign = readForeignOption(options)
  if (!foreign.ok) {
    return {
      ok: false,
      problem: { option: 'options.foreign', message: 'unreadable foreign implementations' },
    }
  }
  const rewritePolicy = readRewritePolicyOption(options)
  if (!rewritePolicy.ok) {
    return {
      ok: false,
      problem: { option: 'options.rewritePolicy', message: 'unreadable rewrite policy' },
    }
  }
  return { ok: true, foreign: foreign.value, rewritePolicy: rewritePolicy.value }
}

/** Read and snapshot `options.foreign` and `options.rewritePolicy` once, falling back to `undefined` where unreadable. */
export const safeReaderOptions = (
  options: unknown,
): {
  readonly foreign: Node.ForeignImplementations | undefined
  readonly rewritePolicy: SnapshotRewritePolicy | undefined
} => {
  const foreign = readForeignOption(options)
  const rewritePolicy = readRewritePolicyOption(options)
  return {
    foreign: foreign.ok ? foreign.value : undefined,
    rewritePolicy: rewritePolicy.ok ? rewritePolicy.value : undefined,
  }
}

/** Resolve `implementations[name]` from its snapshot (or once by own data descriptor if unsnapshotted). */
export const resolveForeignEntry = (
  implementations: Node.ForeignImplementations | undefined,
  name: string,
): ResolvedForeignEntry | undefined => {
  if (!isObj(implementations)) return undefined
  const snap = foreignSnapshots.get(implementations)
  if (snap !== undefined) return snap.entries.get(name)
  const read = readOwnField(implementations, name)
  return read.state === 'value' ? resolveRawEntry(read.value) : undefined
}

/** Identity object of the snapshotted implementation bound to `name`; undefined where absent or unreadable. */
export const foreignEntry = (
  implementations: Node.ForeignImplementations | undefined,
  name: string,
): object | undefined => resolveForeignEntry(implementations, name)?.identity

const enumData = (owner: object, key: PropertyKey): { readonly value: unknown } | undefined => {
  const d = descriptorOf(owner, key)
  return d !== undefined && hasOwn(d, 'value') && d.enumerable === true
    ? { value: d.value }
    : undefined
}

/** Snapshot `value` once into owned frozen plain data recorded in `walk.reads.wholes`. */
export const snapshotForAdmit = (
  value: unknown,
  walk: Copying,
  readOption: (value: object) => PlainOptionRead | undefined,
): unknown => {
  if (!isObj(value) || walk.fresh.has(value)) return value
  const known = walk.reads?.wholes.get(value)
  if (known !== undefined) return known
  if (walk.open.has(value)) return new Stop([], 'a value that holds itself')
  walk.open.add(value)
  try {
    const out = snapshotObject(value, walk, readOption)
    walk.reads?.wholes.set(value, out)
    return out
  } catch {
    const stop = new Stop([], 'a value whose reading throws')
    walk.reads?.wholes.set(value, stop)
    return stop
  } finally {
    walk.open.delete(value)
  }
}

const snapshotObject = (
  value: object,
  walk: Copying,
  readOption: (value: object) => PlainOptionRead | undefined,
): unknown => {
  const proto: object | null = protoOf(value)
  const opt = readOption(value)
  if (opt !== undefined) {
    if (opt.read === 'accessor') return new Stop([], 'an Option whose tag or value is an accessor')
    if (opt.read === 'none') return Option.none()
    const part = snapshotForAdmit(opt.held, walk, readOption)
    return isStop(part) ? part : Option.some(part)
  }
  const keys = ownKeys(value)
  if (isArray(value)) {
    if (proto !== arrayProto) return new Stop([], 'an array of a class of its own')
    const lenRead = readOwnField(value, 'length')
    if (lenRead.state !== 'value' || typeof lenRead.value !== 'number') {
      return new Stop([], 'an array whose length cannot be read')
    }
    const len = lenRead.value
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!
      if (k === 'length') continue
      const idx = typeof k === 'string' ? +k : -1
      if (!isInteger(idx) || idx < 0 || idx >= len || `${idx}` !== k) return new Stop([], undefined)
    }
    const out: Array<unknown> = []
    for (let i = 0; i < len; i++) {
      const read = enumData(value, `${i}`)
      if (read === undefined) return new Stop([], undefined)
      const part = snapshotForAdmit(read.value, walk, readOption)
      if (isStop(part)) return part
      append(out, part)
    }
    freeze(out)
    walk.fresh.add(out)
    return out
  }
  if (proto === objectProto || proto === null) {
    const out: object = proto === null ? create(null) : {}
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      const read = enumData(value, key)
      if (read === undefined) return new Stop([], undefined)
      const part = snapshotForAdmit(read.value, walk, readOption)
      if (isStop(part)) return part
      put(out, key, part)
    }
    freeze(out)
    walk.fresh.add(out)
    return out
  }
  for (let i = 0; i < keys.length; i++) {
    const d = descriptorOf(value, keys[i]!)
    if (d !== undefined && !hasOwn(d, 'value')) return new Stop([], undefined)
  }
  return value
}
