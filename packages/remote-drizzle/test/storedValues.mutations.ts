/**
 * How a stored value is compared with one given, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/storedValues.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/storedValues.test.ts']
const asText = (left: string, right: string) =>
  `JSON.stringify(${left}) === JSON.stringify(${right})`

export default [
  {
    name: 'what a write set is looked for as text',
    edits: [
      {
        file: '../src/index.ts',
        find: 'of.clocked.has(key) || StoredRow.same(row[key], value)',
        replace: `of.clocked.has(key) || ${asText('row[key]', 'value')}`,
      },
    ],
    tests,
  },
  {
    name: 'any value is what a write set',
    edits: [
      {
        file: '../src/index.ts',
        find: 'of.clocked.has(key) || StoredRow.same(row[key], value)',
        replace: 'of.clocked.has(key) || true',
      },
    ],
    tests,
  },
  {
    name: 'the revision an update expects is compared as text',
    edits: [
      {
        file: '../src/index.ts',
        find: '!StoredRow.same(row[expect.value.field], expect.value.revision)',
        replace: `!(${asText('row[expect.value.field]', 'expect.value.revision')})`,
      },
    ],
    tests,
  },
  {
    name: 'the revision a delete expects is compared as text',
    edits: [
      {
        file: '../src/index.ts',
        find: "!StoredRow.same(row['revision'], expect.value.revision)",
        replace: `!(${asText("row['revision']", 'expect.value.revision')})`,
      },
    ],
    tests,
  },
  {
    name: 'in memory, what a write set is looked for as text',
    edits: [
      {
        file: '../../remote-server/src/memoryWriter.ts',
        find: '\n        StoredRow.same(row[key], value)',
        replace: `\n        ${asText('row[key]', 'value')}`,
      },
    ],
    tests,
  },
  {
    name: 'in memory, the revision an update expects is compared as text',
    edits: [
      {
        file: '../../remote-server/src/memoryWriter.ts',
        find: '!StoredRow.same(row[expect.value.field], expect.value.revision)\n        ) {',
        replace: `!(${asText('row[expect.value.field]', 'expect.value.revision')})\n        ) {`,
      },
    ],
    tests,
  },
  {
    name: 'in memory, the revision a delete expects is compared as text',
    edits: [
      {
        file: '../../remote-server/src/memoryWriter.ts',
        find: '!StoredRow.same(row[expect.value.field], expect.value.revision)\n        )\n',
        replace: `!(${asText('row[expect.value.field]', 'expect.value.revision')})\n        )\n`,
      },
    ],
    tests,
  },
]
