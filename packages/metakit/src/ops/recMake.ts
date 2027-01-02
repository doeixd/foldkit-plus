/** `rec.make`, the operator alone: what makes a record of a literal needs no `Rec` builder. */
import { readFields } from '../loweredTable.js'
import * as Node from '../node.js'
import { coreOp, screensNone } from './coreOp.js'

/**
 * `rec.make(fields, ...values)`: the record of those fields to those values,
 * each field listed by its name, and after those the declared fields given
 * none, each its name in a list of its own. Every field is held as the plain
 * value given, null where there is none: only a write turns one into the form
 * its place stores, and leaves out a key given nothing. A refused value refuses
 * the record.
 */
export const makeOp: Node.Op<'rec.make'> = /* @__PURE__ */ coreOp({
  id: 'rec.make',
  returns: 'operand',
  nulls: 'own',
  givesNull: 'never',
  screens: screensNone,
  evaluate: args => {
    const refused = args.find(Node.isRefusal)
    if (refused !== undefined) return refused
    const [given, ...values] = args
    const read = readFields(given, 'rec.make', values.length)
    if (!read.ok) return new Node.Refusal(read.error)
    return Object.fromEntries(
      Array.from(read.fields, (name, index) => [name, values[index] ?? null]),
    )
  },
  properties: {},
})
