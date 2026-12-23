/**
 * Each fix of #709 items 1, 2, 3, 5, 6 and 10 reverted, killed by
 * `sql-review-709a.test.ts`; those on a shape row 78 now names are killed by
 * the SQL sweep alone as well. Item 8 is the integer cast `literal` gives a
 * number on SQLite (`sqlPieces.ts`), whose mutations sit with item 17's:
 *   `pnpm mutate packages/metakit/test/sql-review-709a.mutations.ts`
 */
import { loweringHolding } from './sqlModules.js'

const review = 'packages/metakit/test/sql-review-709a.test.ts'
const sweep = 'packages/metakit-drizzle/test/sql-shapes.test.ts'

const needleKind = 'const kind = operandKind(node)'

const fixes: ReadonlyArray<
  readonly [name: string, find: string, replace: string, shape?: 'swept']
> = [
  [
    '1: a needle a call computes is of no known kind',
    needleKind,
    "const kind = Node.$is('Call')(node) && node.op.returns === 'operand' ? 'unknown' : operandKind(node)",
    'swept',
  ],
  [
    '3: a literal union of text is not compared as text',
    needleKind,
    "const kind = Node.$is('Path')(node) && Option.exists(node.ast, ast => membersDroppingChecks(ast).some(SchemaAST.isLiteral)) ? 'unknown' : operandKind(node)",
    'swept',
  ],
  ["2: a list element's NUL is not screened", '...(hazards.nul ? [', '...(false ? ['],
  [
    '5: a non-finite needle is not screened',
    '      ...nonFiniteScreens(ctx.dialect, [[args[1]!, value]]),\n',
    '',
    'swept',
  ],
  [
    "5: Postgres does not screen a list's non-finite element",
    'const elementRefuses = hazards.nonFinite\n',
    'const elementRefuses = false\n',
  ],
  [
    "5: SQLite does not screen a list's non-finite element",
    '...(hazards.nonFinite ? [',
    '...(false ? [',
  ],
  [
    '6: text elements are compared by bytes alone',
    "return q`${type} = 'text' AND (${element} = ${needle} OR",
    "return q`${type} = 'text' AND (${element} = ${needle} OR FALSE AND",
    'swept',
  ],
  [
    '6: GLOB alone reads U+FFFE as U+FFFD',
    'AND ${nonCharactersApart(element)} GLOB ${globLiteral(nonCharactersApart(needle))}',
    '',
  ],
  [
    "10: a template literal's text is not screened for NUL",
    '(SchemaAST.isTemplateLiteral(member) && member.parts.some(astMayHoldNul)) ||',
    '',
  ],
]

export default fixes.flatMap(([name, find, replace, shape]) => {
  const edits = [{ file: loweringHolding(find), find, replace }]
  return [
    { name, edits, tests: [review] },
    ...(shape === 'swept' ? [{ name: `${name}, in row 78's sweep`, edits, tests: [sweep] }] : []),
  ]
})
