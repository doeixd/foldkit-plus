/**
 * Mutations proving the null-write tests catch each part of the fit of a null
 * written onto a place that holds an absence, and one that holds none:
 *   `pnpm mutate packages/metakit/test/prove-optional-null-write.mutations.ts`
 */
const tests = ['packages/metakit/test/prove-optional-null-write.test.ts']

export default [
  {
    name: 'the prover refuses a null onto a place that holds an absence',
    survives:
      "Prove.transition asks the checker first, and the checker proves each of this file's null writes onto an absence before the solver reads `nullFits`",
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "const nullFits = (info: PathInfo): boolean => info.nullWrite === 'fits'",
        replace: 'const nullFits = (info: PathInfo): boolean => false',
      },
    ],
    tests,
  },
  {
    // The solver assumes a written field's parent holds a value (a step under one that holds none is refused).
    name: 'the prover lets null onto a required key fit',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "const nullFits = (info: PathInfo): boolean => info.nullWrite === 'fits'",
        replace: 'const nullFits = (info: PathInfo): boolean => true',
      },
    ],
    tests,
  },
  {
    name: 'the checker refutes a literal null onto an Option it stores as a none',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '        return acceptsNull && takesExactly(info.ast, storedAbsence(absence.absentWrite))',
        replace:
          '        return false && takesExactly(info.ast, storedAbsence(absence.absentWrite))',
      },
    ],
    tests,
  },
]
