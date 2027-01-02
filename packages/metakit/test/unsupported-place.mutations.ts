const tests = ['packages/metakit/test/unsupported-place.test.ts']
const change = (name: string, find: string, replace: string, file = '../src/pathSchema.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
export default [
  change(
    'an implicit probe opens a field whose absences collapse',
    "found.kind === 'declared' && found.read.collapsed === undefined",
    "found.kind === 'declared'",
    '../src/pathReadOf.ts',
  ),
  change(
    'a prior dynamic read authorizes a coerced expression key',
    'COERCED_EXPR.test(prop) && !declares(prop)',
    'children.get(prop) === undefined && COERCED_EXPR.test(prop) && !declares(prop)',
    '../src/path.ts',
  ),
  change(
    'an explicit read of a probed key bypasses its unsupported layout',
    "if (found.kind === 'unsupported') throw unresolved(name, found.detail)",
    "if (found.kind === 'unsupported' && name !== 'toJSON') throw unresolved(name, found.detail)",
    '../src/pathReadOf.ts',
  ),
  change(
    'a JSON probe asks a checked record to resolve a field',
    "prop === 'then' || prop === 'toJSON'",
    "prop === 'then'",
    '../src/path.ts',
  ),
  change(
    'a promise probe manufactures a path at a checked key',
    "prop === 'then' || prop === 'toJSON'",
    "prop === 'toJSON'",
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
    'a record index authorizes a coerced expression key',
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
