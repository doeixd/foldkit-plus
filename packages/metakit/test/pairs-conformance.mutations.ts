/**
 * Holes in the pair readers the generated sweep must find, not only a
 * hand-written case: `pnpm mutate packages/metakit/test/pairs-conformance.mutations.ts`
 */
const tests = ['packages/metakit/test/pairs-conformance.test.ts']
const commutes = '../src/transitionCommutes.ts'
const writes = '../src/transitionWrites.ts'

export default [
  {
    name: 'commutes: a write of one meeting a read of the other is no obstacle',
    edits: [
      {
        file: commutes,
        find: '    if (met !== undefined) return walk(`one writes',
        replace: '    if (false) return walk(`one writes',
      },
    ],
    tests,
  },
  {
    name: 'commutes: two sets of one path commute whatever they write',
    edits: [
      {
        file: writes,
        find: "    case 'same-literal':\n      return Option.exists(",
        replace: "    case 'same-literal':\n      return true || Option.exists(",
      },
    ],
    tests,
  },
  {
    name: 'commutes: two adds commute past the safe range',
    edits: [
      {
        file: writes,
        find: "    case 'in-range':\n      return inRange(a, wa, b, wb)",
        replace: "    case 'in-range':\n      return true",
      },
    ],
    tests,
  },
  {
    name: 'idempotent: a step that reads what it writes is idempotent',
    edits: [
      {
        file: commutes,
        find: '  if (met !== undefined) return walk(`it writes',
        replace: '  if (false) return walk(`it writes',
      },
    ],
    tests,
  },
  {
    name: 'idempotent: an add twice is once',
    edits: [
      {
        file: commutes,
        find: '    if (condition === undefined) {\n      return walk(',
        replace: '    if (false) {\n      return walk(',
      },
    ],
    tests,
  },
]
