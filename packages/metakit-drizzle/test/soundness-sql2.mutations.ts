/**
 * Mutations for H1–H11 of the second SQL and Drizzle soundness pass (2026-12-06).
 * Each mutation reverts one fix and must be killed by `soundness-sql2.test.ts`.
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql2.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/soundness-sql2.test.ts']
// The Shape fact's own law draws these shapes (an untyped path, a foreign call) as well.
const shapeTests = [...tests, 'packages/metakit/test/shape-fact.test.ts']

export default [
  {
    name: 'H1: num.neg skips Postgres operand widening',
    edits: [
      {
        file: '../../metakit/src/sqlOperators.ts',
        find: '      const widened = widenPostgresOperand(ctx.dialect, operand, integer)',
        replace: '      const widened = operand',
      },
    ],
    tests,
  },
  {
    name: 'H2: mayHoldNul returns false for untyped paths',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: 'Path: ({ ast }) => Option.match(ast, { onNone: () => true, onSome: astMayHoldNul }),',
        replace: 'Path: ({ ast }) => Option.exists(ast, astMayHoldNul),',
      },
    ],
    tests: shapeTests,
  },
  {
    name: 'H2: mayHoldNul requires args.some(mayHoldNul) for foreign text ops',
    survives:
      'evaluation refuses a NUL a foreign call returns, so the Shape fact law sees a refusal, and this file draws no foreign text result wider than its arguments; owed to a SQLite case that stores one',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: "Node.isForeign(op)\n        ? foreignMayHoldNul(op, args)\n        : op.id === 'arr.at'\n          ? atElementMay(args, v => typeof v === 'string' && hasNul(v), astMayHoldNul)\n          : op.returns === 'operand' && args.some(mayHoldNul),",
        replace:
          "(op.returns === 'operand' || (Node.isForeign(op) && op.returns === 'text')) && args.some(mayHoldNul),",
      },
    ],
    tests: shapeTests,
  },
  {
    name: 'H2: mayHoldNul skips Rows.reduce returning text',
    survives:
      'neither this file nor the Shape fact law draws a Rows.reduce over related rows holding a NUL; owed to that law once it draws related rows',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: "((fold === 'min' || fold === 'max' || fold === 'the') && Option.exists(value, mayHoldNul)) ||\n      (fold === 'reduce' &&\n        op !== undefined &&\n        op.returns === 'text' &&\n        (op.result === undefined ||\n          !astProvenNoNul(op.result.ast) ||\n          !reduceInputWithin(op, value) ||\n          Option.exists(value, mayHoldNul))),",
        replace:
          "(fold === 'min' || fold === 'max' || fold === 'the') && Option.exists(value, mayHoldNul),",
      },
    ],
    tests,
  },
  {
    name: 'H3: mayBeNaN returns false for untyped paths',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: 'Path: ({ ast }) => Option.match(ast, { onNone: () => true, onSome: astMayBeNaN }),',
        replace: 'Path: ({ ast }) => Option.exists(ast, astMayBeNaN),',
      },
    ],
    tests: shapeTests,
  },
  {
    name: 'H3: mayBeNaN returns false for foreign numeric ops',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: "Node.isForeign(op)\n        ? foreignMayBeNaN(op, args)\n        : op.id === 'arr.at'\n          ? atElementMay(args, v => typeof v === 'number' && !Number.isFinite(v), astMayBeNaN)\n          : op.returns === 'operand' && args.some(mayBeNaN),",
        replace: "!Node.isForeign(op) && op.returns === 'operand' && args.some(mayBeNaN),",
      },
    ],
    tests: shapeTests,
  },
  {
    name: 'H3: mayBeNaN skips Rows.reduce returning number',
    survives:
      'neither this file nor the Shape fact law draws a Rows.reduce over related rows holding a non-finite number; owed to that law once it draws related rows',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: "((fold === 'sum' || fold === 'min' || fold === 'max' || fold === 'the') &&\n        Option.exists(value, mayBeNaN)) ||\n      (fold === 'reduce' &&\n        op !== undefined &&\n        op.returns === 'number' &&\n        (op.result === undefined ||\n          !astProvenFinite(op.result.ast) ||\n          !reduceInputWithin(op, value) ||\n          Option.exists(value, mayBeNaN))),",
        replace:
          "(fold === 'sum' || fold === 'min' || fold === 'max' || fold === 'the') && Option.exists(value, mayBeNaN),",
      },
    ],
    tests,
  },
  {
    name: 'H4: SQLite related sum falls back to single 64-bit SUM accumulator',
    edits: [
      {
        file: '../../metakit/src/sqlRender.ts',
        find: '        if (parts.dialect === \'sqlite\') {\n          const { limbs, exact } = sumParts.sqlite\n          return join([\n            text(`(SELECT ${exact} FROM (SELECT ${limbs} FROM `),\n            values,\n            text(\' AS "__sum") AS "__limbs")\'),\n          ])\n        }',
        replace:
          '        if (parts.dialect === \'sqlite\') {\n          return join([\n            text(`(SELECT CASE WHEN COALESCE(SUM(CASE WHEN "v" <> CAST("v" AS INTEGER) OR "v" NOT BETWEEN -${SAFE} AND ${SAFE} THEN 1 ELSE 0 END), 0) = 0 THEN (CASE WHEN COALESCE(SUM(CASE WHEN "v" BETWEEN -${SAFE} AND ${SAFE} THEN CAST("v" AS INTEGER) END), 0) BETWEEN -${SAFE} AND ${SAFE} THEN COALESCE(SUM(CASE WHEN "v" BETWEEN -${SAFE} AND ${SAFE} THEN CAST("v" AS INTEGER) END), 0) END) END FROM `),\n            values,\n            text(\' AS "__sum")\'),\n          ])\n        }',
      },
    ],
    tests,
  },
  {
    name: 'H5: reduceAggregate wraps aggregate in COALESCE(agg, idSql)',
    edits: [
      {
        file: '../../metakit/src/sqlRender.ts',
        find: "          Option.some(\n            join([\n              text('CASE WHEN COUNT(\"v\") = 0 THEN '),\n              idSql,\n              text(' ELSE '),\n              agg,\n              text(' END'),\n            ]),\n          ),",
        replace:
          "          Option.some(join([text('COALESCE('), agg, text(', '), idSql, text(')')])),",
      },
    ],
    tests,
  },
  {
    name: 'H6: parentRefusal checks Path.optionInner instead of absenceOf(ast).forms.none',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: 'if (absenceOf(ast.value).forms.none) {',
        replace: 'if (Option.isSome(Path.optionInner(ast.value))) {',
      },
    ],
    tests,
  },
  {
    // readSegments propagates refusals too. Dropping just the fast path changes no answer.
    name: 'H7: columnOf treats a refused whole record as missing fields',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: 'Node.isRefusal(held)\n        ? Result.succeed(value)\n        : Result.succeed(',
        replace:
          'Node.isRefusal(held)\n        ? Result.succeed(Node.Lit({ value: null }))\n        : Result.succeed(',
      },
    ],
    tests,
  },
  {
    name: 'H8: lowerStep skips heterogeneous union struct check when wholeColumns is none',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: 'isHeterogeneousStruct(state.value, write.target)',
        replace: 'false && isHeterogeneousStruct(state.value, write.target)',
      },
    ],
    tests,
  },
  {
    // rulesOfExact already reports string checks that admit NUL before dialect lowering.
    name: 'H9: SQLite loses omitted Schema checks before lowering',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: 'if (Option.isNone(kind)) unread.push(check)',
        replace: "if (Option.isNone(kind)) { if (dialect !== 'sqlite') unread.push(check) }",
      },
    ],
    tests,
  },
  {
    name: 'H9: lowerCheckExact skips Postgres NaN-accepting upper bound lowering',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: "if (dialect === 'postgres') {\n        const upper = matchPgNanUpperBound(core, rule.at, entries)",
        replace:
          "if (false && dialect === 'postgres') {\n        const upper = matchPgNanUpperBound(core, rule.at, entries)",
      },
    ],
    tests,
  },
  {
    name: 'H10: postgresProduct omits OFFSET 0 subquery pull-up fences',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: 'AS "__r" OFFSET 0) AS "__m" OFFSET 0) AS "__m")`',
        replace: 'AS "__r") AS "__m") AS "__m")`',
      },
    ],
    tests,
  },
  {
    name: 'H11: oneKind allows all-empty-list conditionals without typed elements',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: 'if (hasList && kinds.size === 0) {',
        replace: 'if (false && hasList && kinds.size === 0) {',
      },
    ],
    tests,
  },
]
