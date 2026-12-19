/** `pnpm mutate packages/metakit/test/prover-version.mutations.ts` */
const tests = ['packages/metakit/test/prover-version.test.ts']

export default [
  {
    name: "the solver's lowering changes and the reader version does not",
    edits: [
      {
        file: '../src/prove/lowerTypes.ts',
        find: "export const z3LowerPass: PassMeta = { id: 'metakit.z3.lower', version: 1 }",
        replace: "export const z3LowerPass: PassMeta = { id: 'metakit.z3.lower', version: 2 }",
      },
    ],
    tests,
    survives:
      'the test hashes the source files on disk, and pnpm mutate edits only the modules it loads; "moves with a change to the code of any one module" shows the hash moving with such an edit',
  },
  {
    name: 'the reader version moves without being recorded',
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: '  version: `${PACKAGE_VERSION}+prove@4`,',
        replace: '  version: `${PACKAGE_VERSION}+prove@5`,',
      },
    ],
    tests,
  },
]
