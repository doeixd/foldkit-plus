/**
 * The checked run of `@doeixd/metakit/fn`: `runChecked` validates the parameters, `where`,
 * every intermediate obligation, the body, the return Schema and `ensures`, in that order.
 */
import { nodeOf } from './term.js'
import { Option, Result, Schema } from 'effect'
import * as Expr from './exprRead.js'
import { type AskedOptions, checkReaderOptions } from './optionReads.js'
import {
  FnContractError,
  type Fn,
  type FnObligation,
  type FnParts,
  type ParamSchemas,
  type ParamValues,
} from './fnTypes.js'
import { isRefusal } from './nodeOps.js'
import { evaluateWith } from './ops/eval.js'
import type { Expr as ExprType } from './path.js'
import { NothingStood } from './placeBefore.js'
import { givenTo } from './termValue.js'
import { holdWrite } from './writeHoldRun.js'
import { resultPlanOf } from './writeHoldsOf.js'

type Runner = (rawArgs: unknown, options?: Expr.ReaderOptions) => Result.Result<unknown, unknown>

// The decoders and checks are built once per function, on its first run.
const runners = new WeakMap<object, Runner>()

/**
 * Run `fn` over `args`, checking the parameters' Schemas, `where`, every
 * intermediate obligation, the body, `returns` and `ensures`, in that order:
 * the result, or `Result.fail(FnContractError)` naming the phase that failed.
 *
 * A result `returns` declares is given as that Schema stores it, as a write to a place of it is: a
 * record read from the parameters keeps a key it left out, an `undefined` and an `Option`. With no
 * `returns` it is what `Expr.evaluate` gives of the body, in which those are null.
 */
export const runChecked = <P extends ParamSchemas, R>(
  fn: Fn<P, R>,
  args: unknown,
  options?: Expr.ReaderOptions,
): Result.Result<R, FnContractError> => {
  let runner = runners.get(fn)
  if (runner === undefined) {
    runner = checkedRunner(fn)
    runners.set(fn, runner)
  }
  // cast: the runner cached for `fn` was built from `fn`'s own parts
  return runner(args, options) as Result.Result<R, FnContractError>
}

/** `runChecked`, throwing the `FnContractError` where a contract does not hold. */
export const run = <P extends ParamSchemas, R>(
  fn: Fn<P, R>,
  args: NoInfer<ParamValues<P>>,
  options?: Expr.ReaderOptions,
): R => Result.getOrThrow(runChecked(fn, args, options))

/**
 * How the value of `expr` is taken: where `schema` declares it, that Schema's place is given it as
 * a write gives a place one, and it is what the place stores, failed where the Schema refuses that;
 * else it is what `Expr.evaluate` gives. It throws the refusal of the term itself.
 */
const taken = <Env>(expr: ExprType<Env, unknown>, schema: FnObligation<Env>['schema']) => {
  if (Option.isNone(schema)) {
    return (env: Env, asked: AskedOptions): Result.Result<unknown, unknown> =>
      Result.succeed(Expr.evaluate(expr, env, asked))
  }
  const plan = Option.map(resultPlanOf(schema.value.ast), ({ writeHolds }) => writeHolds)
  const place = Option.flatMap(plan, each => each.place)
  const takes = Schema.is(schema.value)
  return (env: Env, asked: AskedOptions): Result.Result<unknown, unknown> => {
    const given = givenTo(evaluateWith(asked.foreign)(nodeOf(expr), env, 'term'), place, undefined)
    if (isRefusal(given)) throw given
    const held = holdWrite(given, NothingStood, undefined, Option.getOrUndefined(plan))
    return !isRefusal(held) && takes(held) ? Result.succeed(held) : Result.fail(held)
  }
}

/** What a place said of a value it could not store, for the detail of the contract that asked. */
const refusedAs = (held: unknown): string => (isRefusal(held) ? `: ${held.detail}` : '')

const checkedRunner = <P extends ParamSchemas, R>(
  parts: FnParts<P, R>,
): ((rawArgs: unknown, options?: Expr.ReaderOptions) => Result.Result<R, FnContractError>) => {
  const decodeParams = Schema.decodeUnknownResult(parts.paramsSchema)
  const takeResult = taken(parts.body, parts.returnSchema)
  const obligationChecks = parts.obligations.map(ob => ({ ob, take: taken(ob.expr, ob.schema) }))

  return (rawArgs, options) => {
    const asked = checkReaderOptions(options)
    if (!asked.ok) {
      // No clause of the contract is at fault, and no part of the function runs.
      const cause = asked.refusal
      return Result.fail(new FnContractError({ phase: 'body', detail: String(cause), cause }))
    }
    const decoded = decodeParams(rawArgs)
    if (Result.isFailure(decoded)) {
      return Result.fail(
        new FnContractError({
          phase: 'params',
          detail: String(decoded.failure),
          cause: decoded.failure,
        }),
      )
    }
    const paramsVal = decoded.success as ParamValues<P>
    for (const w of parts.whereClauses) {
      try {
        if (Expr.evaluate(w, paramsVal, asked) !== true) {
          return Result.fail(
            new FnContractError({ phase: 'where', detail: 'precondition did not hold' }),
          )
        }
      } catch (cause) {
        return Result.fail(new FnContractError({ phase: 'where', detail: String(cause), cause }))
      }
    }
    for (const { ob, take } of obligationChecks) {
      if (Option.isSome(ob.when)) {
        try {
          if (Expr.evaluate(ob.when.value, paramsVal, asked) !== true) continue
        } catch (cause) {
          return Result.fail(
            new FnContractError({
              phase: 'where',
              detail: `obligation guard "${ob.label}" failed: ${String(cause)}`,
              cause,
            }),
          )
        }
      }
      let interVal: Result.Result<unknown, unknown>
      try {
        interVal = take(paramsVal, asked)
      } catch (cause) {
        return Result.fail(
          new FnContractError({
            phase: 'body',
            detail: `intermediate expression "${ob.label}" refused: ${String(cause)}`,
            cause,
          }),
        )
      }
      if (Result.isFailure(interVal)) {
        return Result.fail(
          new FnContractError({
            phase: ob.kind === 'param' ? 'params' : 'returns',
            detail: `intermediate ${ob.kind} Schema validation failed for "${ob.label}"${refusedAs(interVal.failure)}`,
          }),
        )
      }
      for (const e of ob.ensures) {
        try {
          if (Expr.evaluate(e, { params: paramsVal, result: interVal.success }, asked) !== true) {
            return Result.fail(
              new FnContractError({
                phase: 'ensures',
                detail: `intermediate postcondition failed for "${ob.label}"`,
              }),
            )
          }
        } catch (cause) {
          return Result.fail(
            new FnContractError({
              phase: 'ensures',
              detail: `intermediate postcondition "${ob.label}" failed: ${String(cause)}`,
              cause,
            }),
          )
        }
      }
    }
    let gave: Result.Result<unknown, unknown>
    try {
      gave = takeResult(paramsVal, asked)
    } catch (cause) {
      return Result.fail(new FnContractError({ phase: 'body', detail: String(cause), cause }))
    }
    if (Result.isFailure(gave)) {
      return Result.fail(
        new FnContractError({
          phase: 'returns',
          detail: `return value failed return Schema validation${refusedAs(gave.failure)}`,
          ...(isRefusal(gave.failure) ? { cause: gave.failure } : {}),
        }),
      )
    }
    // cast: what the declared Schema takes, or with none what the body gives
    const result = gave.success as R
    for (const e of parts.ensuresClauses) {
      try {
        if (Expr.evaluate(e, { params: paramsVal, result }, asked) !== true) {
          return Result.fail(
            new FnContractError({ phase: 'ensures', detail: 'postcondition did not hold' }),
          )
        }
      } catch (cause) {
        return Result.fail(new FnContractError({ phase: 'ensures', detail: String(cause), cause }))
      }
    }
    return Result.succeed(result)
  }
}
