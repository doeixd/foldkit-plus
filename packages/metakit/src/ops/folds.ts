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
import { Option } from 'effect'
import { Absent } from '../absent.js'
import * as Node from '../node.js'
import { readable } from '../path.js'
import { applyForeign } from './eval.js'
import { partialRows } from './partialRows.js'
import {
  type Answers,
  answersBy,
  at,
  type Combine,
  Elements,
  elementsOf,
  indicesOf,
  isRecord,
  passesOf,
} from './rows.js'

/** The fold named `id` that combines its elements' answers with `combine`. */
const fold = (id: Node.RowsFold, combine: Combine): Node.Fold => ({
  id,
  evaluate: (rows, source, env, run, foreign) =>
    Elements.$match(elementsOf(rows, source), {
      Value: ({ value }) => value,
      // An absent key reads as null, and so do related rows a row does not hold.
      Absent: () => null,
      Held: ({ elements, whole }) =>
        whole
          ? combine(rows, elements, answersBy(rows, elements, env, run), foreign ?? {})
          : new Node.Refusal({
              reason: 'unsupported',
              at: at(rows),
              detail: 'the environment holds some of the related rows, and evaluation needs all',
            }),
    }),
  judge: (rows, partialEnv, reader, lookup, foreign) =>
    partialRows(combine, rows, partialEnv, reader, lookup, foreign),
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
  const sum = values.reduce((acc, value) => acc + value, 0)
  if (!Number.isFinite(sum)) {
    return new Node.Refusal({
      reason: 'non-finite',
      at: at(rows),
      detail: 'the total is not finite',
    })
  }
  // -0 is a double's accident, as `num.add` has it.
  return sum === 0 ? 0 : sum
}

const extreme =
  (better: (a: number, b: number) => boolean): Combine =>
  (rows, elements, answers) => {
    const values = numbers(rows, elements, answers)
    if (Node.isRefusal(values)) return values
    return values.reduce<number | null>(
      (best, value) => (best === null || better(value, best) ? value : best),
      null,
    )
  }

/**
 * `element` with each of `entries` written: a field that holds an `Option`
 * takes the value as `Option.some`, or null as `Option.none()`, as a write
 * of a transition does: null onto an absent field leaves it absent, and
 * `Absent` deletes the field. An element no entry changes is returned as it was.
 */
const writeFields = (
  element: Readonly<Record<string, unknown>>,
  entries: ReadonlyArray<readonly [string, unknown]>,
): Readonly<Record<string, unknown>> => {
  let next: Record<string, unknown> | undefined
  for (const [field, value] of entries) {
    const owned = Object.hasOwn(element, field)
    if (!owned && (value === null || value === Absent)) continue
    if (value === Absent) {
      next ??= { ...element }
      delete next[field]
      continue
    }
    const held = owned ? element[field] : undefined
    if (Object.is(readable(held), value)) continue
    next ??= { ...element }
    next[field] = Option.isOption(held) ? Option.fromNullOr(value) : value
  }
  return next ?? element
}

export const anyFold: Node.Fold = /* @__PURE__ */ fold('any', /* @__PURE__ */ quantifier(true))

export const everyFold: Node.Fold = /* @__PURE__ */ fold('every', /* @__PURE__ */ quantifier(false))

export const countFold: Node.Fold = /* @__PURE__ */ fold('count', (rows, elements, answers) => {
  let count = 0
  return (
    eachPassing(rows, elements, answers, () => {
      count++
      return undefined
    }) ?? count
  )
})

export const sumFold: Node.Fold = /* @__PURE__ */ fold('sum', (rows, elements, answers) => {
  const values = numbers(rows, elements, answers)
  return Node.isRefusal(values) ? values : total(rows, values)
})

export const minFold: Node.Fold = /* @__PURE__ */ fold(
  'min',
  /* @__PURE__ */ extreme((a, b) => a < b),
)

export const maxFold: Node.Fold = /* @__PURE__ */ fold(
  'max',
  /* @__PURE__ */ extreme((a, b) => a > b),
)

export const reduceFold: Node.Fold = /* @__PURE__ */ fold(
  'reduce',
  (rows, elements, answers, foreign) => {
    const op = rows.op
    if (op === undefined || op.claims?.identity === undefined) {
      return new Node.Refusal({
        reason: 'unsupported',
        at: at(rows),
        detail: 'reduce has no operation or identity',
      })
    }
    if (!Object.hasOwn(foreign, Node.foreignName(op))) return Node.unsupported(op)
    let acc: unknown = op.claims.identity.value
    return (
      eachPassing(rows, elements, answers, index => {
        const value = answers.value(index)
        if (Node.isRefusal(value)) return value
        if (value === null || value === undefined) return undefined
        acc = applyForeign(op, [acc, value], foreign)
        return Node.isRefusal(acc) ? acc : undefined
      }) ?? acc
    )
  },
)

export const findFold: Node.Fold = /* @__PURE__ */ fold(
  'find',
  (rows, elements, answers) =>
    eachPassing(rows, elements, answers, index => {
      const found = Option.isSome(rows.value) ? answers.value(index) : elements[index]
      return found === undefined ? null : found
    }) ?? null,
)

export const keepFold: Node.Fold = /* @__PURE__ */ fold('keep', (rows, elements, answers) => {
  const kept: Array<unknown> = []
  return (
    eachPassing(rows, elements, answers, index => {
      kept.push(elements[index])
      return undefined
    }) ??
    // Nothing left out: the list it was given, so a no-op keeps its identity.
    (kept.length === elements.length ? elements : kept)
  )
})

export const patchFold: Node.Fold = /* @__PURE__ */ fold('patch', (rows, elements, answers) => {
  const passes = passesOf(rows, answers)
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
    const entries: Array<readonly [string, unknown]> = []
    for (const [field] of rows.set) {
      const value = answers.set(index, field)
      if (Node.isRefusal(value)) return value
      entries.push([field, value === undefined ? null : value])
    }
    const next = writeFields(element, entries)
    changed ||= next !== element
    out.push(next)
  }
  return changed ? out : elements
})

/** Every fold by its id: for a reader that rebuilds a node from its id alone (the codec). */
export const folds: { readonly [Id in Node.RowsFold]: Node.Fold } = {
  any: anyFold,
  every: everyFold,
  count: countFold,
  sum: sumFold,
  min: minFold,
  max: maxFold,
  reduce: reduceFold,
  find: findFold,
  keep: keepFold,
  patch: patchFold,
}
