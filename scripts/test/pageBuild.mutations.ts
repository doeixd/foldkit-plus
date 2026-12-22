/** `pnpm mutate scripts/test/pageBuild.mutations.ts`: how a page's size is read, broken. */
export default [
  {
    name: 'the size of a page counts the paths of its modules',
    edits: [
      {
        file: './pageBuild.ts',
        find: "        experimental: { attachDebugInfo: 'none' },\n",
        replace: '',
      },
    ],
    tests: ['scripts/test/pageBuild.test.ts'],
  },
]
