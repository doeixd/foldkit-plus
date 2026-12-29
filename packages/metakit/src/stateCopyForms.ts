/**
 * How the Effect side copies a state (`stateCopy.ts`) by its Schema: the
 * candidate type nodes of each place (a union's members, each unwrapped),
 * and the kinds only this side knows, each rebuilt from what was read of it
 * once: an `Option`, a `Schema.Class` instance (through the class its
 * place declares, from copies of its fields), a keyed list (from copies of
 * its rows, or of only the rows a step added, where the list before was one
 * MetaKit made), a `Redacted`, and Effect's `BigDecimal`.
 */
import { memoized } from './memoized.js'
import { type HashSet, Option, Redacted, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { decodedBy, decodeOf } from './decodedBy.js'
import { objectCopy, type CopyMemo } from './copyWalk.js'
import { builtinCopy } from './stateCopyBuiltins.js'
import { RowFrame } from './stateCopyRow.js'
import { directShape } from './plainOption.js'
import { hashSetItems, isEffectHashSet } from './effectValue.js'
import { isTable, readerOf } from './loweredTable.js'
import { copyTableRows } from './tableRowsCopy.js'
import { setElementOf } from './setElement.js'
import { add, create, filter, max, min, protoOf, put, type Scratch, scratch } from './platform.js'
import {
  type Copy,
  aliases,
  copyOf,
  type Copying,
  type Guide,
  keep,
  ours,
  priorAt,
  settled,
  isStop,
  Stop,
} from './stateCopy.js'
import { mark } from './stateCopyMarks.js'
import { classCopy } from './stateCopyClass.js'
import { dateTimeAt, dateTimeId, decimalAt, decimalId } from './stateCopyDecimal.js'
import { dataAt, fieldsAt, sameKeys, unownedAt } from './stateCopyFields.js'
import { declarationsOf, flat, rootOf, kindCopiers, NONE, type Nodes } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'
import { mapOf, redactedInner, representationOf } from './wholeCheckForms.js'
import { positionAst } from './wholeCheckPath.js'

/** The prototypes of Effect's `Some` and `None`, by which a copy knows an `Option` without asking it. */
export const someProto: object = protoOf(Option.some(0))
export const noneProto: object = protoOf(Option.none())
const redactedProto: object = protoOf(Redacted.make(0))

/** The type nodes `read` gives of each of `nodes` that gives one. */
const gathered = <N>(
  nodes: ArrayLike<N>,
  read: (node: N) => Option.Option<SchemaAST.AST>,
): Nodes => {
  let out: Scratch<SchemaAST.AST> | undefined
  for (let at = 0; at < nodes.length; at++) {
    const found = read(nodes[at]!)
    if (Option.isSome(found)) add((out ??= scratch()), found.value)
  }
  return out === undefined ? NONE : flat(out)
}

// state: each Schema determines the positions that can share an element guide across rows
const elementsOf = /* @__PURE__ */ memoized((nodes: Nodes) => {
  const lists = filter(nodes, SchemaAST.isArrays)
  const read = (at: number, length: number) =>
    gathered(lists, list => positionAst(list, at, length))
  let prefix = 0
  let tail = 0
  for (let i = 0; i < lists.length; i++) {
    const list = lists[i]!
    prefix = max(prefix, list.elements.length)
    tail = max(tail, list.rest.length - 1)
  }
  const positions = scratch<Nodes>()
  return (at: number, length: number) => {
    // A shorter union member can truncate another's tail. Only count
    // backwards when every declaration has room for its fixed positions.
    const end = length - at
    if (end <= tail && length < prefix + tail) return read(at, length)
    const slot = end <= tail ? prefix + end : min(at, prefix)
    return (positions[slot] ??= read(at, length))
  }
})

const inner = (read: (node: SchemaAST.Declaration) => Option.Option<SchemaAST.AST>) =>
  memoized((nodes: Nodes) => gathered(declarationsOf(nodes), read))

const elementNodes = inner(setElementOf)
const keyNodes = inner(each => Option.map(mapOf(each), map => map.key))
const valueNodes = inner(each => Option.map(mapOf(each), map => map.value))
const optionNodes = inner(optionInner)
const redactedNodes = inner(redactedInner)

const effectGuide: Guide<Nodes, Segment> = {
  fields: fieldsAt,
  inherited: unownedAt,
  index: (nodes, at, length) => elementsOf(nodes)(at, length),
  element: elementNodes,
  entry: nodes => [keyNodes(nodes), valueNodes(nodes)],
  kind: (nodes, value, proto, earlier, copy, state) => {
    if (proto === someProto || proto === noneProto)
      return optionCopy(nodes, value, proto, earlier, copy, state)
    if (proto === redactedProto) return redactedCopy(nodes, value, copy, state)
    if (proto !== null && priorAt(proto, decimalId) !== undefined)
      return decimalAt(nodes, value, proto, state)
    if (proto !== null && priorAt(proto, dateTimeId) !== undefined)
      return dateTimeAt(nodes, value, proto, state)
    if (state.apart === true && isEffectHashSet(value, undefined, proto))
      return hashSetCopy(nodes, value, copy)
    const registered = proto === null ? undefined : kindCopiers.get(proto)
    if (registered !== undefined) return registered(nodes, value, earlier, copy, state)
    // Only a locally vouched table has a reader. A host Keyed has its own copier above.
    if (isTable(value)) return copyTableRows(value, readerOf(value)!, NONE, copy, state)
    return classCopy(nodes, value, proto, earlier, copy, state)
  },
  indexSegment: index => Segment.Index({ index }),
  keySegment: key => Segment.Key({ key }),
}

/** The keys of `value`'s own properties, where they are exactly `keys`. */
const ownExactly = (
  value: object,
  keys: ReadonlyArray<PropertyKey>,
  shape = directShape,
): boolean => sameKeys(shape.ownKeys(value), keys)

const optionCopy = (
  nodes: Nodes,
  value: object,
  proto: object,
  earlier: unknown,
  copy: Copy<Nodes>,
  state: Copying,
): unknown => {
  if (proto === noneProto) {
    if (!ownExactly(value, [], state.reads?.shape)) return new Stop<Segment>([], undefined)
    // A `None` of the copy's own, frozen and `made`, as the lowered copy keeps one: Effect's
    // shared `Option.none()` can be given an own key by anyone, so a state holding it would never
    // be `made` and every step would check it again whole.
    return ours.has(value) ? value : keep(noneOf(), true, state)
  }
  const held = ownExactly(value, ['value'], state.reads?.shape)
    ? dataAt(value, 'value', state.reads?.shape)
    : undefined
  // An `Option` is named through the value it holds.
  if (held === undefined) return new Stop<Segment>([], undefined)
  const part = copy(optionNodes(nodes), held.value, priorAt(earlier, 'value'))
  if (isStop(part)) return part
  return ours.has(value) && part === held.value ? value : keep(someOf(part), settled(part), state)
}

/** A `None` of Effect's prototype, of the copy's own. */
export const noneOf = (): object => create(noneProto)

/**
 * `Option.some(value)` as Effect builds one, its `value` defined rather than
 * assigned, so no setter a caller adds to `Object.prototype` runs.
 */
export const someOf = <A>(value: A): Option.Option<A> => {
  // cast: an object of Effect's `Some` prototype holding `value`, which is what `Option.some` makes
  const out = create(someProto) as Option.Option<A>
  put(out, 'value', value)
  return out
}

/**
 * A `HashSet` a term reads: no state declares one, so only the copy a read's checks are handed holds one.
 * It is built as its declaration decodes one, so a page whose Schemas declare none carries none of Effect's
 * hash map; one no declaration at its place makes is refused by name.
 */
const hashSetCopy = (nodes: Nodes, value: HashSet.HashSet<unknown>, copy: Copy<Nodes>): unknown => {
  const declarations = declarationsOf(nodes)
  const make = hashSetMaker(declarations)
  if (make === undefined) return new Stop<Segment>([], 'a HashSet no Schema at its place declares')
  const element = elementNodes(nodes)
  const items = hashSetItems(value)
  const parts: Array<unknown> = []
  for (let at = 0; at < items.length; at++) {
    const part = copy(element, items[at], undefined)
    if (isStop(part)) return part.under(Segment.Index({ index: at }))
    put(parts, at, part)
  }
  return make(parts)
}

const hashSetMaker = (
  declarations: ReadonlyArray<SchemaAST.Declaration>,
): ((parts: ReadonlyArray<unknown>) => unknown) | undefined => {
  for (let at = 0; at < declarations.length; at++) {
    const node = declarations[at]!
    if (representationOf(node) !== 'effect/schema/HashSet') continue
    const decode = decodeOf(node, 'toCodec')
    if (decode !== undefined) return parts => decodedBy(decode, parts)
  }
  return undefined
}

const redactedCopy = (nodes: Nodes, value: object, copy: Copy<Nodes>, state: Copying): unknown => {
  const label = dataAt(value, 'label')
  if (!ownExactly(value, label === undefined ? [] : ['label']))
    return new Stop<Segment>([], undefined)
  let hidden: unknown
  try {
    // cast: its prototype is a Redacted's; Effect's registry answers for a Redacted it made
    hidden = Redacted.value(value as Redacted.Redacted<unknown>)
  } catch {
    return new Stop<Segment>([], 'a Redacted whose value cannot be read')
  }
  const part = copy(redactedNodes(nodes), hidden, undefined)
  if (isStop(part)) return part
  // Never `made`: `Redacted.unsafeWipe` changes one.
  const out =
    ours.has(value) && part === hidden
      ? value
      : Redacted.make(part, typeof label?.value === 'string' ? { label: label.value } : undefined)
  mark(out, false)
  state.fresh.add(out)
  return out
}

/**
 * A copy of `value` under the type-side `ast`, or the `Stop` that refuses
 * it; `earlier` the value its place held before a step, read only where
 * MetaKit made it.
 */
export const copyUnder = (
  ast: SchemaAST.AST,
  value: unknown,
  earlier: unknown,
  state: Copying,
  memo?: CopyMemo<Nodes>,
): unknown => copyOf(effectGuide, rootOf(ast), value, earlier, state, memo)

/**
 * Bind a fresh row's root guide and field lookup once. The root has no
 * earlier value and cannot recur except as a cycle. Only children need
 * the alias memo, and each descends under its own guide.
 */
export const compileCopy = (ast: SchemaAST.AST) => {
  const root = rootOf(ast)
  const fields = fieldsAt(root)
  const side = { ...effectGuide, fields: () => fields }
  return (row: object): unknown => {
    const state = new RowFrame(row)
    let memo: CopyMemo<Nodes> | undefined
    const copy: Copy<Nodes> = (below, part, earlier) =>
      copyOf(effectGuide, below, part, earlier, state, (memo ??= aliases<Nodes>(state)))
    try {
      return objectCopy(side, root, row, undefined, copy, state, builtinCopy)
    } catch {
      return new Stop([], 'a value whose reading throws')
    }
  }
}
