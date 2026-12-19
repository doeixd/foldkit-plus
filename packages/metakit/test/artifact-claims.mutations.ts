/**
 * W12 item 38 (g), a decoded artifact's carried facts are checked, broken in
 * turn: `pnpm mutate packages/metakit/test/artifact-claims.mutations.ts`.
 */
const tests = ['packages/metakit/test/artifact-claims.test.ts']
const claims = '../src/artifactClaims.ts'
const bundleDecode = '../src/bundleDecode.ts'

export default [
  {
    name: 'a carried interface is taken without comparing it',
    edits: [
      { file: claims, find: 'if (text === claimed) return candidate', replace: 'return candidate' },
    ],
    tests,
  },
  {
    name: "a foreign call's carried meaning is taken without comparing it",
    edits: [
      {
        file: claims,
        find: 'own === (carried ?? null)',
        replace: 'own === own',
      },
    ],
    tests,
  },
  {
    name: 'a case narrows no read',
    edits: [
      {
        file: claims,
        find: '      return resolveAstSegments(member, segments.slice(prefix.length))',
        replace: '      return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'every case narrows to the first variant',
    edits: [
      {
        file: claims,
        find: '{ binder, prefix: at, member: ast } satisfies Narrowing',
        replace: '{ binder, prefix: at, member: found.value.variants[0]!.ast } satisfies Narrowing',
      },
    ],
    tests,
  },
  {
    name: "a transition bundle's input interface is not checked",
    edits: [
      {
        file: bundleDecode,
        find: "      yield* checkInterface(bundle.input, input.ast, '$.input')\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: "a path's forms are taken whatever their count",
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'carried === undefined || carried.length === segments.length + 1',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: "a bundle's path reads are not checked",
    edits: [
      {
        file: bundleDecode,
        find: '      yield* checkReads(bundle.nodes, rootsOf(bundle), root)\n    }',
        replace: '    }',
      },
    ],
    tests,
  },
]
