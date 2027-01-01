/**
 * What this package made, believed from the record alone, broken in turn:
 * `pnpm mutate packages/entity/test/forged-operand.mutations.ts`.
 */
const tests = ['packages/entity/test/forged-operand.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
const proof = "  typeof value === 'object' && value !== null && kinds.get(value) === kind\n"

export default [
  edit(
    'operand: data that claims to be an expression is taken as a constant',
    'expr/operand.ts',
    '  refuseClaim(value)\n',
    '',
  ),
  edit(
    'made: a `_tag` is believed again',
    'made.ts',
    proof,
    "  typeof value === 'object' && value !== null && (kinds.get(value) === kind || (value as { _tag?: string })._tag?.toLowerCase() === kind)\n",
  ),
  edit(
    'made: a mark is believed again',
    'made.ts',
    proof,
    "  typeof value === 'object' && value !== null && (kinds.get(value) === kind || (kind === 'entity' && EntityTypeId in value))\n",
  ),
  edit(
    'made: a claim is let through as a constant',
    'made.ts',
    '  if (kind !== undefined) throw',
    '  if (false) throw',
  ),
  edit(
    'made: a changed member keeps no proof',
    'made.ts',
    '  return enroll(kind, { ...member, ...changes })',
    '  return Object.freeze({ ...member, ...changes })',
  ),
  edit(
    'collation: a name is taken unchecked',
    'collation.ts',
    'Locale: named => locale(named.locale)',
    'Locale: named => named',
  ),
  edit('collation: a list is a name', 'collation.ts', "typeof locale !== 'string' || ", ''),
  edit(
    'collation: an inherited name is a tag',
    'collation.ts',
    'Object.hasOwn(tags, value._tag)',
    'value._tag in tags',
  ),
  edit(
    'judge: a predicate is read as given',
    'reading.ts',
    'exprs.map(nodeOf)',
    'exprs.map(expr => expr.node)',
  ),
  edit(
    'query: inspect ownership before checking the predicate',
    'expr/query.ts',
    '    predicates.forEach(nodeOf)\n',
    '',
  ),
  edit(
    'query: a copy of a query is evaluated',
    'expr/query.ts',
    "  const { where, orderBy } = asMade('query', 'Query.dependencies', self)",
    '  const { where, orderBy } = self',
  ),
  edit(
    'order: compareRows believes its terms',
    'rowOrder.ts',
    "  for (const each of terms) asMade('term', 'compareRows', each)\n",
    '',
  ),
  edit(
    'order: a chosen order takes any sort',
    'expr/order.ts',
    'if (Option.isNone(inputKeyOf(nodeOf(sort))))',
    'if (false)',
  ),
  edit(
    'context: a spelled viewer is the viewer',
    'context.ts',
    '): Option.Option<string | number | null> => {\n  nodeOf(term) // throws for a term not made here\n',
    '): Option.Option<string | number | null> => {\n',
  ),
]
