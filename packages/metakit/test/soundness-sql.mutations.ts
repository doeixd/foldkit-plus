/**
 * Mutations for H1–H15 of the first SQL and Drizzle soundness pass (2026-12-06).
 * Each mutation reverts one fix and must be killed by `soundness-sql.test.ts`.
 * `pnpm mutate packages/metakit/test/soundness-sql.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-sql.test.ts']

export default [
  {
    name: 'H1: relatedSubquery omits outer parentheses around NOT EXISTS',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "              text('('),\n              text('NOT EXISTS (SELECT 1 FROM '),\n              from,\n              text(' WHERE '),\n              matches,\n              text(' AND NOT (('),\n              test,\n              text(`)${isTrueSuffix}))`),\n              text(')'),",
        replace:
          "              text('NOT EXISTS (SELECT 1 FROM '),\n              from,\n              text(' WHERE '),\n              matches,\n              text(' AND NOT (('),\n              test,\n              text(`)${isTrueSuffix}))`),",
      },
    ],
    tests,
  },
  {
    name: 'H2: arithmeticRefusal skips Postgres float underflow guard',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: "d === 'postgres' && operator === '*' && !integerArithmetic(args)",
        replace: "false && d === 'postgres' && operator === '*' && !integerArithmetic(args)",
      },
    ],
    tests,
  },
  {
    name: 'H3: num.neg skips + 0 zero normalization',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'q`((- ${widened}) + 0)`',
        replace: 'q`(- ${widened})`',
      },
    ],
    tests,
    survives:
      'the inner + 0 is redundant: on Postgres the single emitter normalizeNegativeZero wraps every non-integer numeric result in + 0 (the text shows it doubled), and SQLite reads -x of 0.0 back as 0, so no reader sees -0 either way',
  },
  {
    name: 'H4: null.coalesce emits COALESCE(NULL, NULL) instead of bare NULL',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'isBareNull(value) && isBareNull(fallback)',
        replace: 'false && isBareNull(value) && isBareNull(fallback)',
      },
    ],
    tests,
  },
  {
    name: 'H5: lowerCheckExact skips withSchemaAst',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '    const lowered = lowerPredicate(\n      annotated,',
        replace: '    const lowered = lowerPredicate(\n      rule.expr.node,',
      },
    ],
    tests,
  },
  {
    name: 'H5: nullTestOf skips Option(Struct) presence resolution',
    edits: [
      {
        file: '../src/sqlPresence.ts',
        find: 'if (Option.isNone(fieldsOf(ast)) && !present(ast).some(SchemaAST.isObjects)) {',
        replace: 'if (absenceOf(ast).isOption || Option.isNone(fieldsOf(ast))) {',
      },
    ],
    tests,
  },
  {
    name: 'H6: lowerHas skips CHECK subquery refusal',
    edits: [
      {
        file: '../src/sqlHas.ts',
        find: "if (ctx.check === true && (ctx.dialect === 'sqlite' || hazards.nonFinite)) {",
        replace:
          "if (false && ctx.check === true && (ctx.dialect === 'sqlite' || hazards.nonFinite)) {",
      },
    ],
    tests,
  },
  {
    name: 'H7: presence treats union-of-structs field as leaf scalar column',
    edits: [
      {
        file: '../src/sqlPresence.ts',
        find: 'if (Option.isNone(fieldsOf(field.type)) && !present(field.type).some(SchemaAST.isObjects)) {',
        replace: 'if (Option.isNone(fieldsOf(field.type))) {',
      },
    ],
    tests,
  },
  {
    name: 'H8: sqlText Each skips related columnNames collision check',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: 'Result.map(entry.column(segments), col => `${quoteIdent(entry.alias)}.${col}`)',
        replace: 'Result.succeed(`${quoteIdent(entry.alias)}.${options.column(segments)}`)',
      },
    ],
    tests,
  },
  {
    name: 'H8: drizzle Each skips related columnNames collision check',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'Result.flatMap(entry.column(segments), name =>',
        replace: "Result.flatMap(Result.succeed(segments.join('_')), name =>",
      },
    ],
    tests,
  },
  {
    name: 'H9: lowerRows allows non-numeric min/max over related rows',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: "if ((related.fold === 'min' || related.fold === 'max') && Option.isSome(rows.value)) {",
        replace:
          "if (false && (related.fold === 'min' || related.fold === 'max') && Option.isSome(rows.value)) {",
      },
    ],
    tests,
  },
  {
    name: 'H10: lowerRows skips rows.reduce commutative-monoid identity check',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: "if (related.fold === 'reduce') {",
        replace: "if (false && related.fold === 'reduce') {",
      },
    ],
    tests,
  },
  {
    name: 'H11: oneKind ignores array and unknown arms',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: "const nonNull = arms.map(armKind).filter(kind => kind !== 'null')",
        replace:
          "const nonNull = arms.map(operandKind).filter(kind => kind !== 'null' && kind !== 'unknown')",
      },
    ],
    tests,
  },
  {
    name: 'H12: lowerUpdate skips transition.suppliedSchema check',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "      case 'Supplied': {\n        const admitted = admission(\n          transition.keeps.supplied,\n          transition.accepts.supplied,\n          admittedSupplied,\n          stage,\n          Why.Supplied(),\n        )\n        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)\n        admittedSupplied = admitted.success\n        break\n      }",
        replace: "      case 'Supplied': {\n        break\n      }",
      },
    ],
    tests,
  },
  {
    name: 'H13: lowerStep skips write.holds refusal for declared sets',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: 'if (write.holds !== undefined) {',
        replace: 'if (false && write.holds !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'H14: wholeColumns skips Option(Struct) expansion',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '  return Option.flatMap(ast, held => {\n    const columns = columnsUnder(held)',
        replace:
          '  return Option.flatMap(ast, held => {\n    if (Option.isSome(Path.optionInner(held))) return Option.none()\n    const columns = columnsUnder(held)',
      },
    ],
    tests,
  },
  {
    name: 'H15: whereId omits COLLATE BINARY on SQLite',
    edits: [
      {
        file: '../src/sqlPipeline.ts',
        find: "q`${key}${sqliteCollation(dialect, typeof value === 'string')} = ${each}`",
        replace: 'q`${key} = ${each}`',
      },
    ],
    tests,
  },
  {
    name: 'H15: variantRefusal tagWrite omits COLLATE BINARY on SQLite',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '${sqliteCollation(dialect, isText)} = (${exactValue(dialect, value)}), ${sqlBool(dialect, false)})`',
        replace: ' = (${exactValue(dialect, value)}), ${sqlBool(dialect, false)})`',
      },
    ],
    tests,
  },
  {
    name: 'H15: variantRefusal NOT IN omits COLLATE BINARY on SQLite',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '${sqliteCollation(dialect, isText)} NOT IN (',
        replace: ' NOT IN (',
      },
    ],
    tests,
  },
]
