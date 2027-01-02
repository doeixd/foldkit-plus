export default [
  {
    name: 'two absent declarations count as a match',
    edits: [
      {
        file: '../src/loweredStructured.ts',
        find: 'value.structured !== undefined && value.structured.id === id',
        replace: 'value.structured?.id === id',
      },
    ],
    tests: ['packages/metakit/test/keyed-structured.test.ts'],
  },
  {
    name: 'structured operations trust a partial source',
    edits: [
      { file: '../src/loweredStructured.ts', find: "requireWhole(value, 'keyed')", replace: '' },
    ],
    tests: ['packages/metakit/test/keyed-structured.test.ts'],
  },
  {
    name: 'Key.by skips admission of the selected fields',
    edits: [
      {
        file: '../src/key.ts',
        find: 'const admittedKey = admitted(keySchema)',
        replace: 'const admittedKey = keySchema',
      },
    ],
    tests: ['packages/metakit/test/keyed-structured.test.ts'],
  },
  {
    name: 'a table lookup compares only the first part of a colliding key',
    edits: [
      {
        file: '../src/keyedIndex.ts',
        find: '  const at = indexOfKey(keysIn(bucket), key)\n  return at === -1 ? undefined : ordsIn(bucket)[at]',
        replace:
          "  const at = keysIn(bucket).findIndex(held => String(held).split(',')[0] === String(key).split(',')[0])\n  return at === -1 ? undefined : ordsIn(bucket)[at]",
      },
    ],
    tests: ['packages/metakit/test/keyed-collision.test.ts'],
  },
  {
    name: 'a structured pin accepts a missing part',
    edits: [
      {
        file: '../src/keyedTerms.ts',
        find: 'if (!fields.every(field => parts.has(field))) return undefined\n  return { value: termOf(shape, field => parts.get(field)!), exact: unpinned.length === 0 }',
        replace:
          'if (!fields.some(field => parts.has(field))) return undefined\n  return { value: termOf(shape, field => parts.get(field) ?? Node.Lit({ value: null })), exact: unpinned.length === 0 }',
      },
    ],
    tests: ['packages/metakit/test/keyed-structured.test.ts'],
  },
  {
    name: 'disjointness reads only the first part of the structured key',
    edits: [
      {
        file: '../src/footprintApart.ts',
        find: '      ? wKey.parts.flatMap(([f, wv]) => {',
        replace: '      ? wKey.parts.slice(0, 1).flatMap(([f, wv]) => {',
      },
    ],
    tests: ['packages/metakit/test/keyed-structured.test.ts'],
  },
  {
    name: 'an observed key change is reported as a field write',
    edits: [
      {
        file: '../src/keyedTerms.ts',
        find: 'if (oldText !== text) {',
        replace: 'if (false) {',
      },
    ],
    tests: ['packages/metakit/test/keyed-structured.test.ts'],
  },
  {
    name: 'the prover assumes the first part of a structured key is unique',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: 'const fields = structured?.fields ?? [keyed.value.field]',
        replace: 'const fields = structured?.fields.slice(0, 1) ?? [keyed.value.field]',
      },
    ],
    tests: ['packages/metakit/test/keyed-structured-prove.test.ts'],
  },
  {
    name: 'a SQL pin drops the last key column from the WHERE predicate',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: 'for (const [path, column] of declared.keyColumns) {',
        replace: 'for (const [path, column] of declared.keyColumns.slice(0, -1)) {',
      },
    ],
    tests: ['packages/metakit/test/key-sql.test.ts'],
  },
  {
    name: 'a structured Id loses its composite foreign key',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: 'const composite = parts[0]!.path.length > id.path.length',
        replace:
          'const composite = parts[0]!.path.length > id.path.length\n    if (composite) continue',
      },
    ],
    tests: ['packages/metakit/test/key-sql.test.ts'],
  },
  {
    name: 'a SQL keyed update writes a key part in place under a foreign key (row 202 C)',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: 'if (declared.key.fields.includes(field)) {',
        replace: 'if (false) {',
      },
    ],
    tests: ['packages/metakit/test/key-sql.test.ts'],
  },
]
