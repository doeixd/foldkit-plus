export default [
  {
    name: 'discard even an identical extraction',
    edits: [
      {
        file: '../src/keptFromExpr.ts',
        find: 'if (hint !== undefined)',
        replace: 'if (false)',
      },
    ],
    tests: ['packages/metakit/test/visible-hint.test.ts'],
  },
  {
    name: 'let a reused sum become a count',
    edits: [
      {
        file: '../src/keptFromExpr.ts',
        find: 'freeze(pipeline.fold)',
        replace: 'void pipeline.fold',
      },
    ],
    tests: ['packages/metakit/test/visible-hint.test.ts'],
  },
  {
    name: 'a supplied kept pipeline overrides the derived expression and its implementation table',
    edits: [
      {
        file: '../src/journalVisibleKept.ts',
        find: 'return extractPipeline(spec.expr, { implementations: foreign }, spec.kept)',
        replace: `const { sourcePath, pipeline } = extractPipeline(spec.expr, { implementations: foreign })
        return { sourcePath, pipeline: spec.kept ?? pipeline }`,
      },
    ],
    tests: ['packages/metakit/test/visible-hint.test.ts'],
  },
]
