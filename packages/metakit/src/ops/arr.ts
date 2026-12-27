/**
 * Lists: their length (`arr.count`, `arr.isEmpty`), what a write makes of
 * one (`arr.append`, and `arr.include` and `arr.exclude` over a set held as a
 * sorted list of scalars), and the questions a `Rows` node asks of each
 * element (`any`, `every`, `count` with a test, `sum`, `min`, `max`, `find`,
 * `keep`).
 *
 * You write a fold's test as an arrow, called once while the expression is
 * built with a path for the element: `Arr.any(state.todos, todo =>
 * todo.completed)`. What is kept is the expression it returns, its reads of
 * the element bound to the fold, so every reader sees the test as nodes. A
 * null list gives null; a test that gives null does not pass.
 */
import { Function, Option, Schema, SchemaAST } from 'effect'
import { membersDroppingChecks } from '../absenceShape.js'
import * as Node from '../node.js'
import type { KeyedBy } from './arrKeyed.js'
import { appendOp, countOp, excludeOp, hasOp, includeOp, isEmptyOp, moveOp } from './arrOps.js'
import * as Path from '../path.js'
import type { Expr, OfNoPath } from '../path.js'
import * as Bool from './bool.js'
import { joinBranches } from '../schemaJoin.js'
import {
  call,
  claimsTerm,
  isExpr,
  termOf,
  toNode,
  wrap,
  wrapOver,
  type ExprInput,
  type NullIn,
} from './core.js'
import {
  anyFold,
  countDistinctFold,
  countFold,
  everyFold,
  findFold,
  keepFold,
  maxFold,
  minFold,
  reduceFold,
  sumFold,
  theFold,
} from './folds.js'
import { refuseElement, refuseRowsApart } from './partRead.js'

export { appendOp, countOp, excludeOp, hasOp, includeOp, isEmptyOp, moveOp }
export { make, type ItemsFor } from './arrMake.js'
export { atOp } from './arrAt.js'
export {
  at,
  withAt as with,
  withOp,
  type IndexFor,
  type ItemAt,
  type PositionFor,
  type ValueAt,
} from './arrIndex.js'
export {
  byKey,
  declaredKeyOf,
  declaredKeyOfAst,
  declaredKeyOfNode,
  keyDeclarationOfAst,
  keyDeclarationOfNode,
  KEYED_ANNOTATION_KEY,
  keyed,
  type KeyedArray,
  type KeyedBy,
  type KeyedSchema,
  type KeyNameOf,
  type ScalarKeyOf,
} from './arrKeyed.js'

/** An array operand; where it may be null, so may the result. */
export type NullableItems = ExprInput<never, ReadonlyArray<unknown> | null>

/** The element type of a list expression. */
export type ElementOf<L> =
  L extends Expr<never, infer A>
    ? NonNullable<A> extends ReadonlyArray<infer E>
      ? E
      : never
    : L extends ReadonlyArray<infer E>
      ? E
      : never

/** What a body's arrow is given: a path for the element, typed by the list's element. */
export type Each<E> = Path.Accessor<unknown, Path.Read<E>>

const isListPreservingOp = (id: Node.CoreOpId): boolean =>
  id === 'arr.append' ||
  id === 'arr.move' ||
  id === 'arr.with' ||
  id === 'arr.include' ||
  id === 'arr.exclude' ||
  id === 'set.union' ||
  id === 'set.intersect' ||
  id === 'set.difference'

/** The Schema of a list's elements, where the list's Schema says it (unwrapping Option and list-preserving folds/calls/conditionals). */
export const elementAst = (list: Node.Node): Option.Option<SchemaAST.AST> => {
  if (Node.$is('Rows')(list)) {
    if (
      (list.fold.id === 'keep' || list.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(list.over)
    ) {
      return elementAst(list.over.list)
    }
    return Option.none()
  }
  if (Node.$is('Call')(list) && !Node.isForeign(list.op) && isListPreservingOp(list.op.id)) {
    return list.args.length > 0 ? elementAst(list.args[0]!) : Option.none()
  }
  if (Node.$is('If')(list)) return joinBranches(elementAst, list.then, list.otherwise)
  if (!Node.$is('Path')(list) || Option.isNone(list.ast)) return Option.none()
  const found = membersDroppingChecks(list.ast.value).map(Path.readerAst).filter(SchemaAST.isArrays)
  return found.length === 1 && found[0]!.elements.length === 0 && found[0]!.rest.length === 1
    ? Option.some(found[0]!.rest[0]!)
    : Option.none()
}

/**
 * A body built from `build`, called once with a path for an element whose
 * Schema is `element`, bound to `binder`. The path refuses to be used once
 * `build` has returned, so no read of the element escapes its body. A body
 * holds no opaque term, so every reader sees all it asks.
 */
export const bodyOf = <E = unknown>(
  element: Option.Option<SchemaAST.AST>,
  build: (each: Each<E>) => unknown,
  name: string,
  binder: Node.Binder,
): Node.Node =>
  checkBody(
    within<Node.Node, E>(binder, element, name, each => toNode(build(each))),
    name,
  )

/**
 * What `run` gives, handed the accessor of `binder`'s element, typed by
 * `element`, which refuses to be used once `run` has returned.
 */
export const within = <A, E = unknown>(
  binder: Node.Binder,
  element: Option.Option<SchemaAST.AST>,
  name: string,
  run: (each: Each<E>) => A,
): A => {
  let open = true
  try {
    return run(Path.accessor([], element, { binder, open: () => open, name }))
  } finally {
    open = false
  }
}

/** `node`, refused where it holds an opaque term, which no body may. */
export const checkBody = (node: Node.Node, name: string): Node.Node => {
  const refuse = (current: Node.Node): void =>
    Node.$match(current, {
      Lit: () => {},
      Path: () => {},
      Call: ({ args }) => args.forEach(refuse),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(refuse),
      Match: ({ on, cases, otherwise }) =>
        [on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].forEach(refuse),
      Opaque: ({ name: opaque }) => {
        throw new Error(
          `[metakit] ${name}: a body holds no opaque term ("${opaque}"), which no reader could see`,
        )
      },
      Rows: rows => {
        refuse(Node.rowsSource(rows.over))
        for (const part of Node.rowsBody(rows)) refuse(part)
      },
    })
  refuse(node)
  return node
}

/** A `Rows` node over `list`. */
export const rowsOver = (
  fold: Node.Fold,
  list: Node.Node,
  body: {
    readonly where?: Node.Node
    readonly value?: Node.Node
    readonly set?: ReadonlyArray<readonly [string, Node.Node]>
    readonly op?: Node.ForeignOp
    readonly binder: Node.Binder
  },
): Node.Node =>
  Node.Rows({
    fold,
    over: Node.RowsOver.List({ list }),
    where: Option.fromUndefinedOr(body.where),
    value: Option.fromUndefinedOr(body.value),
    set: body.set ?? [],
    ...(body.op === undefined ? {} : { op: body.op }),
    binder: body.binder,
  })

const fold =
  (kind: Node.Fold) =>
  <Env, A>(
    list: NullableItems,
    parts: {
      readonly test?: ((each: Each<unknown>) => unknown) | undefined
      readonly value?: ((each: Each<unknown>) => unknown) | undefined
    },
  ): Expr<Env, A> => {
    const source = toNode(list)
    const element = elementAst(source)
    const name = `Arr.${kind.id}`
    const binder = Node.binder()
    // The body's expression is read while its element is open, carriers included.
    const built = (part: ((each: Each<unknown>) => unknown) | undefined) =>
      Option.map(Option.fromUndefinedOr(part), run =>
        within(binder, element, name, each => {
          const body = run(each)
          return wrapOver(checkBody(toNode(body), name), [body])
        }),
      )
    const test = built(parts.test)
    const value = built(parts.value)
    return wrapOver(
      rowsOver(kind, source, {
        binder,
        ...Option.match(test, { onNone: () => ({}), onSome: body => ({ where: body.node }) }),
        ...Option.match(value, { onNone: () => ({}), onSome: body => ({ value: body.node }) }),
      }),
      [list, ...Option.toArray(test), ...Option.toArray(value)],
    )
  }

const isDataFirst = (args: IArguments): boolean =>
  isExpr(args[0]) || claimsTerm(args[0]) || Array.isArray(args[0]) || args[0] === null

/**
 * Extract `null` when a data-last list expression is nullable, and `never` when
 * it is not. An uninferred `N extends null | undefined` falls back to its
 * constraint (`null | undefined`), whereas a nullable list infers `N = null`.
 */
type InferredNull<N> = undefined extends N ? never : N

/** A list's value: the list, or null. */
type Items = (ReadonlyArray<unknown> & OfNoPath) | null

/** The element of a list's value `L`. */
type ElementIn<L extends Items> = NonNullable<L>[number]

/** A body's test: an expression or literal that is true, false or null. */
type Test<E, ER> = (each: Each<E>) => ExprInput<ER, boolean | null>

/** Whether some element passes `test`: false over none. */
export const any: {
  <E, ER, Env, N extends null | undefined = never>(
    test: Test<E, ER>,
  ): (list: Expr<Env, ReadonlyArray<E> | N>) => Expr<Env & ER, boolean | InferredNull<N>>
  <EL, L extends Items, ER>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
  ): Expr<EL & ER, boolean | NullIn<L>>
} = /* @__PURE__ */ Function.dual(
  2,
  <EL, L extends Items, ER>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
  ): Expr<EL & ER, boolean | NullIn<L>> => fold(anyFold)(list, { test: test as Body }),
)

/** Whether every element passes `test`: true over none. */
export const every: {
  <E, ER, Env, N extends null | undefined = never>(
    test: Test<E, ER>,
  ): (list: Expr<Env, ReadonlyArray<E> | N>) => Expr<Env & ER, boolean | InferredNull<N>>
  <EL, L extends Items, ER>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
  ): Expr<EL & ER, boolean | NullIn<L>>
} = /* @__PURE__ */ Function.dual(
  2,
  <EL, L extends Items, ER>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
  ): Expr<EL & ER, boolean | NullIn<L>> => fold(everyFold)(list, { test: test as Body }),
)

/** The number of elements (always `>= 0`), or, with `test`, of the elements that pass it. */
export const count: {
  (): <EL, L extends Items>(items: ExprInput<EL, L>) => Expr<EL, number | NullIn<L>>
  <E, ER, Env, N extends null | undefined = never>(
    test: Test<E, ER>,
  ): (list: Expr<Env, ReadonlyArray<E> | N>) => Expr<Env & ER, number | InferredNull<N>>
  <EL, L extends Items>(items: ExprInput<EL, L>): Expr<EL, number | NullIn<L>>
  <EL, L extends Items, ER>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
  ): Expr<EL & ER, number | NullIn<L>>
} = /* @__PURE__ */ Function.dual(
  isDataFirst,
  (list: NullableItems, test?: (each: Each<unknown>) => unknown): Expr<unknown, unknown> =>
    test === undefined ? call(countOp, [list]) : fold(countFold)(list, { test }),
)

type Body = (each: Each<unknown>) => unknown

/** A numeric fold over `list`: `value` of each element that passes `test`. */
type NumericFold<Result> = {
  <E, EV, Env, ER = unknown, N extends null | undefined = never>(
    value: (each: Each<E>) => ExprInput<EV, number | null>,
    test?: Test<E, ER>,
  ): (
    list: Expr<Env, ReadonlyArray<E> | N>,
  ) => Expr<Env & EV & ER, Result | (Result extends null ? never : InferredNull<N>)>
  <EL, L extends Items, EV, ER = unknown>(
    list: ExprInput<EL, L>,
    value: (each: Each<ElementIn<L>>) => ExprInput<EV, number | null>,
    test?: Test<ElementIn<L>, ER>,
  ): Expr<EL & EV & ER, Result | (Result extends null ? never : NullIn<L>)>
}

const numeric = (kind: Node.Fold) =>
  Function.dual(
    isDataFirst,
    (list: NullableItems, value: Body, test?: Body): Expr<unknown, unknown> =>
      fold(kind)(list, { value, test }),
  )

/**
 * The total of `value` over the elements that pass `test` (every one
 * without it): 0 over none; a null value adds nothing; an integer total
 * past ±(2^53−1) is refused.
 */
export const sum: NumericFold<number> = /* @__PURE__ */ numeric(sumFold) as NumericFold<number>

/** The least `value` of the elements that pass `test`: null over none, skipping a null value. */
export const min: NumericFold<number | null> = /* @__PURE__ */ numeric(minFold) as NumericFold<
  number | null
>

/** An operation claiming commutativity, associativity, and a two-sided identity. */
export interface CommutativeMonoid {
  readonly descriptor: Node.ForeignOp & {
    readonly args: readonly [Schema.Top, Schema.Top]
    readonly result: Schema.Top
    readonly claims: {
      readonly commutative: true
      readonly associative: true
      readonly identity: { readonly value: unknown; readonly side: 'both' }
    }
  }
}

/** What a term reads of the value a commutative monoid gives. */
type ResultOf<O extends CommutativeMonoid> = Path.Read<
  Schema.Schema.Type<O['descriptor']['result']>
>

/** Verify at runtime that `op` carries the commutative-monoid claims `reduce` requires. */
export const assertCommutativeMonoid = (op: Node.ForeignOp, caller: string): void => {
  const claims = op.claims
  if (
    claims?.commutative !== true ||
    claims?.associative !== true ||
    claims?.identity === undefined ||
    claims.identity.side !== 'both'
  ) {
    throw new Error(
      `[metakit] ${caller}: "${Node.foreignName(op)}" does not claim commutative and associative with an identity, so its answer over rows would depend on their order.`,
    )
  }
}

/**
 * Fold `value` over the elements of `list` that pass `test` using a declared
 * commutative-monoid operation `op`: returns `op`'s identity over no elements
 * and skips null contributions.
 */
export const reduce: {
  <E, O extends CommutativeMonoid, Env, EV, ET = unknown, N extends null | undefined = never>(
    op: O,
    value: (each: Each<E>) => ExprInput<EV, ResultOf<O> | null>,
    test?: Test<E, ET>,
  ): (list: Expr<Env, ReadonlyArray<E> | N>) => Expr<Env & EV & ET, ResultOf<O> | InferredNull<N>>
  <EL, L extends Items, O extends CommutativeMonoid, EV, ET = unknown>(
    list: ExprInput<EL, L>,
    op: O,
    value: (each: Each<ElementIn<L>>) => ExprInput<EV, ResultOf<O> | null>,
    test?: Test<ElementIn<L>, ET>,
  ): Expr<EL & EV & ET, ResultOf<O> | NullIn<L>>
} = /* @__PURE__ */ Function.dual(
  isDataFirst,
  <EL, L extends Items, O extends CommutativeMonoid, EV, ET = unknown>(
    list: ExprInput<EL, L>,
    op: O,
    value: (each: Each<ElementIn<L>>) => ExprInput<EV, ResultOf<O> | null>,
    test?: Test<ElementIn<L>, ET>,
  ): Expr<EL & EV & ET, ResultOf<O> | NullIn<L>> => {
    assertCommutativeMonoid(op.descriptor, 'Arr.reduce')
    const source = toNode(list)
    const element = elementAst(source)
    const binder = Node.binder()
    return wrap(
      rowsOver(reduceFold, source, {
        op: op.descriptor,
        binder,
        value: bodyOf(element, value as Body, 'Arr.reduce', binder),
        ...(test === undefined
          ? {}
          : { where: bodyOf(element, test as Body, 'Arr.reduce', binder) }),
      }),
    )
  },
)

/** The greatest `value` of the elements that pass `test`: null over none, skipping a null value. */
export const max: NumericFold<number | null> = /* @__PURE__ */ numeric(maxFold) as NumericFold<
  number | null
>

/** Read `value` at the unique element passing `test`: null on 0 matches, refuses `'ambiguous'` on >1. */
export const the: {
  <E, EV, V, ER = unknown, Env = unknown>(
    value: (each: Each<E>) => ExprInput<EV, V>,
    test?: Test<E, ER>,
  ): (list: Expr<Env, ReadonlyArray<E> | null>) => Expr<Env & EV & ER, V | null>
  <EL, L extends Items, EV, V, ER = unknown>(
    list: ExprInput<EL, L>,
    value: (each: Each<ElementIn<L>>) => ExprInput<EV, V>,
    test?: Test<ElementIn<L>, ER>,
  ): Expr<EL & EV & ER, V | null>
} = /* @__PURE__ */ Function.dual(
  isDataFirst,
  (
    list: NullableItems,
    value: (each: Each<unknown>) => unknown,
    test?: (each: Each<unknown>) => unknown,
  ): Expr<unknown, unknown> => fold(theFold)(list, { value, test }),
)

/** Count distinct non-null scalar values over elements passing `test`: 0 over none. */
export const countDistinct: {
  <
    E,
    EV,
    V extends string | number | boolean | null,
    ER = unknown,
    Env = unknown,
    N extends null | undefined = never,
  >(
    value: (each: Each<E>) => ExprInput<EV, V>,
    test?: Test<E, ER>,
  ): (list: Expr<Env, ReadonlyArray<E> | N>) => Expr<Env & EV & ER, number | InferredNull<N>>
  <EL, L extends Items, EV, V extends string | number | boolean | null, ER = unknown>(
    list: ExprInput<EL, L>,
    value: (each: Each<ElementIn<L>>) => ExprInput<EV, V>,
    test?: Test<ElementIn<L>, ER>,
  ): Expr<EL & EV & ER, number | NullIn<L>>
} = /* @__PURE__ */ Function.dual(
  isDataFirst,
  (
    list: NullableItems,
    value: (each: Each<unknown>) => unknown,
    test?: (each: Each<unknown>) => unknown,
  ): Expr<unknown, unknown> => fold(countDistinctFold)(list, { value, test }),
)

/** Read the first element that passes `test`, or evaluate `value` on it. Returns null where none passes. */
export const find: {
  <E, ER, Env>(
    test: Test<E, ER>,
  ): (list: Expr<Env, ReadonlyArray<E> | null>) => Expr<Env & ER, Path.Read<E> | null>
  <E, ER, EV, V, Env>(
    test: Test<E, ER>,
    value: (each: Each<E>) => ExprInput<EV, V>,
  ): (list: Expr<Env, ReadonlyArray<E> | null>) => Expr<Env & ER & EV, Exclude<V, null> | null>
  <EL, L extends Items, ER>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
  ): Expr<EL & ER, Path.Read<ElementIn<L>> | null>
  <EL, L extends Items, ER, EV, V>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
    value: (each: Each<ElementIn<L>>) => ExprInput<EV, V>,
  ): Expr<EL & ER & EV, Exclude<V, null> | null>
} = /* @__PURE__ */ Function.dual(
  isDataFirst,
  (
    list: NullableItems,
    test: (each: Each<unknown>) => unknown,
    value?: (each: Each<unknown>) => unknown,
  ): Expr<unknown, unknown> => {
    if (value === undefined) refuseRowsApart(termOf(list), 'Arr.find')
    return fold(findFold)(list, { test, value })
  },
)

/** Preserve any `KeyedArray` brand on `L` while keeping `ReadonlyArray<ElementIn<L>>` immediately visible for inference. */
type KeyedBrandOf<L> =
  NonNullable<L> extends { readonly [KeyedBy]?: infer K }
    ? [K] extends [undefined]
      ? unknown
      : { readonly [KeyedBy]?: K }
    : unknown

/** The elements that pass `test`, in order; the list itself where every one does. */
export const keep: {
  <E, ER, Env, N extends null | undefined = never>(
    test: Test<E, ER>,
  ): (list: Expr<Env, ReadonlyArray<E> | N>) => Expr<Env & ER, ReadonlyArray<E> | InferredNull<N>>
  <EL, L extends Items, ER>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
  ): Expr<EL & ER, (ReadonlyArray<ElementIn<L>> & KeyedBrandOf<L>) | NullIn<L>>
} = /* @__PURE__ */ Function.dual(
  2,
  <EL, L extends Items, ER>(
    list: ExprInput<EL, L>,
    test: Test<ElementIn<L>, ER>,
  ): Expr<EL & ER, (ReadonlyArray<ElementIn<L>> & KeyedBrandOf<L>) | NullIn<L>> => {
    refuseRowsApart(termOf(list), 'Arr.keep')
    return fold(keepFold)(list, { test: test as Body })
  },
)

/** True when `items` has zero elements. */
export const isEmpty = <E, L extends Items>(items: ExprInput<E, L>): Expr<E, boolean | NullIn<L>> =>
  call(isEmptyOp, [items])

/** A scalar a list may be asked whether it holds. */
type Scalar = number | string | boolean | null

/** True when `items` (a list of scalars) contains `value`. */
export const has: {
  <EV, V extends Scalar>(
    value: ExprInput<EV, V>,
  ): <EL, L extends Items>(
    items: ExprInput<EL, L>,
  ) => Expr<EL & EV, boolean | NullIn<L> | NullIn<V>>
  <EL, L extends Items, EV, V extends Scalar>(
    items: ExprInput<EL, L>,
    value: ExprInput<EV, V>,
  ): Expr<EL & EV, boolean | NullIn<L> | NullIn<V>>
} = /* @__PURE__ */ Function.dual(
  2,
  <EL, L extends Items, EV, V extends Scalar>(
    items: ExprInput<EL, L>,
    value: ExprInput<EV, V>,
  ): Expr<EL & EV, boolean | NullIn<L> | NullIn<V>> => {
    const list = termOf(items)
    refuseElement(list, 'Arr.has')
    return call(hasOp, [list, value])
  },
)

/** Derived helper: `Bool.not(Arr.isEmpty(items))`. */
export const nonEmpty = <E, L extends Items>(
  items: ExprInput<E, L>,
): Expr<E, boolean | NullIn<L>> => call(Bool.notOp, [isEmpty(items)])
