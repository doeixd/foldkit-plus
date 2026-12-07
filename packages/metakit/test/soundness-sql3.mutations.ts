/**
 * Mutations for H1–H10 of the third SQL and Drizzle soundness pass (2026-12-06).
 * Each mutation reverts one fix and must be killed by `soundness-sql3.test.ts`.
 * `pnpm mutate packages/metakit/test/soundness-sql3.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-sql3.test.ts']

export default [
  {
    name: 'H1: isIntAst omits safe-integer SchemaAST.Literal',
    edits: [
      {
        file: '../src/ops/integerTerm.ts',
        find: `    : isInteger(ast) ||
        (SchemaAST.isLiteral(ast) &&
          typeof ast.literal === 'number' &&
          Number.isSafeInteger(ast.literal)) ||`,
        replace: `    : isInteger(ast) ||
        (false && SchemaAST.isLiteral(ast) &&
          typeof ast.literal === 'number' &&
          Number.isSafeInteger(ast.literal)) ||`,
      },
    ],
    tests,
  },
  {
    name: 'H1: widenPostgresOperand omits double precision cast for non-integer-proven operands',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: `    ? integer
      ? q\`CAST(\${sql} AS numeric)\`
      : q\`CAST(\${sql} AS double precision)\``,
        replace: `    ? integer
      ? q\`CAST(\${sql} AS numeric)\`
      : sql`,
      },
    ],
    tests,
  },
  {
    name: 'H2: lowerStep puts variantRefusal beside kept.refused in OR instead of gating with CASE',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: `    if (variant.success.length > 0 && kept.success.refused.length > 0) {
      refusals.push(q\`(CASE WHEN \${kept.success.refused} THEN TRUE ELSE \${variant.success} END)\`)
    } else {
      refusals.push(variant.success, kept.success.refused)
    }`,
        replace: `    refusals.push(variant.success, kept.success.refused)`,
      },
    ],
    tests,
  },
  {
    name: 'H3: If checks isNullLit instead of isBareNull',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: `isBareNull(t) && isBareNull(e)`,
        replace: `false && isBareNull(t) && isBareNull(e)`,
      },
    ],
    tests,
  },
  {
    name: 'H3: Match skips allNull simplification to bare NULL',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: `if (allNull) return q\`NULL\``,
        replace: `if (false && allNull) return q\`NULL\``,
      },
    ],
    tests,
  },
  {
    name: 'H3: nullOnRefusal wraps bare NULL body in CASE WHEN ... THEN NULL ELSE NULL END',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: `  check.length === 0 || isBareNull(body)`,
        replace: `  check.length === 0`,
      },
    ],
    tests,
  },
  {
    name: 'H4: postgresArrayType drops mixed numeric array typing',
    edits: [
      {
        file: '../src/sqlPieces.ts',
        find: `  if ([...types].every(isNumericPgType)) {`,
        replace: `  if (false && [...types].every(isNumericPgType)) {`,
      },
    ],
    tests,
  },
  {
    name: 'H5: Sql.toValue skips Postgres standalone array typing and untypable array refusal',
    edits: [
      {
        file: '../src/sql.ts',
        find: `    if (sql.length === 1 && SqlPiece.$is('Value')(sql[0]!) && Array.isArray(sql[0]!.value)) {`,
        replace: `    if (false && sql.length === 1 && SqlPiece.$is('Value')(sql[0]!) && Array.isArray(sql[0]!.value)) {`,
      },
    ],
    tests,
  },
  {
    name: 'H5: typedArm skips Postgres array literal cast in CASE arms',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: `  if (
    Array.isArray(node.value) &&`,
        replace: `  if (
    false && Array.isArray(node.value) &&`,
      },
    ],
    tests,
  },
  {
    name: 'H6: sqlText relatedSubquery omits COLLATE BINARY on SQLite FK join',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: `      const eqOp = \`\${sqliteCollation(options.dialect)} = \``,
        replace: `      const eqOp = ' = '`,
      },
    ],
    tests,
  },
  {
    name: 'H6: drizzle relatedSubquery omits COLLATE BINARY on SQLite FK join',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: `                          const joinEq = sql.raw(\`\${sqliteCollation(options.dialect)} = \`)`,
        replace: `                          const joinEq = sql.raw(' = ')`,
      },
    ],
    tests,
  },
  {
    name: 'H7: matchTarget omits COLLATE BINARY for unknown-kind SQLite Match subjects',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: `  return withSqliteBinary(ctx.dialect, sql, kind === 'text' || kind === 'unknown', true)`,
        replace: `  return withSqliteBinary(ctx.dialect, sql, kind === 'text', true)`,
      },
    ],
    tests,
  },
  {
    name: 'H8: related-row Each path omits tuple POSITION refusal',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: `          if (segments.some(segment => POSITION.test(segment))) {
            return unsupported(
              \`arr.at: "\${Path.format(segments)}" reads a position of a list or tuple held in one column, which SQL does not read\`,
            )
          }`,
        replace: `          if (false && segments.some(segment => POSITION.test(segment))) {
            return unsupported(
              \`arr.at: "\${Path.format(segments)}" reads a position of a list or tuple held in one column, which SQL does not read\`,
            )
          }`,
      },
    ],
    tests,
  },
  {
    name: 'H9: Call lowering skips checkOperandKinds',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: `          return Result.flatMap(checkOperandKinds(op.id, args), () =>
            Result.map(internalOps[op.id](args, ctx), markUntyped),
          )`,
        replace: `          return Result.map(internalOps[op.id](args, ctx), markUntyped)`,
      },
    ],
    tests,
  },
  {
    name: 'H9: If lowering skips boolean condition domain check',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: `        Result.flatMap(checkArgDomain('if', cond, 'boolean'), () =>`,
        replace: `        Result.flatMap(Result.succeed(undefined), () =>`,
      },
    ],
    tests,
  },
  {
    name: 'H9: Match lowering skips text subject domain check',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: `        if (cases.length > 0) {
          const subjectKind = checkArgDomain('match', on, 'text')`,
        replace: `        if (false && cases.length > 0) {
          const subjectKind = checkArgDomain('match', on, 'text')`,
      },
    ],
    tests,
  },
  {
    name: 'H9: checkArgDomain skips isListNode check for non-list operators',
    edits: [
      {
        file: '../src/sqlOperandKinds.ts',
        find: `  if (domain !== 'list' && isListNode(arg)) return fail('list')`,
        replace: `  if (false && domain !== 'list' && isListNode(arg)) return fail('list')`,
      },
    ],
    tests,
  },
  {
    name: 'H10: Sql.toValue omits + 0 normalization for Postgres float values',
    edits: [
      {
        file: '../src/sql.ts',
        find: `    if (!isBareNull(sql) && operandKind(expr.node) === 'number' && !isAlwaysInteger(expr.node)) {`,
        replace: `    if (false && !isBareNull(sql) && operandKind(expr.node) === 'number' && !isAlwaysInteger(expr.node)) {`,
      },
    ],
    tests,
  },
]
