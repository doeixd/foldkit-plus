const tests = ['packages/metakit/test/sql-to-check-omitted.test.ts']

export default [
  {
    name: 'exprRules omits ast on self Path, breaking integer check lowering for isMultipleOf',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: 'const self = Node.Path({ segments: at, ast: Option.some(ast) })',
        replace: 'const self = Node.Path({ segments: at, ast: Option.none() })',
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
            for (const node of splitAnd(expr)) out.push({ at, node, message })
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
    name: 'lowerCheckExact drops omitted checks when no rules lowered',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "if (rules.length === 0) return Result.succeed({ sql: [text('TRUE')], omitted: unread })",
        replace:
          "if (rules.length === 0) return Result.succeed({ sql: [text('TRUE')], omitted: [] })",
      },
    ],
    tests,
  },
  {
    name: 'lowerCheckExact drops omitted checks when some rules lowered',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "return Result.succeed({ sql: [text('('), ...all, text(') IS TRUE')], omitted: unread })",
        replace:
          "return Result.succeed({ sql: [text('('), ...all, text(') IS TRUE')], omitted: [] })",
      },
    ],
    tests,
  },
  {
    name: 'Sql.toCheckExact drops omitted checks when rendering',
    edits: [
      {
        file: '../src/sql.ts',
        find: 'Result.map(render(sql), clause => ({ sql: `CHECK (${clause})`, omitted })),',
        replace: 'Result.map(render(sql), clause => ({ sql: `CHECK (${clause})`, omitted: [] })),',
      },
    ],
    tests,
  },
]
