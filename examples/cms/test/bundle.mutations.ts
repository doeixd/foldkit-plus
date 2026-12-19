/**
 * The cms start chunk holds no MetaKit: `pnpm mutate examples/cms/test/bundle.mutations.ts`.
 */
const file = '../../../scripts/bundle-budget.mjs'
const tests = ['examples/cms/test/bundle.test.ts']

export default [
  {
    name: 'a package the page must not load is not looked for',
    edits: [
      {
        file,
        find: 'absentPackages.some(name => module.startsWith(`${name}/`))',
        replace: 'false',
      },
    ],
    tests,
    survives:
      'the start chunk holds no MetaKit now, so a check that finds nothing reads like one that looks; the check was proved by putting an import of `bodies` into `queryIdentity` (29 modules named, test red) on 2026-12-05',
  },
]
