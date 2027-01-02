const tests = ['packages/metakit/test/artifact-root-option.test.ts']
const file = '../src/artifactDecode.ts'

export default [
  {
    name: 'accept a root claim without resolving the declaration',
    edits: [
      {
        file,
        find: 'resolved = resolveRootSegment(segments)',
        replace:
          'if (segments.length === 0) return found(undefined, Option.some(options.rootAst))\n          resolved = resolveRootSegment(segments)',
      },
    ],
    tests,
  },
  {
    name: 'lose the declared form at position zero',
    edits: [
      {
        file,
        find: 'return rawOfPlace(resolveRootSegment(segments))',
        replace:
          'return segments.length === 0 ? Option.none() : rawOfPlace(resolveRootSegment(segments))',
      },
    ],
    tests,
  },
  {
    name: 'look up the whole environment as a named slice',
    edits: [
      {
        file,
        find: ' || segments.length === 0) return whole',
        replace: ') return whole',
      },
    ],
    tests,
  },
]
