/** The SQL lowering of integer division and remainder, which SQL computes by truncation where evaluation rounds as asked. */
import { Result } from 'effect'
import { isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import { isOnZero, isRoundingMode, type OnZero } from './ops/num.js'
import * as Node from './node.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { q, type Sql, unsupported } from './sqlPieces.js'
import type { CheckedLowerer } from './sqlOperandKinds.js'
import { both } from './sqlBuilders.js'

const readOnZero = (
  id: 'num.div' | 'num.rem',
  onZeroNode: Node.Node | undefined,
  allowOmitted: boolean,
): Result.Result<OnZero, LowerUnsupportedError> => {
  if (allowOmitted && onZeroNode === undefined) return Result.succeed('refuse')
  if (Node.$is('Lit')(onZeroNode) && isOnZero(onZeroNode.value)) {
    return Result.succeed(onZeroNode.value)
  }
  return unsupported(`${id}: onZero policy is not a literal`, onZeroNode)
}

export const lowerDiv: CheckedLowerer<'num.div'> = ({ args }, ctx) => {
  const [nNode, dNode, modeNode, onZeroNode] = args
  if (!Node.$is('Lit')(modeNode)) {
    return unsupported('num.div: rounding mode is not a literal', modeNode)
  }
  if (!isRoundingMode(modeNode.value)) {
    return unsupported(
      `num.div: ${JSON.stringify(modeNode.value)} is not a rounding mode`,
      modeNode,
    )
  }
  const onZeroResult = readOnZero('num.div', onZeroNode, false)
  if (Result.isFailure(onZeroResult)) return Result.fail(onZeroResult.failure)
  if (![nNode!, dNode!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
    return unsupported(
      'num.div needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
    )
  }
  const mode = modeNode.value
  const onZero = onZeroResult.success
  const literalDivisor =
    Node.$is('Lit')(dNode) && typeof dNode.value === 'number' && Number.isSafeInteger(dNode.value)
      ? dNode.value
      : undefined
  if (onZero === 'refuse' && (literalDivisor === undefined || literalDivisor === 0)) {
    return unsupported(
      'num.div with a non-literal divisor requires { onZero: "null" } in SQL',
      dNode,
    )
  }
  return both([nNode!, dNode!], ctx, (rawN, rawD) => {
    // A remainder and a divisor add up past 2^53, where a float (SQLite's `real` column) rounds.
    const wide = (raw: Sql) =>
      ctx.dialect === 'postgres' ? q`CAST(${raw} AS bigint)` : q`CAST(${raw} AS INTEGER)`
    const wideN = wide(rawN)
    const wideD = wide(rawD)
    const n =
      literalDivisor !== undefined && literalDivisor > 0
        ? wideN
        : q`(CASE WHEN ${wideD} < 0 THEN (- ${wideN}) ELSE ${wideN} END)`
    const d =
      literalDivisor !== undefined && literalDivisor > 0
        ? wideD
        : q`(CASE WHEN ${wideD} < 0 THEN (- ${wideD}) ELSE ${wideD} END)`
    const r = q`(((${n} % ${d}) + ${d}) % ${d})`
    const qFloor = q`((${n} - ${r}) / ${d})`
    const body =
      mode === 'floor'
        ? qFloor
        : mode === 'ceiling'
          ? q`(${qFloor} + (CASE WHEN ${r} = 0 THEN 0 ELSE 1 END))`
          : mode === 'toward-zero'
            ? q`((${n} - (${n} % ${d})) / ${d})`
            : mode === 'half-even'
              ? q`(${qFloor} + (CASE WHEN (2 * ${r}) > ${d} THEN 1 WHEN (2 * ${r}) = ${d} AND (${qFloor} % 2) != 0 THEN 1 ELSE 0 END))`
              : q`(${qFloor} + (CASE WHEN (2 * ${r}) > ${d} THEN 1 WHEN (2 * ${r}) = ${d} AND ${n} >= 0 THEN 1 ELSE 0 END))`
    if (literalDivisor !== undefined && literalDivisor !== 0) return body
    return q`(CASE WHEN ${wideD} = 0 THEN NULL ELSE ${body} END)`
  })
}

export const lowerRem: CheckedLowerer<'num.rem'> = ({ args }, ctx) => {
  const [nNode, dNode, onZeroNode] = args
  const onZeroResult = readOnZero('num.rem', onZeroNode, true)
  if (Result.isFailure(onZeroResult)) return Result.fail(onZeroResult.failure)
  const onZero = onZeroResult.success
  if (![nNode!, dNode!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
    return unsupported(
      'num.rem needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
    )
  }
  const literalDivisor =
    Node.$is('Lit')(dNode) && typeof dNode.value === 'number' && Number.isSafeInteger(dNode.value)
      ? dNode.value
      : undefined
  if (onZero === 'refuse' && (literalDivisor === undefined || literalDivisor === 0)) {
    return unsupported(
      'num.rem with a non-literal divisor requires { onZero: "null" } in SQL',
      dNode,
    )
  }
  return both([nNode!, dNode!], ctx, (left, right) =>
    literalDivisor !== undefined && literalDivisor !== 0
      ? q`(${left} % ${right})`
      : q`(CASE WHEN ${right} = 0 THEN NULL ELSE (${left} % ${right}) END)`,
  )
}
