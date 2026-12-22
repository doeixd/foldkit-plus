import { Data, Option } from 'effect'
import * as Node from './node.js'
import { appendOp, excludeOp, includeOp } from './ops/arr.js'
import { withOp } from './ops/arrIndex.js'
import { keyDeclarationOfNode } from './ops/arrKeyed.js'
import { andOp, notOp } from './ops/bool.js'
import { isOp } from './ops/eq.js'
import { addOp } from './ops/num.js'
import { recordFields } from './ops/rec.js'
import type { WayOfWriting } from './ops/ways.js'
import { joinedReadForms } from './pathSchema.js'
import type { WriteEquation } from './transition.js'
import { readsList, readsTargetOf } from './transitionPatch.js'

/** The shape of a write's value, with the operands used by the write laws. */
export type Way = Data.TaggedEnum<{
  set: {}
  add: { readonly amount: Node.Node }
  combine: { readonly op: Node.ForeignOp; readonly value: Node.Node }
  append: { readonly element: ReadonlyArray<Node.Node> }
  insert: { readonly element: ReadonlyArray<Node.Node>; readonly key: string }
  removeWhere: { readonly test: Node.Node; readonly binder: Node.Binder }
  patch: {
    readonly key: string
    readonly value: Node.Node
    readonly set: ReadonlyArray<readonly [string, Node.Node]>
    readonly binder: Node.Binder
  }
  patchWhere: {
    readonly test: Node.Node
    readonly set: ReadonlyArray<readonly [string, Node.Node]>
    readonly binder: Node.Binder
  }
  include: { readonly value: Node.Node }
  exclude: { readonly value: Node.Node }
  move: { readonly key: string; readonly value: Node.Node; readonly toIndex: Node.Node }
  replace: { readonly fields: ReadonlyArray<readonly [string, Node.Node]> }
  setAt: { readonly index: Node.Node; readonly value: Node.Node }
}>

export const Way = /* @__PURE__ */ Data.taggedEnum<Way>()

/** Each way of writing, by its tag. */
export type WaysByTag = { readonly [W in WayOfWriting]: Extract<Way, { readonly _tag: W }> }

type Write = Pick<WriteEquation<never, never, unknown, never>, 'target' | 'value'>

const keyOf = (node: Node.Node, binder: Node.Binder): string | undefined =>
  Node.$is('Path')(node) && node.bound === binder && node.segments.length === 1
    ? node.segments[0]
    : undefined

const appendParts = ([, first, ...fields]: ReadonlyArray<Node.Node>): ReadonlyArray<Node.Node> =>
  fields.length === 0 && first !== undefined ? [first] : fields

/** An appended record that names a field twice: `arr.append` keeps the last copy, so no first-copy reading is sound. */
const namesFieldTwice = ([, first, ...fields]: ReadonlyArray<Node.Node>): boolean => {
  if (
    fields.length === 0 ||
    first === undefined ||
    !Node.$is('Lit')(first) ||
    !Array.isArray(first.value)
  )
    return false
  const names = first.value.map(field => (Array.isArray(field) ? field[0] : undefined))
  return new Set(names).size !== names.length
}

const appendedKey = (
  [, first, ...fields]: ReadonlyArray<Node.Node>,
  key: string,
): Node.Node | undefined => {
  if (first === undefined) return undefined
  if (fields.length === 0) {
    if (!Node.$is('Path')(first)) return undefined
    return Node.Path({
      segments: [...first.segments, key],
      ast: first.ast,
      ...(first.bound === undefined ? {} : { bound: first.bound }),
      ...(first.root === undefined ? {} : { root: first.root }),
      ...(first.label === undefined ? {} : { label: first.label }),
      ...joinedReadForms(Node.formsAlong(first), [key], Option.none()),
    })
  }
  if (!Node.$is('Lit')(first) || !Array.isArray(first.value)) return undefined
  const index = first.value.findIndex(field => Array.isArray(field) && field[0] === key)
  return fields[index]
}

const insertOf = (node: Node.If, readsTarget: (node: Node.Node) => boolean): Way => {
  const { cond, then, otherwise } = node
  if (
    !readsTarget(then) ||
    !Node.$is('Call')(otherwise) ||
    otherwise.op !== appendOp ||
    otherwise.args.length < 2 ||
    namesFieldTwice(otherwise.args) ||
    !readsTarget(otherwise.args[0]!) ||
    !Node.$is('Call')(cond) ||
    cond.op !== andOp ||
    cond.args.length !== 2
  )
    return Way.set()

  const valid = cond.args[0]!
  const present = cond.args[1]!
  if (
    !Node.$is('Call')(valid) ||
    valid.op !== isOp ||
    valid.args.length !== 2 ||
    !Node.$is('Rows')(present) ||
    present.fold.id !== 'any' ||
    !readsList(present, readsTarget) ||
    Option.isNone(present.where)
  )
    return Way.set()

  const test = present.where.value
  if (!Node.$is('Call')(test) || test.op !== isOp || test.args.length !== 2) return Way.set()
  const key = keyOf(test.args[0]!, present.binder)
  const by = test.args[1]!
  if (key === undefined || Option.isSome(Node.unbound(by))) return Way.set()

  // All three key reads must agree for a second insert to see the element just added.
  const elementKey = appendedKey(otherwise.args, key)
  if (elementKey === undefined) return Way.set()
  const byKey = Node.key(by)
  if (Node.key(elementKey) !== byKey || valid.args.some(arg => Node.key(arg) !== byKey))
    return Way.set()
  return Way.insert({ element: appendParts(otherwise.args), key })
}

const ways = new WeakMap<object, Way>() // state: per-value memoisation of a frozen write's recognised way

/** Recognise how a write changes its target. Unrecognised values are `set`. */
export const wayOf = (write: Write): Way => {
  const known = ways.get(write)
  if (known !== undefined) return known
  const way = recognise(write)
  ways.set(write, way)
  return way
}

const recognise = ({ target, value }: Write): Way => {
  const readsTarget = readsTargetOf(target)
  const { node } = value
  const record = recordFields(node)
  if (Option.isSome(record)) return Way.replace({ fields: record.value })
  if (Node.$is('Call')(node)) {
    const { op, args } = node
    if (args.length < 2 || !readsTarget(args[0]!)) return Way.set()
    if (op === appendOp) {
      return namesFieldTwice(args) ? Way.set() : Way.append({ element: appendParts(args) })
    }
    if (op === withOp && args.length === 3) return Way.setAt({ index: args[1]!, value: args[2]! })
    if (op.id === 'arr.move' && !Node.isForeign(op) && args.length === 4) {
      const key = args[1]!
      if (Node.$is('Lit')(key)) {
        const field =
          typeof key.value === 'string' ? key.value : keyDeclarationOfNode(args[0]!)?.structured?.id
        if (field !== undefined) return Way.move({ key: field, value: args[2]!, toIndex: args[3]! })
      }
    }
    if (args.length !== 2) return Way.set()
    const by = args[1]!
    if (op === addOp) return Way.add({ amount: by })
    if (op === includeOp) return Way.include({ value: by })
    if (op === excludeOp) return Way.exclude({ value: by })
    if (Node.isForeign(op)) return Way.combine({ op, value: by })
  }
  if (Node.$is('If')(node)) return insertOf(node, readsTarget)
  if (Node.$is('Rows')(node) && readsList(node, readsTarget) && Option.isSome(node.where)) {
    const { binder, set } = node
    const test = node.where.value
    // A removal keeps an element by `not(is(…))`; a patch picks one by `is(…)`.
    const negated = Node.$is('Call')(test) && test.op === notOp
    const compared = negated ? test.args[0] : test
    const comparison =
      compared !== undefined &&
      Node.$is('Call')(compared) &&
      compared.op === isOp &&
      compared.args.length === 2
        ? compared
        : undefined
    const left = comparison?.args[0]
    const right = comparison?.args[1]
    const key = left === undefined ? undefined : keyOf(left, binder)
    if (node.fold.id === 'patch') {
      if (
        !negated &&
        key !== undefined &&
        right !== undefined &&
        Option.isNone(Node.unbound(right))
      ) {
        return Way.patch({ key, value: right, set, binder })
      }
      return Way.patchWhere({ test, set, binder })
    }
    // `Transition.remove` builds this term too: a removal by key is a `removeWhere`.
    if (
      node.fold.id === 'keep' &&
      negated &&
      left !== undefined &&
      right !== undefined &&
      Node.$is('Lit')(right) &&
      right.value === true
    )
      return Way.removeWhere({ test: left, binder })
  }
  return Way.set()
}
