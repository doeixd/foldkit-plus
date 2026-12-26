const tests = ['packages/metakit/test/sql-to-check-omitted.test.ts']

export default [
  {
    name: 'exprRules omits ast on self Path, breaking integer check lowering for isMultipleOf',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: "    ast: Option.some(ast),\n    ...Node.placedForms(place, { positions: [formOf(ast)], terminal: 'declared' }),",
        replace: '    ast: Option.none(),',
      },
    ],
    tests,
  },
  {
    name: 'exprRules skips Term rules from readCheck on Filter checks',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: `          Term: ({ expr }) => {
            for (const node of splitAnd(expr)) keep(node, message)
          },`,
        replace: '          Term: () => {},',
      },
    ],
    tests,
  },
  {
    name: 'exprRules drops Refused checks instead of recording them in unread',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: `          Refused: ({ id, reason }) => {
            unread.push({
              at,
              id: ann?.representation?.id === undefined ? Option.none() : Option.some(id),
              describe: reason,
            })
          },`,
        replace: '          Refused: () => {},',
      },
    ],
    tests,
  },
  {
    name: 'exprRules tags representation-less custom filters with Option.some instead of Option.none',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: 'id: ann?.representation?.id === undefined ? Option.none() : Option.some(id),',
        replace: 'id: Option.some(id),',
      },
    ],
    tests,
  },
  {
    name: 'lowerCheckPartial drops omitted checks when no rules lowered',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: 'if (rules.length === 0) return Result.succeed({ sql: sqlBool(dialect, true), omitted: unread })',
        replace:
          'if (rules.length === 0) return Result.succeed({ sql: sqlBool(dialect, true), omitted: [] })',
      },
    ],
    tests,
  },
  {
    name: 'lowerCheckPartial drops omitted checks when some rules lowered',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: 'return Result.succeed({ sql: sqlIsTrue(dialect, all), omitted: unread })',
        replace: 'return Result.succeed({ sql: sqlIsTrue(dialect, all), omitted: [] })',
      },
    ],
    tests,
  },
  {
    name: 'Sql.toCheckPartial drops omitted checks when rendering',
    edits: [
      {
        file: '../src/sqlTextPipeline.ts',
        find: 'Result.map(render(sql), clause => ({ sql: `CHECK (${clause})`, omitted })),',
        replace: 'Result.map(render(sql), clause => ({ sql: `CHECK (${clause})`, omitted: [] })),',
      },
    ],
    tests,
  },
]
