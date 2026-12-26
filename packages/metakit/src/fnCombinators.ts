/**
 * Combinators of `@doeixd/metakit/fn`: `contramap`, the boolean ones (`not`, `and`, `or`,
 * `implies`, `ifElse`) and the small builders (`identity`, `constant`, `iterate`). Each keeps the
 * scoped obligations of the functions it combines.
 */
import { Option, Schema } from 'effect'
import { givenBound } from './givenBound.js'
import { buildFn, compose } from './fnBuild.js'
import { make } from './fnSpec.js'
import {
  countNodesCapped,
  DEFAULT_MAX_EXPANSION_NODES,
  paramPathsOf,
  selfReturnObligation,
  clauseName,
  substituteArgs,
  substituteEnsuresParams,
  substituteObligation,
} from './fnSubstitute.js'
import type {
  EnsuresEnv,
  Fn,
  FnObligation,
  ParamPaths,
  ParamSchemas,
  ParamValues,
  ReturnCarrier,
} from './fnTypes.js'
import * as Node from './node.js'
import * as Bool from './ops/bool.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import { coalesceOp } from './ops/optOps.js'
import { readForms } from './pathSchema.js'
import type { Expr as ExprType, SchemaOf } from './path.js'

const mergeParamSchemas = (list: ReadonlyArray<ParamSchemas>): Record<string, SchemaOf> => {
  const merged: Record<string, SchemaOf> = {}
  for (const paramsObj of list) {
    for (const [k, schema] of Object.entries(paramsObj)) {
      const existing = Object.hasOwn(merged, k) ? merged[k] : undefined
      if (existing === undefined) {
        merged[k] = schema
      } else if (existing !== schema && existing.ast !== schema.ast) {
        throw new Error(
          `[metakit/fn] conflicting parameter Schemas for shared parameter "${k}" when combining functions`,
        )
      }
    }
  }
  return merged
}

const guardObligation = <Env>(ob: FnObligation<Env>, guardNode: Node.Node): FnObligation<Env> => ({
  ...ob,
  when: Option.some(
    wrap<Env, boolean | null>(
      Option.isNone(ob.when)
        ? guardNode
        : Node.Call({ op: Bool.andOp, args: [guardNode, ob.when.value.node] }),
    ),
  ),
})

const isTrueGuard = (condNode: Node.Node): Node.Node =>
  Node.Call({ op: coalesceOp, args: [condNode, Node.Lit({ value: false })] })

const isFalseGuard = (condNode: Node.Node): Node.Node =>
  Node.Call({
    op: Bool.notOp,
    args: [Node.Call({ op: coalesceOp, args: [condNode, Node.Lit({ value: true })] })],
  })

/**
 * Adapt `f` to a new parameter schema `newParams` by mapping inputs through `mapArgs`.
 * Strict, as a call is: a mapped argument that refuses makes the call refuse even
 * where `f`'s body does not read that parameter.
 */
export const contramap = <P extends ParamSchemas, R, P2 extends ParamSchemas>(
  f: Fn<P, R>,
  newParams: P2,
  mapArgs: (args: ParamPaths<P2>) => {
    readonly [K in keyof P]: ExprInput<ParamValues<P2>, ReturnCarrier<P[K]['Type']>>
  },
): Fn<P2, R> => {
  const mapped = mapArgs(paramPathsOf(newParams))
  const fKeys = Object.keys(f.params)
  const fKeySet = new Set(fKeys)
  const argNodes = new Map<string, Node.Node>()
  for (const key of fKeys) {
    argNodes.set(key, toNode((mapped as Readonly<Record<string, unknown>>)[key]))
  }
  const paramObligations: Array<FnObligation<ParamValues<P2>>> = fKeys.map(key => ({
    kind: 'param',
    label: `contramap.param:${key}`,
    when: Option.none(),
    expr: wrap<ParamValues<P2>, unknown>(argNodes.get(key)!),
    schema: Option.some(f.params[key]!),
    ensures: [],
  }))
  return buildFn({
    params: newParams,
    paramsSchema: Schema.Struct(newParams),
    body: wrap<ParamValues<P2>, R>(substituteArgs(f.body.node, fKeySet, mapped)),
    whereClauses: f.whereClauses.map(w =>
      wrap<ParamValues<P2>, boolean | null>(substituteArgs(w.node, fKeySet, mapped)),
    ),
    returnSchema: f.returnSchema,
    ensuresClauses: f.ensuresClauses.map((e, index) =>
      wrap<EnsuresEnv<P2, R>, boolean | null>(
        substituteEnsuresParams(e.node, argNodes, clauseName(index)),
      ),
    ),
    obligations: [
      ...paramObligations,
      ...f.obligations.map(ob =>
        substituteObligation<ParamValues<P>, ParamValues<P2>>(
          ob,
          n => substituteArgs(n, fKeySet, mapped),
          (n, clause) => substituteEnsuresParams(n, argNodes, clause),
        ),
      ),
    ],
  })
}

/** Negate a boolean predicate `Fn`. */
export const not = <P extends ParamSchemas, R extends boolean | null>(
  f: Fn<P, R>,
): Fn<P, boolean | (null extends R ? null : never)> =>
  buildFn({
    params: f.params,
    paramsSchema: f.paramsSchema,
    body: wrap<ParamValues<P>, boolean | (null extends R ? null : never)>(
      Node.Call({ op: Bool.notOp, args: [f.body.node] }),
    ),
    whereClauses: f.whereClauses,
    returnSchema: Option.none(),
    ensuresClauses: [],
    obligations: [...f.obligations, ...selfReturnObligation(f, 'not.input')],
  })

/** Conjunction (`f && g`) of two boolean predicate `Fn`s, merging their parameters, preconditions, and obligations. */
export const and = <
  P1 extends ParamSchemas,
  P2 extends ParamSchemas,
  R1 extends boolean | null,
  R2 extends boolean | null,
>(
  f: Fn<P1, R1>,
  g: Fn<P2, R2>,
): Fn<P1 & P2, boolean | (null extends R1 | R2 ? null : never)> => {
  const merged = mergeParamSchemas([f.params, g.params]) as P1 & P2
  return buildFn({
    params: merged,
    paramsSchema: Schema.Struct(merged),
    body: wrap<ParamValues<P1 & P2>, boolean | (null extends R1 | R2 ? null : never)>(
      Node.Call({ op: Bool.andOp, args: [f.body.node, g.body.node] }),
    ),
    whereClauses: [
      ...(f.whereClauses as ReadonlyArray<ExprType<ParamValues<P1 & P2>, boolean | null>>),
      ...(g.whereClauses as ReadonlyArray<ExprType<ParamValues<P1 & P2>, boolean | null>>),
    ],
    returnSchema: Option.none(),
    ensuresClauses: [],
    obligations: [
      ...(f.obligations as ReadonlyArray<FnObligation<ParamValues<P1 & P2>>>),
      ...(selfReturnObligation(f, 'and.left') as ReadonlyArray<FnObligation<ParamValues<P1 & P2>>>),
      ...(g.obligations as ReadonlyArray<FnObligation<ParamValues<P1 & P2>>>),
      ...(selfReturnObligation(g, 'and.right') as ReadonlyArray<
        FnObligation<ParamValues<P1 & P2>>
      >),
    ],
  })
}

/** Disjunction (`f || g`) of two boolean predicate `Fn`s, merging their parameters, preconditions, and obligations. */
export const or = <
  P1 extends ParamSchemas,
  P2 extends ParamSchemas,
  R1 extends boolean | null,
  R2 extends boolean | null,
>(
  f: Fn<P1, R1>,
  g: Fn<P2, R2>,
): Fn<P1 & P2, boolean | (null extends R1 | R2 ? null : never)> => {
  const merged = mergeParamSchemas([f.params, g.params]) as P1 & P2
  return buildFn({
    params: merged,
    paramsSchema: Schema.Struct(merged),
    body: wrap<ParamValues<P1 & P2>, boolean | (null extends R1 | R2 ? null : never)>(
      Node.Call({ op: Bool.orOp, args: [f.body.node, g.body.node] }),
    ),
    whereClauses: [
      ...(f.whereClauses as ReadonlyArray<ExprType<ParamValues<P1 & P2>, boolean | null>>),
      ...(g.whereClauses as ReadonlyArray<ExprType<ParamValues<P1 & P2>, boolean | null>>),
    ],
    returnSchema: Option.none(),
    ensuresClauses: [],
    obligations: [
      ...(f.obligations as ReadonlyArray<FnObligation<ParamValues<P1 & P2>>>),
      ...(selfReturnObligation(f, 'or.left') as ReadonlyArray<FnObligation<ParamValues<P1 & P2>>>),
      ...(g.obligations as ReadonlyArray<FnObligation<ParamValues<P1 & P2>>>),
      ...(selfReturnObligation(g, 'or.right') as ReadonlyArray<FnObligation<ParamValues<P1 & P2>>>),
    ],
  })
}

/** Logical implication (`f => g`, i.e. `!f || g`) of two boolean predicate `Fn`s. */
export const implies = <
  P1 extends ParamSchemas,
  P2 extends ParamSchemas,
  R1 extends boolean | null,
  R2 extends boolean | null,
>(
  f: Fn<P1, R1>,
  g: Fn<P2, R2>,
): Fn<P1 & P2, boolean | (null extends R1 | R2 ? null : never)> =>
  or(not(f), g) as Fn<P1 & P2, boolean | (null extends R1 | R2 ? null : never)>

/**
 * Conditional branching combinator: evaluates `onTrue` when `cond` is `true`,
 * `onFalse` when `cond` is `false`, and `null` when `cond` is `null`.
 * Each branch's preconditions and obligations are guarded by the exact branch
 * path condition (`cond === true` / `cond === false`), so `cond === null`
 * discharges neither branch's contracts.
 */
export const ifElse = <
  PC extends ParamSchemas,
  RC extends boolean | null,
  PT extends ParamSchemas,
  PF extends ParamSchemas,
  RT,
  RF,
>(
  cond: Fn<PC, RC>,
  onTrue: Fn<PT, RT>,
  onFalse: Fn<PF, RF>,
): Fn<PC & PT & PF, RT | RF | (null extends RC ? null : never)> => {
  type Merged = PC & PT & PF
  const merged = mergeParamSchemas([cond.params, onTrue.params, onFalse.params]) as Merged
  const trueGuard = isTrueGuard(cond.body.node)
  const falseGuard = isFalseGuard(cond.body.node)
  const guardedTrue = onTrue.whereClauses.map(w =>
    wrap<ParamValues<Merged>, boolean | null>(
      Node.If({ cond: trueGuard, then: w.node, otherwise: Node.Lit({ value: true }) }),
    ),
  )
  const guardedFalse = onFalse.whereClauses.map(w =>
    wrap<ParamValues<Merged>, boolean | null>(
      Node.If({ cond: falseGuard, then: w.node, otherwise: Node.Lit({ value: true }) }),
    ),
  )
  const trueObligations = [
    ...(onTrue.obligations as ReadonlyArray<FnObligation<ParamValues<Merged>>>),
    ...(selfReturnObligation(onTrue, 'ifElse.then') as ReadonlyArray<
      FnObligation<ParamValues<Merged>>
    >),
  ].map(ob => guardObligation(ob, trueGuard))
  const falseObligations = [
    ...(onFalse.obligations as ReadonlyArray<FnObligation<ParamValues<Merged>>>),
    ...(selfReturnObligation(onFalse, 'ifElse.else') as ReadonlyArray<
      FnObligation<ParamValues<Merged>>
    >),
  ].map(ob => guardObligation(ob, falseGuard))
  return buildFn({
    params: merged,
    paramsSchema: Schema.Struct(merged),
    body: wrap<ParamValues<Merged>, RT | RF | (null extends RC ? null : never)>(
      Node.If({ cond: cond.body.node, then: onTrue.body.node, otherwise: onFalse.body.node }),
    ),
    whereClauses: [
      ...(cond.whereClauses as ReadonlyArray<ExprType<ParamValues<Merged>, boolean | null>>),
      ...guardedTrue,
      ...guardedFalse,
    ],
    returnSchema: Option.none(),
    ensuresClauses: [],
    obligations: [
      ...(cond.obligations as ReadonlyArray<FnObligation<ParamValues<Merged>>>),
      ...(selfReturnObligation(cond, 'ifElse.cond') as ReadonlyArray<
        FnObligation<ParamValues<Merged>>
      >),
      ...trueObligations,
      ...falseObligations,
    ],
  })
}

/** Identity `Fn` for a single parameter `{ value: S }`. */
export const identity = <S extends SchemaOf>(schema: S): Fn<{ readonly value: S }, S['Type']> =>
  make({ value: schema }, ({ value }) => value).returns(
    schema as [S['Type']] extends [ReturnCarrier<S['Type']>] ? S : never,
  )

/** Constant `Fn` ignoring `paramSchemas` and always returning `value`. */
export const constant = <P extends ParamSchemas, const A>(paramSchemas: P, value: A): Fn<P, A> =>
  make(paramSchemas, () => value)

/**
 * Static `n`-fold composition of a single-parameter endomorphism `f`
 * (`f(f(...f(x)))`). Statically unrolled so it remains terminating,
 * SQL-lowerable, and Z3-verifiable.
 */
export const iterate = <K extends string, S extends SchemaOf>(
  f: Fn<Readonly<Record<K, S>>, S['Type']>,
  n: number,
  options?: { readonly maxNodes?: number },
): Fn<Readonly<Record<K, S>>, S['Type']> => {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`[metakit/fn] Fn.iterate requires a non-negative integer count, got ${n}`)
  }
  const maxNodes = givenBound(
    'Fn.iterate maxNodes',
    options?.maxNodes ?? DEFAULT_MAX_EXPANSION_NODES,
  )
  const keys = Object.keys(f.params)
  if (keys.length !== 1) {
    throw new Error(
      `[metakit/fn] Fn.iterate requires a single-parameter function, got ${keys.length} (${keys.join(', ')})`,
    )
  }
  const soleKey = keys[0]! as K
  if (n === 0) {
    return buildFn({
      params: f.params,
      paramsSchema: f.paramsSchema,
      body: wrap<ParamValues<Readonly<Record<K, S>>>, S['Type']>(
        Node.Path({
          segments: [soleKey],
          ast: Option.some(f.params[soleKey].ast),
          ...readForms([soleKey], Option.some(f.params[soleKey].ast)),
        }),
      ),
      whereClauses: [],
      returnSchema: Option.some(f.params[soleKey]),
      ensuresClauses: [],
      obligations: [],
    })
  }
  let acc = f
  for (let i = 1; i < n; i++) {
    acc = compose(
      acc,
      f as Fn<Readonly<Record<K, S>>, S['Type']> &
        ([S['Type']] extends [ReturnCarrier<S['Type']>] ? unknown : never),
    )
    if (countNodesCapped(acc.body.node, maxNodes) > maxNodes) {
      throw new RangeError(
        `[metakit/fn] Fn.iterate expansion exceeded budget of ${maxNodes} nodes at step ${i + 1}`,
      )
    }
  }
  return acc
}
