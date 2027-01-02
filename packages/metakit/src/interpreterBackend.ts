/** The `InterpreterBackend` contract, the in-memory backend and the ambient `Interpreter` reference (`@doeixd/metakit/interpreter`). */
import { readerOptions } from './optionReads.js'
import { Context, Effect, Result } from 'effect'
import * as Expr from './expr.js'
import type * as Fn from './fn.js'
import { runChecked } from './fnRun.js'
import { askTable, EMPTY_FOREIGN } from './implementationTable.js'
import { overridden, restricted } from './implementationTableMake.js'
import { memberName } from './member.js'
import * as Node from './node.js'
import { freeze } from './platform.js'
import type * as Policy from './policy.js'
import * as Transition from './transition.js'
import { stepForeign } from './stepForeign.js'
import type * as Verdict from './verdict.js'

/** Structured observation emitted by `withObserver`. */
export type InterpreterEvent =
  | {
      readonly kind: 'eval'
      readonly backend: string
      readonly durationMs: number
      readonly ok: boolean
    }
  | {
      readonly kind: 'judge'
      readonly backend: string
      readonly durationMs: number
      readonly verdict: Verdict.Verdict<never>['_tag']
    }
  | {
      readonly kind: 'residualize'
      readonly backend: string
      readonly durationMs: number
    }
  | {
      readonly kind: 'step'
      readonly backend: string
      readonly durationMs: number
      readonly ok: boolean
    }
  | {
      readonly kind: 'runFn'
      readonly backend: string
      readonly durationMs: number
      readonly ok: boolean
    }
  | {
      readonly kind: 'allow'
      readonly backend: string
      readonly rule: string
      readonly durationMs: number
      readonly allowed: boolean
    }

/** Callback invoked by `withObserver` for every interpreter operation. */
export type InterpreterObserver = (event: InterpreterEvent) => Effect.Effect<void>

/** Result of executing one transition step. */
export interface StepOutput<State, Emit> {
  readonly state: State
  readonly emitted: ReadonlyArray<Emit>
}

/** Implementation contract for a MetaKit interpreter backend. */
export interface InterpreterBackend {
  readonly name: string
  /** Foreign operation implementations ambiently available to this backend. */
  readonly foreign: Expr.ForeignImplementations
  /** Evaluate an expression, failing with `Node.Refusal` if evaluation is refused. */
  readonly eval: <Env, A>(
    expr: Expr.Expr<Env, A>,
    env: Env,
  ) => Effect.Effect<A | null, Node.Refusal>
  /** Partially evaluate a boolean expression against a partial environment. */
  readonly judge: <Env>(
    expr: Expr.Expr<Env, boolean>,
    partial: Expr.PartialEnv<Env>,
  ) => Effect.Effect<Verdict.Verdict<Node.Refusal>>
  /** Residualize an expression against a partial environment. */
  readonly residualize: <Env, A>(
    expr: Expr.Expr<Env, A>,
    partial: Expr.PartialEnv<Env>,
  ) => Effect.Effect<Expr.Expr<Env, A>>
  /** Execute a transition (guard + writes + emissions), failing with `Transition.Refused`. */
  readonly step: <State, Input, Emit, Supplied>(
    transition: Transition.Transition<State, Input, Emit, Supplied>,
    state: NoInfer<State>,
    input: NoInfer<Input>,
    ...args: Transition.SuppliedArgs<Supplied>
  ) => Effect.Effect<StepOutput<State, Emit>, Transition.Refused>
  /** Execute a `Fn` with contract checking (`runChecked`). */
  readonly runFn: <P extends Fn.ParamSchemas, R>(
    fn: Fn.Fn<P, R>,
    args: Fn.ParamValues<P>,
  ) => Effect.Effect<R, Fn.FnContractError>
  /** Evaluate `rule`, one of `policy.rules`; a rule of another policy throws. */
  readonly allow: <
    Row,
    Principal,
    Rules extends Readonly<Record<string, Expr.Expr<Policy.PolicyEnv<Row, Principal>, boolean>>>,
  >(
    policy: Policy.Policy<Row, Principal, Rules>,
    rule: NoInfer<Policy.RuleOf<Rules>>,
    env: NoInfer<Policy.PolicyEnv<Row, Principal>>,
  ) => Effect.Effect<boolean>
  /**
   * Return a copy of this backend with `foreign` (and optionally `name` /
   * `allowlist`) updated while preserving any surrounding middleware wrappers
   * (`withTracing`, `withObserver`). A supplied allowlist only narrows access.
   */
  readonly rebind?: (options: {
    readonly name?: string | undefined
    readonly foreign: Expr.ForeignImplementations
    readonly allowlist?: ReadonlyArray<Node.ForeignOp> | undefined
  }) => InterpreterBackend
}

export interface MemoryBackendOptions {
  readonly name?: string | undefined
  readonly foreign?: Expr.ForeignImplementations | undefined
  readonly allowlist?: ReadonlyArray<Node.ForeignOp> | undefined
  readonly rewritePolicy?: Expr.ForeignRewritePolicy | undefined
}

/** The entries of `table` whose names `allowlist` holds: all of them where there is no list. */
export const filterForeign = (
  table: Expr.ForeignImplementations,
  allowlist: ReadonlySet<string> | undefined,
): Expr.ForeignImplementations =>
  allowlist === undefined
    ? askTable(table, 'Interpreter')
    : restricted(table, key => Node.isForeignAllowed(key, allowlist), 'Interpreter')

export const mergeForeign = (
  base: Expr.ForeignImplementations,
  override: Expr.ForeignImplementations | undefined,
  allowlist?: ReadonlySet<string>,
): Expr.ForeignImplementations =>
  filterForeign(
    override === undefined ? base : overridden(base, override, 'Interpreter'),
    allowlist,
  )

/** A frozen copy of the operations a sandbox lets through; one this copy did not make can take another name later, and throws. */
export const allowedOps = (ops: ReadonlyArray<Node.ForeignOp>): ReadonlyArray<Node.ForeignOp> =>
  freeze(
    [...ops].map(op => {
      const unmade = Node.unknownOp(op)
      if (unmade !== undefined) throw unmade
      return op
    }),
  )

const allowedNames = (
  ops: ReadonlyArray<Node.ForeignOp> | undefined,
): ReadonlySet<string> | undefined =>
  ops === undefined ? undefined : Node.foreignAllowlist(allowedOps(ops))

const intersectAllowlists = (
  current: ReadonlySet<string> | undefined,
  next: ReadonlySet<string> | undefined,
): ReadonlySet<string> | undefined => {
  if (current === undefined) return next
  if (next === undefined) return current
  return new Set(Array.from(next).filter(key => current.has(key)))
}

/** Construct an in-memory `InterpreterBackend` with optional ambient `foreign` implementations. */
export const makeMemoryBackend = (options?: MemoryBackendOptions): InterpreterBackend => {
  const { foreign, rewritePolicy } = readerOptions(options)
  return memoryBackendOf(
    options?.name ?? 'memory',
    foreign,
    allowedNames(options?.allowlist),
    rewritePolicy,
  )
}

const memoryBackendOf = (
  name: string,
  ambient: Expr.ForeignImplementations | undefined,
  allowlist: ReadonlySet<string> | undefined,
  rewritePolicy?: Expr.ForeignRewritePolicy | undefined,
): InterpreterBackend => {
  const foreign: Expr.ForeignImplementations = filterForeign(ambient ?? EMPTY_FOREIGN, allowlist)
  const reading: Expr.ReaderOptions = { foreign, rewritePolicy }

  return {
    name,
    foreign,
    eval: (expr, env) =>
      Effect.suspend(() => Effect.fromResult(Expr.evalResult(expr, env, reading))),
    judge: (expr, partial) => Effect.sync(() => Expr.judge(expr, partial, reading)),
    residualize: (expr, partial) => Effect.sync(() => Expr.residualize(expr, partial, reading)),
    step: <State, Input, Emit, Supplied>(
      transition: Transition.Transition<State, Input, Emit, Supplied>,
      state: NoInfer<State>,
      input: NoInfer<Input>,
      ...args: Transition.SuppliedArgs<Supplied>
    ): Effect.Effect<StepOutput<State, Emit>, Transition.Refused> => {
      // cast: a rest tuple typed by the conditional SuppliedArgs<Supplied> cannot be destructured by the checker.
      const [supplied, callerOptions] = args as unknown as readonly [
        Supplied,
        Expr.ReaderOptions | undefined,
      ]
      return Effect.flatMap(Effect.fromResult(stepForeign(callerOptions)), given => {
        const options = { foreign: mergeForeign(foreign, given, allowlist) }
        const callArgs = [supplied, options] as Transition.SuppliedArgs<Supplied>
        return Effect.fromResult(Transition.step(transition, state, input, ...callArgs))
      })
    },
    runFn: (fn, args) => Effect.suspend(() => Effect.fromResult(runChecked(fn, args, reading))),
    allow: (policy, rule, env) =>
      Effect.sync(() => {
        memberName(policy.rules, rule, 'Interpreter.allow', 'rule')
        return Result.match(Expr.evalResult(rule, env, reading), {
          onSuccess: value => value === true,
          onFailure: () => false,
        })
      }),
    rebind: next =>
      memoryBackendOf(
        next.name ?? name,
        readerOptions(next).foreign,
        intersectAllowlists(allowlist, allowedNames(next.allowlist)),
        rewritePolicy,
      ),
  }
}

/** Default in-memory backend (no foreign operations registered). */
export const memoryBackend: InterpreterBackend = makeMemoryBackend()

/**
 * The ambient MetaKit interpreter in the Effect context.
 * Defaults to `memoryBackend`; override with `Interpreter.layer(...)` or
 * middleware layers (`withForeign`, `withTracing`, `withObserver`, `withAllowlist`).
 */
export const Interpreter = Context.Reference<InterpreterBackend>('metakit/Interpreter', {
  defaultValue: () => memoryBackend,
})
