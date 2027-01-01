/**
 * W12 item 38 (g), a decoded artifact's carried facts are checked, broken in
 * turn: `pnpm mutate packages/metakit/test/artifact-claims.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/artifact-claims.test.ts',
  'packages/metakit/test/artifact-forms.test.ts',
]
const loadTests = ['packages/metakit/test/interpreter-load.test.ts']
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
        file: '../src/caseNarrowing.ts',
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
        file: '../src/caseNarrowing.ts',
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
        find: "      yield* checkRead(bundle.input, Option.some(input.ast), '$.input')\n",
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
        find: "      const result = yield* Effect.result(\n        checkForms(carriedForms, positions, candidate.formsAt, at),\n      )\n      if (result._tag === 'Success') return candidate",
        replace:
          '      const result = yield* Effect.result(\n        checkForms(carriedForms, positions, candidate.formsAt, at),\n      )\n      if (result._tag !== undefined) return candidate',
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
    edits: [{ file: claims, find: '!taken.includes(claimed)', replace: 'taken.length === 0' }],
    tests,
  },
  {
    name: 'any form is taken where the Schema admits no Option, as before',
    edits: [
      {
        file: claims,
        find: '!taken.includes(claimed)',
        replace: "!taken.some(form => form === claimed || form === 'exact')",
      },
    ],
    tests,
  },
  {
    name: 'storage is taken on the way through a place whose Schema admits no Option',
    edits: [
      {
        file: claims,
        find: '!taken.includes(claimed)',
        replace:
          "!taken.some(form => form === claimed || (position < positions - 1 && form === 'exact' && claimed === 'storage'))",
      },
    ],
    tests,
  },
  {
    name: 'a term over slices is held to a Schema of the environment',
    edits: [
      {
        file: claims,
        find: 'FROM_SLICES: Start = UNDESCRIBED',
        replace: 'FROM_SLICES: Start = []',
      },
    ],
    tests,
  },
  {
    name: 'a term over one Schema is read as one over slices',
    edits: [
      { file: claims, find: '[...own, ...start]', replace: '(start.length > 0 ? start : own)' },
    ],
    tests,
  },
  {
    name: 'a value of one Schema may be read as a record of slices',
    edits: [
      { file: claims, find: 'FROM_VALUE: Start = []', replace: 'FROM_VALUE: Start = UNDESCRIBED' },
    ],
    tests,
  },
  {
    name: 'a case says how the place it narrows is stored',
    edits: [
      {
        file: claims,
        find: 'narrowedRaw(narrowed, binder, prefix, true)',
        replace: 'narrowedRaw(narrowed, binder, prefix)',
      },
    ],
    tests,
  },
  {
    name: 'the whole environment may be read as a record of slices',
    edits: [
      {
        file: claims,
        find: 'segments.length > 0 && binder === undefined',
        replace: 'binder === undefined',
      },
    ],
    tests,
  },
  {
    name: 'an element may be read as a record of slices',
    edits: [
      {
        file: claims,
        find: 'segments.length > 0 && binder === undefined',
        replace: 'segments.length > 0',
      },
    ],
    tests,
  },
  {
    name: 'a path with no forms is refused as one with the wrong ones',
    edits: [{ file: claims, find: 'carried === undefined\n', replace: 'false\n' }],
    tests,
  },
  {
    name: 'a path written with no Schema is checked against the receiver’s',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'checkForms(formed, segments.length + 1, () => UNDESCRIBED, at)',
        replace: "checkForms(formed, segments.length + 1, () => (void UNDESCRIBED, ['exact']), at)",
      },
    ],
    tests: ['packages/metakit/test/security-artifact-decode.test.ts'],
  },
  {
    name: "a match's tag path reads its subject as storage",
    edits: [
      {
        file: '../src/exprMatch.ts',
        find: 'Node.formsAlong(subject)',
        replace: "Node.formsAlong(subject).map(() => 'storage')",
      },
    ],
    tests,
  },
  {
    name: 'a read the receiver has no Schema for may claim any form',
    edits: [
      {
        file: claims,
        find: "UNDESCRIBED: ReadonlyArray<HeldRead> = ['storage']",
        replace: "UNDESCRIBED: ReadonlyArray<HeldRead> = ['storage', 'exact', 'value', 'option']",
      },
    ],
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
  {
    name: 'a loaded path may have any number of forms',
    edits: [
      {
        file: '../src/readPlanTaken.ts',
        find: 'positions.length !== places',
        replace: 'false',
      },
    ],
    tests: loadTests,
  },
  {
    name: "a loaded path's form may be any word",
    edits: [
      {
        file: '../src/listedChecks.ts',
        find: 'takeRead(fromWire(forms, positions - 1), positions)',
        replace: 'Option.some(fromWire(forms, positions - 1))',
      },
    ],
    tests: loadTests,
  },
]
