/** The descriptor tuples used by record construction and by the field form of append. */
import { claimsList, isPart, listRows, LIST_NOT_MADE_HERE, PARTIAL_LIST } from './loweredTable.js'
import { add, dataOf, listOf, scratch } from './platform.js'

/** A field of a `rec.make`: its name, whether an `Option` holds it, and whether a null leaves its key out. */
export type FieldSpec = readonly [string, boolean] | readonly [string, boolean, boolean]

interface Field {
  readonly tuple: FieldSpec
  /** Only the original tuple can carry the declaration's hold. */
  readonly original: object
}

type Operation = 'arr.append' | 'rec.make'

const invalid = (at: Operation) =>
  ({ ok: false, error: { reason: 'ill-typed', at, detail: 'expected a field per value' } }) as const
const unsupported = (at: Operation, detail: string) =>
  ({ ok: false, error: { reason: 'unsupported', at, detail } }) as const

/** Snapshot positions and data properties once. Errors carry no input for a formatter to read again. */
export const readFields = (input: unknown, op: Operation, count: number) => {
  try {
    if (isPart(input)) return unsupported(op, PARTIAL_LIST)
    if (claimsList(input)) return unsupported(op, LIST_NOT_MADE_HERE)
    const rows = listRows(input)
    if (rows === undefined) return invalid(op)
    if (dataOf(rows, 'length') !== count) return invalid(op)
    const fields = scratch<Field>()
    for (let i = 0; i < count; i++) {
      const original = dataOf(rows, i)
      if (typeof original !== 'object' || original === null) return invalid(op)
      if (isPart(original)) return unsupported(op, PARTIAL_LIST)
      if (claimsList(original)) return unsupported(op, LIST_NOT_MADE_HERE)
      const field = listRows(original)
      if (field === undefined) return invalid(op)
      const size = dataOf(field, 'length')
      const name = dataOf(field, 0)
      const option = dataOf(field, 1)
      if (typeof name !== 'string' || typeof option !== 'boolean') return invalid(op)
      if (size === 2) {
        add(fields, { original, tuple: [name, option] })
      } else {
        if (size !== 3 || op !== 'rec.make') return invalid(op)
        const omit = dataOf(field, 2)
        if (typeof omit !== 'boolean') return invalid(op)
        add(fields, { original, tuple: [name, option, omit] })
      }
    }
    return { ok: true, fields: listOf(fields) } as const
  } catch {
    // A revoked proxy or throwing descriptor trap has no readable field list.
    return invalid(op)
  }
}
