/**
 * Mutations proving `sql-list-calendar.test.ts` catches each fix it holds
 * reverted:
 *   `pnpm mutate packages/metakit/test/sql-list-calendar.mutations.ts`
 */
const tests = ['packages/metakit/test/sql-list-calendar.test.ts']

export default [
  {
    name: "SQLite's list membership reads the row's columns inside json_each",
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'const needle = q`"__has"."needle"`',
        replace: 'const needle = value',
      },
      {
        file: '../src/sqlOperators.ts',
        find: 'FROM (SELECT ${list} AS "list", ${value} AS "needle") AS "__has", json_each("__has"."list") AS "__each"',
        replace: 'FROM json_each(${list}) AS "__each"',
      },
    ],
    tests,
  },
  {
    name: "Postgres's list length counts every cell of a list of lists",
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: 'COALESCE(array_length(${list}, 1), 0)',
        replace: 'cardinality(${list})',
      },
    ],
    tests,
  },
  {
    name: "Postgres's list length reads a null list as empty",
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: 'q`(CASE WHEN (${list}) IS NULL THEN NULL ELSE COALESCE(array_length(${list}, 1), 0) END)`',
        replace: 'q`COALESCE(array_length(${list}, 1), 0)`',
      },
    ],
    tests,
  },
  {
    name: 'startOfMonth answers a day outside the calendar',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: "const day = onlyWhere(inCalendar(d), d)\n  return dialect === 'postgres'",
        replace: "const day = d\n  return dialect === 'postgres'",
      },
    ],
    tests,
  },
  {
    name: 'addMonths answers a day outside the calendar',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: 'const day = onlyWhere(inCalendar(d), d)\n  const date',
        replace: 'const day = d\n  const date',
      },
    ],
    tests,
  },
  {
    // Postgres also raises casting a count past `integer`.
    name: 'addMonths reaches any month',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: 'const count = onlyWhere(q`((${month} + (${n})) BETWEEN 12 AND 119999)`, n)',
        replace: 'const count = n',
      },
    ],
    tests,
  },
  {
    name: 'addMonths reaches the month before 0001-01',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: 'BETWEEN 12 AND 119999',
        replace: 'BETWEEN 11 AND 119999',
      },
    ],
    tests,
  },
  {
    name: 'addMonths reaches the month after 9999-12',
    edits: [
      {
        file: '../src/sqlBuilders.ts',
        find: 'BETWEEN 12 AND 119999',
        replace: 'BETWEEN 12 AND 120000',
      },
    ],
    tests,
  },
  {
    name: 'a month operation has no refusal test, so a step writing one is not lowered',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: 'return calendarRefusal(call, ctx)',
        replace: 'return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a month operation is never refused once lowered',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: 'const outside = q`(${result} IS NULL)`',
        replace: 'const outside = q`FALSE`',
      },
    ],
    tests,
  },
  {
    name: 'a month operation with a null operand reads as refused',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: "...(absent.length === 0 ? [] : [q`WHEN ${joined(absent, ' OR ')} THEN FALSE`]),\n  ]\n  const outside",
        replace: ']\n  const outside',
      },
    ],
    tests,
  },
]
