const tests = ['packages/metakit/test/copy-quick-row.test.ts']
export default [
  {
    name: 'a copy assigns over a name the prototype holds',
    edits: [
      {
        file: '../src/platform.ts',
        find: '!hasOwn(objectProto, key))\n',
        replace: 'true)\n',
      },
    ],
    tests,
  },
  {
    name: 'a part that is no scalar is stored without its copy',
    edits: [
      {
        file: '../src/copyWalk.ts',
        find: '      part = copy(below, read.value, priorAt(earlier, key))\n',
        replace: '',
      },
    ],
    tests,
  },
]
