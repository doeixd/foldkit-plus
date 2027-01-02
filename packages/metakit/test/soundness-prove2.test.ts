/**
 * Regression tests for the second soundness pass over the provers and
 * Abstract (`docs/design/metakit/probes/soundness-prove2-2026-12-11.md`): a
 * conditional whose condition may be neither true nor false is null, which
 * says nothing of whether the state is reachable; a conditional decided
 * inside a propagated state's own conditions returns a verdict; and a kept
 * proof is keyed by the evaluator it is about.
 */
import { Effect, Layer, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Bool,
  Eq,
  Expr,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Str,
  Transition,
  Verdict,
} from '../src/index.js'
import { Abstract } from '../src/abstract.js'
import * as Artifact from '../src/artifact.js'
import { evidenceKey } from '../src/artifactEvidence.js'
import * as Machine from '../src/machine.js'
import { EVALUATION_VERSION } from '../src/ops/eval.js'
import * as Front from '../src/passes/front.js'
import * as Pipeline from '../src/passes/pipeline.js'
import * as Policy from '../src/policy.js'
import * as Prove from '../src/prove.js'
import { PROVER } from '../src/prove/evidence.js'
import { schemaFingerprint } from '../src/schemaInterface.js'
import { transitionHashes } from '../src/transitionHash.js'
import { refusedInvalid } from './support/refusedInvalid.js'

const opts: Prove.ProveOptions = { timeoutMs: 10_000 }
const run = Effect.runPromise

/** `expr` read as a number, which it is not where it is null: the shape the readers must not prove. */
const asNumber = <Env>(expr: Expr.Expr<Env, number | null>): Expr.Expr<Env, number> =>
  Expr.fromNode<Env, number>(Path.nodeOf(expr))

/** `if cond then a else b` over `Env`, whatever `cond` is: a null literal or a nullable boolean. */
const ifOf = <Env>(cond: Node.Node, then: number, otherwise: Node.Node): Expr.Expr<Env, number> =>
  Expr.fromNode<Env, number>(Node.If({ cond, then: Path.nodeOf(Expr.lit(then)), otherwise }))

const evaluated = <Env>(expr: Expr.Expr<Env, unknown>, env: Env): unknown =>
  Result.getOrThrow(Expr.evalResult(expr, env))

describe('a conditional whose condition may be null', () => {
  const U = Schema.Struct({ x: Schema.Int, bn: Schema.NullOr(Schema.Boolean) })
  const u = Path.from(U)
  // Where `bn` is null, `if bn then 2 else 3` is null, so the product and the comparison are.
  const goal = Expr.when(Opt.isNone(u.bn), {
    then: Ord.gt(
      Num.mul(ifOf<typeof U.Type>(Path.nodeOf(u.bn), 2, Path.nodeOf(Expr.lit(3))), u.x),
      5,
    ),
    else: true,
  })

  it('is null where the guard shows it null, and no reader proves the goal', async () => {
    expect(evaluated(goal, { x: 0, bn: null })).toBe(null)
    expect(Verdict.isTrue(Abstract.checkInvariant(U, goal))).toBe(false)
    expect(Verdict.isTrue(await run(Prove.invariant(U, goal, opts)))).toBe(false)
    const facts = Abstract.facts(U)
    expect(Verdict.isTrue(facts.decide(Path.nodeOf(goal)))).toBe(false)
    expect(Verdict.isTrue(facts.decide(Path.nodeOf(Bool.not(goal))))).toBe(false)
    const specialized = Expr.specialize(goal, {}, { facts })
    for (const env of [
      { x: 0, bn: null },
      { x: 9, bn: true },
      { x: 1, bn: false },
    ]) {
      expect(evaluated(specialized.expr, env)).toEqual(evaluated(goal, env))
    }
  })

  it('under a null literal condition, neither proves false nor a bound the term never has', async () => {
    const S = Schema.Struct({ x: Schema.Int })
    const $ = Path.from(S)
    const t = Num.sub(7, ifOf<typeof S.Type>(Path.nodeOf(Expr.lit(null)), 2, Path.nodeOf($.x)))
    const contradiction = Bool.and(Eq.is(t, t), false)
    expect(evaluated(contradiction, { x: 0 })).toBe(false)
    expect(Verdict.isTrue(Abstract.checkInvariant(S, contradiction))).toBe(false)
    const far = Ord.lt(t, -1e9)
    expect(Verdict.isTrue(Abstract.checkInvariant(S, far))).toBe(false)
    expect(Verdict.isTrue(await run(Prove.invariant(S, far, opts)))).toBe(false)
  })

  it('nor does a match no case of which is taken, alone or in a sum', () => {
    const S = Schema.Struct({ x: Schema.Int })
    const $ = Path.from(S)
    // A match without `otherwise` whose subject no case takes is refused: it has no value.
    const untaken = Expr.fromNode<typeof S.Type, number>(
      Node.Match({
        on: Path.nodeOf(Expr.lit('z')),
        cases: [['a', Path.nodeOf(Expr.lit(1))]],
        otherwise: Option.none(),
      }),
    )
    for (const term of [Num.sub(7, untaken), Num.sub($.x, untaken)]) {
      const contradiction = Bool.and(Eq.equals(term, $.x), false)
      expect(Result.isSuccess(Expr.evalResult(contradiction, { x: 0 }))).toBe(false)
      expect(Verdict.isTrue(Abstract.checkInvariant(S, contradiction))).toBe(false)
    }
  })

  it('in a transition, is not proved to write a value its field takes', async () => {
    const State = Schema.Struct({ n: Schema.NullOr(Schema.Int), c: Schema.Int })
    // `Num.abs` is an `If` on `n < 0`, null where `n` is.
    const reset = Transition.make({
      state: State,
      input: Schema.Undefined,
      when: ({ state }) => Opt.isNone(state.n),
      apply: ({ state }) => [Transition.set(state.c, asNumber(Num.add(Num.abs(state.n), 1)))],
    })
    expect(refusedInvalid(Transition.step(reset, { n: null, c: 0 }, undefined))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, reset))).toBe(false)
    expect(Verdict.isTrue(await run(Prove.transition(State, reset, opts)))).toBe(false)
    const report = await run(
      Prove.machine(Machine.make({ state: State, transitions: { reset } }), opts).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    expect(report.ok).toBe(false)
  })

  describe('in a policy rule an admin satisfies', () => {
    const Row = Schema.Struct({ x: Schema.Int })
    const Principal = Schema.Struct({ role: Schema.Literals(['admin', 'user']) })
    type Env = Policy.PolicyEnv<typeof Row.Type, typeof Principal.Type>
    const policy = Policy.make({
      row: Row,
      principal: Principal,
      rules: ({ row, principal }) => ({
        Admin: Bool.or(
          Eq.is(principal.role, 'admin'),
          Ord.lt(Num.sub(7, ifOf<Env>(Path.nodeOf(Expr.lit(null)), 2, Path.nodeOf(row.x))), 0),
        ),
        Never: Expr.lit(false),
      }),
    })
    const { Admin, Never } = policy.rules
    const admin = { row: { x: 0 }, principal: { role: 'admin' as const } }

    it('is not called dead', async () => {
      expect(Policy.allow(policy, Admin, admin)).toBe(true)
      expect(Verdict.isFalse(Policy.checkConsistent(policy, Admin))).toBe(false)
      expect(Verdict.isFalse(await run(Prove.policyConsistent(policy, Admin, opts)))).toBe(false)
    })

    it('is not proved to imply a rule nothing satisfies', async () => {
      expect(Policy.allow(policy, Never, admin)).toBe(false)
      expect(Verdict.isTrue(Policy.checkImplication(policy, Admin, Never))).toBe(false)
      expect(Verdict.isTrue(await run(Prove.policyImplies(policy, Admin, Never, opts)))).toBe(false)
    })
  })
})

describe('a conditional whose condition is decided in a propagated state', () => {
  // `b || x` is decided by refuting `b` in a clone, whose propagation bounds the length of the
  // conditional's text again: each round cloned and decided the same condition.
  const Env = Schema.Struct({
    i: Schema.Int,
    ib: Schema.Int.check(Schema.isBetween({ minimum: -3, maximum: 3 })),
    ip: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    in: Schema.NullOr(Schema.Int),
    io: Schema.Option(Schema.Int),
    ik: Schema.optionalKey(Schema.Int),
    lo: Schema.Int,
    hi: Schema.Int,
    f: Schema.Finite,
    fb: Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 })),
    b: Schema.Boolean,
    bn: Schema.NullOr(Schema.Boolean),
    tag: Schema.Literals(['a', 'b', 'c']),
    tagn: Schema.NullOr(Schema.Literals(['a', 'b'])),
    s: Schema.String,
    sl: Schema.String.check(Schema.isMaxLength(3)),
    nums: Schema.Array(Schema.Int),
    numsb: Schema.Array(Schema.Int).check(Schema.isMaxLength(2)),
  }).pipe(Expr.refine($ => Ord.lte($.lo, $.hi)))
  const $ = Path.from(Env)
  const tagn = Expr.fromNode<typeof Env.Type, string>(Path.nodeOf($.tagn))
  const goal = Expr.matchOrElse(
    $.tagn,
    {
      b: Str.contains(
        Expr.when(Bool.or(Expr.lit(false), $.b), {
          then: Str.lowerAscii($.tag),
          else: Expr.matchOrElse($.tag, { a: $.s }, 'A'),
        }),
        Str.concat(Str.concat($.s, tagn), Opt.getOrElse($.sl, tagn)),
      ),
    },
    $.bn,
  )

  it('returns a verdict from each reader', () => {
    expect(Verdict.isTrue(Abstract.checkInvariant(Env, goal))).toBe(false)
    const facts = Abstract.facts(Env)
    expect(Verdict.isTrue(facts.decide(Path.nodeOf(goal)))).toBe(false)
    expect(Expr.isExpr(Expr.specialize(goal, {}, { facts }).expr)).toBe(true)
  })
})

describe('a kept proof', () => {
  const Counter = Schema.Struct({ n: Schema.Int })
  const Step = Transition.make({
    state: Counter,
    input: Schema.Struct({}),
    when: ({ state }) => Ord.lt(state.n, 9),
    apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    ensures: ({ state, next }) => Ord.gt(next.n, state.n),
  })
  const machine = Machine.make({ state: Counter, transitions: { Step } })
  const timeoutMs = 1_000
  const solver = { name: 'fixture', encoding: 'test-v1', version: '1' }
  // A solver that never proves, so an arm is proved only where a kept proof is served.
  const layer = Layer.succeed(Prove.Solver, {
    name: solver.name,
    encoding: solver.encoding,
    version: Effect.succeed(solver.version),
    solve: () =>
      Effect.succeed(
        Prove.SolverAnswer.Undecided({
          reason: 'fixture',
          obligation: { kind: 'budget', detail: 'timeout' },
        }),
      ),
  })

  /** The key `Prove.machine` keeps `Step`'s proof under, with `assumptions`. */
  const keyOf = (assumptions: Readonly<Record<string, number>>) =>
    Effect.gen(function* () {
      const { contract } = yield* transitionHashes(Step)
      return yield* evidenceKey({
        fingerprint: contract,
        reader: PROVER,
        profile: `${solver.name}/${solver.encoding}@${solver.version}`,
        schemaFingerprint: yield* schemaFingerprint(Counter),
        assumptions: { ...assumptions, front: Pipeline.identity(Front.standard) },
      })
    })

  /** Whether a proof kept under the key with `assumptions` is served to `Prove.machine`. */
  const served = (assumptions: Readonly<Record<string, number>>) =>
    run(
      Effect.gen(function* () {
        const key = Option.getOrThrow(yield* keyOf(assumptions))
        yield* Artifact.resolveKept({
          key,
          schema: Schema.Struct({ proved: Schema.Struct({ tier: Schema.String }) }),
          compute: Effect.succeed({ proved: { tier: 'solver' } }),
        })
        const report = yield* Prove.machine(machine, { timeoutMs })
        return report.entries.every(entry => entry.reused)
      }).pipe(Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory))),
    )

  it('is served only under the version of evaluation it was kept for', async () => {
    expect(await served({ timeoutMs, evaluation: EVALUATION_VERSION })).toBe(true)
    expect(await served({ timeoutMs })).toBe(false)
    expect(await served({ timeoutMs, evaluation: EVALUATION_VERSION + 1 })).toBe(false)
  })
})
