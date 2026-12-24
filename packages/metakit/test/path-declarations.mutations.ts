const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/path-declarations.test.ts'],
})

export default [
  change(
    'a missing record key reads as zero',
    'ops/eval',
    'if (read === undefined) return null',
    'if (read === undefined) return 0',
  ),
  change(
    'a tuple loses its first fixed position',
    'pathSchema',
    'for (let at = 0; at < only.elements.length; at++)',
    'for (let at = 1; at < only.elements.length; at++)',
  ),
  change(
    'a nullable ancestor no longer makes the way miss',
    'pathSchema',
    'if (forms.null || forms.undefined || forms.omitted || forms.none || child === undefined)',
    'if (forms.undefined || forms.omitted || forms.none || child === undefined)',
  ),
  change(
    'a field on the first variant counts as shared',
    'pathSchema',
    'if (types.length === members.length)',
    'if (types.length > 0)',
  ),
  change(
    'receiver accepts every first index signature for a missing property',
    'schemaAt',
    'if (prop === undefined) return Option.none()',
    'if (prop === undefined) return unwrapped.indexSignatures[0] === undefined ? Option.none() : resolveRawSegments(unwrapped.indexSignatures[0].type, rest)',
  ),
  change(
    'composition loses the Option form at the join',
    'readFormsJoin',
    "out[last] = place === 'storage' ? inner[from]! : place",
    'out[last] = inner[from]!',
  ),
]
