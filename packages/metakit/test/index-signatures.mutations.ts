/** `pnpm mutate packages/metakit/test/index-signatures.mutations.ts` (#939). */
const tests = ['packages/metakit/test/index-signatures.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'a key falls under every signature',
    'indexSignatures',
    'includes(indexKeys({ [key]: true }, parameter), key)',
    '(void includes, indexKeys({ [key]: true }, parameter).length >= 0)',
  ),
  each(
    'a key falls under the first signature that takes it alone',
    'indexSignatures',
    '    includes(indexKeys({ [key]: true }, parameter), key),\n  )',
    '    includes(indexKeys({ [key]: true }, parameter), key),\n  ).slice(0, 1)',
  ),
  each(
    'a field is not declared at its key',
    'indexSignatures',
    'filter(ast.propertySignatures, ({ name }) => named(name) === key)',
    'filter(ast.propertySignatures, ({ name }) => (void named, name, false))',
  ),
  each(
    'a field is held to no signature',
    'indexSignatures',
    '    signaturesOf(ast, key),\n  )',
    '    ast.propertySignatures.some(({ name }) => name === key) ? [] : signaturesOf(ast, key),\n  )',
  ),
  each(
    'a field named by a number is not found',
    'indexSignatures',
    'named(name) === key',
    '(void named, name) === key',
  ),
  each(
    'a verified step is searched for a secret under one signature',
    'historyWitness',
    'signaturesOf(cur, k).some(',
    '(void signaturesOf, cur.indexSignatures.slice(0, 1)).some(',
  ),
  each(
    'a secret is made absent under one signature',
    'journalRedactNormalize',
    'for (const signature of ast.indexSignatures) {',
    'for (const signature of ast.indexSignatures.slice(0, 1)) {',
  ),
  each(
    'a stored value is read back under one signature',
    'historyEscape',
    `  const opt = optionInner(cur)
  if (Option.isSome(opt)) return field === 'value' ? opt.value : undefined
  if (SchemaAST.isObjects(cur)) {
    const prop = cur.propertySignatures.find(p => p.name === field)
    if (prop !== undefined) return prop.type
    return mergeUnionMatches(signaturesOf(cur, field).map(({ type }) => type))`,
    `  const opt = optionInner(cur)
  if (Option.isSome(opt)) return field === 'value' ? opt.value : undefined
  if (SchemaAST.isObjects(cur)) {
    const prop = cur.propertySignatures.find(p => p.name === field)
    if (prop !== undefined) return prop.type
    return mergeUnionMatches(cur.indexSignatures.slice(0, 1).map(({ type }) => type))`,
  ),
  each(
    'a start is searched for a secret under one signature',
    'historyFlow',
    'for (const { type } of signaturesOf(cur, k)) {',
    'for (const { type } of cur.indexSignatures.slice(0, 1)) {',
  ),
  each(
    'a secret may be written at a key where all signatures hold one',
    'redactedFlow',
    'for (const sig of signaturesOf(branch, seg)) {',
    'for (const sig of branch.indexSignatures) {',
  ),
  each(
    'any key of a record can be deleted',
    'historyFlow',
    'return signaturesOf(branch, field).length > 0',
    'return branch.indexSignatures.length > 0',
  ),
]
