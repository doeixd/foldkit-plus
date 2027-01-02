/**
 * What the lowering takes for an integer is typed as one, and nothing else is (#1006):
 * `pnpm mutate packages/metakit/test/integer-sql-type.mutations.ts` checks that a test
 * fails for every one.
 */
const file = '../src/sqlShapes.ts'
const find = 'args.every(isAlwaysInteger)'
const tests = ['packages/metakit/test/integer-sql-type.test.ts']

export default [
  {
    name: 'arithmetic over a literal null is typed as a double beside an integer',
    edits: [
      {
        file,
        find,
        replace: `args.every(
    arg => isAlwaysInteger(arg) && !(Node.$is('Lit')(arg) && arg.value === null),
  )`,
      },
    ],
    tests,
  },
  {
    name: 'a choice between integer literals is typed as a double beside an integer',
    edits: [
      {
        file,
        find: "import { isAlwaysInteger } from './ops/integerTerm.js'",
        replace: "import { isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'",
      },
      {
        file,
        find,
        replace: 'args.every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))',
      },
    ],
    tests,
  },
  {
    name: 'arithmetic over a null and a fraction is typed as an integer',
    edits: [{ file, find, replace: 'args.some(isAlwaysInteger)' }],
    tests,
  },
]
