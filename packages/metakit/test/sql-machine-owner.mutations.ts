/**
 * The SQL update keeps the Schema a machine carries at the root beside its arm's own:
 * `pnpm mutate packages/metakit/test/sql-machine-owner.mutations.ts`.
 */
const tests = ['packages/metakit/test/machine-owner.test.ts']
const statements = '../src/sqlStatements.ts'

export default [
  {
    name: 'a Schema carried at the root beside the state Schema is not screened apart (declined by name)',
    edits: [
      {
        file: statements,
        find: 'const beside = (owner: Owner) => owner.at.length === 0 && typeOf(owner.schema.ast) !== own',
        replace: 'const beside = (_owner: Owner) => false',
      },
    ],
    tests,
  },
  {
    name: 'a Schema carried at the root is taken out of the apart check but never screened',
    edits: [
      {
        file: statements,
        find: '    ...transition.carried\n      .filter(beside)',
        replace: '    ...transition.carried\n      .filter(() => false)',
      },
    ],
    tests,
  },
  {
    name: 'a fold over a literal list is not settled, so a machine rule over a written list cannot be stated',
    edits: [
      {
        file: statements,
        find: '      isClosed(Node.rowsSource(rows.over)) &&',
        replace: '      false &&\n      isClosed(Node.rowsSource(rows.over)) &&',
      },
    ],
    tests: ['examples/metakit/test/tictactoe.test.ts'],
  },
]
