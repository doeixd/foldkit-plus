/** Mutations for `Path.get` on a path of a Schema: `pnpm mutate packages/metakit/test/path-get.mutations.ts` */
const tests = ['packages/metakit/test/path-get.test.ts']

export default [
  {
    name: 'a path of a Schema reads storage',
    edits: [
      {
        file: '../src/path.ts',
        find: '  const read = readPresent(current, node)',
        replace: '  const read = readStored(path.segments, current)',
      },
    ],
    tests,
  },
  {
    name: 'a refusal of the read is given as its value',
    edits: [
      {
        file: '../src/path.ts',
        find: '  if (Option.isSome(read) && Node.isRefusal(read.value))\n    throw new Error(`[metakit] Path.get: ${read.value.detail}`)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a place that is missing is given as null',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: '  if (raw === MISSING) return Option.none()\n',
        replace: '  if (raw === MISSING) return Option.some(null)\n',
      },
    ],
    tests,
  },
]
