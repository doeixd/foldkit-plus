/**
 * Formal contract refinement (`Prove.implements`): verifies that a `Transition`
 * satisfies a body-less `TransitionContract` under a shared `timeoutMs` budget.
 *
 * Checks four soundness obligations:
 * 1. Schema boundary compatibility (invariant `state`, contravariant `input`/`supplied`).
 * 2. Precondition / guard refinement (`contract.requires => transition.when`), with
 *    Tier 3 `checkImplies` then direct Z3 `refute` and `Transition.step` replay.
 * 3. State invariant preservation and `contract.ensures` (stripping any extra
 *    `transition.ensures`, using `withProofView` views over `I_c`/`P_c`).
 * 4. Emit contract compatibility (`verifyEmits`).
 */
import { Effect, Match, Option, Result, type Schema } from 'effect'
import type { Slice } from '../abstract/check.js'
import { checkImplies } from '../abstract/readers.js'
import { canonical } from '../hash.js'
import * as Node from '../node.js'
import { andOp } from '../ops/bool.js'
import { wrap } from '../ops/core.js'
import * as Front from '../passes/front.js'
import type { ProveOptions } from '../prove.js'
import { interfaceOfAst } from '../schemaInterface.js'
import { rebuilt } from '../schemaRebuild.js'
import * as Transition from '../transition.js'
import type { TransitionContract } from '../transitionContract.js'
import { withProofView } from '../transitionPreserve.js'
import type { TransitionEnv, TransitionPostEnv } from '../transitionShape.js'
import * as Verdict from '../verdict.js'
import { ChangeDirection } from './direction.js'
import { snapshotProofRequest } from './evidence.js'
import { frontFact } from './facts.js'
import { frontPipelines, fronted } from './frontPipelines.js'
import { verifyEmits } from './implementsEmits.js'
import { schemaDirection } from './schemaDirection.js'
import { refute } from './refute.js'
import {
  beforeSolver,
  DEFAULT_TIMEOUT_MS,
  remainingBudget,
  type Proof,
  type SolverUnavailableError,
} from './solve.js'
import { proveTransition } from './transition.js'
import { at, holdsOf } from './witness.js'

const conjoinNodes = (nodes: ReadonlyArray<Node.Node>): Node.Node => {
  if (nodes.length === 0) return Node.Lit({ value: true })
  let acc = nodes[0]!
  for (let i = 1; i < nodes.length; i++) {
    acc = Node.Call({ op: andOp, args: [acc, nodes[i]!] })
  }
  return acc
}

const TIER_RANK: Readonly<Record<Verdict.ProofTier, number>> = {
  concrete: 0,
  interval: 1,
  zone: 2,
  z3: 3,
  solver: 4,
}

const mergeEvidence = (
  a: Option.Option<Verdict.ProofEvidence>,
  b: Option.Option<Verdict.ProofEvidence>,
): Option.Option<Verdict.ProofEvidence> => {
  if (Option.isNone(a)) return b
  if (Option.isNone(b)) return a
  const ea = a.value
  const eb = b.value
  const tier = TIER_RANK[ea.tier] >= TIER_RANK[eb.tier] ? ea.tier : eb.tier
  const solver = ea.solver ?? eb.solver
  const seen = new Set<string>()
  const assumptions: Array<Verdict.AssumedFact> = []
  for (const fact of [...(ea.assumptions ?? []), ...(eb.assumptions ?? [])]) {
    const key = `${fact.kind}:${fact.detail}`
    if (!seen.has(key)) {
      seen.add(key)
      assumptions.push(fact)
    }
  }
  return Option.some(Verdict.Proved(tier, solver, assumptions))
}

const prefixWitness = (
  prefix: string,
  witness: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(witness).map(([k, v]) => [k === '' ? prefix : `${prefix}.${k}`, v] as const),
  )

const sameInterface = (a: Schema.Top, b: Schema.Top, role: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const ia = yield* interfaceOfAst(a.ast, role)
    const ib = yield* interfaceOfAst(b.ast, role)
    const ca = canonical(ia)
    const cb = canonical(ib)
    return Result.isSuccess(ca) && Result.isSuccess(cb) && ca.success === cb.success
  }).pipe(Effect.catch(() => Effect.succeed(false)))

const isGuardOrInputRefusal = (why: Transition.Refused['why']): boolean =>
  Match.value(why).pipe(
    Match.tags({
      Guard: () => true,
      GuardRefused: () => true,
      Input: () => true,
      Supplied: () => true,
    }),
    Match.orElse(() => false),
  )

/**
 * Prove that `transition` refines `contract` across all four obligations under
 * a shared `timeoutMs` budget: Schema compatibility, guard refinement, state
 * invariant + `contract.ensures`, and emit contract compatibility.
 */
export const proveImplements = <State, Input, Emit, Supplied, EmitDeclared extends boolean>(
  contract: TransitionContract<State, Input, Emit, Supplied, any, EmitDeclared>,
  transition: Transition.Transition<
    State,
    Input,
    EmitDeclared extends true ? Emit : any,
    Supplied,
    any
  >,
  rawOptions?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError> => {
  const options = snapshotProofRequest(rawOptions)
  return Effect.gen(function* () {
    const startedAt = Date.now()
    const totalMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const leftMs = (): number => remainingBudget(totalMs, startedAt, Date.now())
    const budgetExhausted = (): Proof =>
      Verdict.Unknown(
        'prove.implements timed out',
        Option.some({ kind: 'budget', detail: `budget of ${totalMs}ms exhausted` }),
      )
    const optsFor = (left: number): ProveOptions => ({ ...options, timeoutMs: left })

    if (leftMs() <= 0) return budgetExhausted()

    // Obligation 1: Schema boundary compatibility
    if (
      Option.isNone(transition.stateSchema) ||
      Option.isNone(transition.inputSchema) ||
      Option.isNone(transition.suppliedSchema)
    ) {
      const missing = [
        Option.isNone(transition.stateSchema) ? 'stateSchema' : '',
        Option.isNone(transition.inputSchema) ? 'inputSchema' : '',
        Option.isNone(transition.suppliedSchema) ? 'suppliedSchema' : '',
      ]
        .filter(Boolean)
        .join(', ')
      return Verdict.Unknown(
        `transition is missing runtime Schemas (${missing})`,
        Option.some({ kind: 'missing-env', detail: `transition is missing ${missing}` }),
      )
    }

    if (transition.carried.length > 0) {
      return Verdict.Unknown(
        'transition carries nested owner Schemas',
        Option.some({ kind: 'unsupported', detail: 'transition carries nested owner Schemas' }),
      )
    }

    let firstUnknown: Option.Option<Proof> = Option.none()
    let evidence: Option.Option<Verdict.ProofEvidence> = Option.none()
    const noteUnknown = (verdict: Proof): void => {
      if (Option.isNone(firstUnknown)) firstUnknown = Option.some(verdict)
    }
    const noteTrue = (ev: Option.Option<Verdict.ProofEvidence>): void => {
      evidence = mergeEvidence(evidence, ev)
    }

    const checkBoundary = (
      role: 'state' | 'input' | 'supplied',
      cSchema: Schema.Top,
      tSchema: Schema.Top,
      contravariant: boolean,
    ): Effect.Effect<Result.Result<{ readonly matched: boolean }, Proof>, SolverUnavailableError> =>
      Effect.gen(function* () {
        if (cSchema.ast === tSchema.ast) return Result.succeed({ matched: true })
        if (yield* sameInterface(cSchema, tSchema, role)) return Result.succeed({ matched: true })
        const left = leftMs()
        if (left <= 0) return Result.fail(budgetExhausted())
        const dir = yield* schemaDirection(cSchema, tSchema, optsFor(left))
        return ChangeDirection.$match(dir, {
          Equal: ({ forward, backward }) => {
            if (Verdict.isTrue(forward)) noteTrue(forward.evidence)
            if (Verdict.isTrue(backward)) noteTrue(backward.evidence)
            return Result.succeed({ matched: true })
          },
          Weaker: ({ forward, witness }) => {
            if (contravariant) {
              if (Verdict.isTrue(forward)) noteTrue(forward.evidence)
              return Result.succeed({ matched: false })
            }
            return Result.fail(Verdict.False(Option.some(prefixWitness(role, witness))))
          },
          Stronger: ({ witness }) =>
            Result.fail(Verdict.False(Option.some(prefixWitness(role, witness)))),
          Incomparable: ({ onlyBefore }) =>
            Result.fail(Verdict.False(Option.some(prefixWitness(role, onlyBefore)))),
          Unknown: ({ forward, reason }) => {
            const obligation = Verdict.isUnknown(forward)
              ? forward.obligation
              : Option.some({ kind: 'unsupported' as const, detail: reason })
            noteUnknown(Verdict.Unknown(`${role} schema: ${reason}`, obligation))
            return Result.succeed({ matched: false })
          },
        })
      })

    const stateCheck = yield* checkBoundary(
      'state',
      contract.stateSchema,
      transition.stateSchema.value,
      false,
    )
    if (Result.isFailure(stateCheck)) return stateCheck.failure
    const inputCheck = yield* checkBoundary(
      'input',
      contract.inputSchema,
      transition.inputSchema.value,
      true,
    )
    if (Result.isFailure(inputCheck)) return inputCheck.failure
    const suppliedCheck = yield* checkBoundary(
      'supplied',
      contract.suppliedSchema,
      transition.suppliedSchema.value,
      true,
    )
    if (Result.isFailure(suppliedCheck)) return suppliedCheck.failure

    // cast: `rebuilt` returns a fresh Schema of the same decoded type
    const sC = rebuilt(contract.stateSchema) as Schema.Codec<State, unknown, unknown, unknown>
    const iC = rebuilt(contract.inputSchema) as Schema.Codec<Input, unknown, unknown, unknown>
    const pC = rebuilt(contract.suppliedSchema) as Schema.Codec<Supplied, unknown, unknown, unknown>
    const contractSlices: ReadonlyArray<Slice> = [
      [['state'], sC],
      [['input'], iC],
      [['supplied'], pC],
    ]

    const reqNode = conjoinNodes(contract.requiresClauses.map(c => c.node))
    const reqExpr = wrap<TransitionEnv<State, Input, Supplied>, boolean | null>(reqNode)

    // Obligation 2: Guard refinement (contract.requires => transition.when)
    const leftForGuard = leftMs()
    if (leftForGuard <= 0) return budgetExhausted()
    const guardOpts = optsFor(leftForGuard)
    const invPipeline = frontPipelines(options?.front ?? Front.standard).invariant
    const ant = fronted(invPipeline, reqExpr)
    const cons = fronted(invPipeline, transition.when)
    const guardTier3 = beforeSolver(guardOpts, () =>
      checkImplies(contractSlices, ant.node, cons.node),
    )
    if (Result.isFailure(guardTier3)) {
      noteUnknown(guardTier3.failure)
    } else if (Verdict.isTrue(guardTier3.success.value)) {
      noteTrue(guardTier3.success.value.evidence)
    } else {
      const frontedGuardOpts =
        guardOpts.facts === undefined
          ? guardOpts
          : {
              ...guardOpts,
              facts: guardOpts.facts.map(fact =>
                frontFact(fact, expr => fronted(invPipeline, expr)),
              ),
            }
      const { verdict: guardVerdict } = yield* refute(
        contractSlices,
        [ant.node],
        [cons.node],
        frontedGuardOpts,
        env => {
          if (!holdsOf(ant.node, env) || holdsOf(cons.node, env)) return false
          const before = at(env, ['state']) as State
          const input = at(env, ['input']) as Input
          const supplied = (at(env, ['supplied']) ?? {}) as Supplied
          const stepped = Transition.step(
            transition as Transition.Transition<State, Input, unknown, unknown>,
            before,
            input,
            supplied,
          )
          return Result.isFailure(stepped) && isGuardOrInputRefusal(stepped.failure.why)
        },
        guardTier3.success.spentMs,
      )
      if (Verdict.isFalse(guardVerdict)) return guardVerdict
      if (Verdict.isTrue(guardVerdict)) noteTrue(guardVerdict.evidence)
      else noteUnknown(guardVerdict)
    }

    // Obligation 3: State invariant & contract.ensures
    const ensuresOpt =
      contract.ensuresClauses.length === 0
        ? Option.none()
        : Option.some(
            wrap<TransitionPostEnv<State, Input, Supplied>, boolean | null>(
              conjoinNodes(contract.ensuresClauses.map(c => c.node)),
            ),
          )

    const sameGuardAndInputs =
      Node.key(reqNode) === Node.key(transition.when.node) &&
      inputCheck.success.matched &&
      suppliedCheck.success.matched

    const runStepProof = (
      view: Transition.Transition<State, Input, unknown, Supplied>,
    ): Effect.Effect<Option.Option<Proof>, SolverUnavailableError> =>
      Effect.gen(function* () {
        const left = leftMs()
        if (left <= 0) return Option.some(budgetExhausted())
        const { verdict } = yield* proveTransition(sC, view, optsFor(left))
        if (Verdict.isFalse(verdict)) return Option.some(verdict)
        if (Verdict.isTrue(verdict)) noteTrue(verdict.evidence)
        else noteUnknown(verdict)
        return Option.none()
      })

    if (sameGuardAndInputs) {
      const view = withProofView(transition, { ensures: ensuresOpt })
      const short = yield* runStepProof(view)
      if (Option.isSome(short)) return short.value
    } else {
      const invView = withProofView(transition, { ensures: Option.none() })
      const invShort = yield* runStepProof(invView)
      if (Option.isSome(invShort)) return invShort.value
      if (Option.isSome(ensuresOpt)) {
        const narrowedWhen = wrap<TransitionEnv<State, Input, Supplied>, boolean | null>(
          conjoinNodes([reqNode, transition.when.node]),
        )
        const postView = withProofView(transition, {
          inputSchema: Option.some(iC),
          suppliedSchema: Option.some(pC),
          when: narrowedWhen,
          ensures: ensuresOpt,
        })
        const postShort = yield* runStepProof(postView)
        if (Option.isSome(postShort)) return postShort.value
      }
    }

    // Obligation 4: Emit contract compatibility
    if (Option.isSome(contract.emitSchemas)) {
      const emitShort = yield* verifyEmits({
        stateAst: sC.ast,
        contractSlices,
        reqFronted: ant.node,
        declared: contract.emitSchemas.value,
        transition,
        options,
        leftMs,
        budgetExhausted,
        noteTrue,
        noteUnknown,
      })
      if (Option.isSome(emitShort)) return emitShort.value
    }

    if (Option.isSome(firstUnknown)) return firstUnknown.value
    return Verdict.True(evidence)
  })
}
