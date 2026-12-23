/**
 * Plan row 72: SQL keeps a refusal apart from NULL where NULL would be used as
 * a value (an `UPDATE`, an aggregate, an operation that handles null itself),
 * and a related min or max apart from a non-finite value. Each mutation puts
 * a context's old behaviour back.
 * `pnpm mutate packages/metakit-drizzle/test/sql-refusal-kept.mutations.ts`.
 */
const kept = 'packages/metakit-drizzle/test/sql-refusal-kept.test.ts'
const sweep = 'packages/metakit-drizzle/test/sql-parity-rows.test.ts'
const review = 'packages/metakit/test/sql-review.test.ts'

export default [
  {
    name: 'an UPDATE stores the NULL of a refused write',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: '  refused.length === 0\n    ? when',
        replace: '  true\n    ? when',
      },
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: "lowerAt(term, 'value', refused.length > 0)",
        replace: "lowerAt(term, 'value', false)",
      },
    ],
    tests: [kept, sweep],
  },
  {
    name: "an UPDATE does not test its emits' refusal",
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: 'for (const entry of transition.emits) {',
        replace: 'for (const entry of transition.emits.slice(0, 0)) {',
      },
    ],
    tests: [kept, sweep],
  },
  {
    name: 'an UPDATE tests the fields of an emit that does not fire',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: 'q`(${sqlIsTrue(options.dialect, sourced(fires.success, entry.when.value, when))} AND COALESCE((${fieldsRefused}), ${sqlBool(options.dialect, false)}))`',
        replace: 'q`(COALESCE((${fieldsRefused}), ${sqlBool(options.dialect, false)}))`',
      },
    ],
    tests: [kept, sweep],
  },
  {
    name: 'an aggregate skips the NULL of a refused contribution',
    edits: [
      {
        file: '../../metakit/src/aggregatesSql.ts',
        find: '[check.success, nonFinite].filter',
        replace: '[nonFinite].filter',
      },
    ],
    tests: [kept, sweep],
  },
  {
    name: "an aggregate's value is not NULL where it is refused",
    edits: [
      {
        file: '../../metakit/src/aggregatesSql.ts',
        find: 'text: `(CASE WHEN ${status} = 1 THEN NULL ELSE ${value.text} END)`,',
        replace: 'text: `(CASE WHEN ${status} = 3 THEN NULL ELSE ${value.text} END)`,',
      },
    ],
    tests: [kept, sweep],
  },
  {
    name: "a sum's refused leaves out its total past the safe range",
    edits: [
      {
        file: '../../metakit/src/aggregatesSql.ts',
        find: 'text: outside === undefined ? refusedText : `(${refusedText} OR ${outside.text})`,',
        replace: 'text: refusedText,',
      },
    ],
    tests: [sweep],
  },
  {
    name: 'an operation that handles null itself reads a refused argument as null',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: "return op.nulls === 'own' ? absorb(Node.foreignName(op), args, ctx, call) : call(ctx)",
        replace: 'return call(ctx)',
      },
    ],
    tests: [kept, sweep],
  },
  {
    name: 'a related min or max answers a non-finite value',
    edits: [
      {
        file: '../../metakit/src/sqlRender.ts',
        find: '`(SELECT CASE WHEN ${finite[parts.dialect]} THEN',
        replace: '`(SELECT CASE WHEN TRUE THEN',
      },
    ],
    tests: [review],
  },
]
