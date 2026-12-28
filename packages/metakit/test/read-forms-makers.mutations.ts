/**
 * The read-form makers broken in turn (#896). A site given back a bare
 * `Path({ segments, ast })` is found by the seam map's detectors, whose own
 * cases are in seams-map.test.ts.
 * `pnpm mutate packages/metakit/test/read-forms-makers.mutations.ts`.
 */
const makers = ['packages/metakit/test/read-forms-makers.test.ts']

export default [
  {
    name: 'readForms reads the end as storage',
    edits: [
      {
        file: '../src/pathReadOf.ts',
        find: "formsEnding(segments, Option.isNone(ast) ? 'storage' : formOf(ast.value))",
        replace: "formsEnding(segments, 'storage')",
      },
    ],
    tests: makers,
  },
  {
    name: 'joinedReadForms drops the inner forms',
    edits: [
      {
        file: '../src/pathReadOf.ts',
        find: 'placedForms(outer, readForms(segments, ast).forms)',
        replace: 'placedForms(outer, readForms(segments, Option.none()).forms)',
      },
    ],
    tests: makers,
  },
  {
    name: 'a path that carries no forms drops those of the place it is read from',
    edits: [
      {
        file: '../src/readFormsJoin.ts',
        find: 'formsJoined(outer, inner.positions, replaced)',
        replace:
          "formsJoined(inner.positions.every(form => form === 'storage') ? outer.map(() => 'storage') : outer, inner.positions, replaced)",
      },
    ],
    tests: makers,
  },
  {
    name: 'the segments a place takes the stead of keep their forms',
    edits: [
      {
        file: '../src/readFormsJoin.ts',
        find: 'inner.positions, replaced)',
        // Keep the required position count but drop forms from the wrong end.
        replace: 'inner.positions.slice(0, inner.positions.length - replaced))',
      },
    ],
    tests: ['packages/metakit/test/artifact-claims.test.ts'],
  },
]
