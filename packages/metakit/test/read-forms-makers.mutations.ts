/**
 * The read-form makers broken in turn (#896). A site given back a bare
 * `Path({ segments, ast })` is found by the seam map's detectors, which read
 * the source from disk, so no in-memory mutation reaches them; their own
 * cases are in seams-map.test.ts.
 * `pnpm mutate packages/metakit/test/read-forms-makers.mutations.ts`.
 */
const makers = ['packages/metakit/test/read-forms-makers.test.ts']

export default [
  {
    name: 'readForms reads the end as storage',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: 'freeze(formsEnding(segments, formOf(ast.value)))',
        replace: "freeze(formsEnding(segments, 'storage'))",
      },
    ],
    tests: makers,
  },
  {
    name: 'joinedReadForms drops the inner forms',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: "Option.isNone(ast) ? 'storage' : formOf(ast.value)",
        replace: "(void ast, 'storage')",
      },
    ],
    tests: makers,
  },
  {
    name: 'a path that carries no forms drops those of the place it is read from',
    edits: [
      {
        file: '../src/readFormsJoin.ts',
        find: '  const forms = formsJoined(outer, inner, replaced)\n',
        replace:
          "  if (inner.every(form => form === 'storage')) return {}\n  const forms = formsJoined(outer, inner, replaced)\n",
      },
    ],
    tests: makers,
  },
  {
    name: 'the segments a place takes the stead of keep their forms',
    edits: [
      {
        file: '../src/readFormsJoin.ts',
        find: 'inner, replaced)',
        replace: 'inner, 0 * replaced)',
      },
    ],
    tests: ['packages/metakit/test/artifact-claims.test.ts'],
  },
]
