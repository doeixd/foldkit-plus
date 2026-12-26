/** `pnpm mutate packages/metakit/test/null-and-undefined-text.mutations.ts`. */
const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/null-and-undefined-text.test.ts'],
})

export default [
  each(
    'a null and an undefined are one text',
    'historyRedact',
    'SchemaAST.isUnion(ast) && !within.nullish && takesBothNullish(ast)',
    'SchemaAST.isUnion(ast) && !within.nullish && takesBothNullish(ast) && false',
  ),
  each(
    'void is no undefined',
    'historyRedact',
    'declaresNull && (declaresUndefined || flatUnion(ast).some(SchemaAST.isVoid))',
    'declaresNull && declaresUndefined',
  ),
  each(
    'a union inside another says again what a null is',
    'historyRedact',
    'nullish: within.nullish || nullish }',
    'nullish: false }',
  ),
  each(
    'a oneOf is taken apart',
    'historyRedact',
    '(children.options === undefined ? children.types : [children])',
    'children.types',
  ),
  each(
    'both forms are written as envelopes',
    'historyHidden',
    'filter(form => !isBare(form) && ',
    'filter(form => ',
  ),
  each(
    'an envelope is taken where the bare form stands',
    'historyHidden',
    'u === null && isLost(null)',
    'u === null',
  ),
  each(
    'any record takes what stands for a null',
    'historyHidden',
    'u === HELD_NULL || isSecret(u)',
    'isSecret(u)',
  ),
  each(
    'an envelope of a null may hold more',
    'historyEscape',
    'if (Object.keys(value).length !== 1)',
    'if (Object.keys(value).length < 1)',
  ),
]
