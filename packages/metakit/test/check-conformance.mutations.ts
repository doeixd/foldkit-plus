const tests = ['packages/metakit/test/check-conformance.test.ts']

// Each CHECK made to accept what the rules refuse; the generated sweep must find each.
export default [
  {
    name: 'a CHECK passes where a rule is unknown, as SQL lets a NULL CHECK pass',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "  return Result.succeed({ sql: [text('('), ...all, text(') IS TRUE')], omitted: unread })",
        replace:
          "  return Result.succeed({ sql: [text('('), ...all, text(')')], omitted: unread })",
      },
    ],
    tests,
  },
  {
    name: 'a CHECK holds only the first rule of the Schema',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '    rules.push(lowered.success)\n',
        replace: '    if (rules.length === 0) rules.push(lowered.success)\n',
      },
    ],
    tests,
  },
]
