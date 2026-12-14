/**
 * Mutations for correlated body reads and nested related folds across SQL text,
 * Drizzle, SQL lowering/refusal, and partial evaluation (`Expr.judge`).
 * `pnpm mutate packages/metakit/test/relation-correlated.mutations.ts`
 */
const tests = ['packages/metakit/test/relation-correlated.test.ts']

export default [
  {
    name: 'sqlText qualifies outer Column inside a Rows subquery so inner columns do not shadow it',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: `        Column: ({ segments }) =>
          Result.map(column(segments), col =>
            aliasStack.length > 0 && options.table !== undefined
              ? \`\${quoteIdent(options.table)}.\${col}\`
              : col,
          ),`,
        replace: `        Column: ({ segments }) => column(segments),`,
      },
    ],
    tests,
  },
  {
    name: 'sqlText resolves Piece.Each by lexical depth rather than always innermost',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: `          const entry = aliasStack[aliasStack.length - 1 - depth]`,
        replace: `          const entry = aliasStack[aliasStack.length - 1]`,
      },
    ],
    tests,
  },
  {
    name: 'sqlText joins nested Rows against parent subquery alias rather than outer table',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: `      const parent = aliasStack[aliasStack.length - 1 - piece.ofDepth]
      if (parent === undefined) {
        return Result.fail(unsupportedError('a related row is read outside its rows'))
      }
      targetAlias = parent.alias`,
        replace: `      targetAlias = outer`,
      },
    ],
    tests,
  },
  {
    name: 'sqlText assigns a fresh alias per subquery so nested same-table folds do not collide',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: `      const alias = freshAlias()`,
        replace: `      const alias = related.table === outer ? freshAlias() : related.table`,
      },
    ],
    tests,
  },
  {
    name: 'drizzle resolves Piece.Each by lexical depth rather than always innermost',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: `          const entry = aliasStack[aliasStack.length - 1 - depth]`,
        replace: `          const entry = aliasStack[aliasStack.length - 1]`,
      },
    ],
    tests,
  },
  {
    name: 'drizzle validates nested relation key against parent table rather than root table',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: `      targetCols = getTableColumns(parent.rel.table)
      targetAlias = parent.alias`,
        replace: `      targetCols = columns
      targetAlias = parent.alias`,
      },
    ],
    tests,
  },
  {
    name: 'sqlLowering emits lexical depth for outer-bound Piece.Each',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: `            : Result.succeed(sourced(eachPiece(segments, scopes.length - 1 - idx), current))`,
        replace: `            : Result.succeed(sourced(eachPiece(segments, 0), current))`,
      },
    ],
    tests,
  },
  {
    name: 'sqlRelatedRows records lexical ofDepth for bound nested Rows source',
    edits: [
      {
        file: '../src/sqlRelatedRows.ts',
        find: `          ofDepth: scopes.length - 1 - idx,`,
        replace: `          ofDepth: 'root' as const,`,
      },
    ],
    tests,
  },
  {
    name: 'sqlRefusal passes enclosing scopes to relatedRows for nested folds under absorbing ops',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: `  const related = relatedRows(rows, ctx.rowPrefix, ctx.scopes ?? [])`,
        replace: `  const related = relatedRows(rows, ctx.rowPrefix, [])`,
      },
    ],
    tests,
  },
  {
    name: 'partialRows reads bound parent slot in partialEnv so Expr.judge decides nested related folds',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: `          const target =
            related.of.bound === undefined
              ? lookup(related.of.segments)
              : lookupBound(partialEnv, related.of.bound, related.of.segments)`,
        replace: `          const target =
            related.of.bound === undefined ? lookup(related.of.segments) : Option.none()`,
      },
    ],
    tests,
  },
]
