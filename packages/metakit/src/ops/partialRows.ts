/**
 * A `Rows` node over a partly known environment, for both readers of one: a
 * value where its elements are known and the fold's own kernel (`folds.ts`),
 * reading them in evaluation's order, reaches its answer through known
 * answers only; decided early where a law of its fold says so (`foldLaws`); left
 * to the reader otherwise, which keeps it with its body partly evaluated
 * (`residualizeNode`) or as what stands open (`judgeNode`).
 */
import type { CallFrame } from '../foreignFrame.js'
import { Option } from 'effect'
import * as Node from '../node.js'
import { withoutEach } from '../foldScope.js'
import { isTable } from '../loweredTable.js'
import { needsRowRead, readFoldResult, takesOne } from '../pathRead.js'
import { isRecord, openedInTerm, partialListAt, pinnedAt } from '../pathStore.js'
import { isPlainObject } from '../platform.js'
import { isReading, type Reading, storedRows } from '../placeReading.js'
import { openedWhole } from '../termValue.js'
import { readRelated } from '../foldMade.js'
import { foldLaws } from './foldLaws.js'
import { EMPTY_FOREIGN, foreignEntry } from '../implementationTable.js'
import type { Authentic } from '../made.js'
import { cannotRefuse } from './kind.js'
import {
  ambiguous,
  at,
  canonicalDistinctKey,
  type Combine,
  Elements,
  elementsOf,
  passing,
} from './rows.js'
import { holdsRow, sourceWaits } from './waits.js'
import { bodyAt } from './tupleBody.js'

/** Whether `value` holds no plain object, `HeldList`, or `Set` (so it cannot carry an incomplete related row). */
const isAtomic = (value: unknown): boolean => {
  if (value === null || typeof value !== 'object') return true
  const unwrapped = openedInTerm(value)
  if (!Object.is(unwrapped, value)) return isAtomic(unwrapped)
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index) || !isAtomic(value[index])) return false
    }
    return true
  }
  return !isTable(value) && !(value instanceof Set) && !isPlainObject(value)
}

/** The rows a fold gives of the list `list` reads, or the one it gives, as a term holds them. */
const partOf = (list: Reading, rows: Node.Rows, given: unknown): unknown =>
  given === null || Node.isRefusal(given)
    ? given
    : openedWhole(
        rows.fold.id === 'keep' || rows.fold.id === 'patch'
          ? list.over(given as object)
          : list.element(given),
      )

/** How a fold decides an answer or a bound when only some rows are known. */
export type OnOpen = <T>(part: {
  readonly rows: Node.Rows
  readonly whole: boolean
  readonly tests: ReadonlyArray<T>
  readonly values: ReadonlyArray<T>
  readonly reader: Node.RowsReader<T>
  readonly kept: (lowerBound?: number) => T
}) => T

/**
 * An answer some held element's test gives that decides the fold whatever
 * the others give: over every element, the value its fold is `absorbing` in;
 * over some of the related rows, a held answer a `monotone` fold cannot move
 * away from (a pass for `any`, which more rows never make false; a failure
 * for `every`, which more rows never make true).
 */
export const openQuantifier: OnOpen = ({ rows, whole, tests, reader, kept }) => {
  const id = rows.fold.id
  if (id !== 'any' && id !== 'every') return kept()
  const { absorbing, monotone } = foldLaws[id]
  const decisive = whole ? absorbing : { value: monotone === 'up', result: monotone === 'up' }
  if (decisive === undefined) return kept()
  const { value, result } = decisive
  const { known } = reader
  return tests.some(test => Option.exists(known(test), answer => passing(answer) === value))
    ? reader.value(result)
    : kept()
}

/**
 * `rows` over `partialEnv` as `reader` judges it, its fold combining known
 * answers with `combine`. `lookup` reads what the environment holds where a
 * read reads, through its forms, whole or not: a list held in part, or a row
 * only part of which is known, whose related rows can be held all the same.
 */
export const partialRows = <T>(
  combine: Combine,
  onOpen: OnOpen | undefined,
  rows: Node.Rows,
  partialEnv: unknown,
  reader: Node.RowsReader<T>,
  lookup: (source: Node.Node) => Option.Option<unknown>,
  foreign?: Authentic<Node.ForeignImplementations>,
  pinnable = false,
  frame?: CallFrame,
): T => {
  const sourceNode = Node.rowsSource(rows.over)
  const emitsRows =
    rows.fold.id === 'keep' ||
    rows.fold.id === 'patch' ||
    (takesOne(rows) && Option.isNone(rows.value))
  // Rows handed to a fold that waits are kept, so their source is judged once: a chain of folds
  // would be judged twice at each of them.
  const isKeptForWaiting = reader.waits && emitsRows
  const source = reader.judge(sourceNode, partialEnv, isKeptForWaiting)
  const outer = withoutEach(partialEnv, rows.binder)
  const found = reader.known(source)
  // Evaluation refuses such a list only where the fold reads the row, so its rows are asked one by one.
  // The rows of a list a place holds are read as they are stored, each by its Schema, once. A set is
  // no list until its members are read.
  const given =
    Node.RowsOver.$is('List')(rows.over) && Option.isSome(found)
      ? lookup(sourceNode)
      : Option.none()
  const stored = Option.flatMap(given, storedRows)
  const passedOn = Option.isSome(stored) ? Option.filter(given, isReading) : Option.none()
  const isRefusedForRow = Option.exists(found, Node.isRefusal) && Option.isSome(stored)
  const sourceValue = Option.orElse(stored, () => found)
  // Decided by what the source is known to give, and kept over what of it still waits.
  const kept = (lowerBound?: number): T => {
    const waits = isRefusedForRow || sourceWaits(rows, reader.waits)
    return reader.kept(
      rows,
      waits && !isKeptForWaiting ? reader.judge(sourceNode, partialEnv, true) : source,
      outer,
      lowerBound,
    )
  }
  const knownRows = Option.isNone(sourceValue)
    ? Node.RowsOver.$match(rows.over, {
        List: () => partialListAt(sourceNode, lookup),
        Related: () => Option.none(),
      })
    : Option.none()
  // A fold whose test pins the key reads only the row at it, and a partial list holds that row or lacks it.
  const pinned =
    pinnable && Option.isSome(knownRows)
      ? Option.map(
          pinnedAt(rows, knownRows.value, pin => reader.known(reader.judge(pin.value, outer))),
          ({ pin, key }) => ({ pin, row: knownRows.value.get(key) }),
        )
      : Option.none()
  // The rows but the pinned one pass a negated pin, and a partial list lacks some.
  if (Option.exists(pinned, ({ pin }) => pin.negated)) return kept()
  // A pinned row the list lacks may sit among the rows it does not hold.
  if (Option.exists(pinned, ({ row }) => Option.isNone(row))) return kept()
  const held: Option.Option<Elements> = Option.isSome(sourceValue)
    ? Option.some(elementsOf(rows, sourceValue.value, true))
    : Node.RowsOver.$match(rows.over, {
        List: () =>
          Option.map(knownRows, list =>
            Option.isSome(pinned)
              ? Elements.Held({ elements: Option.toArray(pinned.value.row), whole: true })
              : elementsOf(rows, list, true),
          ),
        // The row may be known only in part: its related rows can be held all the same.
        Related: ({ of, relation }) => {
          if (!Node.$is('Path')(of)) return Option.none()
          return Option.flatMap(lookup(of), row =>
            isRecord(row)
              ? Option.map(readRelated(row, relation), slot =>
                  elementsOf(rows, { [relation.slot]: slot }, true),
                )
              : Option.none(),
          )
        },
      })
  if (Option.isNone(held)) return kept()
  // Narrowed, not matched: `$match` over a reader's own type does not unify to it.
  if (Elements.$is('Value')(held.value)) return reader.value(held.value.value)
  if (Elements.$is('Absent')(held.value)) return kept()
  const { elements, whole } = held.value
  for (let index = 0; index < elements.length; index++) {
    if (!Object.hasOwn(elements, index)) return kept()
  }
  const body = bodyAt(rows)
  const answer = (node: Node.Node, index: number): T =>
    reader.judge(
      body(node, elements.length, index),
      Node.withEach(outer, elements[index], rows.binder),
    )
  const tests = Option.match(rows.where, {
    onNone: () => Array.from({ length: elements.length }, () => reader.value(true)),
    onSome: where => Array.from({ length: elements.length }, (_, index) => answer(where, index)),
  })
  const values = Option.match(rows.value, {
    onNone: (): ReadonlyArray<T> => [],
    onSome: value => Array.from({ length: elements.length }, (_, index) => answer(value, index)),
  })
  const sets = Array.from({ length: elements.length }, (_, index) =>
    rows.set.map(([field, value]) => [field, answer(value, index)] as const),
  )
  const missingOp =
    rows.op !== undefined && foreignEntry(foreign, Node.foreignName(rows.op)) === undefined
  // The fold's own kernel reads the rows in evaluation's order; where it asks for an answer the
  // environment does not hold, a row read before it could refuse or decide first, so it is open.
  let open = false
  const valueOf = (judged: T | undefined): unknown => {
    if (judged === undefined) return null
    const known = reader.known(judged)
    if (Option.isSome(known)) return known.value
    open = true
    return notHeld
  }
  if (whole && !missingOp) {
    const combined = combine(
      rows,
      elements,
      {
        where: index => valueOf(tests[index]),
        value: index => valueOf(values[index]),
        set: (index, field) => valueOf(sets[index]!.find(([name]) => name === field)?.[1]),
      },
      foreign ?? EMPTY_FOREIGN,
      frame,
    )
    if (!open) {
      const fromRelatedLookup = Option.isNone(sourceValue) && Option.isNone(knownRows)
      // The rows of such a list are as they are held: only evaluation reads the one it gives.
      if (isRefusedForRow && emitsRows) return kept()
      if (fromRelatedLookup && emitsRows && !isAtomic(combined)) return kept()
      if (reader.waits && holdsRow(combined)) return kept()
      if (Option.isSome(passedOn) && emitsRows)
        return reader.value(partOf(passedOn.value, rows, combined))
      // A list a term made, or a part of one, is a term's value already.
      const isTerms =
        Node.RowsOver.$is('List')(rows.over) &&
        Option.isNone(stored) &&
        Option.isSome(found) &&
        (Option.isNone(given) || !needsRowRead(sourceNode))
      return reader.value(isTerms ? combined : readFoldResult(rows, combined))
    }
  }
  return onOpen === undefined ? kept() : onOpen({ rows, whole, tests, values, reader, kept })
}

export const openCount: OnOpen = ({ rows, tests, values, reader, kept }) =>
  kept(lowerBound(rows, tests, values, reader.known))

export const openThe: OnOpen = ({ rows, tests, reader, kept }) => {
  // `the` reads every test before it judges: two passes are ambiguous where no row's test can refuse.
  if (
    Option.match(rows.where, { onNone: () => true, onSome: cannotRefuse }) &&
    (knownPasses(tests, reader.known)?.length ?? 0) > 1
  ) {
    return reader.value(ambiguous(rows))
  }
  return kept()
}

/** The rows whose known test passes, in order; none where a known test refuses. */
const knownPasses = <T>(
  tests: ReadonlyArray<T>,
  known: Node.RowsReader<T>['known'],
): ReadonlyArray<number> | undefined => {
  const passingAt: Array<number> = []
  for (let index = 0; index < tests.length; index++) {
    const test = known(tests[index]!)
    if (Option.isNone(test)) continue
    const passed = passing(test.value)
    if (Node.isRefusal(passed)) return undefined
    if (passed) passingAt.push(index)
  }
  return passingAt
}

/** An answer the environment does not hold, which the fold kernel is handed in its place and whose result is then dropped. */
const notHeld = new Node.Refusal({
  reason: 'unsupported',
  at: 'rows',
  detail: 'an answer the partial environment does not hold',
})

/**
 * The fewest rows a `count` (distinct values, for `countDistinct`) can give
 * over a list whose tests are known for some rows only: the known passes. None
 * where a known answer refuses, since the fold then gives no number.
 */
const lowerBound = <T>(
  rows: Node.Rows,
  tests: ReadonlyArray<T>,
  values: ReadonlyArray<T>,
  known: Node.RowsReader<T>['known'],
): number | undefined => {
  const passingAt = knownPasses(tests, known)
  if (passingAt === undefined) return undefined
  if (rows.fold.id === 'count') return passingAt.length
  const seen = new Set<string>()
  for (const index of passingAt) {
    const judged = values[index]
    const value = judged === undefined ? Option.none() : known(judged)
    if (Option.isNone(value)) continue
    const key = canonicalDistinctKey(value.value, at(rows))
    if (Node.isRefusal(key)) return undefined
    if (key !== null) seen.add(key)
  }
  return seen.size
}
