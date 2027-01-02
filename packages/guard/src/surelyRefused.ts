/**
 * Which refusal in what is left of an expression is the whole's, whatever the
 * rest turns out to be. metakit has the opposite question (`cannotRefuse`);
 * this one belongs beside it. `surelyRefused.test.ts` asks every operation of
 * metakit's, so one added that absorbs a refusal fails there.
 */
import { Option } from 'effect'
import { Node } from '@doeixd/metakit'

/** The operations that may answer without some operand's refusal, and how many leading operands they never do without. */
const answersWithout: ReadonlyMap<string, number> = new Map([
  // Its first operand where that has a value, whatever the fallback.
  ['null.coalesce', 1],
])

/**
 * The refusal `node` comes to for every value of what it still reads: one that
 * only operations which pass it on stand over. One in a branch, in a fallback,
 * or asked of each row of a list may never be reached: it is left to the reader
 * that has the row.
 */
export const surelyRefused = (node: Node.Node): Option.Option<Node.Refusal> => {
  // Not by recursion: a long conjunction can exceed the call stack.
  const pending = [node]
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (Node.$is('Lit')(each) && Node.isRefusal(each.value)) return Option.some(each.value)
    if (Node.$is('Call')(each))
      pending.push(
        ...each.args.slice(0, Node.isForeign(each.op) ? undefined : answersWithout.get(each.op.id)),
      )
  }
  return Option.none()
}
