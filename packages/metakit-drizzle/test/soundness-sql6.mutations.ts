/**
 * Mutations for the sixth SQL soundness pass (`docs/design/metakit/probes/soundness-sql6-2026-12-11.md`, H1 to H5).
 *
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql6.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/soundness-sql6.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'H1: a field not marked absent is a presence column, whatever its kind',
    '../../metakit/src/sqlPresence.ts',
    "if (typeof field.name !== 'string' || !witnesses(field.type)) continue",
    "if (typeof field.name !== 'string' || mayHoldNoValue(field.type)) continue",
  ),
  edit(
    'H1: a declaration counts as a kind that holds a value',
    '../../metakit/src/sqlPresence.ts',
    '  SchemaAST.isString(ast) ||',
    '  SchemaAST.isDeclaration(ast) ||\n  SchemaAST.isString(ast) ||',
  ),
  edit(
    'H2: a union whose tags the database stores as one is written',
    '../../metakit/src/sqlStatements.ts',
    'if (Option.isSome(collapsed)) {',
    'if (Option.isSome(collapsed) && false) {',
  ),
  edit(
    'H2: tags are compared raw, as the step compares them',
    '../../metakit/src/sqlStatements.ts',
    'const text = Node.wellFormed(tag)',
    'const text = tag',
  ),
  edit(
    'H3: an owned fold of the name any counts as one that cannot refuse',
    '../../metakit/src/ops/kind.ts',
    '  Option.isNone(Node.ownerOf(rows.fold)) &&\n',
    '',
  ),
  {
    ...edit(
      'H3: a statement does not check its emits for a fold SQL refuses',
      '../../metakit/src/sqlStatements.ts',
      '    const refused = foldRefusalIn(node)\n    if (Option.isSome(refused)) return Result.fail(refused.value)',
      '    void node',
    ),
    survives:
      'defence in depth, asked for by the round-6 fix: since foldCannotRefuse reads the fold owner, every emit term holding an owned fold may refuse, so lowerRefusal reaches relatedRows and its foldRefusal, which refuses with the same reason; the walker guards a future path that lowers a term only in part',
  },
  edit(
    'H4: a self-relation is aliased __rel_0 whatever the tables are named',
    '../../metakit/src/sqlRender.ts',
    'while (taken.has(identKey(alias, dialect))) alias',
    'while (false) alias',
  ),
  edit(
    'H5: a CHECK writes no literal set',
    '../../metakit/src/sqlStatements.ts',
    'for (const [, rule] of literals.rules) {',
    'for (const [, rule] of literals.rules.slice(0, 0)) {',
  ),
  edit(
    'H5: a nullable literal column refuses null',
    '../../metakit/src/sqlCheckExact.ts',
    'value: mayBeNull ? [...values, null] : values',
    'value: values',
  ),
  edit(
    'H5: a literal beside a member of another kind is not named in omitted',
    '../../metakit/src/sqlCheckExact.ts',
    "if (!subsumed) omit(at, 'a union of literals and other members: its literals are not checked')",
    'void subsumed',
  ),
]
