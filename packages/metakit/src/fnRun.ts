/**
 * The checked run of `@doeixd/metakit/fn`: `runChecked` validates the parameters, `where`,
 * every intermediate obligation, the body, the return Schema and `ensures`, in that order.
 */
import { Option, Result, Schema } from 'effect'
import * as Expr from './expr.js'
import { FnContractError, type FnParts, type ParamSchemas, type ParamValues } from './fnTypes.js'

export const checkedRunner = <P extends ParamSchemas, R>(
  parts: FnParts<P, R>,
): ((rawArgs: unknown, options?: Expr.ReaderOptions) => Result.Result<R, FnContractError>) => {
  const decodeParams = Schema.decodeUnknownResult(parts.paramsSchema)
  const checkReturn = Option.map(parts.returnSchema, s => Schema.is(s))
  const obligationChecks = parts.obligations.map(ob => ({
    ob,
    checkSchema: Option.map(ob.schema, s => Schema.is(s)),
  }))

  return (rawArgs, options) => {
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
        if (Expr.evaluate(w, paramsVal, options) !== true) {
          return Result.fail(
            new FnContractError({ phase: 'where', detail: 'precondition did not hold' }),
          )
        }
      } catch (cause) {
        return Result.fail(new FnContractError({ phase: 'where', detail: String(cause), cause }))
      }
    }
    for (const { ob, checkSchema } of obligationChecks) {
      if (Option.isSome(ob.when)) {
        try {
          if (Expr.evaluate(ob.when.value, paramsVal, options) !== true) continue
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
      let interVal: unknown
      try {
        interVal = Expr.evaluate(ob.expr, paramsVal, options)
      } catch (cause) {
        return Result.fail(
          new FnContractError({
            phase: 'body',
            detail: `intermediate expression "${ob.label}" refused: ${String(cause)}`,
            cause,
          }),
        )
      }
      if (Option.isSome(checkSchema) && !checkSchema.value(interVal)) {
        return Result.fail(
          new FnContractError({
            phase: ob.kind === 'param' ? 'params' : 'returns',
            detail: `intermediate ${ob.kind} Schema validation failed for "${ob.label}"`,
          }),
        )
      }
      for (const e of ob.ensures) {
        try {
          if (Expr.evaluate(e, { params: paramsVal, result: interVal }, options) !== true) {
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
    let result: R
    try {
      result = Expr.evaluate(parts.body, paramsVal, options)
    } catch (cause) {
      return Result.fail(new FnContractError({ phase: 'body', detail: String(cause), cause }))
    }
    if (Option.isSome(checkReturn) && !checkReturn.value(result)) {
      return Result.fail(
        new FnContractError({
          phase: 'returns',
          detail: 'return value failed return Schema validation',
        }),
      )
    }
    for (const e of parts.ensuresClauses) {
      try {
        if (Expr.evaluate(e, { params: paramsVal, result }, options) !== true) {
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
