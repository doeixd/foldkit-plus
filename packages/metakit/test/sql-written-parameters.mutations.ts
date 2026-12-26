/**
 * The null test of a lowered term over a parameter, and the checks the
 * `Written` screen states of one, each broken:
 * `pnpm mutate packages/metakit/test/sql-written-parameters.mutations.ts`.
 */
const tests = ['packages/metakit/test/sql-written-parameters.test.ts']
const pieces = '../src/sqlNull.ts'
const file = '../src/sqlStatements.ts'

export default [
  {
    name: 'a parameter is asked whether it is null with no type',
    edits: [{ file: pieces, find: '${markUntyped(value)} IS NULL', replace: '${value} IS NULL' }],
    tests,
  },
  {
    name: 'a parameter written is not asked whether it is empty',
    edits: [
      {
        file,
        find: 'notEmpty: rules.some(rule => notEmpty(rule) && rule.length === 1),',
        replace: 'notEmpty: false,',
      },
    ],
    tests,
  },
  {
    name: 'a term written is not asked whether it is whole',
    edits: [{ file, find: 'integer: int && !isAlwaysInteger(term),', replace: 'integer: false,' }],
    tests,
  },
  {
    name: 'NaN is written where a number has an upper bound',
    edits: [
      { file, find: 'nullable ? nullOr(q`(${value})`, checkSql) : checkSql', replace: 'q`TRUE`' },
    ],
    tests,
  },
]
