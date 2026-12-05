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
import { isHeldList, type HeldList } from '../pathStore.js'
import { applyForeign, type ForeignImplementations } from './eval.js'
import { cannotRefuse } from './kind.js'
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

/**
 * A test that pins a list's key: `is(each.k, v)`, or a conjunction holding
 * one whose other conjuncts cannot refuse (`Kind.cannotRefuse`: they would
 * refuse the scan on another row, where `false and x` is refused), where `v`
 * reads no row (`Node.unbound`). On a list whose keys are
 * unique only the row whose key is `v` can pass it, whatever the list is held
 * as. `negated` where the test is that pin's negation (`not(is(each.k, v))`,
 * or `not(is(is(each.k, v), true))` as `Transition.remove` writes it), which
 * every row but that one passes.
 */
interface Pin {
  readonly field: string
  readonly value: Node.Node
  readonly negated: boolean
}

const callOf = (node: Node.Node, id: Node.CoreOpId): ReadonlyArray<Node.Node> | undefined =>
  Node.$is('Call')(node) && node.op.id === id ? node.args : undefined

const keyFieldOf = (node: Node.Node, binder: Node.Binder): string | undefined =>
  Node.$is('Path')(node) && node.bound === binder && node.segments.length === 1
    ? node.segments[0]
    : undefined

const pinned = (test: Node.Node, binder: Node.Binder): Omit<Pin, 'negated'> | undefined => {
  const is = callOf(test, 'eq.is')
  if (is !== undefined && is.length === 2) {
    const [left, right] = is as readonly [Node.Node, Node.Node]
    const field = keyFieldOf(left, binder)
    if (field !== undefined && Option.isNone(Node.unbound(right))) return { field, value: right }
    const flipped = keyFieldOf(right, binder)
    if (flipped !== undefined && Option.isNone(Node.unbound(left)))
      return { field: flipped, value: left }
    return undefined
  }
  const conjuncts = callOf(test, 'bool.and')
  if (conjuncts === undefined) return undefined
  for (const conjunct of conjuncts) {
    const found = pinned(conjunct, binder)
    // `false and x` is refused where `x` is, so a conjunct that may refuse on another row is read on every row.
    if (found !== undefined)
      return conjuncts.every(other => other === conjunct || cannotRefuse(other)) ? found : undefined
  }
  return undefined
}

const pins = new WeakMap<Node.Rows, Option.Option<Pin>>() // state: each node's pin, read once; a node never changes

/** The pin of `rows`'s test, recognised once per node. */
const pinOf = (rows: Node.Rows): Option.Option<Pin> => {
  const known = pins.get(rows)
  if (known !== undefined) return known
  const found = Option.flatMap(rows.where, test => {
    const inner = callOf(test, 'bool.not')
    if (inner === undefined || inner.length !== 1)
      return Option.fromUndefinedOr(pinned(test, rows.binder)).pipe(
        Option.map(pin => ({ ...pin, negated: false })),
      )
    const compared = callOf(inner[0]!, 'eq.is')
    const operand =
      compared !== undefined &&
      compared.length === 2 &&
      Node.$is('Lit')(compared[1]!) &&
      compared[1].value === true
        ? compared[0]!
        : inner[0]!
    return Option.fromUndefinedOr(pinned(operand, rows.binder)).pipe(
      Option.map(pin => ({ ...pin, negated: true })),
    )
  })
  pins.set(rows, found)
  return found
}

/**
 * `rows` over a held list whose key its test pins, answered from the one row
 * at the pinned key, found through the list's index, and none where the fold
 * must read every row: the test pins no key, or another field, or the pinned
 * value is null or no key a row may hold (where `eq.is` decides it row by
 * row). Every other row fails the test: its key is a valid key unequal to the
 * pinned one, so `is` is false and so is a conjunction holding it.
 */
const probe = (
  rows: Node.Rows,
  list: HeldList,
  env: unknown,
  run: (node: Node.Node, env: unknown) => unknown,
  foreign: ForeignImplementations,
  combine: Combine,
  fromPinned: FromPinned,
): Option.Option<unknown> => {
  const pin = pinOf(rows)
  if (Option.isNone(pin) || pin.value.field !== list.keyField) return Option.none()
  const key = list.keyOf(run(pin.value.value, env))
  if (Option.isNone(key)) return Option.none()
  const one = Option.toArray(list.get(key.value))
  const result = combine(rows, one, answersBy(rows, one, env, run), foreign)
  return fromPinned({ result, one, list, key: key.value, negated: pin.value.negated })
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

/** The fold named `id` that combines its elements' answers with `combine`, and reads a pinned held list by `fromPinned`; `writes` where it gives a list of them. */
const fold = (
  id: Node.RowsFold,
  combine: Combine,
  fromPinned: FromPinned = selecting,
  writes = false,
): Node.Fold => ({
  id,
  evaluate: (rows, source, env, run, foreign) => {
    if (isHeldList(source)) {
      const probed = probe(rows, source, env, run, foreign ?? {}, combine, fromPinned)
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
        const result = combine(rows, elements, answersBy(rows, elements, env, run), foreign ?? {})
        // A list held other than as an array stays so: unchanged it is the list given, changed it is rebuilt.
        if (!writes || !isHeldList(source) || !Array.isArray(result)) return result
        return result === elements ? source : source.rebuild(result)
      },
    })
  },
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

// Every other row fails the pinned test, so `every` is false wherever there is one.
export const everyFold: Node.Fold = /* @__PURE__ */ fold(
  'every',
  /* @__PURE__ */ quantifier(false),
  ({ result, one, list, negated }) =>
    negated ? Option.none() : Option.some(list.size > one.length ? false : result),
)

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

export const keepFold: Node.Fold = /* @__PURE__ */ fold(
  'keep',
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
    return Option.some(
      result === one && list.size === one.length
        ? list
        : list.rebuild(result as ReadonlyArray<unknown>),
    )
  },
  true,
)

export const patchFold: Node.Fold = /* @__PURE__ */ fold(
  'patch',
  (rows, elements, answers) => {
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
  },
  ({ result, one, list, key, negated }) => {
    if (negated) return Option.none()
    if (Node.isRefusal(result)) return Option.some(result)
    if (result === one) return Option.some(list)
    return Option.some(list.replace(key, (result as ReadonlyArray<unknown>)[0]))
  },
  true,
)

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
