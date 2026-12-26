/**
 * The checks the `Written` screen states of text holding no NUL, a list
 * literal, and a record a condition chooses: each mutation drops one, states
 * it of the wrong arm, or decides a literal the wrong way.
 * `pnpm mutate packages/metakit/test/sql-written-fits.mutations.ts`.
 */
const test = 'packages/metakit/test/sql-written-fits.test.ts'
const file = '../src/sqlStatements.ts'

export default [
  {
    name: 'SQLite states no NUL check',
    edits: [
      {
        file,
        find: "          fit.value.noNul\n            ? Option.map(\n                kindCheckPredicate('noNul', value, options.dialect),\n                rule => q`((${value}) IS NULL OR ${rule})`,\n              )\n            : Option.none(),",
        replace: '          Option.none(),',
      },
    ],
    tests: [test],
  },
  {
    name: 'a read whose own Schema holds no NUL is screened anyway',
    edits: [
      {
        file,
        find: "noNul: rules.some(Rule.$is('NoNul')) && mayHoldNul(term),",
        replace: "noNul: rules.some(Rule.$is('NoNul')),",
      },
      { file, find: '(!fit.noNul || own.noNul)', replace: '!fit.noNul' },
    ],
    tests: [test],
  },
  {
    name: 'SQL states no check that a text is not empty',
    edits: [
      {
        file,
        find: 'notEmpty: rules.some(rule => notEmpty(rule) && rule.length === 1),',
        replace: 'notEmpty: false,',
      },
    ],
    tests: [test],
  },
  {
    name: 'SQLite leaves unwritten a row whose text holds a NUL, where the check asks only that it is not empty',
    edits: [
      {
        file: '../src/sqlExact.ts',
        find: "? q`((${value})${sqliteCollation(dialect)} <> '')`",
        replace:
          "? q`((CASE WHEN instr(${value}, char(0)) > 0 THEN NULL ELSE ${value} END) <> '')`",
      },
    ],
    tests: [test],
  },
  {
    name: 'a list literal is decided as refused',
    edits: [
      {
        file,
        find: '  return Option.some(storedFits(check, stored, value))',
        replace: '  return Option.some(false)',
      },
    ],
    tests: [test],
  },
  {
    name: 'a chosen record owes its first arm on every row',
    edits: [
      {
        file,
        find: 'THEN (${kept}) WHEN ${sqlIsFalse(options.dialect, cond)} THEN (${other})',
        replace: 'THEN (${kept}) WHEN ${sqlIsFalse(options.dialect, cond)} THEN (${kept})',
      },
    ],
    tests: [test],
  },
  {
    name: 'a chosen record owes its second arm on every row',
    edits: [
      {
        file,
        find: 'THEN (${kept}) WHEN ${sqlIsFalse(options.dialect, cond)} THEN (${other})',
        replace: 'THEN (${other}) WHEN ${sqlIsFalse(options.dialect, cond)} THEN (${other})',
      },
    ],
    tests: [test],
  },
]
