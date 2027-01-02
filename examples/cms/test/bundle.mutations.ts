/**
 * The cms start chunk holds two leaves of MetaKit and nothing else of it: `pnpm mutate examples/cms/test/bundle.mutations.ts`.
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
  },
  {
    name: 'a module of the package that is not allowed is loaded',
    edits: [
      {
        file: 'bundle.test.ts',
        find: "allowed: ['@doeixd/metakit/effectValue', '@doeixd/metakit/platform']",
        replace: "allowed: ['@doeixd/metakit/effectValue']",
      },
    ],
    tests,
  },
  {
    name: 'an allowed module is no longer loaded',
    edits: [
      {
        file: 'bundle.test.ts',
        find: "allowed: ['@doeixd/metakit/effectValue', '@doeixd/metakit/platform']",
        replace:
          "allowed: ['@doeixd/metakit/effectValue', '@doeixd/metakit/judge', '@doeixd/metakit/platform']",
      },
    ],
    tests,
  },
]
