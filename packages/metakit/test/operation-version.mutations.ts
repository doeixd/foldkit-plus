/**
 * An omitted operation version is 1 (#713), broken in turn:
 * `pnpm mutate packages/metakit/test/operation-version.mutations.ts`.
 */
const tests = ['packages/metakit/test/operation-version.test.ts']

export default [
  {
    name: 'define defaults an omitted version to 2',
    edits: [
      {
        file: '../src/operationDefine.ts',
        find: 'const version = given ?? 1',
        replace: 'const version = given ?? 2',
      },
    ],
    tests,
  },
  {
    name: 'define ignores a given version',
    edits: [
      {
        file: '../src/operationDefine.ts',
        find: 'const version = checkHead(id, spec.version) as V',
        replace: 'const version = checkHead(id, undefined) as V',
      },
    ],
    tests,
  },
  {
    name: 'derived defaults an omitted version to 2',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: 'const version = (spec.version ?? 1) as V',
        replace: 'const version = (spec.version ?? 2) as V',
      },
    ],
    tests,
  },
]
