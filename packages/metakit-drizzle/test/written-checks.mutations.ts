/**
 * What an update asks of a value written to a column whose check is more than
 * a kind and a bound:
 * `pnpm mutate packages/metakit-drizzle/test/written-checks.mutations.ts`.
 */
const statements = '../../metakit/src/sqlStatements.ts'
const apart = '../../metakit/src/sqlChecksApart.ts'
const tests = ['packages/metakit-drizzle/test/written-checks.test.ts']

const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  change(
    'a copy is asked as any term is',
    statements,
    'if (Option.exists(ast, each => copiesItsOwn(',
    'if (false && Option.exists(ast, each => copiesItsOwn(',
  ),
  change(
    'a copy of a column of another Schema is taken',
    statements,
    'typeOf(source) === typeOf(target) &&',
    'true &&',
  ),
  change(
    'text not empty is any text',
    statements,
    'notEmpty: rules.some(rule => notEmpty(rule) && rule.length === 1)',
    'notEmpty: false',
  ),
  change(
    'a least length of 2 is one of 1',
    statements,
    '(notEmpty(rule) && rule.length <= 1)',
    'notEmpty(rule)',
  ),
  change(
    'an undefined beside a member has no fit',
    statements,
    'values.some(value => value !== null && value !== undefined)',
    'values.some(value => value !== null)',
  ),
  change(
    'the terms of a check are dropped',
    statements,
    'conditions: [...fit.conditions, ...terms]',
    'conditions: fit.conditions',
  ),
  change(
    'the checks no term states are dropped',
    apart,
    'rest = Schema.check(check)(rest)',
    'parted = true',
  ),
  change(
    'well-formed text is asked of',
    apart,
    'representation?.id === WELL_FORMED_ID',
    'title === WELL_FORMED_ID',
  ),
  {
    name: 'a number takes the type of the column it meets',
    edits: [
      {
        file: '../../metakit/src/sqlPieces.ts',
        find: "  typeof value === 'number' ||\n  typeof value === 'boolean' ||",
        replace: "  typeof value === 'boolean' ||",
      },
    ],
    tests: ['packages/metakit-drizzle/test/fraction-beside-integer.test.ts'],
  },
  {
    name: 'a column that takes an undefined is one that never reads null',
    edits: [
      {
        file: statements,
        find: 'return orNull(term, held, each => fitOf(rest[0]!, term, each, dialect))',
        replace: 'return fitOf(rest[0]!, term, held, dialect)',
      },
    ],
    tests: ['packages/metakit-drizzle/test/torture-steps.test.ts'],
  },
]
