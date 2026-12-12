/**
 * Persistent state, initialization, reading, and reference evaluation for a
 * kept `JoinOp` over a declared `Relation`.
 */
import { Match } from 'effect'
import { entryAt, type KeyedTable, ordOf } from './keyedTable.js'
import { evaluateFold, foldOutcome, initFold, type FoldState } from './keptFolds.js'
import type { JoinOp } from './keptMake.js'
import { keptIncomplete, keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import { emptyMap, type PersistentMap } from './keptMap.js'
import { emptyAuxTable, entriesOfTable, makePositions, setAuxAt } from './keptPositions.js'
import * as Node from './node.js'

const normKey = <K>(k: K): K => (Object.is(k, -0) ? (0 as K) : k)

const readField = (row: unknown, field: string): unknown =>
  typeof row === 'object' && row !== null && Object.hasOwn(row, field)
    ? (row as Readonly<Record<string, unknown>>)[field]
    : undefined

type JoinKey =
  | { readonly ok: true; readonly key: unknown }
  | { readonly ok: false; readonly refusal: Node.Refusal }

/**
 * A row's join key: one field's scalar, or for several fields one text holding
 * every part with its type (`1` and `"1"` differ), compared and never ordered.
 * A refusal in any part decides before a null part, which matches nothing.
 */
export const readJoinKey = (row: unknown, fields: ReadonlyArray<string>, at: string): JoinKey => {
  if (fields.length === 1) return readJoinPart(row, fields[0]!, at)
  const parts = new Array<unknown>(fields.length)
  let hasNull = false
  for (let i = 0; i < fields.length; i++) {
    const part = readJoinPart(row, fields[i]!, at)
    if (!part.ok) return part
    if (part.key === null) hasNull = true
    parts[i] = part.key
  }
  return { ok: true, key: hasNull ? null : JSON.stringify(parts) }
}

const readJoinPart = (row: unknown, field: string, at: string): JoinKey => {
  const raw = readField(row, field)
  if (raw === null || raw === undefined) return { ok: true, key: null }
  const refused = Node.refusedForEquality(at, raw)
  if (refused !== undefined) return { ok: false, refusal: refused }
  if (typeof raw === 'string') return { ok: true, key: Node.wellFormed(raw) }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return {
        ok: false,
        refusal: new Node.Refusal({ reason: 'non-finite', at, detail: `join key is ${raw}` }),
      }
    }
    return { ok: true, key: raw === 0 ? 0 : raw }
  }
  if (typeof raw === 'boolean') return { ok: true, key: raw }
  return { ok: false, refusal: Node.illTyped(at, 'a scalar join key', raw) }
}

/** Persistent state of a kept `JoinOp`. */
export interface JoinState<Parent, Child, Out> {
  readonly _tag: 'JoinState'
  readonly spec: JoinOp<Parent, Child, Out>
  readonly parentPositions: KeyedTable<undefined, string>
  readonly parents: KeyedTable<Parent, string>
  readonly parentJoinKey: PersistentMap<unknown, unknown>
  readonly parentsByJoinKey: PersistentMap<unknown, KeyedTable<Parent, string>>
  readonly childPositions: KeyedTable<undefined, string>
  readonly childrenByParent: PersistentMap<unknown, KeyedTable<Child, string>>
  readonly childReverse: PersistentMap<unknown, unknown>
  readonly childFolds: PersistentMap<unknown, FoldState<Child, unknown>>
  readonly output: KeyedTable<Out, string>
  readonly parentRefusals: KeyedTable<Node.Refusal, string>
  readonly childRefusals: KeyedTable<Node.Refusal, string>
  readonly foldRefusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

export const buildJoinedOutput = <Parent, Child, Out>(
  spec: JoinOp<Parent, Child, Out>,
  parent: Parent,
  joinKey: unknown,
  childrenByParent: PersistentMap<unknown, KeyedTable<Child, string>>,
  childFolds: PersistentMap<unknown, FoldState<Child, unknown>>,
): KeptOutcome<Out> => {
  if (spec.fold !== undefined) {
    const fState = joinKey === null ? undefined : childFolds.get(joinKey)
    const outcome =
      fState === undefined ? evaluateFold(spec.fold, [], undefined) : foldOutcome(fState)
    return Match.valueTags(outcome, {
      Value: ({ value }) => keptValue({ parent, value } as Out),
      Refused: ({ refusal }) => keptRefused(refusal),
      Incomplete: ({ reason }) => keptIncomplete(reason),
    })
  }
  const bucket = joinKey === null ? undefined : childrenByParent.get(joinKey)
  return keptValue({ parent, children: bucket === undefined ? [] : bucket.toArray() } as Out)
}

/** Initialize a persistent `JoinState` from initial parent and child `[key, row]` entries. */
export const initJoin = <Parent, Child, Out>(
  spec: JoinOp<Parent, Child, Out>,
  parentEntries: ReadonlyArray<readonly [unknown, Parent]>,
  childEntries: ReadonlyArray<readonly [unknown, Child]>,
  outerEnv?: unknown,
): JoinState<Parent, Child, Out> => {
  const pKeys = parentEntries.map(([k]) => normKey(k))
  const cKeys = childEntries.map(([k]) => normKey(k))
  const parentPositions = makePositions(pKeys)
  const childPositions = makePositions(cKeys)

  let parents = emptyAuxTable<Parent>()
  let parentJoinKey = emptyMap<unknown, unknown>()
  let parentsByJoinKey = emptyMap<unknown, KeyedTable<Parent, string>>()
  let parentRefusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < parentEntries.length; i++) {
    const k = pKeys[i]!
    const row = parentEntries[i]![1]
    parents = setAuxAt(parents, k, i, row)
    const res = readJoinKey(row, spec.parentKeyFields, 'kept.join')
    if (!res.ok) {
      parentRefusals = setAuxAt(parentRefusals, k, i, res.refusal)
      continue
    }
    parentJoinKey = parentJoinKey.set(k, res.key)
    if (res.key !== null) {
      const bucket = parentsByJoinKey.get(res.key) ?? emptyAuxTable<Parent>()
      parentsByJoinKey = parentsByJoinKey.set(res.key, setAuxAt(bucket, k, i, row))
    }
  }

  let childrenByParent = emptyMap<unknown, KeyedTable<Child, string>>()
  let childReverse = emptyMap<unknown, unknown>()
  let childRefusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < childEntries.length; i++) {
    const k = cKeys[i]!
    const row = childEntries[i]![1]
    const res = readJoinKey(row, spec.foreignKeyFields, 'kept.join')
    if (!res.ok) {
      childRefusals = setAuxAt(childRefusals, k, i, res.refusal)
      continue
    }
    if (res.key !== null) {
      childReverse = childReverse.set(k, res.key)
      const bucket = childrenByParent.get(res.key) ?? emptyAuxTable<Child>()
      childrenByParent = childrenByParent.set(res.key, setAuxAt(bucket, k, i, row))
    }
  }

  let childFolds = emptyMap<unknown, FoldState<Child, unknown>>()
  if (spec.fold !== undefined) {
    for (const [fk, bucket] of childrenByParent.entries()) {
      childFolds = childFolds.set(fk, initFold(spec.fold, entriesOfTable(bucket), outerEnv))
    }
  }

  let output = emptyAuxTable<Out>()
  let foldRefusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < parentEntries.length; i++) {
    const k = pKeys[i]!
    if (ordOf(parentRefusals, k) !== undefined) continue
    const built = buildJoinedOutput(
      spec,
      parentEntries[i]![1],
      parentJoinKey.get(k) ?? null,
      childrenByParent,
      childFolds,
    )
    Match.valueTags(built, {
      Value: ({ value }) => {
        output = setAuxAt(output, k, i, value)
      },
      Refused: ({ refusal }) => {
        foldRefusals = setAuxAt(foldRefusals, k, i, refusal)
      },
      Incomplete: () => {},
    })
  }

  return {
    _tag: 'JoinState',
    spec,
    parentPositions,
    parents,
    parentJoinKey,
    parentsByJoinKey,
    childPositions,
    childrenByParent,
    childReverse,
    childFolds,
    output,
    parentRefusals,
    childRefusals,
    foldRefusals,
    outerEnv,
  }
}

/** Read the current keyed output entries of a persistent `JoinState`. */
export const joinEntries = <Parent, Child, Out>(
  state: JoinState<Parent, Child, Out>,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> => {
  if (state.parentRefusals.size > 0) {
    return keptRefused(entryAt(state.parentRefusals, 0)[2] as Node.Refusal)
  }
  if (state.childRefusals.size > 0) {
    return keptRefused(entryAt(state.childRefusals, 0)[2] as Node.Refusal)
  }
  if (state.foldRefusals.size > 0) {
    return keptRefused(entryAt(state.foldRefusals, 0)[2] as Node.Refusal)
  }
  return keptValue(entriesOfTable(state.output))
}

/** Evaluate a `JoinOp` afresh over parent and child entries (the reference semantics). */
export const evaluateJoin = <Parent, Child, Out>(
  spec: JoinOp<Parent, Child, Out>,
  parentEntries: ReadonlyArray<readonly [unknown, Parent]>,
  childEntries: ReadonlyArray<readonly [unknown, Child]>,
  outerEnv?: unknown,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> => {
  const parentKeyed: Array<readonly [unknown, Parent, unknown]> = []
  for (const [pk, row] of parentEntries) {
    const res = readJoinKey(row, spec.parentKeyFields, 'kept.join')
    if (!res.ok) return keptRefused(res.refusal)
    parentKeyed.push([normKey(pk), row, res.key] as const)
  }
  const childrenByKey = new Map<unknown, Array<Child>>()
  for (const [, row] of childEntries) {
    const res = readJoinKey(row, spec.foreignKeyFields, 'kept.join')
    if (!res.ok) return keptRefused(res.refusal)
    if (res.key !== null) {
      const list = childrenByKey.get(res.key)
      if (list === undefined) childrenByKey.set(res.key, [row])
      else list.push(row)
    }
  }
  const out: Array<readonly [unknown, Out]> = []
  for (const [pk, parent, jk] of parentKeyed) {
    const kids = jk === null ? [] : (childrenByKey.get(jk) ?? [])
    if (spec.fold !== undefined) {
      const folded = evaluateFold(spec.fold, kids, outerEnv)
      const failed = Match.valueTags(folded, {
        Value: ({ value }) => {
          out.push([pk, { parent, value } as Out] as const)
          return undefined
        },
        Refused: ({ refusal }) => keptRefused<ReadonlyArray<readonly [unknown, Out]>>(refusal),
        Incomplete: ({ reason }) => keptIncomplete<ReadonlyArray<readonly [unknown, Out]>>(reason),
      })
      if (failed !== undefined) return failed
    } else {
      out.push([pk, { parent, children: kids } as Out] as const)
    }
  }
  return keptValue(out)
}
