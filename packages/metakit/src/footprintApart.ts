/** Tri-valued footprint apartness via existing readers (`settleNode`, `specialize`, `FactSource`). */
import { Option, Schema, type SchemaAST } from 'effect'
import { specialize } from './exprRead.js'
import { refuseMixed, type Reads, type SameRoot, type Writes } from './footprint.js'
import { bindToSlice, substituteRegionKey, type KeyPlace, type RegionPlace } from './keyedRegion.js'
import * as Node from './node.js'
import { andOp, notOp } from './ops/bool.js'
import { wrap } from './ops/core.js'
import { isOp } from './ops/eq.js'
import {
  Applied,
  type FactSource,
  type FactSources,
  type LeftAlone,
  type Receipt,
} from './ops/factSource.js'
import { Settled, settleNode } from './ops/judge.js'
import { EVERY } from './pathSegments.js'
import { Dynamic, Root, type Place, type Segment } from './place.js'
import * as Verdict from './verdict.js'

/** Options for `Graph.apart` and `Graph.disjoint`. */
export interface DisjointOptions {
  readonly facts?: FactSources
}

/** Apartness result paired with its `Receipt`. */
export interface ApartResult {
  readonly verdict: Verdict.Verdict<never>
  readonly receipt: Receipt
}

const emptyReceipt: Receipt = { assumptions: [], applied: [], leftAlone: [] }

const mergeReceipts = (a: Receipt, b: Receipt): Receipt => ({
  assumptions: [...a.assumptions, ...b.assumptions],
  applied: [...a.applied, ...b.applied],
  leftAlone: [...a.leftAlone, ...b.leftAlone],
})

const factList = (facts?: FactSources): ReadonlyArray<FactSource> =>
  facts === undefined ? [] : Array.isArray(facts) ? facts : [facts as FactSource]

const shouldPrefixState = (l: Root, r: Root, facts?: FactSources): boolean =>
  l === Root.Env ||
  r === Root.Env ||
  factList(facts).some(s => s.assumptions.some(a => a._tag === 'Schema' && a.at[0] === 'state'))

const normTerm = (n: Node.Node, root: Root, pfx: boolean): Node.Node =>
  pfx && root === Root.State ? Node.prefix(n, ['state']) : n

const OBLIGATION_KIND: Readonly<Record<LeftAlone['reason'], Verdict.Obligation['kind']>> = {
  'missing-env': 'missing-env',
  'fact-unknown': 'imprecise',
  'missing-implementation': 'unsupported',
  'unverified-claim': 'imprecise',
  'no-schema': 'imprecise',
  'may-refuse': 'refused',
  opaque: 'opaque',
}

const obligationFrom = (leftAlone: ReadonlyArray<LeftAlone>): Verdict.Obligation => {
  const hit = leftAlone.find(item => Option.isSome(item.obligation))
  if (hit !== undefined && Option.isSome(hit.obligation)) return hit.obligation.value
  const first = leftAlone[0]
  return first === undefined
    ? { kind: 'imprecise', detail: 'region test remained open' }
    : { kind: OBLIGATION_KIND[first.reason], detail: first.detail }
}

const evidenceFromReceipt = (receipt: Receipt): Verdict.ProofEvidence => {
  for (const entry of receipt.applied) {
    if (entry._tag === 'Fact' && Option.isSome(entry.evidence)) return entry.evidence.value
  }
  return receipt.applied.length === 0 ? Verdict.Proved('concrete') : Verdict.Proved('zone')
}

const concreteTrue: ApartResult = {
  verdict: Verdict.True(Option.some(Verdict.Proved('concrete'))),
  receipt: emptyReceipt,
}
const meetsFalse: ApartResult = { verdict: Verdict.False(), receipt: emptyReceipt }
const unknownImprecise = (detail: string): ApartResult => ({
  verdict: Verdict.Unknown(detail, Option.some({ kind: 'imprecise', detail })),
  receipt: emptyReceipt,
})

const specializeWith = (node: Node.Node, facts?: FactSources) =>
  specialize(wrap<never, unknown>(node), {} as never, facts === undefined ? {} : { facts })

/** Decide whether `node` is strictly `false` (never `true`, `null`, or `Refusal`). */
const decideFalse = (node: Node.Node, facts?: FactSources): ApartResult => {
  if (facts === undefined) {
    return Settled.$match(settleNode(node, {}, {}), {
      Known: ({ value }) =>
        value === false
          ? concreteTrue
          : value === true
            ? meetsFalse
            : unknownImprecise('null or refusal'),
      Open: ({ verdict }) => ({ verdict, receipt: emptyReceipt }),
    })
  }
  const { expr, receipt } = specializeWith(node, facts)
  if (Node.$is('Lit')(expr.node)) {
    if (expr.node.value === false) {
      return { verdict: Verdict.True(Option.some(evidenceFromReceipt(receipt))), receipt }
    }
    if (expr.node.value !== true) return unknownImprecise('non-boolean specialization')
    if (!receipt.applied.some(Applied.$is('Fact'))) return meetsFalse
    const concrete = settleNode(node, {}, {})
    if (Settled.$is('Known')(concrete)) {
      if (concrete.value === true) return meetsFalse
      if (concrete.value === false) return concreteTrue
    }
    return unknownImprecise('facts establish overlap only over their approximation')
  }
  const ob = obligationFrom(receipt.leftAlone)
  return { verdict: Verdict.Unknown(ob.detail, Option.some(ob)), receipt: emptyReceipt }
}

const litIs = (a: Node.Node, b: Node.Node, expected: boolean): boolean =>
  Node.$is('Lit')(a) && Node.$is('Lit')(b) && isOp.evaluate([a.value, b.value]) === expected

const apartKeys = (wKey: KeyPlace, rKey: KeyPlace, facts?: FactSources): ApartResult => {
  if (wKey.field !== rKey.field) return unknownImprecise('different key declarations')
  const pairs: ReadonlyArray<readonly [Node.Node, Node.Node]> =
    wKey.parts !== undefined && rKey.parts !== undefined
      ? wKey.parts.flatMap(([f, wv]) => {
          const rp = rKey.parts!.find(([rf]) => rf === f)
          return rp === undefined ? [] : [[wv, rp[1]] as const]
        })
      : [[wKey.value, rKey.value]]
  if (pairs.some(([a, b]) => litIs(a, b, false))) return concreteTrue
  const allComplete =
    wKey.parts === undefined ||
    rKey.parts === undefined ||
    (pairs.length === wKey.parts.length && pairs.length === rKey.parts.length)
  if (allComplete && pairs.every(([a, b]) => litIs(a, b, true))) return meetsFalse
  const wRoot = wKey.termRoot ?? Root.Env
  const rRoot = rKey.termRoot ?? Root.State
  const pfx = shouldPrefixState(wRoot, rRoot, facts)
  if (facts !== undefined && wKey.parts !== undefined && rKey.parts !== undefined) {
    for (const [wv, rv] of pairs) {
      const d = decideFalse(
        Node.Call({ op: isOp, args: [normTerm(wv, wRoot, pfx), normTerm(rv, rRoot, pfx)] }),
        facts,
      )
      if (Verdict.isTrue(d.verdict)) return d
    }
  }
  return decideFalse(
    Node.Call({
      op: isOp,
      args: [normTerm(wKey.value, wRoot, pfx), normTerm(rKey.value, rRoot, pfx)],
    }),
    facts,
  )
}

const normRegion = (region: RegionPlace, prefixState: boolean): RegionPlace =>
  prefixState && region.termRoot === Root.State
    ? Dynamic.Region({ ...region, test: Node.prefix(region.test, ['state']) })
    : region

const apartKeyRegion = (key: KeyPlace, region: RegionPlace, facts?: FactSources): ApartResult => {
  if (key.field !== region.field) return unknownImprecise('different key declarations')
  const kRoot = key.termRoot ?? Root.Env
  const pfx = shouldPrefixState(kRoot, region.termRoot, facts)
  const sub = substituteRegionKey(normRegion(region, pfx), key, t => normTerm(t, kRoot, pfx))
  return Option.isNone(sub)
    ? unknownImprecise('key parts not statically visible')
    : decideFalse(sub.value, facts)
}

const chooseSliceName = (facts?: FactSources): string => {
  const used = new Set<string>()
  for (const src of factList(facts)) {
    for (const a of src.assumptions) {
      if (a._tag === 'Schema' && a.at[0] !== undefined) used.add(a.at[0])
    }
  }
  if (!used.has('__key')) return '__key'
  for (let i = 0; ; i++) if (!used.has(`__key_${i}`)) return `__key_${i}`
}

const flattenAnd = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'bool.and'
    ? node.args.flatMap(flattenAnd)
    : [node]

const sliceField = (node: Node.Node, slice: string): string | undefined =>
  Node.$is('Path')(node) &&
  node.bound === undefined &&
  node.segments[0] === slice &&
  node.segments.length === 2
    ? node.segments[1]
    : undefined

const extractSliceEqs = (node: Node.Node, slice: string): ReadonlyMap<string, Node.Node> => {
  const eqs = new Map<string, Node.Node>()
  for (const part of flattenAnd(node)) {
    if (
      !Node.$is('Call')(part) ||
      Node.isForeign(part.op) ||
      part.op.id !== 'eq.is' ||
      part.args.length !== 2
    )
      continue
    const [a, b] = part.args as readonly [Node.Node, Node.Node]
    const fa = sliceField(a, slice)
    const fb = sliceField(b, slice)
    if (fa !== undefined) eqs.set(fa, b)
    else if (fb !== undefined) eqs.set(fb, a)
  }
  return eqs
}

const subEqs = (node: Node.Node, slice: string, eqs: ReadonlyMap<string, Node.Node>): Node.Node =>
  eqs.size === 0
    ? node
    : Node.mapPaths(node, p => {
        const f = sliceField(p, slice)
        return f !== undefined ? (eqs.get(f) ?? p) : p
      })

const buildKeySchema = (
  r1: RegionPlace,
  r2: RegionPlace,
  t1: Node.Node,
  t2: Node.Node,
  slice: string,
): Schema.Top => {
  const asts = new Map<string, SchemaAST.AST>()
  for (const [f, ast] of r1.keyAsts ?? []) asts.set(f, ast)
  for (const [f, ast] of r2.keyAsts ?? []) if (!asts.has(f)) asts.set(f, ast)
  const scan = (n: Node.Node) =>
    Node.mapPaths(n, p => {
      const f = sliceField(p, slice)
      if (f !== undefined && Option.isSome(p.ast) && !asts.has(f)) asts.set(f, p.ast.value)
      return p
    })
  scan(t1)
  scan(t2)
  return Schema.Struct(
    Object.fromEntries(
      r1.fields.map(f => [f, asts.has(f) ? Schema.make(asts.get(f)!) : Schema.Unknown]),
    ),
  )
}

const apartRegions = (r1: RegionPlace, r2: RegionPlace, facts?: FactSources): ApartResult => {
  if (r1.field !== r2.field) return unknownImprecise('different key declarations')
  const pfx = shouldPrefixState(r1.termRoot, r2.termRoot, facts)
  const slice = chooseSliceName(facts)
  const t1 = bindToSlice(normTerm(r1.test, r1.termRoot, pfx), r1.binder, slice)
  const t2 = bindToSlice(normTerm(r2.test, r2.termRoot, pfx), r2.binder, slice)
  const conj = Node.Call({
    op: andOp,
    args: [
      subEqs(t1, slice, extractSliceEqs(t2, slice)),
      subEqs(t2, slice, extractSliceEqs(t1, slice)),
    ],
  })
  const fast = decideFalse(conj, facts)
  if (Verdict.isTrue(fast.verdict) || Verdict.isFalse(fast.verdict)) return fast

  const sources = factList(facts)
  if (sources.length > 0) {
    const keySchema = buildKeySchema(r1, r2, t1, t2, slice)
    const rawConj = Node.Call({ op: andOp, args: [t1, t2] })
    for (const src of sources) {
      const ext = src.withSlice?.([slice], keySchema)
      if (ext === undefined) continue
      const disproved =
        Verdict.isFalse(ext.decide(rawConj)) ||
        (ext.narrow !== undefined &&
          (Verdict.isFalse(ext.narrow(t1, true).decide(t2)) ||
            Verdict.isFalse(ext.narrow(t2, true).decide(t1))))
      if (disproved) {
        return {
          verdict: Verdict.True(Option.some(ext.evidence ?? Verdict.Proved('zone'))),
          receipt: { assumptions: ext.assumptions, applied: [], leftAlone: [] },
        }
      }
    }
  }
  return fast
}

const hasField = (p: Place, at: number): boolean =>
  typeof p[at + 1] === 'string' && p[at + 1] !== EVERY

const fieldOnly = (hasField: boolean): ApartResult => (hasField ? concreteTrue : meetsFalse)

const meets = () => meetsFalse

const apartDynamic = (
  w: Dynamic,
  r: Dynamic,
  wField: boolean,
  rField: boolean,
  facts?: FactSources,
): ApartResult =>
  Dynamic.$match(w, {
    Key: wKey =>
      Dynamic.$match(r, {
        Key: rKey => apartKeys(wKey, rKey, facts),
        Region: rReg => apartKeyRegion(wKey, rReg, facts),
        Membership: () => fieldOnly(wField),
        Order: () => fieldOnly(wField),
        At: meets,
      }),
    Region: wReg =>
      Dynamic.$match(r, {
        Key: rKey => apartKeyRegion(rKey, wReg, facts),
        Region: rReg => apartRegions(wReg, rReg, facts),
        Membership: () => fieldOnly(wField),
        Order: () => fieldOnly(wField),
        At: meets,
      }),
    Order: ({ key: wKey }) =>
      Dynamic.$match(r, {
        Key: () => concreteTrue,
        Region: rReg =>
          !rReg.ordered
            ? concreteTrue
            : wKey !== undefined
              ? apartKeyRegion(wKey, rReg, facts)
              : meetsFalse,
        Membership: () => concreteTrue,
        Order: meets,
        At: meets,
      }),
    Membership: () =>
      Dynamic.$match(r, {
        Key: () => fieldOnly(rField),
        Region: () => fieldOnly(rField),
        Membership: meets,
        Order: meets,
        At: meets,
      }),
    At: meets,
  })

const apartPlace = (writePlace: Place, readPlace: Place, facts?: FactSources): ApartResult => {
  let pending: ApartResult | undefined
  for (let at = 0; at < Math.min(writePlace.length, readPlace.length); at++) {
    const w = writePlace[at]!
    const r = readPlace[at]!
    if (typeof w === 'string' && typeof r === 'string') {
      if (w === r || w === EVERY || r === EVERY) continue
      return concreteTrue
    }
    const wField = hasField(writePlace, at)
    const rField = hasField(readPlace, at)
    if (typeof w === 'string') {
      return wField &&
        ((w === EVERY && Dynamic.$is('Membership')(r as Dynamic)) ||
          Dynamic.$is('Order')(r as Dynamic))
        ? concreteTrue
        : meetsFalse
    }
    if (typeof r === 'string') {
      if (r !== EVERY) return meetsFalse
      const step = Dynamic.$match(w, {
        Key: () => (wField ? undefined : meetsFalse),
        Region: () => (wField ? undefined : meetsFalse),
        Order: () => (rField ? concreteTrue : meetsFalse),
        Membership: () => meetsFalse,
        At: () => meetsFalse,
      })
      if (step === undefined) continue
      return step
    }
    const segRes = apartDynamic(w, r, wField, rField, facts)
    if (Verdict.isTrue(segRes.verdict)) return segRes
    if (wField && rField) {
      if (pending === undefined || Verdict.isUnknown(segRes.verdict)) pending = segRes
      continue
    }
    return segRes
  }
  return pending ?? meetsFalse
}

const apartFor = (
  call: string,
  writes: Writes<Root>,
  reads: Reads<Root>,
  options?: DisjointOptions,
): ApartResult => {
  refuseMixed(call, writes.root, reads.root)
  const ws = [...writes.must, ...writes.may]
  if (ws.length === 0) return concreteTrue
  if (Option.isNone(reads.may)) {
    return {
      verdict: Verdict.Unknown(
        'unknown read footprint',
        Option.some({ kind: 'opaque', detail: 'unbounded opaque read' }),
      ),
      receipt: emptyReceipt,
    }
  }
  const rs = [...reads.must, ...reads.may.value]
  let receipt = emptyReceipt
  let unknown: Verdict.Verdict<never> | undefined
  let evidence: Option.Option<Verdict.ProofEvidence> = Option.some(Verdict.Proved('concrete'))
  for (const w of ws) {
    for (const r of rs) {
      const res = apartPlace(w, r, options?.facts)
      if (Verdict.isFalse(res.verdict)) return meetsFalse
      if (Verdict.isUnknown(res.verdict)) {
        unknown ??= res.verdict
      } else {
        receipt = mergeReceipts(receipt, res.receipt)
        if (Option.isSome(res.verdict.evidence) && res.verdict.evidence.value.tier !== 'concrete') {
          evidence = res.verdict.evidence
        }
      }
    }
  }
  return unknown !== undefined
    ? { verdict: unknown, receipt: emptyReceipt }
    : { verdict: Verdict.True(evidence), receipt }
}

/** Tri-valued apartness with proof receipt (used by `Change.plan`). */
export const apartWithReceipt = <W extends Root, R extends Root>(
  writes: Writes<W>,
  reads: Reads<R> & SameRoot<W, R>,
  options?: DisjointOptions,
): ApartResult => apartFor('Graph.apart', writes, reads, options)

/** Tri-valued apartness: `True`, `False`, or `Unknown` (named obligation). */
export const apart = <W extends Root, R extends Root>(
  writes: Writes<W>,
  reads: Reads<R> & SameRoot<W, R>,
  options?: DisjointOptions,
): Verdict.Verdict<never> => apartFor('Graph.apart', writes, reads, options).verdict

/** Boolean convenience: `Verdict.isTrue(apart(writes, reads, options))`. */
export const disjoint = <W extends Root, R extends Root>(
  writes: Writes<W>,
  reads: Reads<R> & SameRoot<W, R>,
  options?: DisjointOptions,
): boolean => Verdict.isTrue(apartFor('Graph.disjoint', writes, reads, options).verdict)

export interface RegionGuardResult {
  readonly when: Node.Node
  readonly receipt: Receipt
  readonly list: ReadonlyArray<string>
  readonly writeKeys: ReadonlyArray<Node.Node>
}

const guardTermForPair = (
  w: Segment,
  r: Segment,
): Option.Option<{ readonly term: Node.Node; readonly writeKey: Node.Node }> => {
  if (typeof w === 'string' || typeof r === 'string') return Option.none()
  const norm = (n: Node.Node, root: Root): Node.Node =>
    root === Root.State ? Node.prefix(n, ['state']) : n
  const keyVsReg = (wKey: KeyPlace, rReg: RegionPlace) => {
    if (wKey.field !== rReg.field) return Option.none()
    const wRoot = wKey.termRoot ?? Root.Env
    return Option.map(
      substituteRegionKey(normRegion(rReg, true), wKey, t => norm(t, wRoot)),
      tested => ({
        term: Node.Call({ op: notOp, args: [tested] }),
        writeKey: norm(wKey.value, wRoot),
      }),
    )
  }
  const none = () => Option.none<never>()
  return Dynamic.$match(w, {
    Key: wKey =>
      Dynamic.$match(r, {
        Region: rReg => keyVsReg(wKey, rReg),
        Key: rKey => {
          if (wKey.field !== rKey.field) return Option.none()
          const wk = norm(wKey.value, wKey.termRoot ?? Root.Env)
          return Option.some({
            term: Node.Call({
              op: notOp,
              args: [
                Node.Call({ op: isOp, args: [wk, norm(rKey.value, rKey.termRoot ?? Root.State)] }),
              ],
            }),
            writeKey: wk,
          })
        },
        Membership: none,
        Order: none,
        At: none,
      }),
    Order: ({ key: wKey }) =>
      wKey !== undefined && Dynamic.$is('Region')(r) && r.ordered
        ? keyVsReg(wKey, r)
        : Option.none(),
    Region: none,
    Membership: none,
    At: none,
  })
}

/** Build a dynamic step-time guard (`when`) proving every dynamic write key falls outside read region(s). */
export const regionGuard = <W extends Root, R extends Root>(
  writes: Writes<W>,
  reads: Reads<R> & SameRoot<W, R>,
  facts?: FactSources,
): Option.Option<RegionGuardResult> => {
  refuseMixed('Graph.regionGuard', writes.root, reads.root)
  if (Option.isNone(reads.may)) return Option.none()
  const writePlaces = [...writes.must, ...writes.may]
  const readPlaces = [...reads.must, ...reads.may.value]
  let receipt = emptyReceipt
  const terms = new Map<string, Node.Node>()
  const keys = new Map<string, Node.Node>()
  let list: ReadonlyArray<string> | undefined
  for (const wp of writePlaces) {
    for (const rp of readPlaces) {
      const res = apartPlace(wp, rp, facts)
      if (Verdict.isTrue(res.verdict)) {
        receipt = mergeReceipts(receipt, res.receipt)
        continue
      }
      let matched = false
      for (let at = 0; at < Math.min(wp.length, rp.length); at++) {
        const ws = wp[at]!
        const rs = rp[at]!
        if (typeof ws === 'string' && typeof rs === 'string') {
          if (ws === rs) continue
          break
        }
        const built = guardTermForPair(ws, rs)
        if (Option.isNone(built)) return Option.none()
        const prefix = wp.slice(0, at)
        if (!prefix.every((seg): seg is string => typeof seg === 'string')) return Option.none()
        list ??= prefix
        terms.set(Node.key(built.value.term), built.value.term)
        keys.set(Node.key(built.value.writeKey), built.value.writeKey)
        matched = true
        break
      }
      if (!matched) return Option.none()
    }
  }
  if (terms.size === 0 || list === undefined) return Option.none()
  const listTerms = Array.from(terms.values())
  const raw = listTerms.length === 1 ? listTerms[0]! : Node.Call({ op: andOp, args: listTerms })
  const sim = specializeWith(raw, facts)
  return Option.some({
    when: sim.expr.node,
    receipt: mergeReceipts(receipt, sim.receipt),
    list,
    writeKeys: Array.from(keys.values()),
  })
}
