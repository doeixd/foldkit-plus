/**
 * Write-footprint recognition for keyed lists (`patch`, `patchWhere`, key-changing
 * `patch`, `insert`, `append`, `remove`, `removeWhere`, `move`, `setAt`).
 */
import { Option } from 'effect'
import { keyFieldsOfAst } from './footprintWalk.js'
import type { SelectorShape } from './keySelection.js'
import { pinOf } from './keyedPin.js'
import {
  changesKey,
  declaredKeyOfList,
  keyAstsOfList,
  keyOf,
  regionFromTest,
  type KeyDeclaration,
  type KeyPlace,
} from './keyedRegion.js'
import * as Node from './node.js'
import { EVERY } from './pathSegments.js'
import { Dynamic, Root, type Place, type Segment } from './place.js'
import { readsTargetOf } from './transitionPatch.js'
import type { Transition } from './transitionShape.js'

export interface Assigned {
  readonly must: ReadonlyArray<Place>
  readonly may: ReadonlyArray<Place>
}

type WriteItem = Pick<Transition<never, never, unknown, never>, 'writes'>['writes'][number]

const isLit = (node: Node.Node, value: unknown): boolean =>
  Node.$is('Lit')(node) && node.value === value

const unionKeyFields = (
  entries: ReadonlyArray<Option.Option<ReadonlyArray<string>>>,
): Option.Option<ReadonlyArray<string>> => {
  const collected = new Set<string>()
  for (const entry of entries) {
    if (Option.isNone(entry)) return Option.none()
    for (const field of entry.value) collected.add(field)
  }
  return Option.some(Array.from(collected))
}

const keyFieldsOfList = (node: Node.Node): Option.Option<ReadonlyArray<string>> => {
  if (Node.$is('Rows')(node)) {
    return (node.fold.id === 'keep' || node.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(node.over)
      ? keyFieldsOfList(node.over.list)
      : Option.some([])
  }
  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'arr.append' || node.op.id === 'arr.move' || node.op.id === 'arr.with') &&
    node.args.length > 0
  ) {
    return keyFieldsOfList(node.args[0]!)
  }
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'null.coalesce') {
    return unionKeyFields(node.args.map(keyFieldsOfList))
  }
  if (Node.$is('If')(node)) {
    if (isLit(node.cond, true)) return keyFieldsOfList(node.then)
    if (isLit(node.cond, false)) return keyFieldsOfList(node.otherwise)
    if (Node.$is('Lit')(node.cond)) return Option.some([])
    return unionKeyFields([keyFieldsOfList(node.then), keyFieldsOfList(node.otherwise)])
  }
  if (Node.$is('Match')(node)) {
    return unionKeyFields([
      ...node.cases.map(([, arm]) => keyFieldsOfList(arm)),
      ...Option.toArray(node.otherwise).map(keyFieldsOfList),
    ])
  }
  if (Node.$is('Lit')(node)) return Option.some([])
  return Node.$is('Path')(node) ? Option.flatMap(node.ast, keyFieldsOfAst) : Option.none()
}

/** Whether `rows.set` writes a key field of any keyed list reachable in `list` (or `list` may hold an unknown keyed list). */
export const changesAnyKey = (rows: Node.Rows, list: Node.Node): boolean =>
  Option.match(keyFieldsOfList(list), {
    onNone: () => rows.set.length > 0,
    onSome: fields => rows.set.some(([field]) => fields.includes(field)),
  })

const makeKey = (declared: NonNullable<KeyDeclaration>, value: Node.Node): KeyPlace => {
  const parts = declared.structured?.parts(value)
  return Dynamic.Key({
    field: declared.field,
    value,
    ...(parts === undefined ? {} : { parts }),
    termRoot: Root.Env,
  })
}

const matchesShape = (spec: unknown, shape: SelectorShape): boolean => {
  if (spec === null || typeof spec !== 'object') return false
  if ('field' in shape) {
    return Object.hasOwn(spec, 'field') && Reflect.get(spec, 'field') === shape.field
  }
  if ('tuple' in shape) {
    if (!Object.hasOwn(spec, 'tuple')) return false
    const got = Reflect.get(spec, 'tuple')
    return (
      Array.isArray(got) &&
      got.length === shape.tuple.length &&
      shape.tuple.every((f, i) => got[i] === f)
    )
  }
  if (!Object.hasOwn(spec, 'struct')) return false
  const got = Reflect.get(spec, 'struct')
  return (
    Array.isArray(got) &&
    got.length === shape.struct.length &&
    shape.struct.every(
      ([name, field], i) => Array.isArray(got[i]) && got[i][0] === name && got[i][1] === field,
    )
  )
}

const matchesKeySpec = (spec: unknown, declared: NonNullable<KeyDeclaration>): boolean =>
  declared.structured === undefined
    ? spec === declared.field
    : matchesShape(spec, declared.structured.shape)

/** Extract the inserted/appended row's key from an `arr.append` call, rejecting duplicate field names. */
const extractAppendKey = (
  call: Node.Call,
  declared: NonNullable<KeyDeclaration>,
): Option.Option<KeyPlace> => {
  if (Node.isForeign(call.op) || call.op.id !== 'arr.append' || call.args.length < 2) {
    return Option.none()
  }
  const fields = declared.structured?.fields ?? [declared.field]
  let fieldOf: (name: string) => Node.Node | undefined
  if (call.args.length === 2) {
    const whole = call.args[1]!
    if (!Node.$is('Path')(whole)) return Option.none()
    fieldOf = name =>
      Node.Path({
        segments: [...whole.segments, name],
        ast: Option.none(),
        ...(whole.bound === undefined ? {} : { bound: whole.bound }),
      })
  } else {
    const specNode = call.args[1]!
    if (!Node.$is('Lit')(specNode) || !Array.isArray(specNode.value)) return Option.none()
    const entries = specNode.value as ReadonlyArray<unknown>
    if (entries.length !== call.args.length - 2) return Option.none()
    const map = new Map<string, Node.Node>()
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      if (!Array.isArray(entry) || typeof entry[0] !== 'string') return Option.none()
      const name = entry[0]
      if (map.has(name)) return Option.none()
      map.set(name, call.args[i + 2]!)
    }
    fieldOf = name => map.get(name)
  }
  if (declared.structured === undefined) {
    const value = fieldOf(declared.field)
    return value === undefined ? Option.none() : Option.some(makeKey(declared, value))
  }
  const partMap = new Map<string, Node.Node>()
  for (const f of fields) {
    const v = fieldOf(f)
    if (v === undefined) return Option.none()
    partMap.set(f, v)
  }
  const value = declared.structured.term(f => partMap.get(f)!)
  const parts = fields.map(f => [f, partMap.get(f)!] as const)
  return Option.some(Dynamic.Key({ field: declared.field, value, parts, termRoot: Root.Env }))
}

/** Substitute `binder.<keyField>` with `oldParts` in a `patch` set expression; reject non-key row reads or `Opaque`. */
const deriveKeyExpr = (
  node: Node.Node,
  binder: Node.Binder,
  oldParts: ReadonlyMap<string, Node.Node>,
): Option.Option<Node.Node> =>
  Node.$match(node, {
    Lit: () => Option.some(node),
    Path: path => {
      if (path.bound !== binder) return Option.some(node)
      if (path.segments.length !== 1) return Option.none()
      const replacement = oldParts.get(path.segments[0]!)
      return replacement === undefined ? Option.none() : Option.some(replacement)
    },
    Call: ({ op, args }) => {
      const next: Array<Node.Node> = []
      for (const arg of args) {
        const sub = deriveKeyExpr(arg, binder, oldParts)
        if (Option.isNone(sub)) return Option.none()
        next.push(sub.value)
      }
      return Option.some(Node.Call({ op, args: next }))
    },
    If: ({ cond, then, otherwise }) =>
      Option.all([
        deriveKeyExpr(cond, binder, oldParts),
        deriveKeyExpr(then, binder, oldParts),
        deriveKeyExpr(otherwise, binder, oldParts),
      ]).pipe(Option.map(([c, t, o]) => Node.If({ cond: c, then: t, otherwise: o }))),
    Match: ({ on, cases, otherwise }) => {
      const nextOn = deriveKeyExpr(on, binder, oldParts)
      if (Option.isNone(nextOn)) return Option.none()
      const nextCases: Array<readonly [string, Node.Node]> = []
      for (const [label, arm] of cases) {
        const nextArm = deriveKeyExpr(arm, binder, oldParts)
        if (Option.isNone(nextArm)) return Option.none()
        nextCases.push([label, nextArm.value] as const)
      }
      const nextOtherwise = Option.isSome(otherwise)
        ? deriveKeyExpr(otherwise.value, binder, oldParts)
        : Option.none()
      if (Option.isSome(otherwise) && Option.isNone(nextOtherwise)) return Option.none()
      return Option.some(
        Node.Match({ on: nextOn.value, cases: nextCases, otherwise: nextOtherwise }),
      )
    },
    Rows: () => Option.none(),
    Opaque: () => Option.none(),
  })

const deriveNewKey = (
  rows: Node.Rows,
  declared: NonNullable<KeyDeclaration>,
  oldKey: KeyPlace,
): Option.Option<KeyPlace> => {
  const fields = declared.structured?.fields ?? [declared.field]
  const oldParts = new Map<string, Node.Node>()
  if (declared.structured === undefined) {
    oldParts.set(declared.field, oldKey.value)
  } else {
    if (oldKey.parts === undefined) return Option.none()
    for (const [f, v] of oldKey.parts) oldParts.set(f, v)
    if (!fields.every(f => oldParts.has(f))) return Option.none()
  }
  const setMap = new Map(rows.set)
  const newParts = new Map<string, Node.Node>()
  for (const f of fields) {
    const expr = setMap.get(f)
    if (expr === undefined) {
      newParts.set(f, oldParts.get(f)!)
    } else {
      const derived = deriveKeyExpr(expr, rows.binder, oldParts)
      if (Option.isNone(derived)) return Option.none()
      newParts.set(f, derived.value)
    }
  }
  if (declared.structured === undefined) {
    return Option.some(
      Dynamic.Key({
        field: declared.field,
        value: newParts.get(declared.field)!,
        termRoot: Root.Env,
      }),
    )
  }
  const value = declared.structured.term(f => newParts.get(f)!)
  const parts = fields.map(f => [f, newParts.get(f)!] as const)
  return Option.some(Dynamic.Key({ field: declared.field, value, parts, termRoot: Root.Env }))
}

const isInsertShape = (
  node: Node.If,
  readsTarget: (n: Node.Node) => boolean,
): Node.Call | undefined => {
  if (!readsTarget(node.then)) return undefined
  if (
    !Node.$is('Call')(node.otherwise) ||
    Node.isForeign(node.otherwise.op) ||
    node.otherwise.op.id !== 'arr.append' ||
    node.otherwise.args.length < 2 ||
    !readsTarget(node.otherwise.args[0]!)
  ) {
    return undefined
  }
  if (
    !Node.$is('Call')(node.cond) ||
    Node.isForeign(node.cond.op) ||
    node.cond.op.id !== 'bool.and' ||
    node.cond.args.length !== 2
  ) {
    return undefined
  }
  const [check, present] = node.cond.args as readonly [Node.Node, Node.Node]
  if (
    !Node.$is('Call')(check) ||
    Node.isForeign(check.op) ||
    check.op.id !== 'eq.is' ||
    check.args.length !== 2
  ) {
    return undefined
  }
  if (
    !Node.$is('Rows')(present) ||
    present.fold.id !== 'any' ||
    !Node.RowsOver.$is('List')(present.over) ||
    !readsTarget(present.over.list)
  ) {
    return undefined
  }
  return node.otherwise
}

/** Named row writes, or the whole target when the assignment may replace it. */
export const written = (write: WriteItem, resolveKeys: boolean): Assigned => {
  const target: Place = ['state', ...write.target]
  const { node } = write.value
  const readsTarget = readsTargetOf(write.target)

  if (
    Node.$is('Rows')(node) &&
    node.fold.id === 'patch' &&
    Option.isSome(node.where) &&
    Node.RowsOver.$is('List')(node.over) &&
    readsTarget(node.over.list)
  ) {
    const declared = declaredKeyOfList(node.over.list)
    const isKeyChange =
      changesKey(node, declared) || (declared === undefined && changesAnyKey(node, node.over.list))
    if (isKeyChange) {
      if (!resolveKeys || declared === undefined) return { must: [target], may: [] }
      const oldKey = keyOf(node, declared, Root.Env)
      if (Option.isNone(oldKey)) return { must: [target], may: [] }
      const newKey = deriveNewKey(node, declared, oldKey.value)
      if (Option.isNone(newKey)) return { must: [target], may: [] }
      return {
        must: [],
        may: [
          [...target, oldKey.value],
          [...target, newKey.value],
        ],
      }
    }
    if (!resolveKeys) {
      return { must: [], may: node.set.map(([field]) => [...target, EVERY, field]) }
    }
    const pinned = keyOf(node, declared, Root.Env)
    let element: Segment = EVERY
    if (Option.isSome(pinned)) {
      element = pinned.value
    } else if (declared !== undefined) {
      const fields = declared.structured?.fields ?? [declared.field]
      const reg = regionFromTest(
        node.where.value,
        node.binder,
        declared,
        Root.Env,
        false,
        keyAstsOfList(node.over.list, fields),
      )
      if (Option.isSome(reg)) element = reg.value
    }
    return { must: [], may: node.set.map(([field]) => [...target, element, field]) }
  }

  if (
    resolveKeys &&
    Node.$is('Rows')(node) &&
    node.fold.id === 'keep' &&
    Option.isSome(node.where) &&
    Node.RowsOver.$is('List')(node.over) &&
    readsTarget(node.over.list)
  ) {
    const declared = declaredKeyOfList(node.over.list)
    if (declared !== undefined) {
      const pin = pinOf(node, declared.structured)
      if (Option.isSome(pin) && pin.value.negated && pin.value.field === declared.field) {
        return { must: [], may: [[...target, makeKey(declared, pin.value.value)]] }
      }
      const where = node.where.value
      if (
        Node.$is('Call')(where) &&
        !Node.isForeign(where.op) &&
        where.op.id === 'bool.not' &&
        where.args.length === 1
      ) {
        const inner = where.args[0]!
        if (
          Node.$is('Call')(inner) &&
          !Node.isForeign(inner.op) &&
          inner.op.id === 'eq.is' &&
          inner.args.length === 2 &&
          Node.$is('Lit')(inner.args[1]!) &&
          inner.args[1].value === true
        ) {
          const fields = declared.structured?.fields ?? [declared.field]
          const reg = regionFromTest(
            inner.args[0]!,
            node.binder,
            declared,
            Root.Env,
            false,
            keyAstsOfList(node.over.list, fields),
          )
          if (Option.isSome(reg)) return { must: [], may: [[...target, reg.value]] }
        }
      }
    }
    return { must: [target], may: [] }
  }

  if (resolveKeys && Node.$is('If')(node)) {
    const appendCall = isInsertShape(node, readsTarget)
    if (appendCall !== undefined) {
      const declared = declaredKeyOfList(node.then)
      if (declared !== undefined) {
        const key = extractAppendKey(appendCall, declared)
        if (Option.isSome(key)) return { must: [], may: [[...target, key.value]] }
      }
    }
    return { must: [target], may: [] }
  }

  if (
    resolveKeys &&
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    node.op.id === 'arr.append' &&
    node.args.length >= 2 &&
    readsTarget(node.args[0]!)
  ) {
    const declared = declaredKeyOfList(node.args[0]!)
    if (declared !== undefined) {
      const key = extractAppendKey(node, declared)
      if (Option.isSome(key)) return { must: [[...target, key.value]], may: [] }
    }
    return { must: [target], may: [] }
  }

  if (
    resolveKeys &&
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    node.op.id === 'arr.move' &&
    node.args.length === 4 &&
    readsTarget(node.args[0]!)
  ) {
    const declared = declaredKeyOfList(node.args[0]!)
    if (
      declared !== undefined &&
      Node.$is('Lit')(node.args[1]!) &&
      matchesKeySpec(node.args[1].value, declared)
    ) {
      return {
        must: [],
        may: [[...target, Dynamic.Order({ key: makeKey(declared, node.args[2]!) })]],
      }
    }
    return { must: [target], may: [] }
  }

  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    node.op.id === 'arr.with' &&
    node.args.length === 3 &&
    readsTarget(node.args[0]!)
  ) {
    return declaredKeyOfList(node.args[0]!)?.structured !== undefined
      ? { must: [target], may: [] }
      : { must: [[...target, Dynamic.At({ index: node.args[1]! })]], may: [] }
  }

  return { must: [target], may: [] }
}
