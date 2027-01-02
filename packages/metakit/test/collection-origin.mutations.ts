const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/collection-origin.test.ts'],
})
export default [
  each(
    'a collection can claim an Option representation',
    'absenceShape',
    '!collectionParser(current) &&',
    '',
  ),
  each(
    'an Option representation is read by property access',
    'absenceShape',
    "ownValue(ownValue(current.annotations, 'representation'), 'id')",
    'current.annotations?.representation?.id',
  ),
  each(
    'rebuilt suspended members lose type recognition',
    'collectionOrigin',
    'origin.remember(projected)',
    '',
  ),
  each(
    'an own traversal decides a rebuilt collection member',
    'collectionOrigin',
    "hasOwn(node, 'recur') ||",
    '',
  ),
  each(
    'copied annotation need not be the factory object',
    'collectionOrigin',
    'if (annotation !== origin.collection.info) return undefined',
    '',
  ),
  each(
    'parameter substitution passes as an ordinary refinement',
    'collectionOrigin',
    'actual === member || actual === projected',
    'true',
  ),
  each(
    'the type projection loses the declaration',
    'collectionOrigin',
    ' || actual === projected',
    '',
  ),
  each(
    'an absent annotation suppresses the check',
    'collectionOrigin',
    'const registered = origins.get(ast.run)',
    'if (ast.annotations === undefined) return undefined\n  const registered = origins.get(ast.run)',
  ),
  each('the set descriptor stays mutable', 'setHeld', 'const info = freeze({', 'const info = ({'),
  each(
    'the keyed descriptor stays mutable',
    'ops/arrKeyed',
    'const info = freeze({',
    'const info = ({',
  ),
  each(
    'a rebuilt check loses its collection origin',
    'collectionOrigin',
    '  origin.remember(child)',
    '',
  ),
  each(
    'history trusts an apparent set without a local proof',
    'historyRedactedMarkers',
    'checkedSet(ast, elemAst)',
    'ast',
  ),
  each(
    'history lets a rejecting parser shed its validation',
    'setHeld',
    'parse ??= Reflect.apply(run, source, [typeParameters])',
    'parse ??= schema.ast.run(schema.ast.typeParameters)',
  ),
  each(
    'history passes the surrogate as parser self',
    'setHeld',
    'return parse(input, source, options)',
    'return parse(input, _self, options)',
  ),
  each(
    'history ignores the original set checks',
    'setHeld',
    '    source.checks,',
    '    undefined,',
  ),
  each(
    'history trusts a permissive parser for an ordinary object',
    'setHeld',
    'isOf(input, setProto)',
    'true',
  ),
  {
    name: 'a keyed hold reopens the declaration to get its row',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: 'import { resolvePlace, setListOf }',
        replace: 'import { keyedListOf, resolvePlace, setListOf }',
      },
      {
        file: '../src/writeHoldsOf.ts',
        find: 'keyed.list.rest.length === 1',
        replace: 'Option.isSome(keyedListOf(ast)) && keyed.list.rest.length === 1',
      },
    ],
    tests: ['packages/metakit/test/collection-origin.test.ts'],
  },
  each(
    'stripped set parser passes as a raw set in history',
    'collectionOrigin',
    'const info = declaredSetInfoOf(ast)',
    'const info = undefined',
  ),
  each(
    'the receiver lets a declaration rewrite its own member',
    'collectionOrigin',
    '  const child = visit(member)',
    "  const child = typeof source.recur === 'function' ? source.recur(visit).typeParameters[0] : visit(member)",
  ),
  each(
    'a list loses the selector of its authentic check',
    'keyDeclaration',
    '  const known = selectors.get(check.run)',
    '  const known = undefined',
  ),
  each(
    'claims grant raw sets the status of declared ones',
    'schemaSame',
    'declaredSetInfoOf(ast) !== undefined',
    "annotation(ast,'metakit/set') !== undefined",
  ),
]
