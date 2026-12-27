import { enteringEntries, enteringRow, type Enter } from './keptIngress.js'
/**
 * Persistent state, initialization, reading, and reference evaluation for a
 * kept `JoinOp` over a declared `Relation`.
 */
import { valueKey, type KeyPart } from './logicalDomain.js'
import { tupleText } from './ops/valueKey.js'
import { Match, Option, Result, type Schema, type SchemaAST } from 'effect'
import { entryAt, type KeyedTable, ordOf } from './keyedTable.js'
import { evaluateFoldIn, foldOutcome, initFoldOver, type FoldState } from './keptFolds.js'
import type { JoinOp } from './keptMake.js'
import { keptIncomplete, keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import { emptyMap, takeEntries, type PersistentMap } from './keptMap.js'
import { emptyAuxTable, entriesOfTable, makePositions, setAuxAt } from './keptPositions.js'
import * as Node from './node.js'
import * as Path from './path.js'
import { readSegments } from './pathRead.js'
import { fieldPlace } from './placeParts.js'
import { facts } from './platform.js'

const normKey = <K>(k: K): K => (Object.is(k, -0) ? (0 as K) : k)

type JoinKey = Result.Result<KeyPart, Node.Refusal>

/** The paths of a relation's key fields, by the Schema of the row each is read from. */
interface JoinPaths {
  readonly parent: ReadonlyArray<Node.PathNode>
  readonly child: ReadonlyArray<Node.PathNode>
}

// state: the paths a join's own Schemas and field names give; they die with the join
const madePaths = /* @__PURE__ */ facts<object, JoinPaths>()

/** None for the parent of a relation made with the deprecated `parent` and `child`, which keeps no Schema of it. */
const rowAst = (schema: Schema.Top | undefined): Option.Option<SchemaAST.AST> =>
  Option.map(Option.fromUndefinedOr(schema), ({ ast }) => ast)

/** How each side's rows come in. */
export const joinDoors = <Parent, Child, Out>(spec: JoinOp<Parent, Child, Out>) => {
  const door = (schema: Schema.Top | undefined): Enter =>
    Option.match(rowAst(schema), { onNone: () => row => row, onSome: enteringRow })
  return { parent: door(spec.relation.to), child: door(spec.relation.from) }
}

export const joinPathsOf = <Parent, Child, Out>(spec: JoinOp<Parent, Child, Out>): JoinPaths => {
  const { relation } = spec
  const made = madePaths.get(spec)
  if (made !== undefined) return made
  const paths: JoinPaths = {
    parent: spec.parentKeyFields.map(
      name => Path.make([name], fieldPlace(rowAst(relation.to), name)).node,
    ),
    child: spec.foreignKeyFields.map(
      name => Path.make([name], fieldPlace(rowAst(relation.from), name)).node,
    ),
  }
  madePaths.set(spec, paths)
  return paths
}

/**
 * A row's join key: one field's scalar, or for several fields one text holding
 * every part with its type (`1` and `"1"` differ), compared and never ordered.
 * A refusal in any part decides before a null part, which matches nothing.
 */
export const readJoinKey = (
  row: unknown,
  fields: ReadonlyArray<Node.PathNode>,
  at: string,
): JoinKey => {
  if (fields.length === 1) return readJoinPart(row, fields[0]!, at)
  const parts = new Array<KeyPart>(fields.length)
  let hasNull = false
  for (let i = 0; i < fields.length; i++) {
    const part = readJoinPart(row, fields[i]!, at)
    if (Result.isFailure(part)) return part
    if (part.success === null) hasNull = true
    parts[i] = part.success
  }
  return Result.succeed(hasNull ? null : tupleText(parts))
}

const readJoinPart = (row: unknown, field: Node.PathNode, at: string): JoinKey => {
  // Read as a path in a row term reads it (`distinct`, `group` and `sort` read their keys so).
  const raw = readSegments(row, field.segments, undefined, field)
  if (raw === null) return Result.succeed(null)
  if (Node.isRefusal(raw)) return Result.fail(raw)
  const refused = Node.refusedForEquality(at, raw)
  if (refused !== undefined) return Result.fail(refused)
  const key = valueKey(raw, at, 'join key')
  return Node.isRefusal(key) ? Result.fail(key) : Result.succeed(key)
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
      fState === undefined ? evaluateFoldIn(spec.fold, [], undefined) : foldOutcome(fState)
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
  parentInput: ReadonlyArray<readonly [unknown, Parent]>,
  childInput: ReadonlyArray<readonly [unknown, Child]>,
  outerEnv?: unknown,
): JoinState<Parent, Child, Out> => {
  const { parent, child } = joinDoors(spec)
  const parentEntries = enteringEntries(parent, takeEntries(parentInput))
  const childEntries = enteringEntries(child, takeEntries(childInput))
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
    const res = readJoinKey(row, joinPathsOf(spec).parent, 'kept.join')
    if (Result.isFailure(res)) {
      parentRefusals = setAuxAt(parentRefusals, k, i, res.failure)
      continue
    }
    parentJoinKey = parentJoinKey.set(k, res.success)
    if (res.success !== null) {
      const bucket = parentsByJoinKey.get(res.success) ?? emptyAuxTable<Parent>()
      parentsByJoinKey = parentsByJoinKey.set(res.success, setAuxAt(bucket, k, i, row))
    }
  }

  let childrenByParent = emptyMap<unknown, KeyedTable<Child, string>>()
  let childReverse = emptyMap<unknown, unknown>()
  let childRefusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < childEntries.length; i++) {
    const k = cKeys[i]!
    const row = childEntries[i]![1]
    const res = readJoinKey(row, joinPathsOf(spec).child, 'kept.join')
    if (Result.isFailure(res)) {
      childRefusals = setAuxAt(childRefusals, k, i, res.failure)
      continue
    }
    if (res.success !== null) {
      childReverse = childReverse.set(k, res.success)
      const bucket = childrenByParent.get(res.success) ?? emptyAuxTable<Child>()
      childrenByParent = childrenByParent.set(res.success, setAuxAt(bucket, k, i, row))
    }
  }

  let childFolds = emptyMap<unknown, FoldState<Child, unknown>>()
  if (spec.fold !== undefined) {
    for (const [fk, bucket] of childrenByParent.entries()) {
      childFolds = childFolds.set(fk, initFoldOver(spec.fold, entriesOfTable(bucket), outerEnv))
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
  parentInput: ReadonlyArray<readonly [unknown, Parent]>,
  childInput: ReadonlyArray<readonly [unknown, Child]>,
  outerEnv?: unknown,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> => {
  const { parent, child } = joinDoors(spec)
  const parentEntries = enteringEntries(parent, takeEntries(parentInput))
  const childEntries = enteringEntries(child, takeEntries(childInput))
  const parentKeyed: Array<readonly [unknown, Parent, unknown]> = []
  for (const [pk, row] of parentEntries) {
    const res = readJoinKey(row, joinPathsOf(spec).parent, 'kept.join')
    if (Result.isFailure(res)) return keptRefused(res.failure)
    parentKeyed.push([normKey(pk), row, res.success] as const)
  }
  const childrenByKey = new Map<unknown, Array<Child>>()
  for (const [, row] of childEntries) {
    const res = readJoinKey(row, joinPathsOf(spec).child, 'kept.join')
    if (Result.isFailure(res)) return keptRefused(res.failure)
    if (res.success !== null) {
      const list = childrenByKey.get(res.success)
      if (list === undefined) childrenByKey.set(res.success, [row])
      else list.push(row)
    }
  }
  const out: Array<readonly [unknown, Out]> = []
  for (const [pk, parent, jk] of parentKeyed) {
    const kids = jk === null ? [] : (childrenByKey.get(jk) ?? [])
    if (spec.fold !== undefined) {
      const folded = evaluateFoldIn(spec.fold, kids, outerEnv)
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
