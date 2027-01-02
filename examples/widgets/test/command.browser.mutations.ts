/**
 * The command palette's place on the page, broken:
 * `pnpm mutate examples/widgets/test/command.browser.mutations.ts`
 */
export default [
  {
    name: 'the list stands over what follows it',
    edits: [
      {
        file: '../src/style.ts',
        find: '      // whatever the page puts next.\n      list: Style.self({\n',
        replace:
          "      // whatever the page puts next.\n      list: Style.self({\n        position: 'absolute',\n",
      },
    ],
    tests: ['examples/widgets/test/command.browser.test.ts'],
  },
]
