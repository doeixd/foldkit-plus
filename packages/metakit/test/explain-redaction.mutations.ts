/**
 * Mutations for the policy soundness pass's H1: `Transition.explain` withholds
 * what a term reading a `Schema.Redacted` place evaluates to, in a part and in
 * the verdict's refusal.
 *
 * `pnpm mutate packages/metakit/test/explain-redaction.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/explain-redaction.test.ts',
  'packages/metakit/test/wire-security.test.ts',
]
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'a part whose term reads a secret shows its value',
    '../src/guardExplain.ts',
    '? Option.map(value, withholdDerived)',
    '? scrubOption(value, Option.none())',
  ),
  edit(
    'the verdict keeps its refusal detail',
    '../src/guardExplain.ts',
    'Option.isSome(witness) && readsSecret(node, new Map(), roots)',
    'false',
  ),
  edit(
    'a bare path at a secret is withheld whole instead of scrubbed by its Schema',
    '../src/guardExplain.ts',
    "Node.$is('Path')(node) && Option.isSome(nodeAst)",
    'false',
  ),
  edit(
    'a refusal derived from a secret keeps its detail',
    '../src/guardExplainRedact.ts',
    '? withholdRefusal(value)',
    '? value',
  ),
  edit(
    'every term reads a secret',
    '../src/guardExplainReadings.ts',
    'const anySecret = Object.values(roots).some(root => Option.exists(root, holdsRedacted))',
    'const anySecret = true',
  ),
  edit(
    'an opaque term is taken to read no secret',
    '../src/guardExplainReadings.ts',
    'Opaque: () => anySecret,',
    'Opaque: () => false,',
  ),
  edit(
    'a secret inside a list is not found',
    '../src/guardExplainRedact.ts',
    '(SchemaAST.isArrays(ast) && each([...ast.elements, ...ast.rest])) ||',
    '',
  ),
  edit(
    'a secret inside a recursive Schema is not found',
    '../src/guardExplainRedact.ts',
    '(SchemaAST.isSuspend(ast) && each([ast.thunk()])) ||',
    '',
  ),
  edit(
    'a secret inside a union is not found',
    '../src/guardExplainRedact.ts',
    '(SchemaAST.isUnion(ast) && each(ast.types))',
    'false',
  ),
  edit(
    'a class instance is not read by its fields',
    '../src/guardExplainRedact.ts',
    'Option.getOrElse(classFields(current), () =>',
    'Option.getOrElse(Option.none<SchemaAST.AST>(), () =>',
  ),
  edit(
    'a value a term holds is not read through the Option of its place',
    '../src/guardExplainRedact.ts',
    'Option.flatMap(optionInner(current), inner => memberAst(inner, select, seen)),',
    'Option.none(),',
  ),
  edit(
    'a declaration nothing opens is shown',
    '../src/guardExplainRedact.ts',
    'if (Option.isSome(Option.flatMap(ast, schema => memberAst(schema, unopened)))) return marker()',
    '',
  ),
]
