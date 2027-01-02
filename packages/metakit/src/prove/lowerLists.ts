import { isPlainObject as isPlainRecord } from '../platform.js'
import { Option } from 'effect'
import { heldRead } from '../abstract/readers.js'
import * as Node from '../node.js'
import { heldAt } from './placeRead.js'
import { keyDeclarationOfAst } from '../ops/arrKeyed.js'
import { isOp } from '../ops/eq.js'
import { isAlwaysInteger, isIntegerLiteral } from '../ops/integerTerm.js'
import { cannotRefuse } from '../ops/kind.js'
import * as Path from '../path.js'
import type { LowerCtx } from './lowerTerms.js'
import { readName, unsupported, type Term, type ZArith, type ZBool } from './lowerTypes.js'
import { MAX_POSITIONS, positionSegments, type PathInfo } from './shape.js'

/** A list's count as the solver holds it, the one `arr.count` reads (`measure`). */
export const countOf = (ctx: LowerCtx, info: PathInfo): ZArith =>
  ctx.measure('arrCount', heldRead(info.segments))

/**
 * No two held rows of a keyed list whose Schema bounds its length hold one key
 * (two nulls are one key): the declaration's uniqueness check, which every state
 * the step leaves meets, so a refuting assignment of the solver is a state.
 */
const distinctKeys = (ctx: LowerCtx, info: PathInfo, count: ZArith): void => {
  const { z3, solver, shape, vars, anyOf } = ctx
  const { held, positions } = info
  if (held === undefined || positions === undefined) return
  const keyed = Path.keyedListOf(held)
  if (Option.isNone(keyed)) return
  const structured = keyDeclarationOfAst(held)?.structured
  const fields = structured?.fields ?? [keyed.value.field]
  const keys = Array.from({ length: positions.max }, (_, index) =>
    fields.map(field => {
      const name = Path.format([...positionSegments(info.segments, index), field])
      return [vars.get(name), shape.paths.get(name)] as const
    }),
  )
  for (let later = 1; later < keys.length; later++) {
    for (let earlier = 0; earlier < later; earlier++) {
      const equal: ZBool[] = []
      for (const [part, [a, aInfo]] of keys[earlier]!.entries()) {
        const [b, bInfo] = keys[later]![part]!
        if (a === undefined || b === undefined || aInfo === undefined || bInfo === undefined) {
          if (structured !== undefined) {
            throw unsupported(`the structured key part "${fields[part]}" has no scalar solver term`)
          }
          return
        }
        const aNull = anyOf(aInfo.flags)
        const bNull = anyOf(bInfo.flags)
        equal.push(z3.And(aNull.eq(bNull), z3.Or(aNull, a.eq(b))))
      }
      solver.add(z3.Or(count.le(later), z3.Not(z3.And(...equal))))
    }
  }
}

/**
 * The count of each list whose Schema bounds its length (`BoundedList`) lies
 * within its bounds, where the list holds a value.
 */
export const boundCounts = (ctx: LowerCtx): void => {
  const { z3, solver, shape, anyOf, flagVar } = ctx
  for (const info of shape.paths.values()) {
    if (info.positions === undefined) continue
    const count = countOf(ctx, info)
    const within = z3.And(count.ge(info.positions.min), count.le(info.positions.max))
    const pos = Array.from(info.positions.positionFlags, ([index, flag]) =>
      flagVar(flag).eq(count.le(index)),
    )
    const all = pos.length === 0 ? within : z3.And(within, ...pos)
    solver.add(info.flags.length === 0 ? all : z3.Or(anyOf(info.flags), all))
    distinctKeys(ctx, info, count)
  }
}

/** One element a fold reads: whether the list holds it, and what a read of it through the binder is. */
interface Element {
  readonly held: ZBool
  readonly read: (path: Node.PathNode) => Node.Node
}

/** The value `path` reads inside a literal element, as a bound read gives it: null where none is held. */
const inside = (value: unknown, path: Node.PathNode): unknown => {
  // A record read as an Option is one where it looks like one; any other form gives a literal back.
  const asOption = (held: unknown, at: number): boolean =>
    path.forms.positions[at] === 'option' && typeof held === 'object' && held !== null
  let current = value
  for (const [at, segment] of path.segments.entries()) {
    if (asOption(current, at)) throw unsupported('a literal element read as an Option')
    if (current === null || current === undefined) return null
    if (!isPlainRecord(current) && !Array.isArray(current)) {
      throw unsupported('a read inside a literal element that holds no fields')
    }
    current = Object.hasOwn(current, segment)
      ? (current as Readonly<Record<string, unknown>>)[segment]
      : null
  }
  if (asOption(current, path.segments.length)) {
    throw unsupported('a literal element read as an Option')
  }
  return current ?? null
}

/** `path`, a read of a fold's element, made of the element `index` of `list`: as the fold reads it there. */
const elementRead = (list: Node.PathNode, index: number, path: Node.PathNode): Node.PathNode => {
  const place = heldRead(positionSegments(list.segments, index))
  return Node.Path({
    segments: [...place.segments, ...path.segments],
    ast: path.ast,
    ...Node.placedRead(Node.formsAlong(place), path),
  })
}

/** A tuple path whose every position the solver holds: its length is fixed by its Schema. */
const fixedTuple = (
  ctx: LowerCtx,
  node: Node.Node,
): Option.Option<{ readonly list: Node.PathNode; readonly info: PathInfo }> => {
  if (!Node.$is('Path')(node) || node.bound !== undefined) return Option.none()
  const info = heldAt(ctx.shape, node)
  return info?.positions !== undefined && info.positions.min === info.positions.max
    ? Option.some({ list: node, info })
    : Option.none()
}

/** The read of position `index` of the tuple `list`, as the solver holds it. */
const positionRead = (list: Node.PathNode, index: number): Node.Node =>
  heldRead(positionSegments(list.segments, index))

/**
 * `arr.with(list, at, value)` where the solver can read it position by
 * position: `list` a tuple it holds that is never null and holds no `Option`
 * (whose write would hold the value otherwise), `at` naming only positions of
 * it by its Schema (tic-tac-toe's `CellIndex`) or as a literal, and neither
 * `at` nor `value` able to refuse, so the write is never refused or null.
 */
const writtenAt = (
  ctx: LowerCtx,
  node: Node.Node,
): Option.Option<{
  readonly list: Node.PathNode
  readonly length: number
  readonly at: Node.Node
  readonly value: Node.Node
}> => {
  if (!Node.$is('Call')(node) || node.op.id !== 'arr.with' || node.args.length !== 3) {
    return Option.none()
  }
  const [list, at, value] = node.args as [Node.Node, Node.Node, Node.Node]
  const tuple = fixedTuple(ctx, list)
  if (Option.isNone(tuple) || tuple.value.info.flags.length > 0) return Option.none()
  const length = tuple.value.info.positions!.max
  const heldPlain = Array.from({ length }, (_, index) =>
    ctx.shape.paths.get(Path.format(positionSegments(tuple.value.list.segments, index))),
  ).every(position => position !== undefined && position.isOption !== true)
  const atInfo = Node.$is('Path')(at) ? heldAt(ctx.shape, at) : undefined
  const indexes: ReadonlyArray<unknown> = Node.$is('Lit')(at)
    ? [at.value]
    : atInfo !== undefined && atInfo.flags.length === 0
      ? atInfo.literals
      : []
  const inRange =
    indexes.length > 0 &&
    indexes.every(
      index => Number.isSafeInteger(index) && Number(index) >= 0 && Number(index) < length,
    )
  return heldPlain && inRange && cannotRefuse(at) && cannotRefuse(value)
    ? Option.some({ list: tuple.value.list, length, at, value })
    : Option.none()
}

/**
 * `arr.at(list, index)` as a term of positions the solver holds: over a tuple,
 * the position the index names (`board.4`), null past them; over a write into
 * one (`writtenAt`), the written value where the index is the one written and
 * the tuple's position elsewhere. Only an index that is an integer or null,
 * which `arr.at` never refuses for its own sake.
 */
export const elementAt = (
  ctx: LowerCtx,
  list: Node.Node,
  index: Node.Node,
): Option.Option<Node.Node> => {
  if (
    Node.$is('Lit')(index)
      ? index.value !== null && !isIntegerLiteral(index)
      : !isAlwaysInteger(index)
  ) {
    return Option.none()
  }
  const written = writtenAt(ctx, list)
  if (Option.isSome(written)) {
    const { list: base, at, value } = written.value
    return Option.map(elementAt(ctx, base, index), kept =>
      Node.If({ cond: Node.Call({ op: isOp, args: [index, at] }), then: value, otherwise: kept }),
    )
  }
  return Option.map(fixedTuple(ctx, list), ({ list: tuple, info }) => {
    const length = info.positions!.max
    // A literal index names its position, or none.
    if (Node.$is('Lit')(index)) {
      const at = index.value
      return typeof at === 'number' && at >= 0 && at < length
        ? positionRead(tuple, at)
        : Node.Lit({ value: null })
    }
    if (length === 0) {
      return Node.If({
        cond: Node.Call({ op: isOp, args: [index, Node.Lit({ value: 0 })] }),
        then: Node.Lit({ value: null }),
        otherwise: Node.Lit({ value: null }),
      })
    }
    return Array.from({ length }, (_, at) => at).reduceRight<Node.Node>(
      (otherwise, at) =>
        Node.If({
          cond: Node.Call({ op: isOp, args: [index, Node.Lit({ value: at })] }),
          then: positionRead(tuple, at),
          otherwise,
        }),
      Node.Lit({ value: null }),
    )
  })
}

/** Whether `node` is a write into a tuple the solver reads position by position (`writtenAt`). */
export const isPositionWrite = (ctx: LowerCtx, node: Node.Node): boolean =>
  Option.isSome(writtenAt(ctx, node))

/**
 * The elements of the list a fold reads: each of a literal list, or each
 * position of a list whose Schema bounds its length, held where the count
 * passes it. A list with no such bound is never read at an assumed length:
 * the fold is undecided, by name.
 */
const elementsOf = (
  ctx: LowerCtx,
  fold: string,
  list: Node.Node,
  lower: (node: Node.Node) => Term,
): ReadonlyArray<Element> => {
  const { z3 } = ctx
  // A list one of two writes leaves (the arms of a transition's `choose`): element by element,
  // the arm's the condition takes; a null condition makes the list null, which its source says.
  if (Node.$is('If')(list)) {
    const { cond, then, otherwise } = list
    const taken = ctx.holds(lower(cond))
    const [left, right] = [
      elementsOf(ctx, fold, then, lower),
      elementsOf(ctx, fold, otherwise, lower),
    ]
    const none: Element = { held: ctx.never, read: () => Node.Lit({ value: null }) }
    return Array.from({ length: Math.max(left.length, right.length) }, (_, index) => {
      const [a, b] = [left[index] ?? none, right[index] ?? none]
      return {
        held: z3.If(taken, a.held, b.held) as ZBool,
        read: path => Node.If({ cond, then: a.read(path), otherwise: b.read(path) }),
      }
    })
  }
  if (Node.$is('Lit')(list) && Array.isArray(list.value)) {
    return list.value.map(value => ({
      held: z3.Bool.val(true),
      read: path => Node.Lit({ value: inside(value, path) }),
    }))
  }
  const written = writtenAt(ctx, list)
  if (Option.isSome(written)) {
    const { list: base, length, at, value } = written.value
    return Array.from({ length }, (_, index) => ({
      held: ctx.z3.Bool.val(true),
      read: path => {
        if (path.segments.length > 0) {
          throw unsupported(`the fold rows.${fold} reading inside an element of a list write`)
        }
        // The value written stands for what the position holds, so only a read that gives that takes it.
        const read = elementRead(base, index, path)
        if (heldAt(ctx.shape, read) === undefined) {
          throw unsupported(`the fold rows.${fold} reading an element as its Schema does not`)
        }
        return Node.If({
          cond: Node.Call({ op: isOp, args: [at, Node.Lit({ value: index })] }),
          then: value,
          otherwise: positionRead(base, index),
        })
      },
    }))
  }
  if (Node.$is('Path')(list)) {
    const name = readName(list)
    const info = heldAt(ctx.shape, list)
    if (info?.positions === undefined) {
      throw unsupported(
        `the fold rows.${fold} over "${name}", whose Schema sets no greatest length of ${MAX_POSITIONS} or less (a tuple, or isMaxLength)`,
      )
    }
    const count = countOf(ctx, info)
    return Array.from({ length: info.positions.max }, (_, index) => ({
      held: count.gt(index),
      read: path => elementRead(list, index, path),
    }))
  }
  throw unsupported(`the fold rows.${fold} over a list the solver holds no elements of`)
}

/** `node` with each read of `binder`'s element given by `read`; a subterm shared stays shared. */
export const bind = (
  node: Node.Node,
  binder: Node.Binder,
  read: (path: Node.PathNode) => Node.Node,
): Node.Node => {
  const memo = new Map<Node.Node, Node.Node>()
  const visit = (current: Node.Node): Node.Node => {
    const known = memo.get(current)
    if (known !== undefined) return known
    const bound = Node.$match(current, {
      Lit: lit => lit,
      Path: path => (path.bound === binder ? read(path) : path),
      Call: ({ op, args }) => Node.Call({ op, args: args.map(visit) }),
      If: ({ cond, then, otherwise }) =>
        Node.If({ cond: visit(cond), then: visit(then), otherwise: visit(otherwise) }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: visit(on),
          cases: cases.map(([value, arm]) => [value, visit(arm)] as const),
          otherwise: Option.map(otherwise, visit),
        }),
      Opaque: opaque => opaque,
      Rows: rows => Node.mapRows(rows, visit, visit),
    })
    memo.set(current, bound)
    return bound
  }
  return visit(node)
}

/** The folds read element by element; `reduce` and the folds that give a list or an element are not. */
const unrolled: ReadonlySet<Node.RowsFold> = new Set(['any', 'every', 'count', 'sum', 'min', 'max']) // state: a fixed set read once, never written

/** What a fold gives over its elements before its source's null and refusal: a value, null, or refused. */
interface Folded {
  readonly value: Term['value']
  readonly isNull: ZBool
  readonly refused: ZBool
  readonly kind: Term['kind']
}

/**
 * A fold over a list (`RowsOver.List`) unrolled over its elements, as
 * `ops/folds.ts` evaluates it: an element passes only where its test is
 * true; `any` is true once one passes and `every` false once one does not,
 * a refused test refusing only where that leaves no answer; `count`, `sum`,
 * `min` and `max` are refused by any refusal they meet; `sum` adds integers
 * exactly, refused past the safe range, and `sum`, `min` and `max` skip a
 * null value. A null list gives null. Any other fold is undecided.
 */
export const lowerListFold = (
  ctx: LowerCtx,
  lower: (node: Node.Node) => Term,
  rows: Extract<Node.Node, { readonly _tag: 'Rows' }>,
  list: Node.Node,
): Term => {
  const { z3, holds, never, number, unsafe } = ctx
  const fold = rows.fold.id
  if (!unrolled.has(fold)) throw unsupported(`the fold rows.${fold}`)
  const source = lower(list)
  const each = elementsOf(ctx, fold, list, lower).map(({ held, read }) => {
    const at = (node: Node.Node) => lower(bind(node, rows.binder, read))
    const test = Option.map(rows.where, at)
    return {
      held,
      passes: Option.match(test, { onNone: () => held, onSome: t => z3.And(held, holds(t)) }),
      fails: Option.match(test, {
        onNone: () => never,
        onSome: t => z3.And(held, z3.Not(t.refused), z3.Not(holds(t))),
      }),
      refused: Option.match(test, { onNone: () => never, onSome: t => z3.And(held, t.refused) }),
      value: Option.map(rows.value, at),
    }
  })
  const anyOf = (bools: ReadonlyArray<ZBool>): ZBool =>
    bools.length === 0 ? never : z3.Or(...bools)
  const testRefused = anyOf(each.map(element => element.refused))
  const values = (): ReadonlyArray<{ readonly passes: ZBool; readonly term: Term }> =>
    each.map(({ passes, value }) => {
      const term = Option.getOrThrowWith(value, () => unsupported(`rows.${fold} with no value`))
      if (term.kind !== 'num' && term.kind !== 'null') {
        throw unsupported(`rows.${fold} of a ${term.kind}`)
      }
      if (z3.isFP(term.value)) throw unsupported(`rows.${fold} of floating-point values`)
      return { passes, term }
    })
  const folded = ((): Folded => {
    switch (fold) {
      case 'any':
      case 'every': {
        const decisive = fold === 'any' ? each.map(e => e.passes) : each.map(e => e.fails)
        const settled = anyOf(decisive)
        const refused = z3.And(z3.Not(settled), testRefused)
        return {
          value: fold === 'any' ? settled : z3.Not(settled),
          isNull: never,
          refused,
          kind: 'bool',
        }
      }
      case 'count':
        return {
          value: each.reduce<ZArith>(
            (total, { passes }) => total.add(z3.If(passes, z3.Int.val(1), z3.Int.val(0))),
            z3.Int.val(0),
          ),
          isNull: never,
          refused: testRefused,
          kind: 'num',
        }
      case 'sum': {
        const read = values()
        let total: ZArith = z3.Int.val(0)
        const elementUnsafe: Array<ZBool> = []
        for (const { passes, term } of read) {
          const value = number(term, 'rows.sum')
          const active = z3.And(passes, z3.Not(term.isNull))
          elementUnsafe.push(z3.And(active, unsafe(value)))
          total = total.add(z3.If(active, value, z3.Int.val(0)))
        }
        const refused = z3.Or(
          testRefused,
          anyOf(read.map(({ passes, term }) => z3.And(passes, term.refused))),
          anyOf(elementUnsafe),
        )
        return { value: total, isNull: never, refused: z3.Or(refused, unsafe(total)), kind: 'num' }
      }
      case 'min':
      case 'max': {
        const read = values()
        // The least (or greatest) value of a passing element that holds one, and whether one does.
        let best: ZArith = z3.Int.val(0)
        let found: ZBool = never
        for (const { passes, term } of read) {
          const counted = z3.And(passes, z3.Not(term.isNull), z3.Not(term.refused))
          const value = number(term, `rows.${fold}`)
          const better = fold === 'min' ? value.lt(best) : value.gt(best)
          best = z3.If(z3.And(counted, z3.Or(z3.Not(found), better)), value, best) as ZArith
          found = z3.Or(found, counted)
        }
        const refused = z3.Or(
          testRefused,
          anyOf(read.map(({ passes, term }) => z3.And(passes, term.refused))),
        )
        return { value: best, isNull: z3.And(z3.Not(refused), z3.Not(found)), refused, kind: 'num' }
      }
      default:
        throw unsupported(`the fold rows.${fold}`)
    }
  })()
  // A refused list is the answer, then a null one; then what the fold gave.
  return {
    value: folded.value,
    isNull: z3.And(z3.Not(source.refused), z3.Or(source.isNull, folded.isNull)),
    refused: z3.Or(source.refused, z3.And(z3.Not(source.isNull), folded.refused)),
    kind: folded.kind,
  }
}
