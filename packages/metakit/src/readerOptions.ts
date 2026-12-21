/** Read-once ingress snapshotting for `options.foreign` and the entries it holds, and the reads of a caller's options and callback answers it is made of. */
import { Option } from 'effect'
import type * as Node from './node.js'
import {
  apply,
  create,
  descriptorOf,
  facts,
  freeze,
  hasOwn,
  objectProto,
  ownKeys,
  protoOf,
  put,
  table,
  type Table,
} from './platform.js'

/** Outcome of reading a caller-supplied reader option once by its own data property. */
export type OptionRead<A> =
  | { readonly ok: true; readonly value: A | undefined }
  | { readonly ok: false; readonly reason: 'threw' | 'invalid' }

/** A foreign implementation entry snapshotted once by own data descriptors. */
interface ResolvedEntry {
  readonly identity: object
  readonly run: Function
  readonly mismatch: Function | undefined
}

const foreignSnaps = /* @__PURE__ */ facts<
  object,
  { readonly table: Node.ForeignImplementations; readonly entries: Table<string, ResolvedEntry> }
>() // state: owned frozen foreign-table snapshots; dies with each table.
const noneSample = /* @__PURE__ */ Option.none()
const someSample = /* @__PURE__ */ Option.some(undefined)
const someProto: object = /* @__PURE__ */ protoOf(someSample)
const noneProto: object = /* @__PURE__ */ protoOf(noneSample)
export const INVALID = { ok: false, reason: 'invalid' } as const
const THREW = { ok: false, reason: 'threw' } as const
export const NONE_OK = { ok: true, value: undefined } as const
const BAD_OPT = { ok: false } as const
/** Empty pre-snapshotted foreign implementation table shared as default. */
export const EMPTY_FOREIGN: Node.ForeignImplementations = /* @__PURE__ */ (() => {
  const empty: Node.ForeignImplementations = freeze(create(null))
  foreignSnaps.set(empty, { table: empty, entries: table<string, ResolvedEntry>() })
  return empty
})()

export const isObj = (v: unknown): v is object => v !== null && typeof v === 'object'
export const protoKind = (v: object): 'plain' | 'non-plain' | 'threw' => {
  try {
    const p: object | null = protoOf(v)
    return p === objectProto || p === null ? 'plain' : 'non-plain'
  } catch {
    return 'threw'
  }
}
export const plain = (v: unknown): object | undefined =>
  isObj(v) && protoKind(v) === 'plain' ? v : undefined
/** An own property, read once: absent (0), a value (1), an accessor (2), or a read that throws (3). */
type OwnField = { readonly s: 0 } | { readonly s: 1; readonly v: unknown } | { readonly s: 2 | 3 }

export const own = (o: object, k: string): OwnField => {
  try {
    const d = descriptorOf(o, k)
    return d === undefined ? { s: 0 } : hasOwn(d, 'value') ? { s: 1, v: d.value } : { s: 2 }
  } catch {
    return { s: 3 }
  }
}
export const opt = (o: object, k: string): OwnField => {
  const r = own(o, k)
  return r.s === 1 && r.v === undefined ? { s: 0 } : r
}
export const failOf = (r: OwnField) => (r.s === 3 ? THREW : INVALID)
export const failKind = (k: 'non-plain' | 'threw') => (k === 'threw' ? THREW : INVALID)

/** Decode an `Option` returned by a policy or mismatch callback without getters or `has` traps. */
export const readOptionResult = (
  value: unknown,
):
  | { readonly ok: true; readonly some: false }
  | { readonly ok: true; readonly some: true; readonly value: unknown }
  | { readonly ok: false } => {
  if (!isObj(value)) return BAD_OPT
  let p: object | null
  try {
    p = protoOf(value)
  } catch {
    return BAD_OPT
  }
  if (p !== noneProto && p !== someProto) return BAD_OPT
  const tag = own(value, '_tag')
  if (tag.s > 1 || (tag.s === 1 && tag.v !== (p === noneProto ? noneSample._tag : someSample._tag)))
    return BAD_OPT
  const h = own(value, 'value')
  if (p === noneProto) return h.s === 0 ? { ok: true, some: false } : BAD_OPT
  return h.s === 1 ? { ok: true, some: true, value: h.v } : BAD_OPT
}

/** Read one own data property of `options`, never invoking getters or throwing. */
export const ownDataOption = (options: unknown, key: string): OptionRead<unknown> => {
  if (!isObj(options)) return NONE_OK
  const r = own(options, key)
  return r.s === 0 ? NONE_OK : r.s === 1 ? { ok: true, value: r.v } : failOf(r)
}

const callMismatch = (fn: Function, rec: object, op: Node.ForeignOp): Option.Option<string> => {
  const res = readOptionResult(apply(fn, rec, [op]))
  return !res.ok
    ? Option.some('invalid mismatch result')
    : res.some
      ? Option.some(typeof res.value === 'string' ? res.value : 'invalid mismatch result')
      : Option.none()
}

const resolveRawEntry = (raw: unknown): OptionRead<ResolvedEntry> => {
  if (!isObj(raw)) return INVALID
  const k = protoKind(raw)
  if (k !== 'plain') return failKind(k)
  const r = ownMethod(raw, 'run', false)
  if (!r.ok) return r
  const mm = ownMethod(raw, 'mismatch', true)
  if (!mm.ok) return mm
  return { ok: true, value: freeze({ identity: raw, run: r.value!, mismatch: mm.value }) }
}

const snapshotForeignTable = (raw: object): OptionRead<Node.ForeignImplementations> => {
  const cached = foreignSnaps.get(raw)
  if (cached !== undefined) return { ok: true, value: cached.table }
  const k = protoKind(raw)
  if (k !== 'plain') return failKind(k)
  let keys: ReadonlyArray<PropertyKey>
  try {
    keys = ownKeys(raw)
  } catch {
    return THREW
  }
  const out: Record<string, Node.ForeignImplementation> = create(null)
  const entries = table<string, ResolvedEntry>()
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    // Skip symbol metadata such as `Operation.implementations`'s `IMPLEMENTATIONS_META`.
    if (typeof key !== 'string') continue
    const r = own(raw, key)
    const res = r.s === 1 ? resolveRawEntry(r.v) : INVALID
    // An entry that cannot be read is none: only a call of its operation is refused, by name.
    if (!res.ok || res.value === undefined) continue
    entries.set(key, res.value)
    const { identity, run, mismatch } = res.value
    const runBound = (a: ReadonlyArray<unknown>, f?: Node.ForeignImplementations) =>
      apply(run, identity, [a, f])
    put(
      out,
      key,
      freeze<Node.ForeignImplementation>(
        mismatch === undefined
          ? { run: runBound }
          : { run: runBound, mismatch: op => callMismatch(mismatch, identity, op) },
      ),
    )
  }
  const frozen: Node.ForeignImplementations = freeze(out)
  foreignSnaps.set(frozen, { table: frozen, entries })
  return { ok: true, value: frozen }
}

/** Snapshot a foreign table once for internal readers; O(1) when already snapshotted. */
export const snapshotForeign = (
  impls: Node.ForeignImplementations | undefined,
): Node.ForeignImplementations => {
  const s = isObj(impls) ? snapshotForeignTable(impls) : INVALID
  return s.ok && s.value !== undefined ? s.value : EMPTY_FOREIGN
}

/** Read `options.foreign` once by own data descriptor and snapshot its entries. */
export const readForeignOption = (options: unknown): OptionRead<Node.ForeignImplementations> => {
  const r = ownDataOption(options, 'foreign')
  return !r.ok || r.value === undefined
    ? r.ok
      ? NONE_OK
      : r
    : isObj(r.value)
      ? snapshotForeignTable(r.value)
      : INVALID
}

export const ownMethod = (o: object, k: string, optional: boolean): OptionRead<Function> => {
  const r = opt(o, k)
  if (r.s === 0) return optional ? NONE_OK : INVALID
  return r.s !== 1 ? failOf(r) : typeof r.v === 'function' ? { ok: true, value: r.v } : INVALID
}

/** Resolve `impls[name]` from its snapshot (or once by own data descriptor if unsnapshotted). */
export const resolveForeignEntry = (
  impls: Node.ForeignImplementations | undefined,
  name: string,
): ResolvedEntry | undefined => {
  if (!isObj(impls)) return
  const snap = foreignSnaps.get(impls)
  if (snap !== undefined) return snap.entries.get(name)
  const r = own(impls, name)
  const res = r.s === 1 ? resolveRawEntry(r.v) : INVALID
  return res.ok ? res.value : undefined
}

/** Identity object of the snapshotted implementation bound to `name`; undefined where absent or unreadable. */
export const foreignEntry = (
  impls: Node.ForeignImplementations | undefined,
  name: string,
): object | undefined => resolveForeignEntry(impls, name)?.identity
