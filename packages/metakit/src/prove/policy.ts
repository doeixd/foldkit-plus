import { Effect, Option, type Schema } from 'effect'
import * as Expr from '../expr.js'
import type * as Path from '../path.js'
import * as Policy from '../policy.js'
import type { ProveOptions } from '../prove.js'
import * as Verdict from '../verdict.js'
import { refute, type Proof, type SolverUnavailableError } from './solve.js'
import { holdsOf } from './witness.js'
import type { Slice } from '../abstract/check.js'

/**
 * Prove that `goal` holds of every environment the Schemas of `shape` accept
 * and every rule of `options.hypotheses` holds of.
 */
export const policy = <Shape extends Readonly<Record<string, Schema.Top>>>(
  shape: Shape,
  goal: Expr.Expr<Path.EnvOf<Shape>, boolean>,
  options?: ProveOptions & {
    readonly hypotheses?: ReadonlyArray<Expr.Expr<Path.EnvOf<Shape>, boolean>>
  },
): Effect.Effect<Proof, SolverUnavailableError> =>
  Effect.map(
    refute(
      Object.entries(shape).map(([slice, schema]): Slice => [[slice], schema]),
      (options?.hypotheses ?? []).map(hypothesis => hypothesis.node),
      [goal.node],
      options,
      env => !holdsOf(goal.node, env),
    ),
    ({ verdict }) => verdict,
  )

const policyShape = <Row, Principal>(pol: {
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly principalSchema: Schema.Codec<Principal, unknown, unknown, unknown>
}) => ({ row: pol.rowSchema, principal: pol.principalSchema })

/**
 * Prove that rule `from` of `pol` (with the `row` and `principal` Schemas)
 * entails its rule `to`: non-disclosure is `pol.rules.Update` entailing
 * `pol.rules.Read`.
 *
 * Runs Tier 3 first and asks Z3 where it is undecided. `False` carries a
 * replayed environment that `from` allows and `to` does not. A rule of
 * another policy throws.
 */
export const policyImplies = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<Policy.PolicyEnv<Row, Principal>, boolean>>>,
>(
  pol: Policy.Definition<Row, Principal, Rules>,
  from: NoInfer<Policy.RuleOf<Rules>>,
  to: NoInfer<Policy.RuleOf<Rules>>,
  options?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError> => {
  // Tier 3 checks that both are rules of `pol`.
  const tier3 = Policy.checkImplication(pol, from, to)
  if (Verdict.isTrue(tier3)) return Effect.succeed(tier3)
  return policy(policyShape(pol), to, { ...options, hypotheses: [from] })
}

/**
 * Whether `rule`, one of `pol.rules`, can allow anything: `True` with a rule
 * some environment satisfies, `False` for a rule none does (a dead rule), and
 * `Unknown` where an opaque term or the solver leaves it undecided. A rule of
 * another policy throws.
 */
export const policyConsistent = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<Policy.PolicyEnv<Row, Principal>, boolean>>>,
>(
  pol: Policy.Definition<Row, Principal, Rules>,
  rule: NoInfer<Policy.RuleOf<Rules>>,
  options?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError> => {
  // Tier 3 checks that `rule` is one of `pol`'s.
  const tier3 = Policy.checkConsistent(pol, rule)
  if (Verdict.isFalse(tier3)) return Effect.succeed(Verdict.False(Option.none()))
  // An environment where the rule holds refutes "nothing satisfies it".
  return Effect.map(
    policy(policyShape(pol), Expr.lit(false), { ...options, hypotheses: [rule] }),
    reachable =>
      Verdict.match(reachable, {
        True: () => Verdict.False(Option.none()),
        False: () => Verdict.True(Option.some(Verdict.Proved('concrete'))),
        Unknown: unknown => unknown,
      }),
  )
}

/** Report returned by `Prove.policyAllConsistent`. */
export interface PolicyConsistencyReport<Rule extends string = string> {
  readonly ok: boolean
  readonly unreachable: ReadonlyArray<Rule>
  readonly verdicts: Readonly<Record<Rule, Proof>>
}

/**
 * Check consistency (reachability) of every rule in `pol`: `ok` is true only
 * when every rule is proved reachable (`True`); `unreachable` lists every rule
 * proved dead (`False`).
 */
export const policyAllConsistent = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<Policy.PolicyEnv<Row, Principal>, boolean>>>,
>(
  pol: Policy.Definition<Row, Principal, Rules>,
  options?: ProveOptions,
): Effect.Effect<PolicyConsistencyReport<keyof Rules & string>, SolverUnavailableError> =>
  Effect.gen(function* () {
    const names = Object.keys(pol.rules) as Array<keyof Rules & string>
    const verdicts = {} as Record<keyof Rules & string, Proof>
    const unreachable: Array<keyof Rules & string> = []
    let ok = true
    for (const name of names) {
      const rule = pol.rules[name] as Policy.RuleOf<Rules>
      const verdict = yield* policyConsistent(pol, rule, options)
      verdicts[name] = verdict
      if (Verdict.isFalse(verdict)) {
        unreachable.push(name)
        ok = false
      } else if (!Verdict.isTrue(verdict)) {
        ok = false
      }
    }
    return { ok, unreachable, verdicts }
  })
