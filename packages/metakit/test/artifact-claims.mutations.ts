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
        find: '      return resolveRawSegments(member, segments.slice(prefix.length))',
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
    name: "a decoded path's forms are taken without checking them (#875)",
    edits: [
      {
        file: claims,
        find: "      const result = yield* Effect.result(\n        checkForms(carriedForms, positions, position => [candidate.rawAt(position)], at),\n      )\n      if (result._tag === 'Success') return candidate",
        replace: '      return candidate',
      },
    ],
    tests,
  },
  {
    name: "a bundle's path forms are taken without checking them (#875)",
    edits: [
      {
        file: bundleDecode,
        find: '        return Effect.asVoid(\n          choosePathClaim(entry.read, entry.forms, entry.segments.length + 1, candidates, at),\n        )',
        replace:
          '        return Effect.asVoid(\n          choosePathClaim(entry.read, undefined, entry.segments.length + 1, candidates, at),\n        )',
      },
    ],
    tests,
  },
  {
    name: "a form is the receiver's wherever the receiver's Schema reads it otherwise",
    edits: [
      {
        file: claims,
        find: "own.some(form => form === claimed || form === 'exact')",
        replace: 'own.length > 0',
      },
    ],
    tests,
  },
  {
    name: 'storage is refused where the Schema admits no Option, though both read it alike',
    edits: [
      {
        file: claims,
        find: "own.some(form => form === claimed || form === 'exact')",
        replace: 'own.some(form => form === claimed)',
      },
    ],
    tests,
  },
  {
    name: 'a path written with no Schema is checked against the receiver’s',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: '              yield* checkForms(formed, segments.length + 1, () => [], at).pipe(',
        replace:
          '              yield* checkForms(formed, segments.length + 1, position => [declaredAt(segments.slice(0, position), distance, scope.bound)], at).pipe(',
      },
    ],
    tests: ['packages/metakit/test/security-artifact-decode.test.ts'],
  },
  {
    name: "a match's tag path reads its subject as storage",
    edits: [
      {
        file: '../src/exprMatch.ts',
        find: '    ...(onForms === undefined\n',
        replace: '    ...(true\n',
      },
    ],
    tests,
  },
  {
    name: 'a read the receiver has no Schema for may claim any form',
    edits: [{ file: claims, find: "? claimed === 'storage'", replace: '? true' }],
    tests: [...tests, 'packages/metakit/test/security-artifact-decode.test.ts'],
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
