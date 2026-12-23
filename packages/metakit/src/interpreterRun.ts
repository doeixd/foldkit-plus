/** Ambient helpers that run an expression, transition, `Fn` or policy rule on the current `Interpreter` (`@doeixd/metakit/interpreter`). */
import { Effect, Result } from 'effect'
import type * as Expr from './expr.js'
import type * as Fn from './fn.js'
import { Interpreter, type StepOutput } from './interpreterBackend.js'
import type * as Node from './node.js'
import type * as Policy from './policy.js'
import type * as Transition from './transition.js'
import { stepOptions } from './stepForeign.js'
import type * as Verdict from './verdict.js'

/** Read the foreign operation implementations registered on the current `Interpreter`. */
export const foreign: Effect.Effect<Expr.ForeignImplementations> = Effect.map(
  Effect.service(Interpreter),
  i => i.foreign,
)

/** Evaluate `expr` against `env` using the current `Interpreter`. */
export const evalExpr = <Env, A>(
  expr: Expr.Expr<Env, A>,
  env: Env,
): Effect.Effect<A | null, Node.Refusal> =>
  Effect.flatMap(Effect.service(Interpreter), i => i.eval(expr, env))

/** Partially evaluate boolean `expr` against `partial` using the current `Interpreter`. */
export const judge = <Env>(
  expr: Expr.Expr<Env, boolean>,
  partial: Expr.PartialEnv<Env>,
): Effect.Effect<Verdict.Verdict<Node.Refusal>> =>
  Effect.flatMap(Effect.service(Interpreter), i => i.judge(expr, partial))

/** Residualize `expr` against `partial` using the current `Interpreter`. */
export const residualize = <Env, A>(
  expr: Expr.Expr<Env, A>,
  partial: Expr.PartialEnv<Env>,
): Effect.Effect<Expr.Expr<Env, A>> =>
  Effect.flatMap(Effect.service(Interpreter), i => i.residualize(expr, partial))

/** Execute a transition step (returning `{ state, emitted }`) using the current `Interpreter`. */
export const step = <State, Input, Emit, Supplied>(
  transition: Transition.Transition<State, Input, Emit, Supplied>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  ...args: Transition.SuppliedArgs<Supplied>
): Effect.Effect<StepOutput<State, Emit>, Transition.Refused> => {
  // cast: a rest tuple typed by the conditional SuppliedArgs<Supplied> cannot be destructured by the checker.
  const [supplied, options] = args as unknown as readonly [Supplied, Expr.ReaderOptions | undefined]
  const given = Result.map(stepOptions(options), asked =>
    // cast: the same pair, its options read when `step` was called; where there were none a backend is told so
    options === undefined ? args : ([supplied, asked] as Transition.SuppliedArgs<Supplied>),
  )
  return Effect.flatMap(Effect.service(Interpreter), i =>
    Effect.flatMap(Effect.fromResult(given), handed => i.step(transition, state, input, ...handed)),
  )
}

/** Execute a transition (returning the next `State`) using the current `Interpreter`. */
export const run = <State, Input, Emit, Supplied>(
  transition: Transition.Transition<State, Input, Emit, Supplied>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  ...args: Transition.SuppliedArgs<Supplied>
): Effect.Effect<State, Transition.Refused> =>
  Effect.map(step(transition, state, input, ...args), s => s.state)

/** Execute a `Fn` with contract checking (`runChecked`) using the current `Interpreter`. */
export const runFn = <P extends Fn.ParamSchemas, R>(
  fn: Fn.Fn<P, R>,
  args: Fn.ParamValues<P>,
): Effect.Effect<R, Fn.FnContractError> =>
  Effect.flatMap(Effect.service(Interpreter), i => i.runFn(fn, args))

/** Evaluate `rule`, one of `policy.rules`, using the current `Interpreter`; a rule of another policy throws. */
export const allow = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<Policy.PolicyEnv<Row, Principal>, boolean>>>,
>(
  policy: Policy.Policy<Row, Principal, Rules>,
  rule: NoInfer<Policy.RuleOf<Rules>>,
  env: NoInfer<Policy.PolicyEnv<Row, Principal>>,
): Effect.Effect<boolean> =>
  Effect.flatMap(Effect.service(Interpreter), i => i.allow(policy, rule, env))
