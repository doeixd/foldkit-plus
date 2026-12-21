/**
 * Mutations proving the tests of `Expr.rulesOf` and the `Inspect` bounds catch
 * a lost message, path or bound:
 *   `pnpm mutate packages/metakit/test/rules.mutations.ts`
 */
const exprRules = '../src/exprRules.ts'
const rulesTests = ['packages/metakit/test/rules.test.ts']

const rule = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: rulesTests,
})

export default [
  rule(
    'rulesOf drops the message',
    exprRules,
    "      expr: wrap<S['Type'], boolean>(rule.node),\n      message: rule.message,",
    "      expr: wrap<S['Type'], boolean>(rule.node),\n      message: Option.none(),",
  ),
  rule(
    'rulesOf drops the property path',
    exprRules,
    '    rules: rules.map(rule => ({\n      at: rule.at,',
    '    rules: rules.map(rule => ({\n      at: [],',
  ),
  rule(
    "a check inside a group ignores the group's message",
    exprRules,
    'Option.orElse(Option.fromUndefinedOr(ann?.message), () => groupMessage)',
    'Option.fromUndefinedOr(ann?.message)',
  ),
  rule(
    'isBetween ignores an exclusive minimum',
    '../src/schemaNumericChecks.ts',
    "exclusiveMin: payload['exclusiveMinimum'] === true,",
    'exclusiveMin: false,',
  ),
  rule(
    'SQLite reads a truth by the word TRUE, which a column may be named',
    '../src/sqlPieces.ts',
    "  dialect === 'sqlite' ? (value ? '1' : '0') : value ? 'TRUE' : 'FALSE'",
    "  value ? 'TRUE' : 'FALSE'",
  ),
]
