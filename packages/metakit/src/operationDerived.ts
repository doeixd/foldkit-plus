import { readerOptions } from './optionReads.js'
import { Option, Record, Result, SchemaAST } from 'effect'
import { isEffectOption } from './effectValue.js'
import type { Schema } from 'effect'
import { givenBound } from './givenBound.js'
import type { Fn, ParamSchemas, UnstatedGuard } from './fn.js'
import { runChecked } from './fnRun.js'
import * as Node from './node.js'
import { implementationOf } from './ops/foreignCall.js'
import { orOp } from './ops/bool.js'
import { nodeOf, wrap } from './ops/core.js'
import type { ForeignImplementations } from './ops/eval.js'
import { cannotRefuse } from './ops/kind.js'

import { freeze, isPlainObject } from './platform.js'
import { hasNul } from './portable.js'
import { membersDroppingChecks } from './absenceShape.js'
import { isFiniteNumber, isText } from './schemaAdmits.js'
import { isNullOp } from './ops/optOps.js'
import { readsOfNode } from './ops/reads.js'
import type { Claims } from './operationClaims.js'
import { declare, type NotCore, type Operation } from './operationDefine.js'
import type { Top as OperationTop } from './operationTop.js'
import { bindingOf, differenceFrom, type Implementation } from './operationImplementations.js'
import type { Expr } from './path.js'

// ---------------------------------------------------------------------------
// Derived operations: named Operations backed by a canonical Fn
// ---------------------------------------------------------------------------

/** Positional argument Schema tuple derived from `P` and `Order`. */
export type OrderedParamSchemas<
  P extends ParamSchemas,
  Order extends ReadonlyArray<keyof P & string>,
> = {
  readonly [K in keyof Order]: Order[K] extends keyof P ? P[Order[K]] : never
}

const parameterSchema: unique symbol = Symbol('metakit/operation/parameterSchema')
const positionalOrder: unique symbol = Symbol('metakit/operation/positionalOrder')
const expandDeferred: unique symbol = Symbol('metakit/operation/expandDeferred')

type DeferredExpansion = (args: ReadonlyArray<Node.Node>) => Result.Result<Node.Node, UnstatedGuard>

type ParameterReference<S extends Schema.Top> = { readonly [parameterSchema]: S }
type ParameterReferences<P extends ParamSchemas> = {
  readonly [K in keyof P]: ParameterReference<P[K]>
}
type PositionalReferences<Args extends ReadonlyArray<Schema.Top>> = {
  readonly [K in keyof Args]: ParameterReference<Args[K]>
}

/**
 * A named, versioned `Operation` whose canonical meaning is a `Fn` definition.
 * Preserves operation identity in `Expr` / `Artifact` / `Language`, derives a
 * canonical JS `implementation` automatically, and can be expanded into core
 * primitives via `expandDerived` for SQL, Tier 3, and Z3 readers.
 */
export type DerivedOperation<
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
  P extends ParamSchemas,
  FR,
> = Operation<Id, V, Args, R, N, C> & {
  readonly descriptor: { readonly definition: Node.ForeignDefinition }
  readonly definition: Fn<P, FR>
  readonly [positionalOrder]: ReadonlyArray<string>
  readonly [expandDeferred]: DeferredExpansion
  /** Canonical JS implementation that checks the function's contracts. */
  readonly implementation: Implementation<Operation<Id, V, Args, R, N, C>>
}

/** Any `DerivedOperation`, regardless of its concrete signature. */
export interface AnyDerivedOperation extends OperationTop {
  readonly descriptor: OperationTop['descriptor'] & { readonly definition: Node.ForeignDefinition }
  readonly definition: {
    readonly body: Expr<never, unknown>
  }
  readonly [positionalOrder]: ReadonlyArray<string>
  readonly [expandDeferred]: DeferredExpansion
  readonly implementation: Implementation
}

/**
 * Give a function with a return Schema a versioned operation name.
 * Select every parameter once in `args` to set the positional order; `version` is 1 when omitted.
 * Its implementation checks the function's contracts against the evaluating table.
 */
export const derived = <
  const Id extends string,
  const P extends ParamSchemas,
  R,
  const Args extends ReadonlyArray<Schema.Top>,
  const V extends number = 1,
  N extends 'strict' | 'own' = 'strict',
  const C extends object = {},
>(given: {
  readonly id: Id & NotCore<Id>
  readonly version?: V
  readonly definition: Fn<P, R>
  // Check claims after the selector has inferred the tuple.
  readonly args: (
    parameters: ParameterReferences<P>,
  ) => PositionalReferences<Args> &
    (NoInfer<C> extends Claims<Args, Schema.Codec<R, unknown, unknown, unknown>>
      ? unknown
      : 'claims must match the operation signature')
  readonly nulls?: N
  readonly claims?: C
  /**
   * Implementations of the operations `definition.body` calls. The body runs
   * only from the table it is evaluated with; `Operation.implementations`
   * adds these to a table holding this operation's `implementation`.
   */
  readonly foreign?: ForeignImplementations
}): DerivedOperation<Id, V, Args, Schema.Codec<R, unknown, unknown, unknown>, N, C, P, R> => {
  // Each part is read once: what is checked is what the operation holds.
  const { foreign } = readerOptions(given)
  const { id, version: givenVersion, definition, args, nulls, claims } = given
  // cast: an omitted version infers `V` as its default, 1.
  const version = (givenVersion ?? 1) as V
  const returns = Option.getOrThrowWith(
    definition.returnSchema,
    () =>
      new Error(
        `[metakit] Operation.derived(${id}@${version}): definition needs a return Schema declared with .returns(schema)`,
      ),
  )
  const references = Object.entries(definition.params).map(
    ([name, schema]) => [name, { [parameterSchema]: schema }] as const,
  )
  const namesByReference = new Map<ParameterReference<Schema.Top>, string>(
    references.map(([name, ref]) => [ref, name]),
  )
  const order: Array<string> = []
  const seen = new Set<string>()
  for (const ref of args(Object.fromEntries(references) as ParameterReferences<P>)) {
    const name = namesByReference.get(ref)
    if (name === undefined) {
      throw new Error(
        `[metakit] Operation.derived(${id}@${version}): args must select references from the supplied parameters`,
      )
    }
    if (seen.has(name)) {
      throw new Error(
        `[metakit] Operation.derived(${id}@${version}): duplicate parameter "${name}" in args`,
      )
    }
    seen.add(name)
    order.push(name)
  }
  if (seen.size !== references.length) {
    const missing = references.map(([name]) => name).filter(name => !seen.has(name))
    throw new Error(
      `[metakit] Operation.derived(${id}@${version}): args is missing parameter(s): ${missing.join(', ')}`,
    )
  }

  // cast: order.map yields an array; the tuple type Args is only known by `args`, whose length order checks above.
  const orderedSchemas = order.map(name => definition.params[name]!) as unknown as Args
  const definitionNode: Node.ForeignDefinition = freeze({
    params: freeze(order.map(name => freeze([name, definition.params[name]!] as const))),
    result: returns,
    where: freeze(definition.whereClauses.map(clause => nodeOf(clause))),
    obligations: freeze(
      definition.obligations.map(({ when, expr, schema, ensures }) =>
        freeze({
          when: freeze(Option.map(when, guard => nodeOf(guard))),
          expr: nodeOf(expr),
          schema,
          ensures: freeze(ensures.map(clause => nodeOf(clause))),
        }),
      ),
    ),
    body: nodeOf(definition.body),
    ensures: freeze(definition.ensuresClauses.map(clause => nodeOf(clause))),
  })
  const op = declare<
    Id,
    Args,
    Schema.Codec<R, unknown, unknown, unknown>,
    V,
    N,
    C & Claims<Args, Schema.Codec<R, unknown, unknown, unknown>>,
    { readonly definition: Node.ForeignDefinition }
  >(
    {
      id,
      version,
      args: orderedSchemas,
      returns,
      ...(nulls === undefined ? {} : { nulls }),
      ...(claims === undefined
        ? {}
        : { claims: claims as C & Claims<Args, Schema.Codec<R, unknown, unknown, unknown>> }),
    },
    { definition: definitionNode },
  )

  // The body runs its inner operations only from the table it is evaluated
  // with, so an interpreter allowlist governs them; `implementations` brings
  // the definition-time table into that table (`requires`).
  const implementation: Implementation<typeof op> = bindingOf({
    op,
    key: Node.foreignName(op.descriptor),
    entry: implementationOf(
      (values, foreign) => {
        const env = Object.fromEntries(order.map((name, index) => [name, values[index]]))
        const result = runChecked(definition, env, { foreign })
        if (Result.isSuccess(result)) return result.success
        // A refusal a term gave comes back unchanged, as the expansion's does. A contract that
        // did not hold is `failed`, returned and not thrown: it is what the definition says.
        if (Node.isRefusal(result.failure.cause)) return result.failure.cause
        return Node.failed(op.descriptor, result.failure)
      },
      call => differenceFrom(op, call),
    ),
    ...(foreign === undefined ? {} : { requires: foreign }),
  })

  const positions = new Map(order.map((name, index) => [name, index]))
  const expand: DeferredExpansion = nodes =>
    Result.map(
      definition.deferred(
        Record.map<keyof P & string, Schema.Top, Expr<never, unknown>>(
          definition.params,
          (_, name) => wrap(nodes[positions.get(name)!]!),
        ),
      ),
      expr => nodeOf(expr),
    )

  // cast: `Operation`'s call form is picked by `Args`'s arity, which a body generic in `Args`
  // cannot resolve, so it reads every member through the unresolved `Call<Args, …>`.
  return Object.assign(op, {
    definition,
    [positionalOrder]: order,
    [expandDeferred]: expand,
    implementation,
  }) as unknown as DerivedOperation<
    Id,
    V,
    Args,
    Schema.Codec<R, unknown, unknown, unknown>,
    N,
    C,
    P,
    R
  >
}

const DEFAULT_MAX_DERIVED_NODES = 10_000

const readParameters = (definition: AnyDerivedOperation['definition']): ReadonlySet<string> => {
  return new Set(
    Option.getOrElse(readsOfNode(nodeOf(definition.body)), () => []).flatMap(([head]) =>
      head === undefined ? [] : [head],
    ),
  )
}

const anyNull = (args: ReadonlyArray<Node.Node>): Node.Node =>
  args
    .map<Node.Node>(value => Node.Call({ op: isNullOp, args: [value] }))
    .reduce((left, right) => Node.Call({ op: orOp, args: [left, right] }))

const isAdmittedValue = (value: unknown, seen: Set<object> = new Set()): boolean => {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return !hasNul(value)
  if (value === null || value === undefined || typeof value !== 'object') return true
  if (Node.isRefusal(value)) return false
  if (seen.has(value)) return true
  seen.add(value)
  if (isEffectOption(value)) {
    return Option.isSome(value) ? isAdmittedValue(value.value, seen) : true
  }
  if (Array.isArray(value)) return value.every(item => isAdmittedValue(item, seen))
  if (value instanceof Set) {
    for (const item of value) {
      if (!isAdmittedValue(item, seen)) return false
    }
    return true
  }
  if (isPlainObject(value)) {
    return Object.keys(value).every(key => isAdmittedValue(value[key], seen))
  }
  return !Node.holdsNul([value])
}

const isAdmittedAst = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST> = new Set()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  try {
    return membersDroppingChecks(ast).every(
      member =>
        isFiniteNumber(member) ||
        SchemaAST.isBoolean(member) ||
        isText(member) ||
        (SchemaAST.isLiteral(member) && isAdmittedValue(member.literal)) ||
        (SchemaAST.isArrays(member) &&
          member.elements.every(el => isAdmittedAst(el, seen)) &&
          member.rest.every(el => isAdmittedAst(el, seen))),
    )
  } finally {
    seen.delete(ast)
  }
}

/**
 * Whether `node` can never evaluate to a value `applyForeign` (`implementationTable.ts`)
 * refuses on its own: a non-finite number at any depth (`Infinity`, `-Infinity`, `NaN`)
 * or a string holding a NUL character (`\u0000`) at any depth.
 */
const isGuaranteedAdmitted = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => isAdmittedValue(value),
    Path: ({ ast }) => Option.exists(ast, isAdmittedAst),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return true
      if (op.id === 'null.coalesce' || op.id === 'rec.make') {
        return args.every(isGuaranteedAdmitted)
      }
      if (op.id === 'rec.get' || op.id === 'arr.at' || op.id === 'value.as') {
        return args[0] !== undefined && isGuaranteedAdmitted(args[0])
      }
      return op.returns === 'number' || op.returns === 'text' || op.returns === 'boolean'
    },
    If: ({ then, otherwise }) => isGuaranteedAdmitted(then) && isGuaranteedAdmitted(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isGuaranteedAdmitted(arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: isGuaranteedAdmitted }),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, op, value }) => {
      if (
        fold === 'count' ||
        fold === 'countDistinct' ||
        fold === 'sum' ||
        fold === 'min' ||
        fold === 'max' ||
        fold === 'any' ||
        fold === 'every'
      ) {
        return true
      }
      if (fold === 'the') return Option.exists(value, isGuaranteedAdmitted)
      return (
        fold === 'reduce' &&
        op !== undefined &&
        op.claims?.identity !== undefined &&
        isAdmittedValue(op.claims.identity.value)
      )
    },
  })

/**
 * Symbolically expand calls to any `DerivedOperation` in `ops` using their
 * guarded `Fn` definitions, preserving contracts and strict null propagation
 * for SQL and proof readers. Calls stay unexpanded when a check cannot be
 * stated or discharged, or when the body ignores an argument that may refuse.
 * Detects cyclic expansions and enforces `maxNodes`.
 */
export const expandDerived = <Env, A>(
  expr: Expr<Env, A>,
  ops: ReadonlyArray<AnyDerivedOperation>,
  options?: { readonly maxNodes?: number },
): Expr<Env, A> => {
  const byKey = new Map(
    ops.map(op => [
      Node.foreignName(op.descriptor),
      {
        derivedOp: op,
        reads: readParameters(op.definition),
      },
    ]),
  )
  const maxNodes = givenBound(
    'Operation.expandDerived maxNodes',
    options?.maxNodes ?? DEFAULT_MAX_DERIVED_NODES,
  )
  if (byKey.size === 0) return expr
  let budget = 0

  const expandNode = (node: Node.Node, active: ReadonlySet<string>): Node.Node => {
    budget += 1
    if (budget > maxNodes) {
      throw new RangeError(`[metakit] Operation.expandDerived exceeded budget of ${maxNodes} nodes`)
    }
    return Node.$match(node, {
      Lit: l => l,
      Path: p => p,
      Opaque: o => o,
      Call: ({ op, args }) => {
        const expandedArgs = args.map(arg => expandNode(arg, active))
        if (!Node.isForeign(op)) return Node.Call({ op, args: expandedArgs })
        const key = Node.foreignName(op)
        const entry = byKey.get(key)
        if (entry === undefined) return Node.Call({ op, args: expandedArgs })
        const { derivedOp, reads } = entry
        const order = derivedOp[positionalOrder]
        if (active.has(key)) {
          throw new Error(
            `[metakit] Operation.expandDerived: cyclic derived operation expansion detected at "${key}"`,
          )
        }
        if (expandedArgs.length !== order.length) {
          throw new Error(
            `[metakit] Operation.expandDerived: "${key}" expected ${order.length} argument(s), got ${expandedArgs.length}`,
          )
        }
        // A deferred call takes a literal null as absence for an optional parameter.
        // An own-null operation passes that value to its implementation as a present key.
        if (
          derivedOp.descriptor.nulls === 'own' &&
          expandedArgs.some(
            (arg, index) =>
              Node.$is('Lit')(arg) &&
              arg.value === null &&
              SchemaAST.isOptional(derivedOp.descriptor.args[index]!.ast),
          )
        ) {
          return Node.Call({ op, args: expandedArgs })
        }
        const riskyReads: Array<Node.Node> = []
        for (const [index, arg] of expandedArgs.entries()) {
          if (cannotRefuse(arg)) continue
          if (reads.has(order[index]!)) {
            riskyReads.push(arg)
          } else {
            return Node.Call({ op, args: expandedArgs })
          }
        }
        const inlined = derivedOp[expandDeferred](expandedArgs)
        if (Result.isFailure(inlined)) return Node.Call({ op, args: expandedArgs })
        const nextActive = new Set(active)
        nextActive.add(key)
        const guardedBody = expandNode(inlined.success, nextActive)
        if (!isGuaranteedAdmitted(guardedBody)) {
          return Node.Call({ op, args: expandedArgs })
        }

        if (derivedOp.descriptor.nulls === 'strict' && expandedArgs.length > 0) {
          return Node.If({
            cond: anyNull(expandedArgs),
            then: Node.Lit({ value: null }),
            otherwise: guardedBody,
          })
        }
        if (riskyReads.length > 0) {
          // Even a parameter read by the body may sit in an untaken branch.
          return Node.If({ cond: anyNull(riskyReads), then: guardedBody, otherwise: guardedBody })
        }
        return guardedBody
      },
      If: ({ cond, then: t, otherwise }) =>
        Node.If({
          cond: expandNode(cond, active),
          then: expandNode(t, active),
          otherwise: expandNode(otherwise, active),
        }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: expandNode(on, active),
          cases: cases.map(([v, b]) => [v, expandNode(b, active)] as const),
          otherwise: Option.map(otherwise, b => expandNode(b, active)),
        }),
      Rows: rows =>
        Node.mapRows(
          rows,
          source => expandNode(source, active),
          body => expandNode(body, active),
        ),
    })
  }

  return wrap(expandNode(nodeOf(expr), new Set()))
}
