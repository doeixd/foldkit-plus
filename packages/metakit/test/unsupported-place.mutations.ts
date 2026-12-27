const tests = ['packages/metakit/test/unsupported-place.test.ts']
const change = (name: string, find: string, replace: string, file = '../src/pathSchema.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
export default [
  change(
    'a promise probe manufactures a path at a checked key',
    "        if (prop === 'then' && Option.isSome(schema) && Option.isNone(fieldOf(prop)))\n          return undefined",
    '',
    '../src/path.ts',
  ),
  change(
    'a record whose keys a check of the caller`s places is resolved without it',
    'if (unsaid !== undefined) {',
    'if (false) {',
  ),
  change(
    'the resolver runs a key predicate before refusing its layout',
    'if (unsaid !== undefined) {',
    'if (unsaid !== undefined) { SchemaAST.getIndexSignatureKeys({ [key]: true }, unsaid.parameter);',
  ),
  change(
    'a trailing tuple position is treated as homogeneous',
    'if (member.rest.length > 1)',
    'if (false)',
  ),
  change(
    'a record index overrides the path protocols',
    'fixed && !place.explicit',
    'false',
    '../src/pathReadOf.ts',
  ),
  change(
    'ordinary string signatures are refused as checked keys',
    'if (unsaid !== undefined) {',
    'if (member.indexSignatures.length > 0) {',
  ),
  change(
    'an unsupported artifact layout is reported as a missing path',
    "resolved.kind === 'unsupported' ? resolved.detail : missing",
    'missing',
    '../src/artifactDecode.ts',
  ),
]
