/**
 * Whether what a term gives is a value of the logical domain already, so that
 * reading it as one (`logicalWalk.ts`) gives it back. What a term computes has
 * no Schema of its own: what its operators, folds and reads give says it.
 */
import { Option } from 'effect'
import { readFieldHold } from './fieldHold.js'
import { toLogicalValue } from './logicalDomain.js'
import * as Node from './node.js'
import { planHoldsOption } from './writeHolds.js'

/** The folds that give a number, a truth or null, whatever the rows hold. */
const SCALAR_FOLDS: ReadonlySet<string> = new Set([
  'any',
  'every',
  'count',
  'countDistinct',
  'sum',
  'min',
  'max',
])

/** The operators that give a list of texts or of numbers, whatever list or set they are given. */
const SCALAR_LISTS: ReadonlySet<string> = new Set(['set.union', 'set.intersect', 'set.difference'])

/** Whether the record `node` builds stores its field at `index` in an `Option`: any other is stored as it is given. */
export const storesOption = (node: Node.Node, index: number): boolean => {
  const spec = Node.$is('Call')(node) ? node.args[0] : undefined
  if (spec === undefined || !Node.$is('Lit')(spec) || !Array.isArray(spec.value)) return true
  const field: unknown = spec.value[index]
  const hold = readFieldHold(field)
  return hold === undefined
    ? !Array.isArray(field) || field[1] !== false
    : planHoldsOption(hold.plan)
}

/**
 * Whether `term` gives a value of the logical domain wherever it is not
 * refused. `read` says so of a read of the environment that does not convert.
 * It asks what each part passes on, and answers no where one may pass on an
 * `Option`, a set or a value nothing describes.
 */
export const givesLogical = (term: Node.Node, read: (path: Node.PathNode) => boolean): boolean => {
  const asked = new Set<Node.Node>()
  // An element of a list of the domain is of it: a fold's own reads are reached only once its list is asked for too.
  const elements = new Set<Node.PathNode['bound']>()
  const pending = [term]
  const pass = (...parts: ReadonlyArray<Node.Node>): boolean => {
    pending.push(...parts)
    return true
  }
  const passes = (node: Node.Node): boolean =>
    Node.$match(node, {
      Lit: ({ value }) => Object.is(toLogicalValue(value, 'a literal'), value),
      Path: path =>
        path.forms.terminal === 'logical' ||
        (path.bound !== undefined && elements.has(path.bound)) ||
        read(path),
      Opaque: () => false,
      If: ({ then, otherwise }) => pass(then, otherwise),
      Match: ({ cases, otherwise }) =>
        pass(...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)),
      Call: call => {
        const { op, args } = call
        // What a custom operation gives is converted as it is given, unless a Schema of its own reads it.
        if (Node.isForeign(op)) return op.returns !== 'object' || op.result === undefined
        if (op.returns !== 'operand' || SCALAR_LISTS.has(op.id)) return true
        if (op.id !== 'rec.make') return pass(...args)
        const fields = args.slice(1)
        return !fields.some((_, index) => storesOption(node, index)) && pass(...fields)
      },
      Rows: ({ fold, over, value, set, binder, op }) => {
        if (SCALAR_FOLDS.has(fold.id)) return true
        if (op !== undefined || !Node.RowsOver.$is('List')(over)) return false
        elements.add(binder)
        return pass(over.list, ...Option.toArray(value), ...set.map(([, written]) => written))
      },
    })
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (asked.has(node)) continue
    asked.add(node)
    if (!passes(node)) return false
  }
  return true
}
