/**
 * Mutations for SQL's element read at a literal index (`packages/metakit/src/sqlElementAt.ts`,
 * the kind `passes/shapeKind.ts` gives it, and readiness):
 * `pnpm mutate packages/metakit/test/sql-element-at.mutations.ts`.
 */
const tests = ['packages/metakit/test/sql-element-at.test.ts']

export default [
  {
    name: 'SQLite counts positions from 1',
    edits: [
      {
        file: '../src/sqlElementAt.ts',
        find: "wellFormedSqlite(q`json_extract(${column}, '$[${String(at)}]')`)",
        replace: "wellFormedSqlite(q`json_extract(${column}, '$[${String(at + 1)}]')`)",
      },
      {
        file: '../src/sqlElementAt.ts',
        find: ": q`json_extract(${column}, '$[${String(at)}]')`",
        replace: ": q`json_extract(${column}, '$[${String(at + 1)}]')`",
      },
    ],
    tests,
  },
  {
    name: 'Postgres counts positions from 0',
    edits: [
      {
        file: '../src/sqlElementAt.ts',
        find: 'q`(${column})[array_lower(${column}, 1) + ${String(at)}]`',
        replace: 'q`(${column})[array_lower(${column}, 1) + ${String(at - 1)}]`',
      },
    ],
    tests,
  },
  {
    name: 'a negative index reads from the end',
    survives:
      "SQLite's json_extract and a Postgres subscript both answer NULL below zero today; the guard writes NULL so the answer does not rest on how a dialect reads a negative JSON path or subscript",
    edits: [
      {
        file: '../src/sqlElementAt.ts',
        find: ' || at < 0 || ',
        replace: ' || ',
      },
    ],
    tests,
  },
  {
    name: 'an index past the greatest subscript is written',
    edits: [
      {
        file: '../src/sqlElementAt.ts',
        find: ' || at + 1 > MAX_SUBSCRIPT) {',
        replace: ') {',
      },
    ],
    tests,
  },
  {
    name: 'a computed index is read',
    edits: [
      {
        file: '../src/sqlElementAt.ts',
        find: "  if (!Node.$is('Lit')(index) || !Number.isSafeInteger(index.value)) {",
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a position of any kind is read',
    edits: [
      {
        file: '../src/sqlElementAt.ts',
        find: '  if (!scalar) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a position held as an Option is read',
    edits: [
      {
        file: '../src/sqlElementAt.ts',
        find: 'ast => Option.isNone(optionInner(ast)) && ',
        replace: 'ast => ',
      },
    ],
    tests,
  },
  {
    name: 'an element read takes the kind of its list and index',
    edits: [
      {
        file: '../src/passes/shapeKind.ts',
        find: "      !Node.isForeign(op) && op.id === 'arr.at'",
        replace: '      false',
      },
    ],
    tests,
  },
  {
    name: 'a literal index reads every position',
    edits: [
      {
        file: '../src/passes/shapeKind.ts',
        find: '  const at = literalPosition(index)\n  return Option.some(',
        replace: '  const at = undefined\n  return Option.some(',
      },
    ],
    tests,
  },
  {
    name: 'readiness refuses every element read',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: ' && !readsHeldPosition(op.id, args)) {',
        replace: ') {',
      },
    ],
    tests,
  },
  {
    name: 'readiness takes a computed index',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: "  Node.$is('Lit')(args[1]!) &&\n  Number.isSafeInteger(args[1].value)",
        replace: '  true',
      },
    ],
    tests,
  },
]
