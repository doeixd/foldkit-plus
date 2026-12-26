/**
 * `arr.at`, the element read of a list at an index, apart from its builder
 * (`ops/arrIndex.ts`), so a reader that writes the read itself (the read of a
 * tuple's position over the state a list write leaves) carries no builder.
 */
import { coreOp, screensNaN } from './coreOp.js'
import * as Node from '../node.js'
import { readHeld } from '../nodeText.js'
import { isList, listAt } from '../loweredTable.js'

/**
 * The refusal of a number that names no position: NaN or an infinity
 * (`non-finite`), a fraction (`ill-typed`), an integer past ±(2^53−1)
 * (`unsafe-integer`). Given before null, as every refusal of an operand is.
 */
export const badIndex = (at: 'arr.at' | 'arr.with', value: unknown): Node.Refusal | undefined => {
  if (typeof value !== 'number') return undefined
  if (!Number.isFinite(value)) {
    return new Node.Refusal({ reason: 'non-finite', at, detail: `index is ${value}` })
  }
  if (!Number.isInteger(value)) return Node.illTyped(at, 'an integer index', value)
  if (!Number.isSafeInteger(value)) {
    return new Node.Refusal({
      reason: 'unsafe-integer',
      at,
      detail: `index ${value} is outside ±(2^53−1)`,
    })
  }
  return undefined
}

const elementOf = (
  [list, index]: ReadonlyArray<unknown>,
  enter: (row: unknown) => unknown,
): unknown => {
  if (!isList(list)) return Node.illTyped('arr.at', 'an array', list)
  if (typeof index !== 'number') return Node.illTyped('arr.at', 'an integer index', index)
  return enter(listAt(list, index))
}

/**
 * `arr.at(list, index)`: the element at `index` of `list`, counted from 0,
 * read as a path reads one (an `Option` element is its value or null); null
 * where the list holds no element there (a negative index or one past the
 * end), where either operand is null, or where the element is null.
 */
export const atOp: Node.Op<'arr.at'> & {
  readonly evaluateRows: (
    values: ReadonlyArray<unknown>,
    enter: (row: unknown) => unknown,
  ) => unknown
} = /* @__PURE__ */ coreOp({
  id: 'arr.at',
  returns: 'operand',
  nulls: 'strict',
  screens: screensNaN,
  refuses: (value, index) => (index === 1 ? badIndex('arr.at', value) : undefined),
  evaluate: values => elementOf(values, row => readHeld(row)),
  evaluateRows: elementOf,
  properties: {},
})
