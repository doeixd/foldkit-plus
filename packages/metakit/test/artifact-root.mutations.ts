export default [
  {
    name: 'a decoded expression loses its receiving root',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'root: binder === undefined ? rootOf(segments) : undefined,',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/artifact-root.test.ts'],
  },
  {
    name: 'a decoded slice starts at the synthetic environment Schema',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'root: binder === undefined ? rootOf(segments) : undefined,',
        replace: 'root: binder === undefined ? whole : undefined,',
      },
    ],
    tests: ['packages/metakit/test/artifact-root.test.ts'],
  },
]
