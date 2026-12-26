const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/path-resolution.test.ts'],
})

export default [
  change(
    'receivers discard a declaration if the way to it may miss',
    'schemaAt',
    "return place.kind === 'described' ? Option.some(place.raw) : Option.none()",
    "return place.kind === 'described' && !place.mayMiss ? Option.some(place.raw) : Option.none()",
  ),
  change(
    'a fold resolves the prefixes of a bound path against the outer root',
    'artifactDecode',
    'Option.flatMap(fold.element, element => resolveRawSegments(element, segments))',
    'rawOfPlace(resolveRootSegment(segments))',
  ),
  change(
    'a decoded history forgets its path invariants',
    'historyCodec',
    'return { ...h, invariants, entries }',
    'return { ...h, invariants: [], entries }',
  ),
]
