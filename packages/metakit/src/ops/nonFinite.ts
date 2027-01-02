/** The refusal of NaN or an infinity, shared by the numeric operators that refuse them before null. */
import * as Node from '../node.js'

/** NaN or an infinity, whose every result is not finite: refused before null. */
export const notFinite =
  (id: Node.CoreOpId) =>
  (value: unknown): Node.Refusal | undefined =>
    typeof value === 'number' && !Number.isFinite(value)
      ? new Node.Refusal({ reason: 'non-finite', at: id, detail: `an operand is ${value}` })
      : undefined
