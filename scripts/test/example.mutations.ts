export default [
  {
    name: 'a workspace package is left to Node, which loads its build',
    edits: [{ file: '../example.mjs', find: ', noExternal: workspace', replace: '' }],
    tests: ['scripts/test/example.test.ts'],
  },
]
