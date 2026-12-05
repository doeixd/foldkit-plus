/** The SQL lowering of integer division and remainder, which SQL computes by truncation where evaluation rounds as asked. */
import { isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import { isOnZero, isRoundingMode } from './ops/num.js'
import * as Node from './node.js'
import { q, unsupported, type InternalLowerer } from './sqlPieces.js'
import { both } from './sqlBuilders.js'

export const lowerDiv: InternalLowerer = (args, ctx) => {
  const [nNode, dNode, modeNode, onZeroNode] = args
  if (!Node.$is('Lit')(modeNode) || !isRoundingMode(modeNode.value)) {
    return unsupported('num.div: rounding mode is not a literal')
  }
  if (!Node.$is('Lit')(onZeroNode) || !isOnZero(onZeroNode.value)) {
    return unsupported('num.div: onZero policy is not a literal')
  }
  if (![nNode!, dNode!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
    return unsupported(
      'num.div needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
    )
  }
  const mode = modeNode.value
  const onZero = onZeroNode.value
  const literalDivisor =
    Node.$is('Lit')(dNode) && typeof dNode.value === 'number' && Number.isSafeInteger(dNode.value)
      ? dNode.value
      : undefined
  if (onZero === 'refuse' && (literalDivisor === undefined || literalDivisor === 0)) {
    return unsupported('num.div with a non-literal divisor requires { onZero: "null" } in SQL')
  }
  return both([nNode!, dNode!], ctx, (rawN, rawD) => {
    const wideN = ctx.dialect === 'postgres' ? q`CAST(${rawN} AS bigint)` : rawN
    const wideD = ctx.dialect === 'postgres' ? q`CAST(${rawD} AS bigint)` : rawD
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

export const lowerRem: InternalLowerer = (args, ctx) => {
  const [nNode, dNode, onZeroNode] = args
  const onZero =
    Node.$is('Lit')(onZeroNode) && isOnZero(onZeroNode.value) ? onZeroNode.value : 'refuse'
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
    return unsupported('num.rem with a non-literal divisor requires { onZero: "null" } in SQL')
  }
  return both([nNode!, dNode!], ctx, (left, right) =>
    literalDivisor !== undefined && literalDivisor !== 0
      ? q`(${left} % ${right})`
      : q`(CASE WHEN ${right} = 0 THEN NULL ELSE (${left} % ${right}) END)`,
  )
}
