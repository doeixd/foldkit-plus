/**
 * Rule 24 sound equivalence prover for MetaKit expressions and transitions.
 *
 * `Equivalent` is a `True` verdict: every semantic distinction observable by
 * `evalNode` or `Transition.step` (well-definedness, 3-valued guard equality at
 * `fidelity: 'full'`, all-write RHS well-definedness, set-abstraction on plain
 * arrays, `undefined`-admitting dropped writes, `Writes`/`Written`/`carried`
 * refusals, emits, `ensures`, and zero unproved `assumptions`) is encoded in
 * the proof goals or declined to `Verdict.Unknown`.
 */
import { Effect, Option, Result, type Schema } from 'effect'
import type { Slice } from './abstract/check.js'
import { afterWrites, checkTransitionGaps, type Write } from './abstract/readers.js'
import { absenceOf } from './absence.js'
import type * as Expr from './expr.js'
import { equalWhyWire, whyToWire } from './historyWire.js'
import * as Node from './node.js'
import { andOp, notOp, orOp } from './ops/bool.js'
import { evalNode } from './ops/eval.js'
import { equalsOp, isOp } from './ops/eq.js'
import { coalesceOp, isNullOp } from './ops/optOps.js'
import { sameAnswer } from './ops/sameAnswer.js'
import { explain, LowerUnsupportedError } from './passes/error.js'
import * as Front from './passes/front.js'
import * as Path from './path.js'
import type { ProveOptions, SolverUnavailableError } from './prove.js'
import {
  at,
  frontPipelines,
  fronted,
  refuseUnfollowable,
  refute,
  shapeOf,
  type Proof,
} from './prove/readers.js'
import * as Transition from './transition.js'
import type { EmitSpec } from './transitionShape.js'
import * as Verdict from './verdict.js'
import {
  differingWritesOptionProblem,
  differingWritesStateProblem,
  hasUnclearText,
  sameLitsStrict,
  sameTransitionSchemas,
  toDeduplicatingWrites,
  writeSafetyGoals,
} from './mutantEquivalenceGoals.js'
import { ownTransition } from './transitionMade.js'

const SET_ABSTRACTED_OPS: ReadonlySet<string> = new Set([
  'arr.include',
  'arr.exclude',
  'set.union',
  'set.intersect',
  'set.difference',
])

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })
const defined = (node: Node.Node): Node.Node =>
  call(orOp, call(isNullOp, node), call(notOp, call(isNullOp, node)))
const exactEq = (a: Node.Node, b: Node.Node, useEquals = false): Node.Node =>
  call(
    orOp,
    call(andOp, call(isNullOp, a), call(isNullOp, b)),
    call(useEquals ? equalsOp : isOp, a, b),
  )
const isTrue = (node: Node.Node): Node.Node => call(coalesceOp, node, lit(false))
const neverTaken = (refused: Node.Node): Node.Node => call(notOp, isTrue(refused))

const unknown = (reason: string, detail = reason): Proof =>
  Verdict.Unknown(reason, Option.some({ kind: 'unsupported', detail }))

/** Downgrade any `Verdict.True` that relied on unproved `assumptions` to `Unknown` (Rule 24). */
const requireUnconditional = (verdict: Proof): Proof => {
  if (!Verdict.isTrue(verdict)) return verdict
  const assumptions = Option.match(verdict.evidence, {
    onNone: () => 0,
    onSome: ev => ev.assumptions?.length ?? 0,
  })
  return assumptions === 0 ? verdict : unknown('equivalence proof relied on unproved assumptions')
}

/** Whether `node` contains any array/set operator that Z3 lowers via extensional `ZSet`. */
const usesSetAbstractedOp = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => false,
    Call: ({ op, args }) =>
      (!Node.isForeign(op) && SET_ABSTRACTED_OPS.has(op.id)) || args.some(usesSetAbstractedOp),
    If: ({ cond, then, otherwise }) =>
      usesSetAbstractedOp(cond) || usesSetAbstractedOp(then) || usesSetAbstractedOp(otherwise),
    Match: ({ on, cases, otherwise }) =>
      usesSetAbstractedOp(on) ||
      cases.some(([, arm]) => usesSetAbstractedOp(arm)) ||
      Option.exists(otherwise, usesSetAbstractedOp),
    Rows: rows =>
      usesSetAbstractedOp(Node.rowsSource(rows.over)) ||
      Node.rowsBody(rows).some(usesSetAbstractedOp),
  })

const stripFacts = (options?: Omit<ProveOptions, 'facts'>): ProveOptions | undefined =>
  options === undefined
    ? undefined
    : {
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
        ...(options.front === undefined ? {} : { front: options.front }),
      }

/** Prove that `original` and `mutant` evaluate identically on every value admitted by `schema`. */
export const proveExprEquivalent = <S extends Schema.Top, A>(
  schema: S,
  original: Expr.Expr<S['Type'], A>,
  mutant: Expr.Expr<S['Type'], A>,
  options?: Omit<ProveOptions, 'facts'>,
): Effect.Effect<Proof, SolverUnavailableError> =>
  Effect.suspend(() => {
    if (usesSetAbstractedOp(original.node) || usesSetAbstractedOp(mutant.node)) {
      return Effect.succeed(
        unknown('set-abstracted array operation cannot be proved equivalent on plain arrays'),
      )
    }
    const pipeline = frontPipelines(options?.front ?? Front.standard).invariant
    const e1 = fronted(pipeline, original).node
    const e2 = fronted(pipeline, mutant).node
    if (usesSetAbstractedOp(e1) || usesSetAbstractedOp(e2)) {
      return Effect.succeed(
        unknown('set-abstracted array operation cannot be proved equivalent on plain arrays'),
      )
    }
    if (Node.key(e1) === Node.key(e2)) {
      return Effect.succeed(
        sameLitsStrict(e1, e2)
          ? Verdict.True(Option.some(Verdict.Proved('zone')))
          : unknown('nested -0 vs +0 literal difference cannot be proved equivalent'),
      )
    }
    if (
      hasUnclearText(original.node) ||
      hasUnclearText(mutant.node) ||
      hasUnclearText(e1) ||
      hasUnclearText(e2)
    ) {
      return Effect.succeed(
        unknown('lone-surrogate or U+FFFD text literal cannot be proved equivalent'),
      )
    }
    return Effect.map(
      refute(
        [[[], schema]],
        [],
        [defined(e1), defined(e2), exactEq(e1, e2)],
        stripFacts(options),
        env => !sameAnswer(evalNode(original.node, env), evalNode(mutant.node, env)),
      ),
      ({ verdict }) => requireUnconditional(verdict),
    )
  })

const emitCanonicalKey = (emit: EmitSpec): string =>
  JSON.stringify([
    emit.tag,
    Option.match(emit.when, { onNone: () => null, onSome: Node.key }),
    emit.fields.map(([k, v]) => [k, Node.key(v)]),
  ])

/** Prove that `original` and `mutant` transitions are semantically equivalent on all Schema-admitted inputs. */
export const proveTransitionEquivalent = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  original: Transition.Transition<State, Input, Emit, Supplied>,
  mutant: Transition.Transition<State, Input, Emit, Supplied>,
  options?: Omit<ProveOptions, 'facts'> & { readonly fidelity?: 'full' | 'state-only' },
): Effect.Effect<Proof, SolverUnavailableError> =>
  Effect.gen(function* () {
    const fidelity = options?.fidelity ?? 'full'
    const proveOpts = stripFacts(options)
    const pipeline = frontPipelines(options?.front ?? Front.standard).transition
    const t1 = fronted(pipeline, original) as typeof original
    const t2 = fronted(pipeline, mutant) as typeof mutant

    // `drop-ensures` (or added `ensures`) changes the postcondition contract: never Equivalent.
    if (Option.isSome(t1.ensures) !== Option.isSome(t2.ensures)) {
      return unknown('drop-ensures weakens the postcondition contract')
    }
    if (!sameTransitionSchemas(t1, t2)) {
      return unknown('transition input, supplied, or carried Schemas differ')
    }

    const slices: Array<Slice> = [[['state'], stateSchema]]
    if (Option.isSome(t1.inputSchema)) slices.push([['input'], t1.inputSchema.value])
    if (Option.isSome(t1.suppliedSchema)) slices.push([['supplied'], t1.suppliedSchema.value])
    const shape = shapeOf(slices)

    const replayDiffers = (env: unknown): boolean => {
      const before = at(env, ['state']) as State
      const input = at(env, ['input']) as Input
      const supplied = (at(env, ['supplied']) ?? {}) as Supplied
      const r1 = Transition.step(
        original as Transition.Transition<State, Input, Emit, unknown>,
        before,
        input,
        supplied,
      )
      const r2 = Transition.step(
        mutant as Transition.Transition<State, Input, Emit, unknown>,
        before,
        input,
        supplied,
      )
      if (Result.isSuccess(r1) !== Result.isSuccess(r2)) return true
      if (Result.isSuccess(r1) && Result.isSuccess(r2)) {
        if (!sameAnswer(r1.success.state, r2.success.state)) return true
        if (fidelity === 'full' && !sameAnswer(r1.success.emitted, r2.success.emitted)) return true
        if (Option.isSome(original.ensures) && Option.isSome(mutant.ensures)) {
          const postEnv = { state: before, input, supplied, next: r1.success.state }
          if (
            !sameAnswer(
              evalNode(original.ensures.value.node, postEnv),
              evalNode(mutant.ensures.value.node, postEnv),
            )
          ) {
            return true
          }
        }
        return false
      }
      if (Result.isFailure(r1) && Result.isFailure(r2)) {
        if (fidelity === 'state-only') return false
        const w1 = whyToWire(r1.failure.why, stateSchema.ast)
        const w2 = whyToWire(r2.failure.why, stateSchema.ast)
        if (Result.isFailure(w1) || Result.isFailure(w2)) return true
        return !equalWhyWire(w1.success, w2.success)
      }
      return false
    }

    // 1. Guard well-definedness and equivalence (unconditional over all Schema-admitted envs).
    if (usesSetAbstractedOp(t1.when.node) || usesSetAbstractedOp(t2.when.node)) {
      return unknown('guard uses set-abstracted array operation')
    }
    if (
      Node.key(t1.when.node) !== Node.key(t2.when.node) &&
      (hasUnclearText(t1.when.node) || hasUnclearText(t2.when.node))
    ) {
      return unknown('guard uses lone-surrogate or U+FFFD text literal')
    }
    const guardEq =
      fidelity === 'full'
        ? exactEq(t1.when.node, t2.when.node)
        : exactEq(isTrue(t1.when.node), isTrue(t2.when.node))
    const guardCheck = yield* refute(
      slices,
      [],
      [defined(t1.when.node), defined(t2.when.node), guardEq],
      proveOpts,
      replayDiffers,
    )
    const guardVerdict = requireUnconditional(guardCheck.verdict)
    if (!Verdict.isTrue(guardVerdict)) return guardVerdict

    // 2. Build step-body goals under `given = [t1.when.node]`.
    const stepGoals: Array<Node.Node> = []
    const extraConditionalChecks: Array<{
      readonly given: ReadonlyArray<Node.Node>
      readonly goals: ReadonlyArray<Node.Node>
    }> = []

    // 2a. Every write RHS in both `t1` and `t2` must be well-defined under `t1.when`.
    for (const w of t1.writes) stepGoals.push(defined(w.value.node))
    for (const w of t2.writes) stepGoals.push(defined(w.value.node))

    // 2b. Effective state writes equivalence across `targets(t1) ∪ targets(t2)`.
    const w1 = toDeduplicatingWrites(t1.writes, shape)
    const w2 = toDeduplicatingWrites(t2.writes, shape)
    const allTargets = new Map<string, ReadonlyArray<string>>()
    for (const w of [...t1.writes, ...t2.writes]) allTargets.set(Path.format(w.target), w.target)

    try {
      for (const target of allTargets.values()) {
        const statePath = ['state', ...target]
        const v1 = afterWrites(
          Node.Path({ segments: statePath, ast: Option.none() }),
          w1,
          refuseUnfollowable,
        )
        const v2 = afterWrites(
          Node.Path({ segments: statePath, ast: Option.none() }),
          w2,
          refuseUnfollowable,
        )
        const isDistinctSet = shape.paths.get(Path.format(statePath))?.distinct === true
        if (usesSetAbstractedOp(v1) || usesSetAbstractedOp(v2)) {
          if (!isDistinctSet) {
            return unknown(`set-abstracted write to "${Path.format(target)}" on non-distinct array`)
          }
        }
        if (Node.key(v1) !== Node.key(v2) && (hasUnclearText(v1) || hasUnclearText(v2))) {
          return unknown(
            `write to "${Path.format(target)}" uses lone-surrogate or U+FFFD text literal`,
          )
        }
        stepGoals.push(exactEq(v1, v2, isDistinctSet))
      }

      // 2c. Write-order, `Written`-check, and `undefined` soundness when write lists differ.
      const writesDiffer =
        t1.writes.length !== t2.writes.length ||
        t1.writes.some((w, i) => Path.format(w.target) !== Path.format(t2.writes[i]!.target))
      if (writesDiffer) {
        if (t1.carried.length > 0 || t2.carried.length > 0) {
          return unknown('carried owners cannot be proved equivalent across differing write lists')
        }
        const stateProblem = differingWritesStateProblem(stateSchema, t1)
        if (Option.isSome(stateProblem)) return unknown(stateProblem.value)
        const t1Targets = new Set(t1.writes.map(w => Path.format(w.target)))
        const t2Targets = new Set(t2.writes.map(w => Path.format(w.target)))
        for (const [key, target] of allTargets) {
          if (t1Targets.has(key) && t2Targets.has(key)) continue
          const info = shape.paths.get(Path.format(['state', ...target]))
          if (
            info === undefined ||
            info.absent.undefined ||
            absenceOf(info.ast).declaresUndefined
          ) {
            return unknown(`dropped write target "${Path.format(target)}" admits undefined`)
          }
          if (info.absent.none) {
            return unknown(`dropped write target "${Path.format(target)}" is an Option`)
          }
        }
        const optionProblem = differingWritesOptionProblem(stateSchema, [
          ...t1.writes,
          ...t2.writes,
        ])
        if (Option.isSome(optionProblem)) return unknown(optionProblem.value)
        const g1 = checkTransitionGaps(stateSchema, ownTransition(t1))
        const g2 = checkTransitionGaps(stateSchema, ownTransition(t2))
        if (g1.gaps.length > 0 || g2.gaps.length > 0) {
          return unknown('Tier 3 Schema gap prevents proving differing write lists equivalent')
        }
        const anyStateSchema = stateSchema as Schema.Codec<unknown, unknown, unknown, unknown>
        stepGoals.push(
          ...g1.refused.map(neverTaken),
          ...g2.refused.map(neverTaken),
          ...writeSafetyGoals(anyStateSchema, t1.carried, w1, shape),
          ...writeSafetyGoals(anyStateSchema, t2.carried, w2, shape),
        )
      }

      // 2d. Emits equivalence (at `fidelity: 'full'`, plus well-definedness always).
      for (const e of [...t1.emits, ...t2.emits]) {
        if (Option.isSome(e.when)) {
          if (usesSetAbstractedOp(e.when.value)) return unknown('emit.when uses set-abstracted op')
          stepGoals.push(defined(e.when.value))
        }
        const fieldDefs = e.fields.map(([, fNode]) => defined(fNode))
        if (Option.isSome(e.when)) {
          if (fieldDefs.length > 0) {
            extraConditionalChecks.push({ given: [t1.when.node, e.when.value], goals: fieldDefs })
          }
        } else {
          stepGoals.push(...fieldDefs)
        }
      }
      if (fidelity === 'full') {
        const e1Keys = t1.emits.map(emitCanonicalKey)
        const e2Keys = t2.emits.map(emitCanonicalKey)
        const emitsIdentical =
          e1Keys.length === e2Keys.length && e1Keys.every((k, i) => k === e2Keys[i])
        if (!emitsIdentical) {
          if (t1.emits.length === t2.emits.length + 1) {
            let droppedIdx = t1.emits.length - 1
            for (let i = 0; i < t2.emits.length; i++) {
              if (e1Keys[i] !== e2Keys[i]) {
                droppedIdx = i
                break
              }
            }
            const restMatch = t1.emits
              .filter((_, i) => i !== droppedIdx)
              .every((e, i) => emitCanonicalKey(e) === e2Keys[i])
            if (!restMatch) return unknown('emits differ in multiple positions')
            const dropped = t1.emits[droppedIdx]!
            stepGoals.push(
              Option.match(dropped.when, {
                onNone: () => call(notOp, isTrue(t1.when.node)),
                onSome: w => call(notOp, isTrue(w)),
              }),
            )
          } else if (t1.emits.length === t2.emits.length) {
            for (let i = 0; i < t1.emits.length; i++) {
              if (e1Keys[i] === e2Keys[i]) continue
              const a = t1.emits[i]!
              const b = t2.emits[i]!
              if (a.tag !== b.tag || a.fields.length !== b.fields.length) {
                return unknown('emit structure differs')
              }
              const aw = Option.getOrElse(a.when, () => lit(true))
              const bw = Option.getOrElse(b.when, () => lit(true))
              stepGoals.push(exactEq(isTrue(aw), isTrue(bw)))
              const fieldGoals: Array<Node.Node> = []
              for (let f = 0; f < a.fields.length; f++) {
                const [ak, av] = a.fields[f]!
                const [bk, bv] = b.fields[f]!
                if (ak !== bk) return unknown('emit field names differ')
                if (Node.key(av) === Node.key(bv)) continue
                if (usesSetAbstractedOp(av) || usesSetAbstractedOp(bv)) {
                  return unknown('emit field uses set-abstracted array op')
                }
                if (hasUnclearText(av) || hasUnclearText(bv)) {
                  return unknown('emit field uses lone-surrogate or U+FFFD text literal')
                }
                fieldGoals.push(exactEq(av, bv))
              }
              if (fieldGoals.length > 0) {
                if (Option.isSome(a.when)) {
                  extraConditionalChecks.push({
                    given: [t1.when.node, a.when.value],
                    goals: fieldGoals,
                  })
                } else {
                  stepGoals.push(...fieldGoals)
                }
              }
            }
          } else {
            return unknown('emits differ in count')
          }
        }
      }

      // 2e. Mutated `ensures` equivalence after `substituteNext`.
      if (Option.isSome(t1.ensures) && Option.isSome(t2.ensures)) {
        const sub = (node: Node.Node, ws: ReadonlyArray<Write>): Node.Node =>
          Node.substitutePaths(node, segments =>
            segments[0] === 'next'
              ? Option.some(
                  afterWrites(
                    Node.Path({ segments: ['state', ...segments.slice(1)], ast: Option.none() }),
                    ws,
                    refuseUnfollowable,
                  ),
                )
              : Option.none(),
          )
        const p1 = sub(t1.ensures.value.node, w1)
        const p2 = sub(t2.ensures.value.node, w2)
        if (Node.key(p1) !== Node.key(p2)) {
          if (usesSetAbstractedOp(p1) || usesSetAbstractedOp(p2)) {
            return unknown('ensures uses set-abstracted array op')
          }
          if (hasUnclearText(p1) || hasUnclearText(p2)) {
            return unknown('ensures uses lone-surrogate or U+FFFD text literal')
          }
          stepGoals.push(defined(p1), defined(p2), exactEq(p1, p2))
        }
      }
    } catch (error) {
      if (error instanceof LowerUnsupportedError) return unknown(explain(error))
      throw error
    }

    if (stepGoals.length > 0) {
      const res = yield* refute(slices, [t1.when.node], stepGoals, proveOpts, replayDiffers)
      const v = requireUnconditional(res.verdict)
      if (!Verdict.isTrue(v)) return v
    }
    for (const check of extraConditionalChecks) {
      const res = yield* refute(slices, check.given, check.goals, proveOpts, replayDiffers)
      const v = requireUnconditional(res.verdict)
      if (!Verdict.isTrue(v)) return v
    }

    return guardVerdict
  })
