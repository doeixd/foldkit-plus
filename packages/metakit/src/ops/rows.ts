/**
 * What every fold (`folds.ts`) shares: the elements a `Rows` node folds, read
 * from its source, the answers its body gives for each, and the function
 * each fold combines them with, which evaluation and partial evaluation both
 * call, so the two cannot part.
 */
import type { CallFrame } from '../foreignFrame.js'
import { runRowField } from '../readRowField.js'
import { bodyAt } from './tupleBody.js'
import { takesOne } from '../pathRead.js'
import { isPart } from '../loweredTable.js'
import { orderRefusal, valueKey } from '../logicalDomain.js'
import { Option } from 'effect'
import type { Authentic } from '../made.js'
import * as Node from '../node.js'
import { isRecord, openedInTerm, rowsOf } from '../pathStore.js'
import { misplacedRows, readRelated } from '../foldMade.js'
import type { ForeignImplementations } from './eval.js'
import { Elements, at } from './rowResult.js'

export { Elements, at }

/** `the`'s refusal where more than one element passes. */
export const ambiguous = (rows: Node.Rows): Node.Refusal =>
  new Node.Refusal({
    reason: 'ambiguous',
    at: at(rows),
    detail: 'expected at most one matching row, found more than one',
  })

/**
 * The elements of `rows` from the value of its source: a list, or the row
 * the related rows point at, which holds them under the relation's slot as
 * `{ rows, whole }`. A null source gives null; a slot the row lacks is
 * `Absent`, which evaluation reads as null and partial evaluation as unknown,
 * unless the row holds the rows where this relation does not read them.
 * For a partly known environment (`inPart`) a slot missing `rows` or `whole`
 * is `Absent` too, and so is a misplaced one: a completion may supply what it lacks.
 */
export const elementsOf = (rows: Node.Rows, source: unknown, inPart = false): Elements => {
  if (Node.isRefusal(source)) return Elements.Value({ value: source })
  const unwrapped = openedInTerm(source)
  if (unwrapped === null || unwrapped === undefined) return Elements.Value({ value: null })
  return Node.RowsOver.$match(rows.over, {
    List: () => {
      const id = rows.fold.id
      if (id === 'find' || id === 'keep' || id === 'patch') {
        const unordered = orderRefusal(at(rows), unwrapped)
        if (unordered) return Elements.Value({ value: unordered })
      }
      return Option.match(rowsOf(unwrapped), {
        onNone: () => Elements.Value({ value: Node.illTyped(at(rows), 'a list', unwrapped) }),
        onSome: elements => Elements.Held({ elements, whole: !isPart(unwrapped) }),
      })
    },
    Related: related => {
      if (!isRecord(unwrapped)) {
        return Elements.Value({ value: Node.illTyped(at(rows), 'a row', unwrapped) })
      }
      const { relation } = related
      const found = readRelated(unwrapped, relation)
      if (Option.isNone(found)) {
        return Option.match(inPart ? Option.none() : misplacedRows(unwrapped, relation), {
          onNone: () => Elements.Absent(),
          onSome: detail =>
            Elements.Value({
              value: new Node.Refusal({ reason: 'ill-typed', at: at(rows), detail }),
            }),
        })
      }
      const slot = found.value
      if (inPart && isRecord(slot) && (slot['rows'] === undefined || slot['whole'] === undefined))
        return Elements.Absent()
      const label = Node.relatedSegment(relation.name)
      return isRecord(slot) && Array.isArray(slot['rows']) && typeof slot['whole'] === 'boolean'
        ? Elements.Held({ elements: slot['rows'], whole: slot['whole'] })
        : Elements.Value({
            value: Node.illTyped(at(rows), `{ rows, whole } at "${label}"`, slot),
          })
    },
  })
}

/** What the body gives for element `index`, asked only when the fold needs it. */
export interface Answers {
  readonly where: (index: number) => unknown
  readonly value: (index: number) => unknown
  readonly set: (index: number, field: string) => unknown
}

/** What one fold gives over `elements`, from the body's answers for each. */
export type Combine = (
  rows: Node.Rows,
  elements: ReadonlyArray<unknown>,
  answers: Answers,
  foreign: Authentic<ForeignImplementations>,
  frame?: CallFrame,
) => unknown

/** Whether an element passes: true only where its test is true; a refusal passes on. */
export const passing = (test: unknown): boolean | Node.Refusal => {
  if (Node.isRefusal(test)) return test
  return test === true
}

/** The indices of `elements`, in the order every fold reads them. */
export const indicesOf = (elements: ReadonlyArray<unknown>): ReadonlyArray<number> =>
  elements.map((_, index) => index)

/** Whether element `index` passes `rows`'s test: every element does where it has none. */
export const passesOf =
  (rows: Node.Rows, answers: Answers) =>
  (index: number): boolean | Node.Refusal =>
    Option.isNone(rows.where) ? true : passing(answers.where(index))

/** Canonical key for a `countDistinct` value: `null` if skipped, `Refusal` if invalid, or tagged string. */
export const canonicalDistinctKey = (
  value: unknown,
  where: string,
): string | null | Node.Refusal => {
  if (Node.isRefusal(value)) return value
  if (typeof value === 'string' && Node.holdsNul([value])) return Node.unportable(where)
  const key = valueKey(value, where, 'a value')
  if (key === null || Node.isRefusal(key)) return key
  if (typeof key === 'number') return `n:${key}`
  if (typeof key === 'string') return `s:${key}`
  return key ? 'b:1' : 'b:0'
}

/** The answers of `rows`'s body for each element, by evaluating it with the element under its binder. */
export const answersBy = (
  rows: Node.Rows,
  elements: ReadonlyArray<unknown>,
  env: unknown,
  run: Node.Evaluate,
  pinned?: boolean,
): Answers => {
  const envs = new Map<number, unknown>()
  const envOf = (index: number): unknown => {
    let known = envs.get(index)
    if (known === undefined) {
      known = Node.withEach(env, elements[index], rows.binder)
      envs.set(index, known)
    }
    return known
  }
  const sets = new Map(rows.set)
  const body = bodyAt(rows)
  // A projected value is passed on whole. Specializing its reads can change the body's identity.
  const projection = takesOne(rows) ? 'term' : undefined
  const answer = (node: Node.Node, index: number, takes?: 'term') =>
    run(body(node, elements.length, index), envOf(index), takes)
  return {
    where: index =>
      pinned ?? Option.match(rows.where, { onNone: () => true, onSome: n => answer(n, index) }),
    value: index =>
      Option.match(rows.value, { onNone: () => null, onSome: n => answer(n, index, projection) }),
    set: (index, field) => {
      const node = body(sets.get(field)!, elements.length, index)
      return runRowField(rows, field, node, elements[index], envOf(index), run)
    },
  }
}
