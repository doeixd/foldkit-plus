/**
 * What the SQL writer checks of what a library says of its tables, and asks once:
 * `pnpm mutate packages/metakit/test/sql-writer.mutations.ts`.
 */
const renderer = '../src/sqlRenderer.ts'
const writer = '../src/sqlWriter.ts'
const columns = '../src/sqlColumns.ts'
const tests = ['packages/metakit/test/sql-writer.test.ts']

export default [
  {
    name: 'an update gives its columns in another order',
    edits: [
      {
        file: writer,
        find: '[ref, value] as const)',
        replace: '[ref, value] as const).toReversed()',
      },
    ],
    tests,
  },
  {
    name: 'the name of a column is not checked',
    edits: [
      {
        file: writer,
        find: 'Result.map(quoteIdentFor(name, dialect, role), label =>',
        replace: 'Result.map(Result.succeed(`"${name}"`), label =>',
      },
    ],
    tests,
  },
  {
    name: 'the schema of a table is not checked',
    edits: [
      { file: renderer, find: 'validName(schema, `${role} schema`)', replace: 'Result.void' },
    ],
    tests,
  },
  {
    name: 'the name of a table is not checked',
    edits: [
      {
        file: renderer,
        find: '() => validName(name, `${role} name`)',
        replace: '() => Result.void',
      },
    ],
    tests,
  },
  {
    name: 'a column is asked of the writer at each read',
    edits: [
      {
        file: renderer,
        find: '      const known = asked.get(path)\n      if (known !== undefined) return known\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a table given twice holds its paths apart',
    edits: [
      {
        file: renderer,
        find: 'described.find(each => each.given === given || sameTable(each.as, as))?.held ??',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a native enum is read as it compares',
    edits: [
      {
        file: columns,
        find: "if (type.kind === 'enum') return { family: declaredEnum, size: '' }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a list of uuids is read as one text',
    edits: [{ file: columns, find: "${type.kind === 'array' ? '[]' : ''}", replace: '' }],
    tests,
  },
  {
    name: 'the key of a join is named as SQL quotes it',
    edits: [
      {
        file: writer,
        find: 'columnRead(dialect, name, {',
        replace: 'columnRead(dialect, label.slice(1, -1), {',
      },
    ],
    tests,
  },
  {
    name: 'the filter of related rows is written before their value',
    edits: [
      {
        file: renderer,
        find: '          body(piece.value),\n          body(piece.where),\n        ])',
        replace: '          body(piece.where),\n          body(piece.value),\n        ])',
      },
      {
        file: renderer,
        find: '([aggregate, value, where]) =>',
        replace: '([aggregate, where, value]) =>',
      },
    ],
    tests,
  },
  {
    name: 'a value is asked of the writer twice',
    edits: [
      {
        file: renderer,
        find: '          const param = writer.param(',
        replace:
          '          writer.param(asParam(bound(value, dialect)))\n          const param = writer.param(',
      },
    ],
    tests,
  },
  {
    name: 'a value is lowered as a predicate',
    edits: [
      {
        file: writer,
        find: "expression(expr, table, options, 'value')",
        replace: "expression(expr, table, options, 'truth')",
      },
    ],
    tests,
  },
]
