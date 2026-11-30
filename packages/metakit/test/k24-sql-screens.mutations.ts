/**
 * K24 (#678) mutations proving `k24-sql-screens.test.ts` catches each dropped
 * refusal guard and each spurious guard on a column whose Schema already rules
 * out the refusal:
 *   `pnpm mutate packages/metakit/test/k24-sql-screens.mutations.ts`
 */
import { loweringHolding } from './sqlModules.js'

const tests = ['packages/metakit/test/k24-sql-screens.test.ts']

const screens = [...tests, 'packages/metakit/test/sql-absorbed-refusal.test.ts']

const mutation = (name: string, find: string, replace: string, files = tests) => ({
  name,
  edits: [{ file: loweringHolding(find), find, replace }],
  tests: files,
})

export default [
  mutation(
    'the arithmetic operand safe-range guard is dropped',
    'const safeOperand = (dialect: SqlDialect, node: Node.Node, sql: Sql): Sql =>\n  isBoundedSafe(node) ? sql : clampSafe(dialect, sql)',
    'const safeOperand = (_dialect: SqlDialect, _node: Node.Node, sql: Sql): Sql => sql',
  ),
  mutation(
    'the SQLite NUL guard is dropped',
    "    if (screen.nul && dialect === 'sqlite' && mayHoldNul(node)) {",
    '    if (false) {',
    screens,
  ),
  mutation(
    'the Postgres NaN guard is dropped',
    "    if (screen.nan && dialect === 'postgres' && mayBeNaN(node)) {",
    '    if (false) {',
    screens,
  ),
  mutation(
    'the NUL guard is also applied to Text.schema columns',
    '(SchemaAST.isString(member) && !isText(member)) ||',
    'SchemaAST.isString(member) ||',
  ),
  mutation(
    'the NaN guard is also applied to Schema.Finite and Schema.Int columns',
    'present(value).some(member => SchemaAST.isNumber(member) && !isFiniteNumber(member)),',
    'present(value).some(member => SchemaAST.isNumber(member)),',
  ),
  mutation(
    'the Match NUL guard is dropped',
    "                      q`(CASE ${target} ${joined(arms, ' ')}${e} END)`,\n                      { nul: true, nan: false },",
    "                      q`(CASE ${target} ${joined(arms, ' ')}${e} END)`,\n                      { nul: false, nan: false },",
  ),
  mutation(
    'the numeric order NaN guard is dropped',
    '              q`(${left} ${operator} ${right})`,\n              { nul: false, nan: true },',
    '              q`(${left} ${operator} ${right})`,\n              { nul: false, nan: false },',
  ),
  mutation(
    'eq.among against an empty list is guarded instead of FALSE',
    '        Result.map(inner.lower(args[0]!), () => q`FALSE`),',
    '        Result.map(inner.lower(args[0]!), needle => guardOperands(ctx.dialect, [[args[0]!, needle]], q`FALSE`, { nul: true, nan: true })),',
  ),
]
