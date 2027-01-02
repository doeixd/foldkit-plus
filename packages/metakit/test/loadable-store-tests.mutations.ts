/**
 * No test reads what another run wrote, broken in turn:
 * `pnpm mutate packages/metakit/test/loadable-store-tests.mutations.ts`.
 */
const tests = ['packages/metakit/test/loadable-store-tests.test.ts']

export default [
  {
    name: 'the page budgets print through the store that outlives the run',
    edits: [
      {
        file: '../../../scripts/test/metakitBudgets.test.ts',
        find: 'plugins: [plugin.loadables({ store: false })],',
        replace: 'plugins: [plugin.loadables()],',
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'a test gives the plugin options that name no store',
    edits: [
      {
        file: './loadable-vite.test.ts',
        find: 'plugins: [loadables({ store: false })],',
        replace: "plugins: [loadables({ trust: 'verify' })],",
      },
    ],
    tests,
  },
  {
    name: 'a test hands the plugin options by a name no row explains',
    edits: [
      {
        file: './loadable-vite.test.ts',
        find: 'plugins: [loadables({ store: false })],',
        replace: 'plugins: [loadables(options)],',
      },
      {
        file: './loadable-vite.test.ts',
        find: 'const config = (root: string): InlineConfig => ({',
        replace:
          'const options = { store: false } as const\nconst config = (root: string): InlineConfig => ({',
      },
    ],
    tests,
  },
]
