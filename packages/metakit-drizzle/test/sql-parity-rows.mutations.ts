/**
 * Mutations proving `sql-parity-rows.test.ts` catches an untyped literal
 * parameter folded over related rows (`SUM($1)` on Postgres), and that the
 * generated updates over text, booleans, literals, nulls and money catch what
 * `Sql.toUpdate`, `Drizzle.toUpdate` and a custom operation's lowering could
 * get wrong:
 *   `pnpm mutate packages/metakit-drizzle/test/sql-parity-rows.mutations.ts`
 */
const tests = ['packages/metakit-drizzle/test/sql-parity-rows.test.ts']

export default [
  {
    name: 'a literal folded over related rows is left untyped',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: "observe === 'truth' || numericFold(rows.fold.id) || rows.fold.id === 'the'\n                ? typedArm",
        replace: "observe === 'truth'\n                ? typedArm",
      },
    ],
    tests,
    survives:
      'a number literal already carries its own cast (Value cast: operand), so typedArm only casts it twice (CAST($1::bigint AS bigint)); the arms of a fold meet no mismatch either way',
  },
  {
    // SQL's SET reads the old row; a step whose later write read an earlier one's value disagrees.
    name: 'a write reads the column an earlier write of its step set',
    edits: [
      {
        file: '../../metakit/src/transitionStep.ts',
        find: "          add(computed, valueOf(writes[at]!.value.node, 'state'))\n        }",
        replace:
          "        }\n        let seen = state\n        for (let at = 0; at < writes.length; at++) { const eq = writes[at]!; const value = evaluate(eq.value.node, { ...env, state: seen }, 'state'); if (isRefusal(value)) add(refusals, value); else { const written = putAt(seen, eq.target, value); if (Result.isSuccess(written)) seen = written.success } add(computed, value) }",
      },
    ],
    tests,
  },
  {
    name: 'a text order lowers case-insensitively on SQLite',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: ': q`(${left}${sqliteCollation(ctx.dialect)} ${operator} ${right})`',
        replace: ': q`(${left} COLLATE NOCASE ${operator} ${right})`',
      },
    ],
    tests,
  },
  {
    name: 'a text order lowers case-insensitively on Postgres',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: '? q`(${left} ${operator} ${exactText(ctx.dialect, right)})`',
        replace: '? q`(lower(${left}) ${operator} ${exactText(ctx.dialect, q`lower(${right})`)})`',
      },
    ],
    tests,
  },
  {
    name: 'text equality lowers case-insensitively on SQLite',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: 'q`(${l}${sqliteCollation(ctx.dialect, text)} ${operator(ctx.dialect)} ${r})`',
        replace:
          "text && ctx.dialect === 'sqlite' ? q`(${l} COLLATE NOCASE ${operator(ctx.dialect)} ${r})` : q`(${l} ${operator(ctx.dialect)} ${r})`",
      },
    ],
    tests,
  },
  {
    name: 'eq.is lowers as =, which is null of a null',
    edits: [
      {
        file: '../../metakit/src/sqlOperators.ts',
        find: "textEqual(byDialect('IS NOT DISTINCT FROM', 'IS'))(checked, proof, inner)",
        replace: "textEqual(byDialect('=', '='))(checked, proof, inner)",
      },
    ],
    tests,
  },
  {
    name: 'the coalesce arms are swapped',
    edits: [
      {
        file: '../../metakit/src/sqlOperators.ts',
        find: 'q`COALESCE(${value}, ${fallback})`',
        replace: 'q`COALESCE(${fallback}, ${value})`',
      },
    ],
    tests,
  },
  {
    name: 'a conditional drops its else branch',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: 'WHEN NOT ${c} THEN ${typedArm(ctx.dialect, otherwise, e)} END)`',
        replace: 'END)`',
      },
    ],
    tests,
  },
  {
    name: 'a custom operation that handles null reads a refused argument as null',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: "return op.nulls === 'own' ? absorb(Node.foreignName(op), args, ctx, call) : call(ctx)",
        replace: 'return call(ctx)',
      },
    ],
    tests,
  },
  {
    name: "a custom call's text is not parenthesized",
    edits: [
      {
        file: '../../metakit/src/operationSql.ts',
        find: "Result.map(rendered, inner =>\n      combine(['(', inner, containsLineComment(fragment) ? '\\n)' : ')']),\n    )",
        replace: 'Result.map(rendered, inner => combine([inner]))',
      },
    ],
    tests,
  },
  {
    name: 'a literal argument of a custom call is left untyped',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: 'let marked = markArgument(each.success)',
        replace: 'let marked = each.success',
      },
    ],
    tests,
  },
  {
    // `left(text, bigint)` does not exist on Postgres.
    name: "a custom call's literal integer argument is cast bigint",
    edits: [
      {
        file: '../../metakit/src/sqlPieces.ts',
        find: "Piece.Value({ value: piece.value, cast: 'argument' })",
        replace: "Piece.Value({ value: piece.value, cast: 'operand' })",
      },
    ],
    tests,
  },
  {
    name: 'an update drops the test of a refused step',
    edits: [
      {
        file: '../../metakit/src/sqlPipeline.ts',
        find: 'const when = updateGuard(update, dialect)',
        replace: 'const when = update.when',
      },
    ],
    tests,
  },
  // The generated terms over lists and calendar days catch each of these as a class.
  {
    name: "SQLite's list membership reads the row's columns inside json_each",
    edits: [
      {
        file: '../../metakit/src/sqlHas.ts',
        find: 'const needle = q`"__has"."needle"`',
        replace: 'const needle = value',
      },
      {
        file: '../../metakit/src/sqlHas.ts',
        find: 'FROM (SELECT ${list} AS "list", ${value} AS "needle") AS "__has", json_each("__has"."list") AS "__each"',
        replace: 'FROM json_each(${list}) AS "__each"',
      },
    ],
    tests,
  },
  {
    name: 'startOfMonth answers a day outside the calendar',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: "const day = onlyWhere(inCalendar(d), d)\n  return dialect === 'postgres'",
        replace: "const day = d\n  return dialect === 'postgres'",
      },
    ],
    tests,
  },
  {
    name: 'addMonths reaches any month',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: 'const count = onlyWhere(q`((${month} + (${n})) BETWEEN 12 AND 119999)`, n)',
        replace: 'const count = n',
      },
    ],
    tests,
  },
  {
    name: 'a month operation over a refused operand and a null one reads as null',
    edits: [
      {
        file: '../../metakit/src/sqlRefusal.ts',
        find: "    ...whenTrue(prior, sqlBool(d, true)),\n    ...(absent.length === 0 ? [] : [q`WHEN ${joined(absent, ' OR ')} THEN ${sqlBool(d, false)}`]),\n  ]\n  const outside",
        replace:
          "    ...(absent.length === 0 ? [] : [q`WHEN ${joined(absent, ' OR ')} THEN ${sqlBool(d, false)}`]),\n  ]\n  const outside",
      },
    ],
    tests,
  },
]
