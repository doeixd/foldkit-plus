export default [
  {
    name: 'a dynamic transition write accepts an input path',
    edits: [
      {
        file: '../src/transitionShape.ts',
        find: "if (Path.nodeOf(target).bound !== undefined || segments[0] !== 'state') {",
        replace: 'if (false) {',
      },
    ],
    tests: ['packages/metakit/test/write-authority.test.ts'],
  },
]
