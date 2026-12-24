const tests = ['packages/metakit/test/unsupported-place.test.ts']
const change = (name: string, find: string, replace: string, file = '../src/pathSchema.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
export default [
  change(
    'a promise probe manufactures a path at a checked key',
    "if (prop === 'then' && Option.isSome(schema) && Option.isNone(field)) return undefined",
    '',
    '../src/path.ts',
  ),
  change(
    'a numeric template is resolved as an unconditional string template',
    'plainTemplate(signature.parameter)',
    'true',
  ),
  change(
    'the resolver runs a key predicate before refusing its layout',
    'if (!isPlainStringIndex(signature)) {',
    'if (!isPlainStringIndex(signature)) { declaredAt(member, key);',
  ),
  change(
    'a trailing tuple position is treated as homogeneous',
    'if (member.rest.length > 1)',
    'if (false)',
  ),
  change('a record index overrides the path protocols', 'fixed && !place.explicit', 'false'),
  change(
    'ordinary string signatures are refused as checked keys',
    'if (!isPlainStringIndex(signature))',
    'if (true)',
  ),
  change(
    'an unsupported artifact layout is reported as a missing path',
    "resolved.kind === 'unsupported' ? resolved.detail : missing",
    'missing',
    '../src/artifactDecode.ts',
  ),
]
