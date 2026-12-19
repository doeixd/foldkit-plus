/**
 * A `Rows` node over a partly known environment, for both readers of one: a
 * value where its elements are known and the fold's own kernel (`folds.ts`),
 * reading them in evaluation's order, reaches its answer through known
 * answers only; decided early where a law of its fold says so (`foldLaws`); left
 * to the reader otherwise, which keeps it with its body partly evaluated
 * (`residualizeNode`) or as what stands open (`judgeNode`).
 */
import { Option } from 'effect'
import * as Node from '../node.js'
import { readHeld } from '../nodeText.js'
import { type HeldList, isHeldList, readable } from '../pathStore.js'
import { isPlainObject } from '../plain.js'
import { foldLaws } from './foldLaws.js'
import { cannotRefuse } from './kind.js'
import {
  ambiguous,
  at,
  canonicalDistinctKey,
  type Combine,
  Elements,
  elementsOf,
  isRecord,
  passing,
  pinnedAt,
  readRelatedSlot,
  relatedSlotKey,
} from './rows.js'

const containsRelated = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => false,
    Call: ({ args }) => args.some(containsRelated),
    If: ({ cond, then, otherwise }) =>
      containsRelated(cond) || containsRelated(then) || containsRelated(otherwise),
    Match: ({ on, cases, otherwise }) =>
      containsRelated(on) ||
      cases.some(([, arm]) => containsRelated(arm)) ||
      Option.exists(otherwise, containsRelated),
    Rows: rows =>
      Node.RowsOver.$is('Related')(rows.over) ||
      containsRelated(Node.rowsSource(rows.over)) ||
      Node.rowsBody(rows).some(containsRelated),
  })

/** Whether `value` holds no plain object, `HeldList`, or `Set` (so it cannot carry an incomplete related row). */
const isAtomic = (value: unknown): boolean => {
  if (value === null || typeof value !== 'object') return true
  const unwrapped = readable(value)
  if (!Object.is(unwrapped, value)) return isAtomic(unwrapped)
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index) || !isAtomic(value[index])) return false
    }
    return true
  }
  return !isHeldList(value) && !(value instanceof Set) && !isPlainObject(value)
}

/** Walk `segments` starting from the row bound to `bound` in `env`. */
const lookupBound = (
  env: unknown,
  bound: Node.Binder,
  segments: ReadonlyArray<string>,
): Option.Option<unknown> => {
  if (!isRecord(env) || !Object.hasOwn(env, bound.slot)) return Option.none()
  let current: unknown = env[bound.slot]
  for (const segment of segments) {
    if (!isRecord(current) || !Object.hasOwn(current, segment)) return Option.none()
    current = current[segment]
  }
  return Option.some(current)
}

/** `env` without the element `binder` holds, which inside the fold's own body is that body's element. */
const withoutEach = (env: unknown, binder: Node.Binder): unknown => {
  if (env === null || typeof env !== 'object' || !Object.hasOwn(env, binder.slot)) return env
  const { [binder.slot]: _, ...rest } = env as Record<PropertyKey, unknown>
  return rest
}

/** The rows the environment holds of the list `source` reads, where it is a path to a list it holds in part. */
const partialListAt = (
  source: Node.Node,
  lookup: (segments: ReadonlyArray<string>) => Option.Option<unknown>,
): Option.Option<HeldList> =>
  Node.$is('Path')(source) && source.bound === undefined && source.set === undefined
    ? Option.filter(
        lookup(source.segments),
        (value): value is HeldList => isHeldList(value) && !value.whole,
      )
    : Option.none()

/**
 * An answer some held element's test gives that decides the fold whatever
 * the others give: over every element, the value its fold is `absorbing` in;
 * over some of the related rows, a held answer a `monotone` fold cannot move
 * away from (a pass for `any`, which more rows never make false; a failure
 * for `every`, which more rows never make true).
 */
const decidedBy = <T>(
  rows: Node.Rows,
  whole: boolean,
  tests: ReadonlyArray<T>,
  known: Node.RowsReader<T>['known'],
): Option.Option<unknown> => {
  const id = rows.fold.id
  const laws = id === 'any' || id === 'every' ? Option.some(foldLaws[id]) : Option.none()
  const decisive = Option.flatMap(laws, ({ absorbing, monotone }) =>
    whole
      ? Option.fromUndefinedOr(absorbing)
      : // The answer a held element gives is a bound the whole cannot pass.
        Option.some({ value: monotone === 'up', result: monotone === 'up' }),
  )
  return Option.flatMap(decisive, ({ value, result }) =>
    tests.some(test => Option.exists(known(test), answer => passing(answer) === value))
      ? Option.some(result)
      : Option.none(),
  )
}

/**
 * `rows` over `partialEnv` as `reader` judges it, its fold combining known
 * answers with `combine`. `lookup` reads a value the environment holds at a
 * path, which is how related rows are found under a row only part of which
 * is known.
 */
export const partialRows = <T>(
  combine: Combine,
  rows: Node.Rows,
  partialEnv: unknown,
  reader: Node.RowsReader<T>,
  lookup: (segments: ReadonlyArray<string>) => Option.Option<unknown>,
  foreign?: Node.ForeignImplementations,
  writes = false,
  pinnable = false,
): T => {
  const sourceNode = Node.rowsSource(rows.over)
  const source = reader.judge(sourceNode, partialEnv)
  const outer = withoutEach(partialEnv, rows.binder)
  const sourceValue = reader.known(source)
  const kept = (dropBakedSource = false, lowerBound?: number): T =>
    reader.kept(
      rows,
      dropBakedSource && Option.isSome(sourceValue) ? reader.judge(sourceNode, {}) : source,
      outer,
      lowerBound,
    )
  const keptOpen = (lowerBound?: number): T =>
    kept(Node.rowsBody(rows).some(containsRelated), lowerBound)
  const knownRows = Option.isNone(sourceValue)
    ? Node.RowsOver.$match(rows.over, {
        List: () => partialListAt(sourceNode, lookup),
        Related: () => Option.none(),
      })
    : Option.none()
  const held: Option.Option<Elements> = Option.isSome(sourceValue)
    ? Option.some(elementsOf(rows, sourceValue.value, true))
    : Node.RowsOver.$match(rows.over, {
        List: () =>
          Option.map(knownRows, list => Elements.Held({ elements: list.toArray(), whole: false })),
        // The row may be known only in part: its related rows can be held all the same.
        Related: related => {
          if (!Node.$is('Path')(related.of)) return Option.none()
          const target =
            related.of.bound === undefined
              ? lookup(related.of.segments)
              : lookupBound(partialEnv, related.of.bound, related.of.segments)
          return Option.flatMap(target, row =>
            isRecord(row)
              ? Option.map(readRelatedSlot(row, related), slot =>
                  elementsOf(rows, { [relatedSlotKey(related)]: slot }, true),
                )
              : Option.none(),
          )
        },
      })
  if (Option.isNone(held)) return kept()
  // Narrowed, not matched: `$match` over a reader's own type does not unify to it.
  if (Elements.$is('Value')(held.value)) return reader.value(held.value.value)
  if (Elements.$is('Absent')(held.value)) return kept(true)
  const listed = held.value
  // A fold whose test pins the key reads only the row at it, and a partial list holds that row or lacks it.
  const pinned =
    pinnable && Option.isSome(knownRows)
      ? Option.map(
          pinnedAt(rows, knownRows.value, node => reader.known(reader.judge(node, outer))),
          ({ pin, key }) => ({ pin, row: knownRows.value.get(key) }),
        )
      : Option.none()
  // The rows but the pinned one pass a negated pin, and a partial list lacks some.
  if (Option.exists(pinned, ({ pin }) => pin.negated)) return keptOpen()
  // A pinned row the list lacks may sit among the rows it does not hold.
  if (Option.exists(pinned, ({ row }) => Option.isNone(row))) return keptOpen()
  const elements = Option.match(pinned, {
    onNone: () => listed.elements,
    onSome: ({ row }) => Option.toArray(row),
  })
  const whole = Option.isSome(pinned) || listed.whole
  for (let index = 0; index < elements.length; index++) {
    if (!Object.hasOwn(elements, index)) return keptOpen()
  }
  const answer = (node: Node.Node, index: number): T =>
    reader.judge(node, Node.withEach(outer, elements[index], rows.binder))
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
    rows.op !== undefined &&
    (foreign === undefined || !Object.hasOwn(foreign, Node.foreignName(rows.op)))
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
      foreign ?? {},
    )
    if (!open) {
      const fromRelatedLookup = Option.isNone(sourceValue) && Option.isNone(knownRows)
      const emitsRows =
        rows.fold.id === 'keep' ||
        rows.fold.id === 'patch' ||
        ((rows.fold.id === 'find' || rows.fold.id === 'the') && Option.isNone(rows.value))
      if (fromRelatedLookup && emitsRows && !isAtomic(combined)) return keptOpen()
      const result =
        writes &&
        Option.isSome(sourceValue) &&
        isHeldList(sourceValue.value) &&
        Array.isArray(combined)
          ? combined === elements
            ? sourceValue.value
            : sourceValue.value.rebuild(combined)
          : combined
      const normalized =
        (rows.fold.id === 'find' || rows.fold.id === 'the') &&
        Option.isNone(rows.value) &&
        !Node.isRefusal(result)
          ? readHeld(result)
          : result
      return reader.value(normalized)
    }
  }
  if (rows.fold.id === 'count' || rows.fold.id === 'countDistinct') {
    return keptOpen(lowerBound(rows, tests, values, reader.known))
  }
  // `the` reads every test before it judges: two passes are ambiguous where no row's test can refuse.
  if (
    rows.fold.id === 'the' &&
    Option.match(rows.where, { onNone: () => true, onSome: cannotRefuse }) &&
    (knownPasses(tests, reader.known)?.length ?? 0) > 1
  ) {
    return reader.value(ambiguous(rows))
  }
  return Option.match(decidedBy(rows, whole, tests, reader.known), {
    onNone: () => keptOpen(),
    onSome: value => reader.value(value),
  })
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
