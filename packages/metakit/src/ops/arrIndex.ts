/**
 * A list's element at an index an expression names: `arr.at` reads it and
 * `arr.with` gives the list with it replaced, the value `Transition.setAt`
 * writes. An index is a safe integer counted from 0; the reads and the write
 * part over an index the list does not hold, as JavaScript's `at` and `with`
 * do: the read is null there, the write is refused.
 */
import { Function, Option, SchemaAST } from 'effect'
import * as Node from '../node.js'
import { unheld } from '../nodeText.js'
import { editTable } from '../pathStore.js'
import {
  isList,
  isTable,
  listAt,
  readerOf,
  isPart,
  PARTIAL_LIST,
  termWrite,
} from '../loweredTable.js'
import { heldBefore } from '../placeBefore.js'
import { isPath, optionInner, reroot, type AnyPath, type Expr, type Read } from '../path.js'
import { schemaOf } from '../pathSchema.js'
import {
  call,
  termOf,
  toNode,
  wrapOver,
  type EnvOfInput,
  type ExprInput,
  type NoInferEach,
  type NullIn,
  type NullOf,
  type UnionToIntersection,
  type ValueOfInput,
} from './core.js'

/** A list's value: the list or tuple, or null. */
type Items = ReadonlyArray<unknown> | null
import { leftOut, membersDroppingChecks } from '../absenceShape.js'
import { elementAstOfList, nodeListAst } from '../nodeListAst.js'
import { applyHoldPlan } from '../writeHolds.js'
import { writePlanOf } from '../writeHoldsOf.js'
import { atOp, badIndex } from './arrAt.js'
import { coreOp, screensNaN } from './coreOp.js'

const evaluateWith = (args: ReadonlyArray<unknown>, nodes?: ReadonlyArray<Node.Node>): unknown => {
  const refused = args.find(Node.isRefusal)
  if (refused !== undefined) return refused
  const [list, index, value] = args
  // As `arr.at`'s `refuses` screens its index operand: before null.
  const bad = badIndex('arr.with', index)
  if (bad !== undefined) return bad
  if (list === null || index === null) return null
  if (!isList(list)) {
    return Node.illTyped('arr.with', 'an array', list)
  }
  if (typeof index !== 'number') return Node.illTyped('arr.with', 'an integer index', index)
  const at = index + 0
  if (isPart(list))
    return new Node.Refusal({ reason: 'unsupported', at: 'arr.with', detail: PARTIAL_LIST })
  const length = list.length
  if (at < 0 || at >= length) {
    return new Node.Refusal({
      reason: 'ill-typed',
      at: 'arr.with',
      detail: `index ${at} names no element of a list of ${length}`,
    })
  }
  let nextValue = value
  const element =
    nodes === undefined || nodes.length === 0
      ? Option.none()
      : Option.flatMap(nodeListAst(nodes[0]!), ast => elementAstOfList(ast, at))
  if (Option.isSome(element)) {
    const prev = listAt(list, at)
    // Every value through the element's plan, a null as the element holds absence (`Absence`); an
    // element with no plan holds neither an absence but null nor a held form, so it is stored as it is.
    const plan = writePlanOf(element.value, [])
    const held = Option.isSome(plan)
      ? applyHoldPlan(value, plan.value.writeHolds.held, heldBefore(prev), undefined, 'term')
      : value
    if (Node.isRefusal(held)) return held
    if (held === leftOut) {
      return new Node.Refusal({
        reason: 'ill-typed',
        at: 'arr.with',
        detail: 'null written at a list position, which has no key to leave out',
      })
    }
    nextValue = held
  }
  if (!isTable(list)) return termWrite(list, at, nextValue)
  const reader = readerOf(list)!
  return editTable(reader, () => termWrite(list, at, nextValue))
}

/**
 * `arr.with(list, index, value)`: the list with its element at `index`
 * replaced by `value` (which may be null: a list may hold one), the list
 * itself where that element is `value` already. Null where the list or the
 * index is; refused where the index names no element of the list, since no
 * element is there to replace.
 */
export const withOp: Node.Op<'arr.with'> & {
  readonly evaluateCall: (values: ReadonlyArray<unknown>, args: ReadonlyArray<Node.Node>) => unknown
} = /* @__PURE__ */ coreOp({
  id: 'arr.with',
  returns: 'operand',
  nulls: 'own',
  screens: screensNaN,
  evaluate: args => evaluateWith(args),
  evaluateCall: (args: ReadonlyArray<unknown>, nodes: ReadonlyArray<Node.Node>) =>
    evaluateWith(args, nodes),
  properties: {},
})

/** The list or tuple a list operand holds. */
type Held<L> = NonNullable<ValueOfInput<L>>

/** Whether `T` is a list of any length (`Schema.Array`), not a tuple with fixed positions. */
type IsList<T> = T extends ReadonlyArray<infer E> ? (Array<E> extends T ? true : false) : false

/** The positions of a tuple with no rest, `0 | 1 | 2` for three; `never` for any other list. */
type Positions<T> =
  T extends ReadonlyArray<unknown>
    ? number extends T['length']
      ? never
      : Exclude<Partial<T>['length'], T['length']>
    : never

/** The literal positions `I` names, where every one is a fixed position of `T`; `never` otherwise. */
type Named<T, I> = [`${LiteralOf<I>}`] extends [keyof T & `${number}`] ? LiteralOf<I> : never

/**
 * The index a list operand takes: a number expression, null, or a number;
 * for a tuple with no rest a literal must be one of its positions, so
 * `Arr.at(line, 3)` over three positions does not compile.
 */
export type IndexFor<L> = Expr<never, number | null> | null | LiteralIndex<Held<L>>

/** A literal index of `T`: a position of a tuple with no rest, any number otherwise. */
type LiteralIndex<T> = [Positions<T>] extends [never] ? number : Positions<T>

/** What `Transition.setAt`'s index may be beside an expression: a literal index of `T`. */
export type PositionFor<T> = Expr<never, unknown> | LiteralIndex<T>

/** One box per type, so an intersection of boxes intersects each position's type whole. */
type Box<A> = { readonly held: A }

/** A value every one of `Ks`'s positions of `T` takes. */
type EveryOf<T, Ks extends keyof T> =
  UnionToIntersection<Ks extends unknown ? Box<T[Ks]> : never> extends Box<infer A> ? A : never

/**
 * What `Arr.at(list, index)` reads: at positions of a tuple the index names
 * by its type (a literal, or a literal union `Schema.Literals([0, 1, 2])`),
 * those positions' types; otherwise any element's, or null.
 */
export type ItemAt<L, I> = [Named<Held<L>, I>] extends [never]
  ? Held<L> extends ReadonlyArray<infer E>
    ? Read<E> | null
    : never
  : Read<Held<L>[Named<Held<L>, I> & keyof Held<L>]> | NullOf<L> | NullOf<I>

/**
 * What `Arr.with(list, index, value)` and `Transition.setAt` take as the
 * value: for a list, an element; for a tuple, a value every position the
 * index may name takes (the named ones, or all of them for a computed index).
 */
export type ValueAt<T, I> = (
  IsList<T> extends true
    ? T extends ReadonlyArray<infer E>
      ? E
      : never
    : [Named<T, I>] extends [never]
      ? [LiteralOf<I>] extends [never]
        ? EveryOf<T, keyof T & `${number}`> & ([RestOf<T>] extends [never] ? unknown : RestOf<T>)
        : RestOf<T>
      : EveryOf<T, `${Named<T, I>}` & keyof T>
) extends infer V
  ? V | Read<V>
  : never

/** The number `I` is where its type is one literal or a union of them: `never` for `number`. */
type LiteralOf<I> =
  NonNullable<ValueOfInput<I>> extends infer N extends number
    ? number extends N
      ? never
      : N
    : never

/** The type of a tuple's rest, past its fixed positions: `never` for one with none. */
type RestOf<T> = T extends readonly [unknown, ...infer Tail]
  ? RestOf<Tail>
  : T extends ReadonlyArray<infer E>
    ? E
    : never

/** The fixed positions and the rest of the list or tuple Schemas `list` reads, where a path's Schema says. */
const positionsOf = (
  list: Node.Node,
): ReadonlyArray<{
  readonly elements: number
  readonly rest: boolean
  readonly asts: ReadonlyArray<SchemaAST.AST>
}> =>
  !Node.$is('Path')(list) || Option.isNone(list.ast)
    ? []
    : membersDroppingChecks(list.ast.value)
        .filter(SchemaAST.isArrays)
        .map(ast => ({
          elements: ast.elements.length,
          rest: ast.rest.length > 0,
          asts: [...ast.elements, ...ast.rest],
        }))

/**
 * Throw, where `name` builds a term over `list` at the literal `index`, if
 * its Schema is a tuple with no rest that has no such position.
 */
const checkPosition = (list: Node.Node, index: unknown, name: string): void => {
  if (typeof index !== 'number') return
  for (const { elements, rest } of positionsOf(list)) {
    if (!rest && !(Number.isInteger(index) && index >= 0 && index < elements)) {
      throw new Error(
        `[metakit] ${name}: index ${index} is no position of a tuple of ${elements}; its positions are 0 to ${elements - 1}`,
      )
    }
  }
}

/**
 * The path to position `index` of the tuple `path` reads, where its Schema
 * has that fixed position: `Arr.at(state.board, 4)` is `state.board[4]`, one
 * term, so every reader answers a position as it answers a field and no two
 * hashes or answers stand for one read.
 * None for a list, a rest, a union of shapes, a path with no Schema, and an
 * index that names no position. A keyed list or a set, whose held
 * Schema differs from what a path reads, has no fixed positions, so the
 * path's read Schema is the one to ask.
 */
const position = (path: AnyPath, index: number): Option.Option<AnyPath> => {
  // A fraction, a negative or an unsafe index names no field; `String(-0)` is "0", as `arr.at` reads -0.
  const name = String(index)
  if (Option.isNone(Option.flatMap(path.ast, ast => schemaOf(ast).field(name)))) {
    return Option.none()
  }
  return Option.some(reroot<never, ReadonlyArray<unknown>>(path, path.ast)[name as never])
}

/**
 * The element of `list` at `index`, counted from 0: null where the list holds
 * none there (a negative index, or one past the end), and refused for an
 * index that is not a safe integer. `Arr.at(state.board, input.cell)`. Over a
 * tuple a literal index reads that position, typed as it is.
 */
export const at: {
  <const I extends ExprInput<never, number | null>>(
    index: I,
  ): <EL, L extends Items>(
    list: ExprInput<EL, L> & (I extends IndexFor<L> ? unknown : never),
  ) => Expr<EL & EnvOfInput<I>, ItemAt<L, I>>
  <EL, L extends Items, I extends IndexFor<L>>(
    list: ExprInput<EL, L>,
    index: I,
  ): Expr<EL & EnvOfInput<I>, ItemAt<L, I>>
} = Function.dual(
  2,
  <EL, L extends Items, I extends IndexFor<L>>(
    list: ExprInput<EL, L>,
    index: I,
  ): Expr<EL & EnvOfInput<I>, ItemAt<L, I>> => {
    const indexNode = toNode<never, unknown>(index)
    const term = termOf(list)
    checkPosition(term.node, Node.$is('Lit')(indexNode) ? indexNode.value : index, 'Arr.at')
    if (isPath(list) && Node.$is('Lit')(indexNode) && typeof indexNode.value === 'number') {
      const read = position(list, indexNode.value)
      // cast: the position's path reads what `ItemAt` types: that position of the tuple
      if (Option.isSome(read)) return read.value as never
    }
    return call(atOp, [term, index])
  },
)

/** The node of a value to be written, a table in it as its rows. The caller's value is read once: the literal is made of the copy. */
export const writtenNode = (value: ExprInput<never, unknown>): Node.Node =>
  toNode(unheld(value, undefined, 'literal'))

/**
 * The call `arr.with(list, index, value)`, built by `name`. Throws where
 * `list`'s Schema holds its elements as an Effect `Option` (the value would be
 * held bare where the Schema holds an `Option`), and where a literal index is
 * no position of a tuple.
 */
export const withCall = (
  list: Node.Node,
  index: ExprInput<never, unknown>,
  value: ExprInput<never, unknown>,
  name: string,
): Node.Node => {
  if (positionsOf(list).some(({ asts }) => asts.some(ast => Option.isSome(optionInner(ast))))) {
    throw new Error(
      `[metakit] ${name}: the list's elements are each an Option, which an element written at an index would not be; write the whole list`,
    )
  }
  checkPosition(list, index, name)
  return Node.Call({ op: withOp, args: [list, toNode(index), writtenNode(value)] })
}

/**
 * `list` with its element at `index` replaced by `value`: the list a
 * `Transition.setAt` of the same three leaves, for a guard or a rule over the
 * state after it. Refused where `index` names no element of the list, or is
 * not a safe integer; null where the list or the index is. Over a tuple the
 * value must fit every position the index may name.
 */
export const withAt: {
  <const I extends ExprInput<never, number | null>, EV, const V>(
    index: I,
    value: ExprInput<EV, V>,
  ): <EL, L extends Items>(
    list: ExprInput<EL, L> &
      (I extends IndexFor<L>
        ? [V] extends [NoInferEach<ValueAt<Held<L>, I>>]
          ? unknown
          : never
        : never),
  ) => Expr<EL & EnvOfInput<I> & EV, Held<L> | NullIn<L> | NullOf<I>>
  <EL, L extends Items, I extends IndexFor<L>, EV>(
    list: ExprInput<EL, L>,
    index: I,
    value: ExprInput<EV, NoInferEach<ValueAt<Held<L>, I>>>,
  ): Expr<EL & EnvOfInput<I> & EV, Held<L> | NullIn<L> | NullOf<I>>
} = Function.dual(
  3,
  <EL, L extends Items, I extends IndexFor<L>, EV>(
    list: ExprInput<EL, L>,
    index: I,
    value: ExprInput<EV, NoInferEach<ValueAt<Held<L>, I>>>,
  ): Expr<EL & EnvOfInput<I> & EV, Held<L> | NullIn<L> | NullOf<I>> =>
    wrapOver(withCall(toNode(list), index, value, 'Arr.with'), [list, index, value]),
)
