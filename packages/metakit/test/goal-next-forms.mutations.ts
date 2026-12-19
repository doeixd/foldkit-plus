/** `pnpm mutate packages/metakit/test/goal-next-forms.mutations.ts` */
const tests = ['packages/metakit/test/goal-next-forms.test.ts']

export default [
  {
    name: "a goal's next read rerooted at the state is read as storage",
    edits: [
      {
        file: '../src/abstract/support.ts',
        find: '    ...(path.forms === undefined ? {} : { forms: path.forms }),\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: "a goal's next read keeps its root",
    edits: [
      {
        file: '../src/abstract/support.ts',
        find: '    segments: [root, ...path.segments.slice(1)],',
        replace: '    segments: path.segments,',
      },
    ],
    tests,
  },
]
