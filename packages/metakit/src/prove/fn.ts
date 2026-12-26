/**
 * Formal Hoare-triple verification for `@doeixd/metakit/fn` (`Prove.fn`):
 * proves that for all `params` admitted by `fn.paramsSchema` satisfying `fn.where`,
 * `fn.body` never refuses, satisfies `fn.returns` (if declared), and satisfies every `fn.ensures`.
 */
import { Effect, identity, Option, Result, Schema } from 'effect'
import { isEffectOption } from '../effectValue.js'
import type { Slice } from '../abstract/check.js'
import { fnHashes } from '../definitionHash.js'
import { project, replaceReads, ResultFit, resultFit, type Declared } from '../abstract/readers.js'
import * as Expr from '../expr.js'
import type { Fn, ParamSchemas } from '../fn.js'
import { runChecked } from '../fnRun.js'
import { keptLogically } from '../logicalSchema.js'
import * as Node from '../node.js'
import { notOp, orOp } from '../ops/bool.js'
import { coalesceOp, isNullOp } from '../ops/optOps.js'
import * as Path from '../path.js'
import type { ProveOptions } from '../prove.js'
import * as Verdict from '../verdict.js'
import { explain, LowerUnsupportedError } from '../passes/error.js'
import { unionFits } from './fits.js'
import { writtenKind } from './fitsKinds.js'
import { unsupported } from './lower.js'
import { heldAt } from './placeRead.js'
import { shapeOf, type Shape } from './shape.js'
import { snapshotProofRequest, throughStore, type ProofRequest } from './evidence.js'
import { factAssumptionsKey, prefixFact } from './facts.js'
import { refute } from './refute.js'
import { timeoutKeyOf, type Proof, type SolverUnavailableError } from './solve.js'
import { copyFits, neverTaken, refuseUnfollowable, writtenFits } from './transition.js'
import { at, holdsOf } from './witness.js'

/** What is known of `value`, which `schema` declares where there is one, and else the place it reads. */
const declaredOf = (
  schema: Option.Option<Schema.Top>,
  value: Node.Node,
  shape: Shape,
): Declared => {
  const placeOf = (node: Node.Node) =>
    Node.$is('Path')(node) ? heldAt(shape, node)?.ast : undefined
  return (
    Option.getOrUndefined(schema)?.ast ??
    placeOf(value) ??
    (node => {
      const place = placeOf(node)
      return place === undefined ? Option.isSome(writtenKind(node, shape)) : keptLogically(place)
    })
  )
}

/** `node` with each read under `at`, a value `declared` describes, read off `value`. */
const substituted = (
  node: Node.Node,
  at: ReadonlyArray<string>,
  declared: Declared,
  value: Node.Node,
): Node.Node =>
  replaceReads(node, at, declared, refuseUnfollowable, ({ segments }) =>
    Option.some(
      segments.length === at.length
        ? value
        : project(value, segments.slice(at.length), refuseUnfollowable),
    ),
  )

/**
 * Prove that `fn` satisfies its Hoare contract for every input admitted by `fn.paramsSchema`
 * and `fn.where`: well-definedness (no refusal), `fn.returns` refinements/bounds, and `fn.ensures`.
 * Where Tier 3 cannot show a fact of a result Schema (a check it cannot read, a union member, a
 * finite number or an integer), the answer is its `Unknown`, and the solver is not asked.
 *
 * With an `Artifact.EvidenceStore` provided, a proof kept under its key (the
 * function's contract hash, the solver's name, encoding and version, the
 * prover's and the evaluator's versions and `timeoutMs`) is returned without proving again, and a
 * new proof is kept; an `Unknown` or a refutation never is.
 */
export const proveFn = <P extends ParamSchemas, R>(
  fn: Fn<P, R>,
  rawOptions?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError> => {
  const options = snapshotProofRequest(rawOptions)
  return Effect.gen(function* () {
    const { value } = yield* throughStore(
      {
        contract: Effect.map(fnHashes(fn), ({ contract }) => contract),
        schema: Option.none(),
        ...(options?.front === undefined ? {} : { front: options.front }),
        assumptions: { timeoutMs: timeoutKeyOf(options) },
        ...(options?.facts === undefined || options.facts.length === 0
          ? {}
          : { factAssumptions: factAssumptionsKey(options.facts) }),
      },
      Effect.suspend(() => proveFnNow(fn, options)),
      identity,
      identity,
    )
    return value
  })
}

const proveFnNow = <P extends ParamSchemas, R>(
  fn: Fn<P, R>,
  options: ProofRequest,
): Effect.Effect<Proof, SolverUnavailableError> => {
  const slices: ReadonlyArray<Slice> = [[['params'], fn.paramsSchema]]
  const shape = shapeOf(slices)
  const bodyNode = Node.inSlice(fn.body.node, ['params'])
  const given = fn.whereClauses.map(w => Node.inSlice(w.node, ['params']))

  // Always require well-definedness: `isNull(body) || !isNull(body)` holds iff `body` never refuses.
  const isNullBody = Node.Call({ op: isNullOp, args: [bodyNode] })
  const definedGoal = Node.Call({
    op: orOp,
    args: [isNullBody, Node.Call({ op: notOp, args: [isNullBody] })],
  })

  // An obligation's goal holds where its `when` does not.
  const guarded = (when: Option.Option<Node.Node>, goal: Node.Node): Node.Node =>
    Option.match(when, {
      onNone: () => goal,
      onSome: w =>
        Node.If({
          cond: Node.Call({ op: coalesceOp, args: [w, Node.Lit({ value: false })] }),
          then: goal,
          otherwise: Node.Lit({ value: true }),
        }),
    })

  // What `schema` asks of `value`: what no rule says (not null where it refuses null, its literals,
  // its text checks; `writtenFits` of the root, named `$`, and of each field a struct copied whole
  // holds: `copyFits`), then its rules.
  const fitsGoals = (schema: Schema.Top, value: Node.Node): ReadonlyArray<Node.Node> => {
    const target = shapeOf([[[], schema]])
    return [
      ...Option.match(Option.fromUndefinedOr(target.paths.get(Path.format([]))), {
        onNone: () => [],
        onSome: info => {
          if (info.isOption === true) {
            throw unsupported(
              'a function return or obligation Schema expecting an Option (expression evaluation unwraps Options)',
            )
          }
          if (info.distinct === true) {
            throw unsupported(
              'a function return or obligation Schema expecting a ReadonlySet (expression evaluation produces arrays)',
            )
          }
          return [
            ...writtenFits(info, value, shape),
            ...unionFits(info, value, shape),
            ...copyFits(target, info, value, shape),
          ]
        },
      }),
      ...Expr.refinementsOf(schema).map(rule => substituted(rule.node, [], schema.ast, value)),
    ]
  }

  // Tier 3 fits each result to its Schema. What it could not show the solver reads no better, so its
  // `True` would prove past it; what it refuted stands; a case it refuted the solver must show is never taken.
  const fitted = [
    ...fn.obligations.flatMap(ob =>
      Option.match(ob.schema, {
        onNone: () => [],
        onSome: schema => {
          const when = Option.map(ob.when, w => Node.inSlice(w.node, ['params']))
          return [
            {
              given: [...given, ...Option.toArray(when)],
              when,
              value: Node.inSlice(ob.expr.node, ['params']),
              schema,
            },
          ]
        },
      }),
    ),
    ...Option.toArray(fn.returnSchema).map(schema => ({
      given,
      when: Option.none<Node.Node>(),
      value: bodyNode,
      schema,
    })),
  ]
  const gaps: Array<Verdict.Verdict<never>> = []
  const refutations: Array<Verdict.Verdict<never>> = []
  const neverRefused: Array<Node.Node> = []
  for (const { given: holding, when, value, schema } of fitted) {
    const ask = (refused: Option.Option<Node.Node>) =>
      neverRefused.push(...Option.toArray(refused).map(r => guarded(when, neverTaken(r))))
    ResultFit.$match(resultFit(fn.paramsSchema, holding, value, schema), {
      Gap: ({ verdict }) => gaps.push(verdict),
      Refuted: ({ verdict, refused }) => {
        refutations.push(verdict)
        ask(refused)
      },
      Solve: ({ refused }) => ask(refused),
    })
  }
  const [refutation] = refutations
  const [gap] = gaps
  if (refutation === undefined && gap !== undefined) return Effect.succeed(gap)

  const goals: Array<Node.Node> = [definedGoal, ...neverRefused]
  try {
    for (const ob of fn.obligations) {
      const obExpr = Node.inSlice(ob.expr.node, ['params'])
      const obGoals: Array<Node.Node> = []
      const isNullOb = Node.Call({ op: isNullOp, args: [obExpr] })
      obGoals.push(
        Node.Call({
          op: orOp,
          args: [isNullOb, Node.Call({ op: notOp, args: [isNullOb] })],
        }),
      )
      if (Option.isSome(ob.schema)) {
        obGoals.push(...fitsGoals(ob.schema.value, obExpr))
      }
      for (const e of ob.ensures) {
        obGoals.push(substituted(e.node, ['result'], declaredOf(ob.schema, obExpr, shape), obExpr))
      }
      const when = Option.map(ob.when, w => Node.inSlice(w.node, ['params']))
      goals.push(...obGoals.map(g => guarded(when, g)))
    }
    if (Option.isSome(fn.returnSchema)) {
      goals.push(...fitsGoals(fn.returnSchema.value, bodyNode))
    }
    for (const e of fn.ensuresClauses) {
      goals.push(
        substituted(e.node, ['result'], declaredOf(fn.returnSchema, bodyNode, shape), bodyNode),
      )
    }
  } catch (error) {
    if (!(error instanceof LowerUnsupportedError)) throw error
    const detail = explain(error)
    return Effect.succeed<Proof>(
      Verdict.Unknown(detail, Option.some({ kind: 'unsupported', detail })),
    )
  }

  const prefixedOptions: ProveOptions | undefined =
    options?.facts === undefined || options.facts.length === 0
      ? options
      : { ...options, facts: options.facts.map(fact => prefixFact(fact, ['params'])) }
  const hasOptionValue = (value: unknown): boolean => {
    if (isEffectOption(value)) return true
    if (Array.isArray(value)) return value.some(hasOptionValue)
    if (value !== null && typeof value === 'object') {
      return Object.values(value).some(hasOptionValue)
    }
    return false
  }
  const decodeParams = Schema.decodeUnknownResult(
    fn.paramsSchema as unknown as Schema.Codec<unknown>,
  )
  // cast: `Schema.Struct<P>` has unresolved `EncodingServices<P>` under generic `P`; `Fn` params are synchronous.
  const encodeParams = Schema.encodeUnknownResult(
    fn.paramsSchema as unknown as Schema.Codec<unknown>,
  )
  return Effect.map(
    refute(slices, given, goals, prefixedOptions, env => {
      const paramsVal = at(env, ['params']) as { readonly [K in keyof P]: P[K]['Type'] }
      let inputForRun: unknown
      if (Result.isSuccess(decodeParams(paramsVal))) {
        inputForRun = paramsVal
      } else if (hasOptionValue(paramsVal)) {
        // `refute` replays only a witness whose params are in their domain (`valid`): its Type form, encoded.
        const encoded = encodeParams(paramsVal)
        if (Result.isFailure(encoded)) return false
        inputForRun = encoded.success
      } else {
        return false
      }
      for (const w of fn.whereClauses) {
        if (!holdsOf(w.node, paramsVal)) return false
      }
      return Result.isFailure(runChecked(fn, inputForRun))
    }),
    ({ verdict }) => (gap !== undefined && Verdict.isTrue(verdict) ? gap : verdict),
  )
}
