const tests = ['packages/metakit/test/compiled-places.test.ts']
const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/passes/heldAsts.ts', find, replace }],
  tests,
})
export default [
  {
    name: 'a struct with no declared tag cannot carry a plain Option',
    edits: [
      {
        file: '../src/optionAmbiguity.ts',
        find: "ast.indexSignatures.length > 0 || !requiresOutsideOption(ast, 'plain')",
        replace: 'ast.indexSignatures.length > 0',
      },
    ],
    tests,
  },
  {
    name: 'all untagged structures collide with plain Options',
    edits: [
      {
        file: '../src/optionAmbiguity.ts',
        find: "ast.indexSignatures.length > 0 || !requiresOutsideOption(ast, 'plain')",
        replace: 'true',
      },
    ],
    tests,
  },

  change(
    'a compiled path includes unrelated index signatures',
    'const place = resolvePlace(member, [segment])',
    'if (SchemaAST.isObjects(member) && member.indexSignatures.length > 0) { for (const signature of member.indexSignatures) next.push(signature.type); continue } const place = resolvePlace(member, [segment])',
  ),
  change(
    'an unsupported layout is silently treated as undeclared',
    "if (place.kind === 'unsupported')",
    'if (false)',
  ),
  change(
    'the key field ignores Option declarations on a record',
    'return isOptionAst(stepAst(refuse, elements, field))',
    'return false',
  ),
  change(
    'a write of a whole keyed list is mistaken for a write inside it',
    'if (astMayBeKeyed(current)) return true',
    'if (astMayBeKeyed(stepAst(refuse, current, segment))) return true',
  ),
]
