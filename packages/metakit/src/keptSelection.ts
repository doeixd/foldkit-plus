import { Match, Option } from 'effect'
import { entryTable } from './keptTable.js'
import { normalizeMapKey } from './keptMap.js'
import { askRead } from './keptMakePipeline.js'
import { openedFor, selectionOf } from './openedFor.js'
import { readBy } from './readBySchema.js'
import { isArray } from './platform.js'
import { entryAt, type KeyedTable, partsOf } from './keyedTable.js'
import type { RowChange } from './keptDelta.js'
import type { Store } from './keptReceive.js'
import type { MapOp, ReadOp } from './keptMake.js'
import {
  emptyAuxTable,
  selectedRows,
  storedRowOf,
  moveAuxKey,
  relabelAuxTable,
  removeAuxKey,
  setAuxAt,
  syncPositions,
} from './keptPositions.js'
import * as Node from './node.js'

export interface ReadState<In, Out> {
  readonly _tag: 'Read'
  readonly spec: ReadOp<In, Out>
  readonly source: KeyedTable<In, string>
  readonly output: KeyedTable<Out, string>
  readonly refusal: Option.Option<Node.Refusal>
  readonly outerEnv: unknown
  readonly receiver: Store | undefined
}

export const projectedRow = <In>(
  spec: MapOp<In, unknown> | ReadOp<In, unknown>,
  row: In,
  outer: unknown,
  receive: Store,
): unknown => {
  if (spec._tag === 'Map') return storedRowOf(spec.transform, row, outer, receive)
  const { plan } = askRead(spec)
  if (plan.kind !== 'each') throw Node.unmadePart('Kept', 'the single row declaration')
  return Node.isRefusal(row) ? row : receive(readBy(plan.ast, row))
}

// A union chooses the declaration for the surviving list as a whole. A tuple
// reads positions in that list. Preserve keys even when values coincide.
export const readList = <In>(
  spec: ReadOp<In, unknown>,
  source: KeyedTable<In, string>,
  receiver: Store | undefined,
  outerEnv: unknown,
): ReadState<In, unknown> => {
  const refused = (reason: Node.Refusal): ReadState<In, unknown> => ({
    _tag: 'Read',
    spec,
    source,
    receiver,
    outerEnv,
    refusal: Option.some(reason),
    output: emptyAuxTable(),
  })
  askRead(spec)
  if (spec.plan.kind !== 'list') throw Node.unmadePart('Kept', 'the list selection')
  const before = source.toArray()
  const selected = selectedRows(spec.plan.selection, before, outerEnv)
  if (Node.isRefusal(selected)) return refused(selected)
  const matches = selectionOf(before, selected)
  if (Option.isNone(matches)) throw Node.unmadePart('Kept', 'the selected rows')
  const rows =
    receiver === undefined && spec.plan.answer === 'whole' ? openedFor(selected) : undefined
  if (Node.isRefusal(rows)) return refused(rows)
  if (rows !== undefined && (!isArray(rows) || rows.length !== matches.value.length))
    throw Node.unmadePart('Kept', 'the read list')
  const keys: Array<unknown> = []
  const values: Array<unknown> = []
  for (let i = 0; i < matches.value.length; i++) {
    const { index, read } = matches.value[i]!
    keys.push(entryAt(source, index)[1])
    let value: unknown
    if (receiver !== undefined) value = receiver(read())
    else value = rows === undefined ? before[index] : rows[i]
    if (Node.isRefusal(value)) return refused(value)
    values.push(value)
  }
  return {
    _tag: 'Read',
    spec,
    source,
    receiver,
    outerEnv,
    refusal: Option.none(),
    output: entryTable('', ...partsOf(keys, values)),
  }
}

export const changedSource = <In>(
  initial: KeyedTable<In, string>,
  deltas: ReadonlyArray<RowChange<In, unknown>>,
): KeyedTable<In, string> => {
  let source = initial
  for (const delta of deltas) {
    const sync = syncPositions(entryTable<undefined, string>('', source.index, source.tree), delta)
    const k = normalizeMapKey(delta.key)
    source = relabelAuxTable(source, sync.relabelled)
    Match.valueTags(delta, {
      Added: ({ row }) => {
        if (sync.oldOrd === undefined && sync.newOrd !== undefined) {
          source = setAuxAt(source, k, sync.newOrd, row)
        }
      },
      Removed: () => {
        if (sync.oldOrd !== undefined) source = removeAuxKey(source, k)
      },
      Updated: ({ after }) => {
        if (sync.newOrd !== undefined) source = setAuxAt(source, k, sync.newOrd, after)
      },
      Moved: () => {
        if (sync.newOrd !== undefined) source = moveAuxKey(source, k, sync.newOrd)
      },
    })
  }
  return source
}
