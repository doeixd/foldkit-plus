/**
 * Mutations for the `UPDATE` doors' supplied values (#871, row D9).
 * `pnpm mutate packages/metakit/test/sql-update-supplied.mutations.ts`.
 */
const tests = ['packages/metakit/test/sql-update-supplied.test.ts']
const statements = '../src/sqlStatements.ts'
const keyed = '../src/sqlKeyed.ts'
const keyedTests = ['packages/metakit/test/sql-keyed-and-rec-when.test.ts']

export default [
  {
    name: 'the lowering specializes under no supplied values',
    edits: [
      {
        file: statements,
        find: '          partial: { input: admitted.input, supplied: admitted.supplied },',
        replace: '          partial: { input: admitted.input, supplied: {} },',
      },
    ],
    tests,
  },
  {
    name: 'the supplied values are not checked against their Schema',
    edits: [
      {
        file: statements,
        find: '        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)\n        admittedSupplied = admitted.success',
        replace: '        admittedSupplied = admitted.success',
      },
    ],
    tests,
  },
  {
    name: 'a supplied value that holds a symbol is lowered',
    edits: [
      {
        file: statements,
        find: '    if (holdsSymbol(admitted.supplied)) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Sql.toUpdate drops the supplied values',
    edits: [
      {
        file: '../src/sql.ts',
        find: '  const supplied = suppliedOf(options)',
        replace: '  const supplied = undefined',
      },
    ],
    tests,
  },
  {
    name: 'Drizzle.toUpdate drops the supplied values',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: '      suppliedOf(options),\n      dialect,',
        replace: '      undefined,\n      dialect,',
      },
    ],
    tests,
  },
  {
    name: 'a stored statement binds a supplied slot from the input',
    edits: [
      {
        file: '../src/sqlTemplateSlots.ts',
        find: '          readSegments(bindings.supplied, path),',
        replace: '          readSegments(bindings.input, path),',
      },
    ],
    tests,
  },
  {
    name: 'a stored statement inlines no supplied slot',
    edits: [
      {
        file: '../src/sqlStoredCompile.ts',
        find: '              supplied: admitted.supplied,',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a migration door drops the supplied values',
    edits: [
      {
        file: '../src/sqlMigration.ts',
        find: 'migration.keeps.supplied.value(options.supplied)',
        replace: 'migration.keeps.supplied.value(undefined)',
      },
    ],
    tests,
  },
  {
    name: 'a keyed update specializes under no supplied values',
    edits: [
      {
        file: keyed,
        find: '    { partial: { input: admittedInput.success, supplied: admittedSupplied.success } },',
        replace: '    { partial: { input: admittedInput.success, supplied: {} } },',
      },
    ],
    tests: keyedTests,
  },
  {
    name: 'a keyed update lowers without its supplied values',
    edits: [
      {
        file: keyed,
        find: '  if (Result.isFailure(admittedSupplied)) return Result.fail(admittedSupplied.failure)',
        replace: '',
      },
    ],
    tests: keyedTests,
  },
]
