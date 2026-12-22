import { Option } from 'effect'
import type { Json } from './keyCodec.js'
import type { SelectorShape, StructuredKey } from './keySelection.js'
import * as Node from './node.js'
import { joinedReadForms } from './pathSchema.js'
import { appendOp } from './ops/arrOps.js'
import { makeOp, recordFields } from './ops/rec.js'
import type { HeldList } from './pathStore.js'
import type { ObservedWrite } from './transitionObserve.js'

/** The expression for the key, made from the field terms a reader supplies. */
export const termOf = (shape: SelectorShape, field: (name: string) => Node.Node): Node.Node => {
  if ('field' in shape) return field(shape.field)
  if ('tuple' in shape) {
    return shape.tuple.reduce<Node.Node>(
      (list, name) => Node.Call({ op: appendOp, args: [list, field(name)] }),
      Node.Lit({ value: [] }),
    )
  }
  return Node.Call({
    op: makeOp,
    args: [
      Node.Lit({ value: shape.struct.map(([name]) => [name, false]) }),
      ...shape.struct.map(([, name]) => field(name)),
    ],
  })
}

/** Read component terms out of a whole-key term where its shape is visible. */
export const partsOf = (
  shape: SelectorShape,
  value: Node.Node,
): ReadonlyArray<readonly [string, Node.Node]> | undefined => {
  if ('field' in shape) return [[shape.field, value]]
  const parts =
    'struct' in shape ? shape.struct : shape.tuple.map((name, i) => [String(i), name] as const)
  if (Node.$is('Path')(value)) {
    return parts.map(([segment, field]) => [
      field,
      Node.Path({
        segments: [...value.segments, segment],
        ast: Option.none(),
        ...(value.bound === undefined ? {} : { bound: value.bound }),
        ...(value.root === undefined ? {} : { root: value.root }),
        ...(value.label === undefined ? {} : { label: value.label }),
        ...joinedReadForms(Node.formsAlong(value), [segment], Option.none()),
      }),
    ])
  }
  if (Node.$is('Lit')(value) && value.value !== null && typeof value.value === 'object') {
    const held = value.value
    return parts.map(([segment, field]) => [
      field,
      Node.Lit({ value: Object.hasOwn(held, segment) ? Reflect.get(held, segment) : null }),
    ])
  }
  if ('tuple' in shape) {
    const terms: Node.Node[] = []
    let list: Node.Node = value
    while (Node.$is('Call')(list) && list.op.id === 'arr.append' && list.args.length === 2) {
      terms.push(list.args[1]!)
      list = list.args[0]!
    }
    if (
      Node.$is('Lit')(list) &&
      Array.isArray(list.value) &&
      list.value.length === 0 &&
      terms.length === parts.length
    ) {
      return parts.map(([, field], index) => [field, terms[terms.length - index - 1]!])
    }
  }
  if ('struct' in shape) {
    const entries = recordFields(value)
    if (Option.isSome(entries)) {
      return shape.struct.flatMap(([name, field]) => {
        const term = entries.value.find(([each]) => each === name)?.[1]
        return term === undefined ? [] : [[field, term] as const]
      })
    }
  }
  return undefined
}

/** An equality of the entire key or one equality for each selected field. */
export const structuredPin = (
  shape: SelectorShape,
  where: Node.Node,
  bound: Node.Binder,
  cannotRefuse: (node: Node.Node) => boolean,
): { readonly value: Node.Node; readonly exact: boolean } | undefined => {
  const isField = (node: Node.Node, field?: string): node is Node.PathNode =>
    Node.$is('Path')(node) &&
    node.bound === bound &&
    node.segments.length === 1 &&
    (field === undefined || node.segments[0] === field)
  const isKey = (node: Node.Node): boolean => {
    if ('field' in shape) return isField(node, shape.field)
    if (!Node.$is('Call')(node)) return false
    if ('tuple' in shape) {
      let tail: Node.Node = node
      for (let index = shape.tuple.length - 1; index >= 0; index--) {
        if (
          !Node.$is('Call')(tail) ||
          tail.op.id !== 'arr.append' ||
          tail.args.length !== 2 ||
          !isField(tail.args[1]!, shape.tuple[index]!)
        )
          return false
        tail = tail.args[0]!
      }
      return Node.$is('Lit')(tail) && Array.isArray(tail.value) && tail.value.length === 0
    }
    const [spec, ...values] = node.args
    return (
      node.op.id === 'rec.make' &&
      spec !== undefined &&
      Node.$is('Lit')(spec) &&
      Array.isArray(spec.value) &&
      spec.value.length === shape.struct.length &&
      shape.struct.length === values.length &&
      shape.struct.every(([name, field], index) => {
        const entry: unknown = (spec.value as ReadonlyArray<unknown>)[index]
        return (
          Array.isArray(entry) &&
          entry[0] === name &&
          entry[1] === false &&
          isField(values[index]!, field)
        )
      })
    )
  }
  const exact = (test: Node.Node): Node.Node | undefined => {
    if (!Node.$is('Call')(test) || test.op.id !== 'eq.is' || test.args.length !== 2)
      return undefined
    const [left, right] = test.args
    if (isKey(left!) && Option.isNone(Node.unbound(right!))) return right
    return isKey(right!) && Option.isNone(Node.unbound(left!)) ? left : undefined
  }
  const parts = new Map<string, Node.Node>()
  const unpinned: Node.Node[] = []
  let whole: Node.Node | undefined
  const gather = (test: Node.Node): void => {
    if (Node.$is('Call')(test) && test.op.id === 'bool.and') {
      test.args.forEach(gather)
      return
    }
    const known = exact(test)
    if (known !== undefined && whole === undefined) {
      whole = known
      return
    }
    if (Node.$is('Call')(test) && test.op.id === 'eq.is' && test.args.length === 2) {
      const add = (field: Node.Node, value: Node.Node): boolean => {
        if (!isField(field) || Option.isSome(Node.unbound(value))) return false
        const [name] = field.segments
        const selected =
          'tuple' in shape
            ? shape.tuple.includes(name!)
            : 'struct' in shape && shape.struct.some(([, each]) => name === each)
        if (!selected || parts.has(name!)) return false
        parts.set(name!, value)
        return true
      }
      if (add(test.args[0]!, test.args[1]!) || add(test.args[1]!, test.args[0]!)) return
    }
    unpinned.push(test)
  }
  gather(where)
  if (!unpinned.every(cannotRefuse)) return undefined
  // Where an equality on the whole key supplies the pin, the part equalities are additional tests.
  if (whole !== undefined)
    return parts.size === 0 ? { value: whole, exact: unpinned.length === 0 } : undefined
  const fields =
    'field' in shape
      ? [shape.field]
      : 'tuple' in shape
        ? shape.tuple
        : shape.struct.map(([, field]) => field)
  if (!fields.every(field => parts.has(field))) return undefined
  return { value: termOf(shape, field => parts.get(field)!), exact: unpinned.length === 0 }
}

/** Observe a patch or `setAt` over a structured keyed list: a key change is a removal and an insertion. */
export const observeStructured = (
  key: StructuredKey,
  path: ReadonlyArray<string>,
  node: Node.Node,
  prior: HeldList,
  next: HeldList,
  valueOf: (node: Node.Node) => unknown,
): ReadonlyArray<ObservedWrite> | undefined => {
  if (prior.size !== next.size) return undefined
  let indices: ReadonlyArray<number>
  let fields: ReadonlyArray<string> | undefined
  if (Node.$is('Rows')(node) && node.fold.id === 'patch') {
    const pin = Option.filter(prior.pinOf(node), each => !each.negated)
    const at = Option.flatMap(pin, ({ value }) =>
      Option.flatMap(prior.keyOf(valueOf(value)), held => prior.indexOf(held)),
    )
    indices = Option.isSome(at) ? [at.value] : prior.toArray().map((_, index) => index)
    fields = node.set.map(([field]) => field)
  } else if (Node.$is('Call')(node) && node.op.id === 'arr.with') {
    const at = valueOf(node.args[1]!)
    if (typeof at !== 'number') return undefined
    indices = [at]
  } else {
    return undefined
  }
  const removed: ObservedWrite[] = []
  const changed: ObservedWrite[] = []
  for (const index of indices) {
    const oldRow = Option.getOrThrow(prior.at(index))
    const row = Option.getOrThrow(next.at(index))
    if (Object.is(oldRow, row)) continue
    const oldText = key.encode(key.read(oldRow))!
    const text = key.unchanged(oldRow, row) ? oldText : key.encode(key.read(row))!
    // Both rows came from tables, which only hold keys the encoder wrote.
    const oldKey = { field: key.id, value: JSON.parse(oldText) as Json }
    if (oldText !== text) {
      removed.push({ kind: 'keyed-remove', path, key: oldKey })
      changed.push({
        kind: 'keyed-insert',
        path,
        key: { field: key.id, value: JSON.parse(text) as Json },
        index,
        value: row,
      })
      continue
    }
    if (fields === undefined) return undefined
    for (const field of fields) {
      // Cast: a row of a declared keyed list is a record.
      const first = oldRow as Readonly<Record<string, unknown>>
      const last = row as Readonly<Record<string, unknown>>
      if (
        Object.hasOwn(first, field) !== Object.hasOwn(last, field) ||
        !Object.is(first[field], last[field])
      ) {
        changed.push({ kind: 'keyed-field', path, key: oldKey, field, value: last[field] })
      }
    }
  }
  return [...removed, ...changed]
}

/** Replay an observed removal or insertion on a structured keyed list. */
export const replayStructured = (
  key: StructuredKey,
  list: HeldList,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>,
): unknown => {
  if (list.keyField !== write.key.field) {
    throw new Error('[metakit] applyObserved: no list of the structured key named by the write')
  }
  const held = Option.getOrThrow(list.keyOf(write.key.value))
  if (write.kind === 'keyed-remove') {
    const next = list.remove(held)
    if (next === list) throw new Error('[metakit] applyObserved: the removed row is absent')
    return next
  }
  if (key.encode(key.read(write.value)) !== held) {
    throw new Error('[metakit] applyObserved: the inserted row has a different key')
  }
  const next = list.append(write.value)
  if (Node.isRefusal(next)) throw next
  return next.move(held, write.index)
}
