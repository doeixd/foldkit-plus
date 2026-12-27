/**
 * How two stored values are compared, broken in turn:
 * `pnpm mutate packages/remote-server/test/storedRow.mutations.ts`.
 */
const file = '../src/storedRow.ts'
const tests = ['packages/remote-server/test/storedRow.test.ts']
const find = 'return Equal.equals(kept(left), kept(right))'

export default [
  {
    name: 'stored values are compared as text',
    edits: [{ file, find, replace: 'return JSON.stringify(left) === JSON.stringify(right)' }],
    tests,
  },
  {
    name: 'a key held as undefined is not one left out',
    edits: [{ file, find, replace: 'return Equal.equals(left, right)' }],
    tests,
  },
  {
    name: 'a key held as null is left out',
    edits: [{ file, find: '(held === undefined ? [] :', replace: '(held == null ? [] :' }],
    tests,
  },
  {
    name: 'what is no record is read as one',
    edits: [{ file, find: 'if (!isRecord(value)) return value', replace: '' }],
    tests,
  },
]
