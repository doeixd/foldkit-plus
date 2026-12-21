/** Read-once ingress snapshotting for `options.rewritePolicy`: its members, and each answer of its callbacks rebuilt whole or refused. */
import { Option } from 'effect'
import type * as Node from './node.js'
import { coreArity } from './ops/arity.js'
import type {
  ClaimRejection,
  EvidenceAssurance,
  ForeignClaimKind,
  ForeignRewritePolicy,
} from './ops/rewritePolicy.js'
import {
  append,
  apply,
  arrayProto,
  facts,
  find,
  freeze,
  hasOwn,
  isArray,
  ownKeys,
  protoOf,
  same,
} from './platform.js'
import type { Direction, Domain, OpProperties, Side } from './properties.js'
import {
  failKind,
  INVALID,
  isObj,
  NONE_OK,
  opt,
  own,
  ownDataOption,
  ownMethod,
  type OptionRead,
  plain,
  protoKind,
  readForeignOption,
  readOptionResult,
} from './readerOptions.js'

interface PolicyObserver {
  readonly onClaimApplied: (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    assurance: EvidenceAssurance,
    evidence: Option.Option<never>,
  ) => void
  readonly onClaimLeftAlone: (r: 'unverified-claim' | 'no-schema' | 'may-refuse', d: string) => void
}

/** Snapshotted rewrite policy, keeping optional observation and diagnostic hooks when present. */
interface SnapshotRewritePolicy extends ForeignRewritePolicy {
  readonly rewriteObserved?: <T>(
    v: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    f: Node.ForeignImplementations,
    obs: PolicyObserver,
  ) => Option.Option<Node.Rewrite<T>>
  readonly callCannotRefuseObserved?: <T>(
    v: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    f: Node.ForeignImplementations,
    obs: PolicyObserver,
  ) => boolean
  readonly diagnose?: (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    f: Node.ForeignImplementations,
  ) => ClaimRejection
}

const policySnaps = /* @__PURE__ */ facts<object, SnapshotRewritePolicy>() // state: owned frozen rewrite-policy snapshots; dies with each policy.
const REJECTED: ClaimRejection = /* @__PURE__ */ freeze({ _tag: 'PolicyRejected' as const })

const ofList =
  <A>(list: ReadonlyArray<A>) =>
  (v: unknown): A | undefined =>
    find(list, x => x === v)

const isCoreOpId = (v: unknown): v is Node.CoreOpId => typeof v === 'string' && hasOwn(coreArity, v)
const isSide = ofList<Side>(['left', 'right', 'both'])
const isDomain = ofList<Domain>(['all', 'integers'])
const isIdOver = ofList(['all', 'integers', 'calendarDays', 'portableText'] as const)
const isRet = ofList(['number', 'boolean', 'text', 'operand'] as const)
const isVKind = ofList<Node.ValueKind>(['number', 'boolean', 'text'])
const isClaim = ofList<ForeignClaimKind>([
  'identity',
  'absorbing',
  'idempotent',
  'total',
  'commutative',
  'associative',
  'invertible',
  'monotone',
])
const isAssurance = ofList<EvidenceAssurance>(['claim', 'tested', 'proven', 'builtin'])
const isSimpleRej = ofList([
  'NoEvidence',
  'WrongDefinition',
  'WrongImplementation',
  'StaleEvidence',
  'PolicyRejected',
] as const)
const PFLAGS = ['idempotent', 'commutative', 'involution'] as const
const isFn = (v: unknown): Function | undefined => (typeof v === 'function' ? v : undefined)
const isTrue = (v: unknown): true | undefined => (v === true ? true : undefined)

const readArr = <A>(
  raw: unknown,
  parse: (x: unknown) => A | undefined,
): ReadonlyArray<A> | undefined => {
  if (!isObj(raw) || !isArray(raw)) return
  try {
    if (protoOf(raw) !== arrayProto) return
  } catch {
    return
  }
  const len = own(raw, 'length')
  if (len.s !== 1 || typeof len.v !== 'number') return
  const out: Array<A> = []
  for (let i = 0; i < len.v; i++) {
    const it = own(raw, `${i}`)
    const p = it.s === 1 ? parse(it.v) : undefined
    if (p === undefined) return
    append(out, p)
  }
  return freeze(out)
}

const optSub = <A>(
  o: object,
  k: string,
  parse: (v: unknown) => A | undefined,
): A | undefined | null => {
  const r = opt(o, k)
  return r.s === 0 ? undefined : r.s === 1 ? (parse(r.v) ?? null) : null
}

const readSideSpec = (o: object) => {
  const v = own(o, 'value')
  const s = optSub(o, 'side', isSide)
  return v.s !== 1 || s == null ? undefined : { value: v.v, side: s }
}

const readProps = (raw: object): OpProperties | undefined => {
  const out: { -readonly [K in keyof OpProperties]?: OpProperties[K] } = {}
  const id = optSub(raw, 'identity', plain)
  const ab = optSub(raw, 'absorbing', plain)
  const as = optSub(raw, 'associative', plain)
  const iv = optSub(raw, 'invertible', plain)
  const rf = optSub(raw, 'reflexive', plain)
  const mn = optSub(raw, 'monotone', v =>
    readArr<Direction>(v, x => (x === 'up' || x === 'down' ? x : undefined)),
  )
  if (id === null || ab === null || as === null || iv === null || rf === null || mn === null) return
  if (id !== undefined) {
    const base = readSideSpec(id)
    const ov = optSub(id, 'over', isIdOver)
    if (base === undefined || ov === null) return
    out.identity = freeze(ov === undefined ? base : { ...base, over: ov })
  }
  if (ab !== undefined) {
    const base = readSideSpec(ab)
    const r = own(ab, 'result')
    const u = optSub(ab, 'unlessRefused', isTrue)
    if (base === undefined || r.s !== 1 || u === null) return
    out.absorbing = freeze(
      u === true ? { ...base, result: r.v, unlessRefused: true } : { ...base, result: r.v },
    )
  }
  if (as !== undefined) {
    const ov = optSub(as, 'over', isDomain)
    const u = own(as, 'unlessRefused')
    if (ov == null || u.s !== 1 || typeof u.v !== 'boolean') return
    out.associative = freeze({ over: ov, unlessRefused: u.v })
  }
  if (iv !== undefined) {
    const inv = own(iv, 'inverse')
    const ov = optSub(iv, 'over', isDomain)
    if (inv.s !== 1 || !isCoreOpId(inv.v) || ov == null) return
    out.invertible = freeze({ inverse: inv.v, over: ov })
  }
  if (rf !== undefined) {
    const v = own(rf, 'value')
    if (v.s !== 1) return
    out.reflexive = freeze({ value: v.v })
  }
  if (mn !== undefined) out.monotone = mn
  for (let i = 0; i < PFLAGS.length; i++) {
    const f = optSub(raw, PFLAGS[i]!, isTrue)
    if (f === null) return
    if (f === true) out[PFLAGS[i]!] = true
  }
  return freeze(out)
}

/** The fields of a core operator `reconstructOp` reads: every one `Node.Op` declares but the `_tag` it never holds. */
const opKeys: Readonly<Record<Exclude<keyof Node.Op, '_tag'>, true>> = {
  id: true,
  returns: true,
  nulls: true,
  evaluate: true,
  properties: true,
  refuses: true,
  total: true,
  partial: true,
}

/** A core operator a policy names in a rewrite, rebuilt from its own data and bound to the object it came from; undefined where any part of it is not one an operator holds. */
const reconstructOp = (raw: unknown): Node.Op | undefined => {
  const obj = plain(raw)
  if (obj === undefined) return
  // A field this does not rebuild (`evaluateCall`, a foreign call's `_tag`) would be dropped unseen.
  try {
    if (find(ownKeys(obj), key => typeof key !== 'string' || !hasOwn(opKeys, key)) !== undefined)
      return
  } catch {
    return
  }
  const idF = own(obj, 'id')
  const returns = optSub(obj, 'returns', isRet)
  const nulls = optSub(obj, 'nulls', v => (v === 'strict' || v === 'own' ? v : undefined))
  const evalFn = optSub(obj, 'evaluate', isFn)
  const props = optSub(obj, 'properties', v => {
    const p = plain(v)
    return p === undefined ? undefined : readProps(p)
  })
  const refFn = optSub(obj, 'refuses', isFn)
  const partFn = optSub(obj, 'partial', isFn)
  const total = optSub(obj, 'total', v => {
    const t = plain(v)
    const ov = t === undefined ? null : optSub(t, 'over', isVKind)
    return ov === null ? undefined : freeze(ov === undefined ? {} : { over: ov })
  })
  if (
    idF.s !== 1 ||
    !isCoreOpId(idF.v) ||
    returns == null ||
    nulls == null ||
    evalFn == null ||
    props == null ||
    refFn === null ||
    partFn === null ||
    total === null
  )
    return
  const built: { -readonly [K in keyof Node.Op]: Node.Op[K] } = {
    id: idF.v,
    returns,
    nulls,
    evaluate: a => apply(evalFn, obj, [a]),
    properties: props,
  }
  if (refFn !== undefined) built.refuses = (v, i) => apply(refFn, obj, [v, i])
  if (total !== undefined) built.total = total
  if (partFn !== undefined) built.partial = (v, a) => apply(partFn, obj, [v, a])
  return freeze(built)
}

/** A policy's rewrite as one whole variant of `Node.Rewrite`, its operand one of the call's own; none where it is not one, so no part of what it said is dropped. */
const callRewrite = <T>(
  fn: Function,
  rec: object,
  args: ReadonlyArray<T>,
  callArgs: ReadonlyArray<unknown>,
): Option.Option<Node.Rewrite<T>> => {
  let out: unknown
  try {
    out = apply(fn, rec, callArgs)
  } catch {
    return Option.none()
  }
  const res = readOptionResult(out)
  const box = res.ok && res.some ? plain(res.value) : undefined
  if (box === undefined) return Option.none()
  const val = own(box, 'value')
  const call = own(box, 'call')
  const opVal = own(box, 'operand')
  const lit = own(box, 'literal')
  if (val.s > 1 || call.s > 1 || opVal.s > 1 || lit.s > 1) return Option.none()
  if (val.s === 1)
    return call.s === 0 && opVal.s === 0 ? Option.some({ value: val.v }) : Option.none()
  if (opVal.s !== 1) return Option.none()
  const matched = find(args, arg => same(arg, opVal.v))
  if (matched === undefined) return Option.none()
  if (call.s === 1) {
    if (lit.s !== 1) return Option.none()
    const op = reconstructOp(call.v)
    return op === undefined
      ? Option.none()
      : Option.some({ call: op, operand: matched, literal: lit.v })
  }
  return Option.some({ operand: matched })
}

/** A `ClaimRejection` rebuilt with every field its variant declares; `PolicyRejected` for anything else. */
const reconstructRejection = (value: unknown): ClaimRejection => {
  if (!isObj(value)) return REJECTED
  const tag = own(value, '_tag')
  if (tag.s !== 1) return REJECTED
  const simple = isSimpleRej(tag.v)
  if (simple !== undefined) return freeze({ _tag: simple })
  if (tag.v === 'WrongOperation') {
    const a = optSub(value, 'attested', v =>
      readArr(v, x => (typeof x === 'string' ? x : undefined)),
    )
    return a == null ? REJECTED : freeze({ _tag: 'WrongOperation', attested: a })
  }
  if (tag.v === 'MissingClaim') {
    const a = optSub(value, 'attested', v => readArr(v, isClaim))
    return a == null ? REJECTED : freeze({ _tag: 'MissingClaim', attested: a })
  }
  if (tag.v === 'InsufficientAssurance') {
    const h = optSub(value, 'have', isAssurance)
    const r = optSub(value, 'required', isAssurance)
    return h == null || r == null
      ? REJECTED
      : freeze({ _tag: 'InsufficientAssurance', have: h, required: r })
  }
  return REJECTED
}

const callBool = (fn: Function, rec: object, args: ReadonlyArray<unknown>): boolean => {
  try {
    return apply(fn, rec, args) === true
  } catch {
    return false
  }
}

const snapshotRewritePolicy = (raw: object): OptionRead<SnapshotRewritePolicy> => {
  const existing = policySnaps.get(raw)
  if (existing !== undefined) return { ok: true, value: existing }
  const k = protoKind(raw)
  if (k !== 'plain') return failKind(k)
  const a = ownMethod(raw, 'applies', false)
  const r = ownMethod(raw, 'rewrite', false)
  const t = ownMethod(raw, 'callCannotRefuse', false)
  const ro = ownMethod(raw, 'rewriteObserved', true)
  const to = ownMethod(raw, 'callCannotRefuseObserved', true)
  const dg = ownMethod(raw, 'diagnose', true)
  const badM = find([a, r, t, ro, to, dg], m => !m.ok)
  if (badM !== undefined && !badM.ok) return badM
  if (!a.ok || !r.ok || !t.ok || !ro.ok || !to.ok || !dg.ok) return INVALID
  const built: { -readonly [K in keyof SnapshotRewritePolicy]: SnapshotRewritePolicy[K] } = {
    applies: (o, c, f) => callBool(a.value!, raw, [o, c, f]),
    rewrite: (v, o, x, f) => callRewrite(r.value!, raw, x, [v, o, x, f]),
    callCannotRefuse: (v, o, x, f) => callBool(t.value!, raw, [v, o, x, f]),
  }
  if (ro.value !== undefined)
    built.rewriteObserved = (v, o, x, f, obs) => callRewrite(ro.value!, raw, x, [v, o, x, f, obs])
  if (to.value !== undefined)
    built.callCannotRefuseObserved = (v, o, x, f, obs) =>
      callBool(to.value!, raw, [v, o, x, f, obs])
  if (dg.value !== undefined)
    built.diagnose = (o, c, f) => {
      try {
        return reconstructRejection(apply(dg.value!, raw, [o, c, f]))
      } catch {
        return REJECTED
      }
    }
  freeze(built)
  policySnaps.set(built, built)
  return { ok: true, value: built }
}

/** Snapshot a rewrite policy once for internal readers; O(1) when already snapshotted. */
export const snapshotPolicy = (
  policy: ForeignRewritePolicy | undefined,
): SnapshotRewritePolicy | undefined => {
  const s = isObj(policy) ? snapshotRewritePolicy(policy) : INVALID
  return s.ok ? s.value : undefined
}

/** Read `options.rewritePolicy` once by own data descriptor and snapshot its callable members. */
export const readRewritePolicyOption = (options: unknown): OptionRead<SnapshotRewritePolicy> => {
  const r = ownDataOption(options, 'rewritePolicy')
  return !r.ok || r.value === undefined
    ? r.ok
      ? NONE_OK
      : r
    : isObj(r.value)
      ? snapshotRewritePolicy(r.value)
      : INVALID
}

/** Validated and snapshotted reader options, or the unreadable option problem. */
export type CheckedReaderOptions =
  | {
      readonly ok: true
      readonly foreign: Node.ForeignImplementations | undefined
      readonly rewritePolicy: SnapshotRewritePolicy | undefined
    }
  | {
      readonly ok: false
      readonly problem:
        | {
            readonly option: 'options.foreign'
            readonly message: 'unreadable foreign implementations'
          }
        | {
            readonly option: 'options.rewritePolicy'
            readonly message: 'unreadable rewrite policy'
          }
    }

const BAD_FOREIGN: CheckedReaderOptions = {
  ok: false,
  problem: { option: 'options.foreign', message: 'unreadable foreign implementations' },
}
const BAD_POLICY: CheckedReaderOptions = {
  ok: false,
  problem: { option: 'options.rewritePolicy', message: 'unreadable rewrite policy' },
}

/** Read, validate, and snapshot `options.foreign` and `options.rewritePolicy` once. */
export const checkReaderOptions = (options: unknown): CheckedReaderOptions => {
  const f = readForeignOption(options)
  if (!f.ok) return BAD_FOREIGN
  const p = readRewritePolicyOption(options)
  return p.ok ? { ok: true, foreign: f.value, rewritePolicy: p.value } : BAD_POLICY
}

/** Read and snapshot both options once, falling back to `undefined` where unreadable. */
export const safeReaderOptions = (options: unknown) => {
  const f = readForeignOption(options)
  const p = readRewritePolicyOption(options)
  return { foreign: f.ok ? f.value : undefined, rewritePolicy: p.ok ? p.value : undefined }
}
