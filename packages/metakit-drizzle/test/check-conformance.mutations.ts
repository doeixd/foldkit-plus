const tests = ['packages/metakit-drizzle/test/check-conformance.test.ts']

// Each CHECK made to accept what the rules refuse, which the generated sweep must find,
// or to hold text no database can.
export default [
  {
    name: 'a literal in SQL text keeps a lone surrogate',
    edits: [
      {
        file: '../../metakit/src/sqlRender.ts',
        find: '  const value = textAsRead(given)\n',
        replace: '  const value = given\n',
      },
    ],
    tests,
  },
  {
    name: 'a CHECK passes where a rule is unknown, as SQL lets a NULL CHECK pass',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: '  return Result.succeed({ sql: sqlIsTrue(dialect, all), omitted: unread })',
        replace: '  return Result.succeed({ sql: q`(${all})`, omitted: unread })',
      },
    ],
    tests,
  },
  {
    name: 'a CHECK holds only the first rule of the Schema',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: '    rules.push(sourced(lowered.success, rule.expr.node, annotated))\n  }\n  const literals',
        replace:
          '    if (rules.length === 0) rules.push(sourced(lowered.success, rule.expr.node, annotated))\n  }\n  const literals',
      },
    ],
    tests,
  },
]
