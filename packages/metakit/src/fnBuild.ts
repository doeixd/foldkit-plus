/**
 * Building a `Fn` for `@doeixd/metakit/fn`: `buildFn` makes the callable and its methods, and
 * `compose`, `partial` and `map` stay beside it because the methods call them and they build a `Fn`.
 */
import { Option, Pipeable, Result, Schema, SchemaAST } from 'effect'
import type * as Expr from './expr.js'
import { conjoin } from './fnGuardPlan.js'
import { buildCall, callPlansOf, deferredInteger, guardedInteger } from './fnGuardedCall.js'
import {
  assertReturnSchemaUnset,
  clauseName,
  ensuresPathsOf,
  paramPathsOf,
  selfReturnObligation,
  argumentNodes,
  substituteEnsuresParams,
  type Argument,
  substituteArgNodes,
  substituteObligation,
} from './fnSubstitute.js'
import type {
  ArgInputs,
  DeferredArgs,
  EnsuresEnv,
  EnsuresPaths,
  Fn,
  FnObligation,
  FnParts,
  GuardedArgInputs,
  MergedArgEnv,
  ParamPaths,
  ParamSchemas,
  ParamValues,
  ReturnCarrier,
  KeepsDeclared,
  ReturnsDeclared,
} from './fnTypes.js'
import { FnTypeId, UnstatedGuard, fnRecord } from './fnTypes.js'
import * as Node from './node.js'
import { nodeOf, toNode, wrap, type ExprInput } from './ops/core.js'
import { refuseCallsApart, refuseMadeApart, refusePassedApart } from './ops/passedOn.js'
import type { Expr as ExprType, SchemaOf } from './path.js'
import { descriptorOf, hasOwn, isPlainObject, ownKeys, put } from './platform.js'
import { aliases, copying, isStop } from './stateCopy.js'
import { copyUnder } from './stateCopyForms.js'

export const buildFn = <P extends ParamSchemas, R>(parts: FnParts<P, R>): Fn<P, R> => {
  const nodes = [parts.body, ...parts.whereClauses, ...parts.ensuresClauses].map(part =>
    nodeOf(part),
  )
  for (const node of nodes) {
    if (Option.isSome(Node.unbound(node))) {
      throw new Error(
        '[metakit/fn] a function reads the element of a fold body it is not inside; build what reads the element inside that body',
      )
    }
  }
  for (const node of nodes) refuseCallsApart(node)
  // A result is given to the Schema that declares it as a write gives a place a value.
  for (const { label, expr, schema } of [
    { label: 'Fn.returns', expr: parts.body, schema: parts.returnSchema },
    ...parts.obligations.map(ob => ({ ...ob, label: `Fn ${ob.label}` })),
  ])
    if (Option.isSome(schema)) refusePassedApart(schema.value.ast, nodeOf(expr), expr, label)
  // What one function gives another is only checked; the result alone is stored by its Schema.
  Option.map(parts.returnSchema, ({ ast }) =>
    refuseMadeApart(ast, nodeOf(parts.body), parts.body, 'Fn.returns'),
  )
  const paramNames = Object.keys(parts.params)
  const optionalNames = new Set(
    Object.entries(parts.params)
      .filter(([, schema]) => SchemaAST.isOptional(schema.ast))
      .map(([name]) => name),
  )
  const plans = callPlansOf(parts)

  const bare = <Args extends ArgInputs<P>>(
    args: Args,
  ): ExprType<MergedArgEnv<Args>, ReturnCarrier<R>> =>
    wrap(substituteArgNodes(nodeOf(parts.body), argumentNodes(paramNames, args, optionalNames)))

  const callSymbolic = <Args extends GuardedArgInputs<P>>(
    args: Args,
  ): ExprType<MergedArgEnv<Args>, R> =>
    wrap(
      buildCall(
        parts,
        plans,
        args,
        (node, { decode }) =>
          Option.some(
            Node.$is('Lit')(node)
              ? { node: Node.Lit({ value: decode(node.value) }), needsGuard: false }
              : { node, needsGuard: true },
          ),
        guardedInteger,
      ),
    )

  const deferred = <Args extends DeferredArgs<P>>(
    args: Args,
  ): Result.Result<ExprType<MergedArgEnv<Args>, R>, UnstatedGuard> => {
    try {
      return Result.succeed(
        wrap(
          buildCall(
            parts,
            plans,
            args,
            (node, { optional }) =>
              optional && Node.$is('Lit')(node) && node.value === null
                ? Option.none()
                : Option.some({ node, needsGuard: true }),
            deferredInteger,
          ),
        ),
      )
    } catch (error) {
      if (error instanceof UnstatedGuard) return Result.fail(error)
      throw error
    }
  }

  const precondition = <Args extends ArgInputs<P>>(
    args: Args,
  ): ExprType<MergedArgEnv<Args>, boolean | null> => {
    if (parts.whereClauses.length === 0) return wrap(conjoin([]))
    const nodes = argumentNodes(paramNames, args, optionalNames)
    return wrap(conjoin(parts.whereClauses.map(w => substituteArgNodes(nodeOf(w), nodes))))
  }

  const self: Fn<P, R> = Object.assign(callSymbolic, {
    [FnTypeId]: fnRecord,
    _tag: 'Fn' as const,
    params: parts.params,
    paramsSchema: parts.paramsSchema,
    body: parts.body,
    whereClauses: parts.whereClauses,
    returnSchema: parts.returnSchema,
    ensuresClauses: parts.ensuresClauses,
    obligations: parts.obligations,
    where: (buildWhere: (args: ParamPaths<P>) => ExprInput<ParamValues<P>, boolean | null>) =>
      buildFn({
        ...parts,
        whereClauses: [
          ...parts.whereClauses,
          wrap<ParamValues<P>, boolean | null>(toNode(buildWhere(paramPathsOf(parts.params)))),
        ],
      }),
    returns: <S extends SchemaOf>(schema: [R] extends [ReturnCarrier<S['Type']>] ? S : never) => {
      assertReturnSchemaUnset(parts.returnSchema)
      // cast: `ReturnsDeclared` closes `returns` in the type; the function's `returns` throws from here on (`assertReturnSchemaUnset`)
      return buildFn<P, S['Type']>({
        params: parts.params,
        paramsSchema: parts.paramsSchema,
        body: parts.body as ExprType<ParamValues<P>, S['Type']>,
        whereClauses: parts.whereClauses,
        returnSchema: Option.some(schema),
        ensuresClauses: parts.ensuresClauses as ReadonlyArray<
          ExprType<EnsuresEnv<P, S['Type']>, boolean | null>
        >,
        obligations: parts.obligations,
      }) as Fn<P, S['Type']> & ReturnsDeclared
    },
    ensures: (
      buildEnsures: (env: EnsuresPaths<P, R>) => ExprInput<EnsuresEnv<P, R>, boolean | null>,
    ) =>
      buildFn({
        ...parts,
        ensuresClauses: [
          ...parts.ensuresClauses,
          wrap<EnsuresEnv<P, R>, boolean | null>(
            toNode(buildEnsures(ensuresPathsOf(parts.paramsSchema, parts.returnSchema))),
          ),
        ],
      }),
    bare,
    deferred,
    precondition,
    andThen: <K extends string, S extends SchemaOf, R2, Next = unknown>(
      next: Next &
        Fn<Readonly<Record<K, S>>, R2> &
        ([R] extends [ReturnCarrier<S['Type']>] ? unknown : never),
    ): KeepsDeclared<Next, Fn<P, R2>> => compose(self, next),
    partial: <const Fixed extends Partial<ParamValues<P>>>(
      fixed: Fixed,
    ): Fn<Omit<P, keyof Fixed & keyof P>, R> => partial(self, fixed),
    map: <R2>(
      transform: (
        result: ExprType<ParamValues<P>, R>,
        params: ParamPaths<P>,
      ) => ExprInput<ParamValues<P>, R2>,
    ): Fn<P, R2> => map(self, transform),
    pipe() {
      // eslint-disable-next-line prefer-rest-params
      return Pipeable.pipeArguments(this, arguments)
    },
  })
  return self
}

/**
 * Sequential composition (`g ∘ f`).
 *
 * - Unary `g` (`compose(f, g)`): feeds `f`'s output into `g`'s sole parameter.
 * - Multi-param `g` (`compose(f, g, (out, params) => ({ ... }))`): maps `f`'s
 *   output and original parameters into `g`'s parameter record.
 *
 * Preserves `f`'s `where` clauses, records `f`'s return/ensures and `g`'s
 * parameter Schema checks as scoped intermediate `obligations`, substitutes
 * `g`'s `where`, `obligations`, and `ensures` over `f`'s parameters, and keeps
 * `g`'s `returnSchema`.
 *
 * Strict, as a call is: a call of the composed function has the outcome of
 * `g` called with `f`'s result, so it refuses where `f` does even when `g`'s
 * body does not read its parameter.
 */
export function compose<
  P extends ParamSchemas,
  R,
  K extends string,
  S extends SchemaOf,
  R2,
  G = unknown,
>(
  f: Fn<P, R>,
  g: G &
    Fn<Readonly<Record<K, S>>, R2> &
    ([R] extends [ReturnCarrier<S['Type']>] ? unknown : never),
): KeepsDeclared<G, Fn<P, R2>>
export function compose<P extends ParamSchemas, R, P2 extends ParamSchemas, R2, G = unknown>(
  f: Fn<P, R>,
  g: G & Fn<P2, R2>,
  mapArgs: (
    out: ExprType<ParamValues<P>, R>,
    params: ParamPaths<P>,
  ) => { readonly [K in keyof P2]: ExprInput<ParamValues<P>, ReturnCarrier<P2[K]['Type']>> },
): KeepsDeclared<G, Fn<P, R2>>
export function compose<P extends ParamSchemas, R, P2 extends ParamSchemas, R2>(
  f: Fn<P, R>,
  g: Fn<P2, R2>,
  mapArgs?: (
    out: ExprType<ParamValues<P>, R>,
    params: ParamPaths<P>,
  ) => Readonly<Record<string, unknown>>,
): Fn<P, R2> {
  const gParamKeys = Object.keys(g.params)
  let gArgs: Readonly<Record<string, unknown>>
  if (mapArgs !== undefined) {
    gArgs = mapArgs(f.body, paramPathsOf(f.params))
  } else {
    if (gParamKeys.length !== 1) {
      throw new Error(
        `[metakit/fn] Fn.compose(f, g) without a mapper requires g to have exactly 1 parameter, got ${gParamKeys.length} (${gParamKeys.join(', ')})`,
      )
    }
    gArgs = { [gParamKeys[0]!]: f.body }
  }

  const gArgNodes = argumentNodes(gParamKeys, gArgs)
  const body = wrap<ParamValues<P>, R2>(substituteArgNodes(nodeOf(g.body), gArgNodes))
  const gWheres = g.whereClauses.map(w =>
    wrap<ParamValues<P>, boolean | null>(substituteArgNodes(nodeOf(w), gArgNodes)),
  )
  const gEnsures = g.ensuresClauses.map((e, index) =>
    wrap<EnsuresEnv<P, R2>, boolean | null>(
      substituteEnsuresParams(nodeOf(e), gArgNodes, clauseName(index)),
    ),
  )
  const gParamObligations: Array<FnObligation<ParamValues<P>>> = gParamKeys.map(key => ({
    kind: 'param',
    label: `compose.param:${key}`,
    when: Option.none(),
    expr: wrap<ParamValues<P>, unknown>(gArgNodes.get(key)!),
    schema: Option.some(g.params[key]!),
    ensures: [],
  }))
  const gObligations = g.obligations.map(ob =>
    substituteObligation<ParamValues<P2>, ParamValues<P>>(
      ob,
      n => substituteArgNodes(n, gArgNodes),
      (n, clause) => substituteEnsuresParams(n, gArgNodes, clause),
    ),
  )

  return buildFn({
    params: f.params,
    paramsSchema: f.paramsSchema,
    body,
    whereClauses: [...f.whereClauses, ...gWheres],
    returnSchema: g.returnSchema,
    ensuresClauses: gEnsures,
    obligations: [
      ...f.obligations,
      ...selfReturnObligation(f, 'compose.first'),
      ...gParamObligations,
      ...gObligations,
    ],
  })
}

/**
 * Partial application: fix a subset of `f`'s parameters to concrete literals,
 * returning a specialized `Fn` over the remaining parameters with `body`,
 * `whereClauses`, `obligations`, and `ensuresClauses` substituted.
 */
export const partial = <P extends ParamSchemas, R, const Fixed extends Partial<ParamValues<P>>>(
  f: Fn<P, R>,
  fixed: Fixed,
): Fn<Omit<P, keyof Fixed & keyof P>, R> => {
  type Remaining = Omit<P, keyof Fixed & keyof P>
  if (!isPlainObject(fixed)) throw new Error('[metakit/fn] Fn.partial requires a parameter record')
  const fixedArgs = new Map<string, Argument>()
  const state = copying()
  const memo = aliases(state)
  for (const key of ownKeys(fixed)) {
    if (typeof key !== 'string' || !hasOwn(f.params, key)) {
      throw new Error(`[metakit/fn] Fn.partial received unknown parameter "${String(key)}"`)
    }
    const field = descriptorOf(fixed, key)
    if (!field?.enumerable || !hasOwn(field, 'value'))
      throw new Error(`[metakit/fn] Fn.partial requires a data property for "${key}"`)
    const schema = f.params[key]!
    const copy = copyUnder(SchemaAST.toType(schema.ast), field.value, undefined, state, memo)
    if (isStop(copy) || !Schema.is(schema)(copy)) {
      throw new Error(
        `[metakit/fn] Fn.partial value for "${key}" does not satisfy its parameter Schema`,
      )
    }
    fixedArgs.set(key, { known: copy })
  }
  const remainingParams: Record<string, SchemaOf> = {}
  for (const [key, schema] of Object.entries(f.params)) {
    if (!fixedArgs.has(key)) put(remainingParams, key, schema)
  }
  const sub = (node: Node.Node): Node.Node =>
    fixedArgs.size === 0 ? node : substituteArgNodes(node, fixedArgs)

  const rem = remainingParams as Remaining
  return buildFn<Remaining, R>({
    params: rem,
    paramsSchema: Schema.Struct(rem),
    body: wrap<ParamValues<Remaining>, R>(sub(nodeOf(f.body))),
    whereClauses: f.whereClauses.map(w =>
      wrap<ParamValues<Remaining>, boolean | null>(sub(nodeOf(w))),
    ),
    returnSchema: f.returnSchema,
    ensuresClauses: f.ensuresClauses.map((e, index) =>
      wrap<EnsuresEnv<Remaining, R>, boolean | null>(
        substituteEnsuresParams(nodeOf(e), fixedArgs, clauseName(index)),
      ),
    ),
    obligations: f.obligations.map(ob =>
      substituteObligation<ParamValues<P>, ParamValues<Remaining>>(ob, sub, (n, clause) =>
        substituteEnsuresParams(n, fixedArgs, clause),
      ),
    ),
  })
}

/** Transform `f`'s output expression while preserving `params`, `whereClauses`, and intermediate `obligations`. */
export const map = <P extends ParamSchemas, R, R2>(
  f: Fn<P, R>,
  transform: (
    result: ExprType<ParamValues<P>, R>,
    params: ParamPaths<P>,
  ) => ExprInput<ParamValues<P>, R2>,
): Fn<P, R2> =>
  buildFn({
    params: f.params,
    paramsSchema: f.paramsSchema,
    body: wrap<ParamValues<P>, R2>(toNode(transform(f.body, paramPathsOf(f.params)))),
    whereClauses: f.whereClauses,
    returnSchema: Option.none(),
    ensuresClauses: [],
    obligations: [...f.obligations, ...selfReturnObligation(f, 'map.input')],
  })
