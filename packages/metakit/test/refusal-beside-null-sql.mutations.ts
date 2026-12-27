/**
 * SQL asks whether an operand is refused before it reads its `NULL` as a value (#992):
 * `pnpm mutate packages/metakit/test/refusal-beside-null-sql.mutations.ts` checks that a test
 * fails for every one.
 */
const refusal = '../src/sqlRefusal.ts'
const tests = ['packages/metakit/test/refusal-beside-null-sql.test.ts']

export default [
  {
    name: 'an operator that reads a null as a value reads a refusal so too',
    edits: [
      {
        file: refusal,
        find: 'return Result.map(write(inner), body => nullOnRefusal(combineChecks(checks), body))',
        replace: 'return write(ctx)',
      },
    ],
    tests,
  },
  {
    name: 'a sum with a null operand is not asked whether the other is refused',
    edits: [
      {
        file: refusal,
        find: `    ...whenTrue(inheritedSql, t),
    ...whenTrue(nonFiniteSql, t),
    ...(absent.length === 0 ? [] : [q\`WHEN \${joined(absent, ' OR ')} THEN \${f}\`]),`,
        replace: `    ...whenTrue(nonFiniteSql, t),
    ...(absent.length === 0 ? [] : [q\`WHEN \${joined(absent, ' OR ')} THEN \${f}\`]),`,
      },
    ],
    tests,
  },
]
