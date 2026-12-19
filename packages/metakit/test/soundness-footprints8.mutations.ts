/**
 * The root of an expression is what it was built over (eighth soundness pass, M1), broken in turn:
 * `pnpm mutate packages/metakit/test/soundness-footprints8.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-footprints8.test.ts']

const edit = (name: string, find: string, replace: string, file = '../src/footprintRoot.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'readsOf takes the root from the kind of `over` and checks no read',
    "  return readsAt(expr.node, rootOver('Graph.readsOf', expr.node, over))",
    '  return readsAt(expr.node, Schema.isSchema(over) ? Root.State : Root.Env)',
  ),
  edit(
    'a read built from a Schema is not held to the state Schema given',
    '        : isAnchoredAt(over.ast, anchor.at, anchor.ast)',
    '        : true',
  ),
  edit(
    'a read built from raw segments is not held to a field of the state',
    '        ? segments.length === 0 || fieldAsts(over.ast, segments[0]!).length > 0',
    '        ? true',
  ),
  edit(
    'a read built from a Schema matches any Schema at its place',
    '    .includes(ast)',
    '    .length > 0',
  ),
  edit(
    'a field of one member of a union is no field',
    '  if (SchemaAST.isUnion(current)) return current.types.flatMap(member => fieldAsts(member, name))\n',
    '',
  ),
  edit(
    'a read under the `state` slice is not held to the slice Schema',
    "              slice !== 'state' ||",
    '              true ||',
  ),
  edit(
    'a read of a slice the record does not hold is let through',
    '            schema !== undefined &&\n            (anchor === undefined ||',
    '            (schema === undefined ||\n              anchor === undefined ||',
  ),
  edit(
    'an opaque term is not checked by what it declares',
    '        for (const segments of Option.getOrElse(reads, () => [])) each(segments, undefined)',
    '        void reads',
  ),
  edit('a fold is checked by its body only', '        visit(Node.rowsSource(rows.over))\n', ''),
  edit(
    'a branch is checked by its condition only',
    '      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),',
    '      If: ({ cond }) => visit(cond),',
  ),
  edit(
    'a match is checked by what it matches on only',
    '        for (const [, arm] of cases) visit(arm)\n',
    '',
  ),
  edit(
    'Graph.access checks no path',
    "  refuseMixed('Graph.access', reads.root, pathRoot(path, over))",
    "  refuseMixed('Graph.access', reads.root, reads.root)",
    '../src/footprint.ts',
  ),
]
