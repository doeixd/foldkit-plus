/**
 * The argument count of each core operator, apart from the descriptors so a
 * page that builds a checked call carries these numbers and not every operator.
 */
import { Option } from 'effect'
import type * as Node from '../node.js'
import { $is, isForeign, type AnyOp } from '../node.js'
import { listedCount } from '../recordFields.js'
import type { Expr } from '../path.js'
import { nodeOf, call as callNode, isExpr, type ExprInput } from './core.js'

const recordFormExpected = (
  op: Node.Op,
  args: ReadonlyArray<ExprInput<never, unknown>>,
): number | undefined => {
  if (op.id !== 'arr.append' && op.id !== 'rec.make') return undefined
  const base = coreArity[op.id]
  const raw = args[base - 1]
  if (raw === undefined) return undefined
  let fields: unknown = raw
  if (isExpr(raw)) {
    const node = nodeOf(raw)
    if (!$is('Lit')(node)) return undefined
    fields = node.value
  }
  return Option.getOrUndefined(Option.map(listedCount(fields), count => base + count))
}

/** Build a core or foreign call. Throws if a core operator gets the wrong number of arguments. */
export const call = <Env, A>(
  op: AnyOp,
  args: ReadonlyArray<ExprInput<Env, unknown>>,
): Expr<Env, A> => {
  if (!isForeign(op)) {
    const expected = coreArity[op.id]
    const recordExpected = recordFormExpected(op, args)
    const valid =
      op.id === 'rec.make'
        ? recordExpected !== undefined
          ? args.length === recordExpected
          : args.length === expected
        : args.length === expected ||
          (recordExpected !== undefined && args.length === recordExpected)
    if (!valid) {
      throw new Error(
        `[metakit] ${op.id} expects ${recordExpected ?? expected} arguments, got ${args.length}`,
      )
    }
  }
  return callNode(op, args)
}

/** Expected argument count for each core primitive: a new `CoreOpId` fails to compile until it is here. */
export const coreArity: Readonly<Record<Node.CoreOpId, number>> = {
  'bool.and': 2,
  'bool.or': 2,
  'bool.not': 1,
  'eq.is': 2,
  'eq.in': 2,
  'eq.equals': 2,
  'eq.among': 2,
  'null.isNull': 1,
  'null.coalesce': 2,
  'str.lowerAscii': 1,
  'str.upperAscii': 1,
  'str.trim': 1,
  'str.concat': 2,
  'str.lt': 2,
  'str.lte': 2,
  'str.gt': 2,
  'str.gte': 2,
  'ord.lt': 2,
  'ord.lte': 2,
  'ord.gt': 2,
  'ord.gte': 2,
  'num.add': 2,
  'num.sub': 2,
  'num.mul': 2,
  'num.neg': 1,
  'num.mulScaled': 3,
  'num.div': 4,
  'num.rem': 3,
  'time.addDays': 2,
  'time.addMonths': 2,
  'time.daysBetween': 2,
  'time.startOfMonth': 1,
  'time.overlaps': 4,
  'str.len': 1,
  'str.startsWith': 2,
  'str.endsWith': 2,
  'str.contains': 2,
  'arr.count': 1,
  'arr.isEmpty': 1,
  'arr.has': 2,
  'arr.append': 2,
  'arr.include': 2,
  'arr.exclude': 2,
  'arr.move': 4,
  'arr.at': 2,
  'arr.with': 3,
  // The field list alone; each field's value follows it, as in `arr.append`'s record form.
  'rec.make': 1,
  'rec.get': 2,
  'value.as': 2,
  'set.union': 2,
  'set.intersect': 2,
  'set.difference': 2,
}
