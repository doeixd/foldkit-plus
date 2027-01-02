export default [
  {
    name: 'the codec writes a bound read as its level, not its distance',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: 'bound === undefined ? undefined : scope.length - 1 - scope.lastIndexOf(bound)',
        replace: 'bound === undefined ? undefined : scope.lastIndexOf(bound)',
      },
    ],
    tests: ['packages/metakit/test/artifact-canonical.test.ts'],
  },
  {
    name: 'decode resolves a distance from the outermost fold',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: `          const fold = bound[bound.length - 1 - distance]
          if (fold === undefined) {`,
        replace: `          const fold = bound[distance]
          if (fold === undefined) {`,
      },
    ],
    tests: ['packages/metakit/test/artifact-canonical.test.ts'],
  },
  {
    name: 'an artifact shows the label of a literal, left out or not',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: "          Lit: ({ value }) =>\n            Effect.map(copyLiteral(value, 0, literalBudget), (copied): ArtifactEntry => ({\n              _tag: 'Lit',",
        replace:
          "          Lit: ({ value, label = '' }) =>\n            Effect.map(copyLiteral(value, 0, literalBudget), (copied): ArtifactEntry => ({\n              ...{ label },\n              _tag: 'Lit',",
      },
    ],
    tests: ['packages/metakit/test/artifact-canonical.test.ts'],
  },
]
