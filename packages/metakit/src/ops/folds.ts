/**
 * The ten folds a `Rows` node asks, each a `Node.Fold` holding its own
 * reading, as a `Call` holds its `Op`: a page carries the evaluator of each
 * fold it builds and of no other.
 *
 * An element passes only where `where` is true. A refusal is a failure, with
 * the answers `bool.or` and `bool.and` give it: `any` is true once an element
 * passes, whatever another refused, and `every` false once one fails; every
 * other fold is refused where an answer it needs is. Over no element, or none
 * that passes, `any` is false, `every` true, `count` and `sum` 0, and `min`,
 * `max` and `find` null. `sum`, `min` and `max` skip a null value, as SQL's
 * aggregates do; `sum` over integers is the exact total, refused only where
 * it leaves the safe range.
 */
import { type CallFrame } from '../foreignFrame.js'
import { Option, type SchemaAST } from 'effect'
import { Absent } from '../absent.js'
import { refusalAtTarget } from '../absenceWrite.js'
import { observed } from '../heldRead.js'
import * as Node from '../node.js'
import { kernelFold } from '../foldMade.js'
import { putField } from '../putField.js'
import {
  foldList,
  isRecord,
  openedInTerm,
  pinnedAt,
  isHeldList,
  type HeldList,
} from '../pathStore.js'
import { elementAstOfList } from '../listElement.js'
import { nodeListAst } from '../nodeListAst.js'
import { fieldBefore, unchangedList, valueBefore } from '../placeBefore.js'
import { givenTo } from '../termValue.js'
import { fieldPlace } from '../placeParts.js'
import { beforeWrite, givesStored, finishHold } from '../writeHoldRun.js'

import { applyHoldPlan } from '../writeHolds.js'
import { effectOption } from '../loweredOption.js'
import { isTable, termWrite, termRebuild } from '../loweredTable.js'
import { patchPlanOf } from '../writeHoldsOf.js'
import type { Authentic } from '../made.js'
import type { ForeignImplementations } from './eval.js'
import { applyForeign, EMPTY_FOREIGN, heldForeign } from '../implementationTable.js'
import { openCount, openQuantifier, openThe, partialRows, type OnOpen } from './partialRows.js'
import {
  ambiguous,
  type Answers,
  answersBy,
  at,
  canonicalDistinctKey,
  type Combine,
  Elements,
  elementsOf,
  indicesOf,
  passesOf,
} from './rows.js'

/**
 * `rows` over a held list whose key its test pins (the list reads the pin,
 * `HeldList.pinOf`, so a page with no keyed list keeps none of it), answered
 * from the one row at the pinned key, found through the list's index, and
 * none where the fold must read every row: the test pins no key, or another
 * field, or the pinned value is null or no key a row may hold (where `eq.is`
 * decides it row by row). Every other row fails the test: its key is a valid
 * key unequal to the pinned one, so `is` is false and so is a conjunction
 * holding it.
 */
const probe = (
  rows: Node.Rows,
  list: HeldList,
  env: unknown,
  run: Node.Evaluate,
  foreign: Authentic<ForeignImplementations>,
  combine: Combine,
  fromPinned: FromPinned,
  frame?: CallFrame,
): Option.Option<unknown> => {
  const pinned = pinnedAt(rows, list, pin => Option.some(run(pin.value, env)))
  if (Option.isNone(pinned)) return Option.none()
  const { pin, key } = pinned.value
  const one = Option.toArray(list.get(key))
  const where = pin.exact ? !pin.negated : undefined
  const result = combine(rows, one, answersBy(rows, one, env, run, where), foreign, frame)
  return fromPinned({ result, one, list, key, negated: pin.negated })
}

/**
 * What a fold gives over a held list from its answer over the one row its
 * test pins (`one`, empty where no row holds the key), or none where it must
 * read every row.
 */
type FromPinned = (pinned: {
  readonly result: unknown
  readonly one: ReadonlyArray<unknown>
  readonly list: HeldList
  readonly key: unknown
  readonly negated: boolean
}) => Option.Option<unknown>

/** A fold that reads only the rows that pass: its answer over the pinned row is its answer. */
const selecting: FromPinned = ({ result, negated }) =>
  negated ? Option.none() : Option.some(result)

/** Only the folds that can decide a partial answer carry its rules. */
type Gives = Pick<Node.Fold, 'givesNull'> & { readonly onOpen?: OnOpen }

/** Read pinned lists with `fromPinned` and completed rows with `combine`. Only a list of writes sets `writes`. */
const fold = (
  id: Node.RowsFold,
  { givesNull, onOpen }: Gives,
  combine: Combine,
  fromPinned: FromPinned = selecting,
  writes = false,
): Node.Fold =>
  kernelFold({
    id,
    givesNull,
    evaluate: (rows, source, env, run, foreign, frame) => {
      if (isHeldList(source)) {
        const probed = probe(
          rows,
          source,
          env,
          run,
          foreign ?? EMPTY_FOREIGN,
          combine,
          fromPinned,
          frame,
        )
        if (Option.isSome(probed)) return probed.value
      }
      return Elements.$match(elementsOf(rows, source), {
        Value: ({ value }) => value,
        // An absent key reads as null, and so do related rows a row does not hold.
        Absent: () => null,
        Held: ({ elements, whole }) => {
          if (!whole)
            return new Node.Refusal({
              reason: 'unsupported',
              at: at(rows),
              detail: 'the environment holds some of the related rows, and evaluation needs all',
            })
          const result = combine(
            rows,
            elements,
            answersBy(rows, elements, env, run),
            foreign ?? EMPTY_FOREIGN,
            frame,
          )
          return writes ? foldList(source, elements, result) : result
        },
      })
    },
    judge: (rows, partialEnv, reader, lookup, foreign, frame) =>
      partialRows(
        combine,
        onOpen,
        rows,
        partialEnv,
        reader,
        lookup,
        foreign,
        fromPinned === selecting,
        frame,
      ),
  })

/** `any` is `bool.or` of the passes (`decisive` true), `every` is `bool.and` (false). */
const quantifier =
  (decisive: boolean): Combine =>
  (rows, elements, answers) => {
    const passes = passesOf(rows, answers)
    let refused: Node.Refusal | undefined
    for (const index of indicesOf(elements)) {
      const passed = passes(index)
      if (Node.isRefusal(passed)) refused ??= passed
      else if (passed === decisive) return decisive
    }
    return refused ?? !decisive
  }

const numberOf = (rows: Node.Rows, value: unknown): number | null | Node.Refusal => {
  if (value === null || value === undefined || Node.isRefusal(value)) return value ?? null
  if (typeof value !== 'number') return Node.illTyped(at(rows), 'a number', value)
  return Number.isFinite(value)
    ? value
    : new Node.Refusal({ reason: 'non-finite', at: at(rows), detail: `a value is ${value}` })
}

/**
 * `step` of each element that passes, in order, until one gives an answer,
 * which is the fold's; a refused test met first is the answer instead, and
 * none where every element was stepped.
 */
const eachPassing = <A>(
  rows: Node.Rows,
  elements: ReadonlyArray<unknown>,
  answers: Answers,
  step: (index: number) => A | undefined,
): A | Node.Refusal | undefined => {
  const passes = passesOf(rows, answers)
  for (const index of indicesOf(elements)) {
    const passed = passes(index)
    if (Node.isRefusal(passed)) return passed
    const answer = passed ? step(index) : undefined
    if (answer !== undefined) return answer
  }
  return undefined
}

/** The numbers the elements that pass give, nulls skipped, or the first refusal met. */
const numbers = (
  rows: Node.Rows,
  elements: ReadonlyArray<unknown>,
  answers: Answers,
): ReadonlyArray<number> | Node.Refusal => {
  const out: Array<number> = []
  return (
    eachPassing(rows, elements, answers, index => {
      const value = numberOf(rows, answers.value(index))
      if (Node.isRefusal(value)) return value
      if (value !== null) out.push(value)
      return undefined
    }) ?? out
  )
}

/** The exact total of `values`: by integers where each is one, refused past the safe range. */
const total = (rows: Node.Rows, values: ReadonlyArray<number>): number | Node.Refusal => {
  const unsafe = values.find(value => Math.abs(value) > Number.MAX_SAFE_INTEGER)
  if (unsafe !== undefined) {
    return new Node.Refusal({
      reason: 'unsafe-integer',
      at: at(rows),
      detail: `the value ${unsafe} is past ±(2^53−1)`,
    })
  }
  if (values.every(Number.isSafeInteger)) {
    const exact = values.reduce((sum, value) => sum + BigInt(value), 0n)
    return exact <= BigInt(Number.MAX_SAFE_INTEGER) && exact >= BigInt(-Number.MAX_SAFE_INTEGER)
      ? Number(exact)
      : new Node.Refusal({
          reason: 'unsafe-integer',
          at: at(rows),
          detail: 'the total is past ±(2^53−1)',
        })
  }
  let sum = 0
  for (const value of values) {
    sum += value
    if (!Number.isFinite(sum)) {
      return new Node.Refusal({
        reason: 'non-finite',
        at: at(rows),
        detail: 'the total is not finite',
      })
    }
    if (Number.isInteger(sum) && !Number.isSafeInteger(sum)) {
      return new Node.Refusal({
        reason: 'unsafe-integer',
        at: at(rows),
        detail: 'the total is past ±(2^53−1)',
      })
    }
  }
  // -0 is a double's accident, as `num.add` has it.
  return sum === 0 ? 0 : sum
}

const extreme =
  (better: (a: number, b: number) => boolean): Combine =>
  (rows, elements, answers) => {
    const values = numbers(rows, elements, answers)
    if (Node.isRefusal(values)) return values
    const best = values.reduce<number | null>(
      (current, value) => (current === null || better(value, current) ? value : current),
      null,
    )
    return best === 0 ? 0 : best
  }

/**
 * `element` with each of `entries` written: when `rowAst` is known, every
 * written field is rebuilt through the single Schema-driven hold plan
 * (`patchPlanOf`, a null as every writer stores one), handling `Option`,
 * `optional(Option)`, `Sets.of`, `Arr.keyed`, `Key.by`, and nested containers/unions even when the field
 * currently holds `Option.none()` or is absent. When no Schema AST is carried,
 * falls back to preserving the previously held container form. An element no
 * entry changes is returned as it was.
 */
const writeFields = (
  element: Readonly<Record<string, unknown>>,
  entries: ReadonlyArray<readonly [string, unknown, Node.Node]>,
  rowAst: Option.Option<SchemaAST.AST>,
): Readonly<Record<string, unknown>> | Node.Refusal => {
  let next: Record<string, unknown> | undefined
  for (const [field, given, node] of entries) {
    const value = givenTo(
      given,
      fieldPlace(rowAst, field),
      Object.hasOwn(element, field) ? element[field] : undefined,
    )
    if (value === Absent) {
      next = putField(element, next, field, Absent)
      continue
    }
    const fieldPlan = Option.flatMap(rowAst, ast => patchPlanOf(ast, [field]))
    let stored: unknown
    if (Option.isSome(fieldPlan)) {
      const { writeHolds } = fieldPlan.value
      const prior = fieldBefore(element, field)
      if (unchangedList(value, valueBefore(prior))) continue
      const before = beforeWrite(node, value, prior, writeHolds)
      const kept = finishHold(
        applyHoldPlan(value, writeHolds.held, before, element, 'term'),
        before,
      )
      if (Node.isRefusal(kept)) return refusalAtTarget(kept, [field])
      stored = kept
    } else {
      // A row no Schema describes is a plain value, whatever the field held: a write stores it by its place.
      const held = Object.hasOwn(element, field) ? element[field] : null
      // An Option that stood there is no value a term gives, though a read opens it to one.
      if (
        !givesStored(node) &&
        effectOption(held) === undefined &&
        Object.is(openedInTerm(held), value)
      )
        continue
      stored = value
    }
    next = putField(element, next, field, stored)
  }
  return next ?? element
}

export const anyFold: Node.Fold = /* @__PURE__ */ fold(
  'any',
  { givesNull: 'ifRows', onOpen: openQuantifier },
  /* @__PURE__ */ quantifier(true),
)

// Every other row fails the pinned test, so `every` is false wherever there is one.
export const everyFold: Node.Fold = /* @__PURE__ */ fold(
  'every',
  { givesNull: 'ifRows', onOpen: openQuantifier },
  /* @__PURE__ */ quantifier(false),
  ({ result, one, list, negated }) =>
    negated ? Option.none() : Option.some(list.size > one.length ? false : result),
)

export const countFold: Node.Fold = /* @__PURE__ */ fold(
  'count',
  { givesNull: 'ifRows', onOpen: openCount },
  (rows, elements, answers) => {
    let count = 0
    return (
      eachPassing(rows, elements, answers, () => {
        count++
        return undefined
      }) ?? count
    )
  },
)

export const sumFold: Node.Fold = /* @__PURE__ */ fold(
  'sum',
  { givesNull: 'ifRows' },
  (rows, elements, answers) => {
    const values = numbers(rows, elements, answers)
    return Node.isRefusal(values) ? values : total(rows, values)
  },
)

export const minFold: Node.Fold = /* @__PURE__ */ fold(
  'min',
  { givesNull: 'always' },
  /* @__PURE__ */ extreme((a, b) => a < b),
)

export const maxFold: Node.Fold = /* @__PURE__ */ fold(
  'max',
  { givesNull: 'always' },
  /* @__PURE__ */ extreme((a, b) => a > b),
)

export const reduceFold: Node.Fold = /* @__PURE__ */ fold(
  'reduce',
  { givesNull: 'asOperation' },
  (rows, elements, answers, foreign, frame) => {
    const op = rows.op
    if (op === undefined || op.claims?.identity === undefined) {
      return new Node.Refusal({
        reason: 'unsupported',
        at: at(rows),
        detail: 'reduce has no operation or identity',
      })
    }
    // Asked before any element, so an empty list too refuses an implementation it could not use.
    const held = heldForeign(op, foreign)
    if (Node.isRefusal(held)) return held
    let acc = held.none(op)
    if (Node.isRefusal(acc)) return acc
    return (
      eachPassing(rows, elements, answers, index => {
        const value = answers.value(index)
        if (Node.isRefusal(value)) return value
        if (value === null || value === undefined) return undefined
        acc = applyForeign(op, [acc, value], foreign, frame)
        return Node.isRefusal(acc) ? acc : undefined
      }) ?? acc
    )
  },
)

export { canonicalDistinctKey }

export const countDistinctFold: Node.Fold = /* @__PURE__ */ fold(
  'countDistinct',
  { givesNull: 'ifRows', onOpen: openCount },
  (rows, elements, answers) => {
    const passes = passesOf(rows, answers)
    const passing: Array<number> = []
    for (const index of indicesOf(elements)) {
      const passed = passes(index)
      if (Node.isRefusal(passed)) return passed
      if (passed) passing.push(index)
    }
    const seen = new Set<string>()
    const where = at(rows)
    for (const index of passing) {
      const key = canonicalDistinctKey(answers.value(index), where)
      if (Node.isRefusal(key)) return key
      if (key !== null) seen.add(key)
    }
    return seen.size
  },
)

export const theFold: Node.Fold = /* @__PURE__ */ fold(
  'the',
  { givesNull: 'always', onOpen: openThe },
  (rows, elements, answers) => {
    const passes = passesOf(rows, answers)
    const passing: Array<number> = []
    for (const index of indicesOf(elements)) {
      const passed = passes(index)
      if (Node.isRefusal(passed)) return passed
      if (passed) passing.push(index)
    }
    if (passing.length === 0) return null
    if (passing.length > 1) return ambiguous(rows)
    const idx = passing[0]!
    const found = Option.isSome(rows.value) ? answers.value(idx) : observed(elements[idx])
    return found === undefined ? null : found
  },
)

export const findFold: Node.Fold = /* @__PURE__ */ fold(
  'find',
  { givesNull: 'always' },
  (rows, elements, answers) =>
    eachPassing(rows, elements, answers, index => {
      const found = Option.isSome(rows.value) ? answers.value(index) : observed(elements[index])
      return found === undefined ? null : found
    }) ?? null,
)

export const keepFold: Node.Fold = /* @__PURE__ */ fold(
  'keep',
  { givesNull: 'ifRows' },
  (rows, elements, answers) => {
    const kept: Array<unknown> = []
    return (
      eachPassing(rows, elements, answers, index => {
        kept.push(elements[index])
        return undefined
      }) ??
      // Nothing left out: the list it was given, so a no-op keeps its identity.
      (kept.length === elements.length ? elements : kept)
    )
  },
  ({ result, one, list, key, negated }) => {
    if (Node.isRefusal(result)) return Option.some(result)
    // Kept by the negation: every other row stays, and the pinned one where it passes.
    if (negated) return Option.some(result === one ? list : list.remove(key))
    if (result === one && list.size === one.length) return Option.some(list)
    if (!isTable(list) || !Array.isArray(result)) return Option.none()
    return Option.some(termRebuild(list, result))
  },
  true,
)

export const patchFold: Node.Fold = /* @__PURE__ */ fold(
  'patch',
  { givesNull: 'ifRows' },
  (rows, elements, answers) => {
    const passes = passesOf(rows, answers)
    const rowAst = Option.flatMap(nodeListAst(Node.rowsSource(rows.over)), ast =>
      elementAstOfList(ast),
    )
    let changed = false
    const out: Array<unknown> = []
    for (const index of indicesOf(elements)) {
      const element = elements[index]
      const passed = passes(index)
      if (Node.isRefusal(passed)) return passed
      if (!passed) {
        out.push(element)
        continue
      }
      if (!isRecord(element)) return Node.illTyped(at(rows), 'a record', element)
      const entries: Array<readonly [string, unknown, Node.Node]> = []
      for (const [field, node] of rows.set) {
        const value = answers.set(index, field)
        if (Node.isRefusal(value)) return value
        entries.push([field, value, node])
      }
      const next = writeFields(element, entries, rowAst)
      if (Node.isRefusal(next)) return next
      changed ||= next !== element
      out.push(next)
    }
    return changed ? out : elements
  },
  ({ result, one, list, key, negated }) => {
    if (negated) return Option.none()
    if (Node.isRefusal(result)) return Option.some(result)
    if (result === one) return Option.some(list)
    if (!isTable(list)) return Option.none()
    return Option.some(termWrite(list, { key }, (result as ReadonlyArray<unknown>)[0]))
  },
  true,
)

/** Every fold by its id: for a reader that rebuilds a node from its id alone (the codec). */
export const folds: { readonly [Id in Node.RowsFold]: Node.Fold } = {
  any: anyFold,
  every: everyFold,
  count: countFold,
  countDistinct: countDistinctFold,
  sum: sumFold,
  min: minFold,
  max: maxFold,
  reduce: reduceFold,
  find: findFold,
  the: theFold,
  keep: keepFold,
  patch: patchFold,
}
