const tests = ['packages/metakit/test/carried-as-held.test.ts']
const file = '../src/stateCopyMarks.ts'

export default [
  {
    name: 'a shared destination bypasses a refused read',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: "this.#isAsHeld() && this.#gives() !== 'refused'",
        replace: 'this.#isAsHeld()',
      },
    ],
    tests,
  },
  {
    name: 'a value its owner can still change is remembered',
    edits: [{ file, find: 'if (known) asHeld.add(value)', replace: 'asHeld.add(value)' }],
    tests,
  },
  {
    name: 'half of a surrogate pair is taken for text a term reads as it is held',
    edits: [{ file, find: '? !holdsLoneSurrogate(value)', replace: '? true' }],
    tests,
  },
  {
    name: 'a set is remembered with what it held',
    edits: [
      {
        file,
        find: '  if (asHeld.has(value)) return true\n  const known = made.has(value)',
        replace:
          '  if (asHeld.has(value)) return true\n  const known = made.has(value) || protoOf(value) === setProto',
      },
    ],
    tests,
  },
  {
    name: 'a moved value is always read, never carried',
    edits: [
      { file, find: '  if (known) asHeld.add(value)\n  return true', replace: '  return false' },
    ],
    tests,
  },
]
