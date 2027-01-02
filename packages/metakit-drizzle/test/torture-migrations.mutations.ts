/**
 * Faults put back for the drawn migrations to find: a row the transform refuses
 * migrated as the NULL SQL reads it as, a preflight that passes over the rows the
 * old Schema refuses for a null, and one kind of column given another value.
 * `pnpm mutate packages/metakit-drizzle/test/torture-migrations.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/torture-migrations.test.ts']

export default [
  {
    name: 'a refused row is migrated',
    edits: [
      {
        file: '../../metakit/src/sqlMigration.ts',
        find: '  if (prep.anyRefused.length > 0) branches.push(q`WHEN (${prep.anyRefused}) THEN ${f}`)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'preflight passes over a null the old Schema refuses',
    edits: [
      {
        file: '../../metakit/src/sqlMigration.ts',
        find: 'const fromParts = [...fromNonNull.success, fromCheck.success.sql]',
        replace: 'const fromParts = [fromCheck.success.sql]',
      },
    ],
    tests,
  },
  {
    name: 'a column that may be null is migrated as a null',
    edits: [
      {
        file: '../../metakit/src/sqlMigration.ts',
        find: 'columns.push({ ...col, expr, sql: normalized.success,',
        replace: 'columns.push({ ...col, expr, sql: col.nullable ? q`NULL` : normalized.success,',
      },
    ],
    tests,
  },
]
