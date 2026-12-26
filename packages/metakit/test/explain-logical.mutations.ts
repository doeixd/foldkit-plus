const tests = ['packages/metakit/test/explain-logical.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
const explained = 'guardExplainRedact.ts'
export default [
  edit(
    'a set has no Schema for its members',
    explained,
    'if (Option.isSome(member)) return member',
    '',
  ),
  edit(
    'a declaration is not asked whether it holds a secret',
    explained,
    'each([...ast.typeParameters, readAs(ast), ...Option.toArray(setElementOf(ast))])',
    'false',
  ),
  edit(
    'an Effect set is walked as a record',
    explained,
    'value instanceof Set || isEffectHashSet(value)',
    'value instanceof Set',
  ),
  edit(
    'a printer writes an Effect set as a record',
    'valueJson.ts',
    'obj instanceof Set || isEffectHashSet(obj)',
    'obj instanceof Set',
  ),
  edit(
    'a counterexample is masked by nothing',
    'valueScrub.ts',
    'sanitizeForJson(scrubBy(value, Option.some(ast), REDACTED_MARKER))',
    'sanitizeForJson(value)',
  ),
  edit(
    'a counterexample hides a secret under another marker',
    'valueScrub.ts',
    'scrubBy(value, Option.some(ast), REDACTED_MARKER)',
    'scrubBy(value, Option.some(ast))',
  ),
  edit(
    'a part no Schema describes is shown beside a secret',
    'valueScrub.ts',
    'holdsRedacted(root.ast) ? REDACTED_MARKER : sanitizeForJson(value)',
    'sanitizeForJson(value)',
  ),
]
