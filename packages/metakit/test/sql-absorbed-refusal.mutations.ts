/**
 * Decisions 24 and 24a and W2 review findings 6 and 10:
 *   `pnpm mutate packages/metakit/test/sql-absorbed-refusal.mutations.ts`
 */
import { loweringHolding } from './sqlModules.js'

const d24Tests = ['packages/metakit/test/sql-absorbed-refusal.test.ts']
const findingsTests = ['packages/metakit/test/w2-r2-sql.test.ts']

const lowerMut = (
  name: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string> = d24Tests,
  survives?: string,
) => ({
  name,
  edits: [{ file: loweringHolding(find), find, replace }],
  tests,
  ...(survives === undefined ? {} : { survives }),
})

export default [
  lowerMut(
    'lower absorbing operators without their refusal CASE',
    'return Result.map(write(inner), body => nullOnRefusal(combineChecks(checks), body))',
    'return write(inner)',
  ),
  lowerMut(
    'skip the contract guard refusal when its condition fails',
    ' THEN ${falseIfNull(guarded.value)} ELSE TRUE END)`',
    ' THEN ${falseIfNull(guarded.value)} ELSE FALSE END)`',
  ),
  lowerMut(
    'refuse by name again for a strict operator with a refusable operand',
    '      if (!propagates) return Option.none()',
    "      if (!propagates || op.nulls === 'strict') return Option.none()",
    ['packages/remote-drizzle/test/conformance.test.ts'],
  ),
  lowerMut(
    'lose refusal propagation through integer division',
    "      const integerDivision =\n        (op.id === 'num.div' || op.id === 'num.rem') && integerDivisionSafe(op.id, args)",
    '      const integerDivision = false',
  ),
  lowerMut(
    'fold a non-finite numeric contribution without testing it',
    '  const needNonFinite = numeric && mayBeNaN(node)',
    '  const needNonFinite = false',
    d24Tests,
    'the contribution is already screened for a non-finite value, by its column read and by the single emitter of its result; a stored NaN or Infinity, a sum over it and a square that overflows all stay refused without this step, which looks removable',
  ),
  lowerMut(
    'test for infinity with an absolute value that overflows on int64 minimum',
    'q`(${sql} IN (${infinity}, -${infinity}))`',
    'q`(abs(${sql}) = ${infinity})`',
  ),
  lowerMut(
    'drop bool.and absorbed-refusal check outside truth',
    "    return absorb('bool.and', checked, ctx, inner =>",
    "    return absorb('bool.and', [], ctx, inner =>",
  ),
  lowerMut(
    'drop bool.or absorbed-refusal check outside falsity',
    "    return absorb('bool.or', checked, ctx, inner =>",
    "    return absorb('bool.or', [], ctx, inner =>",
  ),
  lowerMut(
    'drop eq.is absorbed-refusal check',
    "    absorb('eq.is', checked.args, ctx, inner =>",
    "    absorb('eq.is', [], ctx, inner =>",
  ),
  lowerMut(
    'drop eq.in absorbed-refusal check',
    "    return absorb('eq.in', [args[0]!], ctx, inner =>",
    "    return absorb('eq.in', [], ctx, inner =>",
  ),
  lowerMut(
    'drop null.isNull absorbed-refusal check',
    "        : absorb('null.isNull', read, ctx, inner =>",
    "        : absorb('null.isNull', [], ctx, inner =>",
  ),
  lowerMut(
    'drop null.coalesce absorbed-refusal check',
    "      absorb('null.coalesce', [args[0]!], ctx, inner =>",
    "      absorb('null.coalesce', [], ctx, inner =>",
  ),
  lowerMut(
    'drop fallback Match absorbed-refusal check',
    "  return absorb('match', Option.isSome(otherwise) ? [on] : [], ctx, inner =>",
    "  return absorb('match', [], ctx, inner =>",
  ),
  lowerMut(
    'drop rows any/every absorbed-refusal check outside truth',
    "    ctx.covered || (quantified && ctx.observe === 'truth')",
    '    ctx.covered || quantified',
  ),
  lowerMut(
    'drop rows fold where absorbed-refusal check',
    "    ctx.covered || (quantified && ctx.observe === 'truth')",
    "    ctx.covered || !quantified || ctx.observe === 'truth'",
  ),
  lowerMut(
    'drop rows fold value absorbed-refusal check',
    "  const valueCheck =\n    ctx.covered || quantified\n      ? Result.succeed([])\n      : bodyCheck(\n          rows.value,\n          numericFold(rows.fold.id) ||\n            (related.fold === 'countDistinct' && (valKind === 'number' || valKind === 'unknown')),\n          related.fold === 'countDistinct' && (valKind === 'text' || valKind === 'unknown'),\n        )",
    '  const valueCheck = Result.succeed([])',
  ),
  lowerMut(
    'bool.not keeps observation context instead of flipping truth/falsity',
    '    Result.map(ctx.lower(args[0]!, flipObserve(ctx.observe)), inner => q`(NOT ${inner})`),',
    '    Result.map(ctx.lower(args[0]!, ctx.observe), inner => q`(NOT ${inner})`),',
  ),
  {
    name: 'swap bool.and and bool.or polarity exemptions',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: "    if (ctx.observe === 'truth') {\n      return Result.flatMap(ctx.lower(args[0]!, 'truth'), left =>\n        Result.map(ctx.lower(args[1]!, 'truth'), right => q`(${left} AND ${right})`),\n      )\n    }",
        replace:
          "    if (ctx.observe === 'falsity') {\n      return Result.flatMap(ctx.lower(args[0]!, 'falsity'), left =>\n        Result.map(ctx.lower(args[1]!, 'falsity'), right => q`(${left} AND ${right})`),\n      )\n    }",
      },
      {
        file: '../src/sqlOperators.ts',
        find: "    if (ctx.observe === 'falsity') {\n      return Result.flatMap(ctx.lower(args[0]!, 'falsity'), left =>\n        Result.map(ctx.lower(args[1]!, 'falsity'), right => q`(${left} OR ${right})`),\n      )\n    }",
        replace:
          "    if (ctx.observe === 'truth') {\n      return Result.flatMap(ctx.lower(args[0]!, 'truth'), left =>\n        Result.map(ctx.lower(args[1]!, 'truth'), right => q`(${left} OR ${right})`),\n      )\n    }",
      },
    ],
    tests: d24Tests,
  },
  {
    name: 'pass value context at lowerWhere (toWhere)',
    edits: [
      {
        file: '../src/sql.ts',
        find: "=> fragment(expr, options, 'truth')",
        replace: "=> fragment(expr, options, 'value')",
      },
    ],
    tests: d24Tests,
  },
  lowerMut(
    'drop finding 6 Postgres CASE arm casts',
    "const typedArm = (dialect: SqlDialect, node: Node.Node, sql: Sql): Sql => {\n  if (dialect !== 'postgres' || !Node.$is('Lit')(node)) return sql",
    'const typedArm = (_dialect: SqlDialect, _node: Node.Node, sql: Sql): Sql => {\n  return sql\n  if (false) return sql',
    findingsTests,
    'a number or boolean literal already carries its own cast (Value cast: operand), and Postgres types two untyped text arms as text, so typedArm only casts again',
  ),
  lowerMut(
    'drop finding 10 SQLite text NUL screen',
    '  ctx.covered ? body : guardOperands(ctx.dialect, operands, body, { nul: true, nan: false })',
    '  body',
    findingsTests,
  ),
]
