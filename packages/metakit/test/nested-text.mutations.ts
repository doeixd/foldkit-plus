const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/nested-text.test.ts'],
})
export default [
  {
    name: 'canonicalize a set before reading its keys',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: "import { readDeclared } from './readDeclared.js'",
        replace:
          "import { readDeclared } from './readDeclared.js'\nimport { readValue } from './nodeText.js'",
      },
      {
        file: '../src/pathRead.ts',
        find: 'return readDeclared(value, reads)',
        replace: 'return readDeclared(readValue(value), reads)',
      },
    ],
    tests: ['packages/metakit/test/nested-text.test.ts'],
  },
  change(
    'leave record keys in their stored spelling',
    'termText.ts',
    'const name = data ? wellFormed(key) : key',
    'const name = key',
  ),
  change(
    'keep the last colliding field',
    'termText.ts',
    'if (data && hasOwn(out, name)) return reject(SAME_TEXT)',
    '',
  ),
  change(
    'lose preceding siblings when rewriting a field',
    'termText.ts',
    'for (let j = 0; j < i; j++)',
    'for (let j = 0; j < 0; j++)',
  ),
  change(
    'keep raw nested values in a compiled step',
    'loweredBase.ts',
    'read(termText(value, rejectText, shape), sets)',
    'read(value, sets)',
  ),
  change(
    'the compiled expression reads terminal fields again',
    'loweredCopy.ts',
    'term: (value, sets) => readTerm(value, sets, state.reads?.shape),',
    'term: (value, sets) => readTerm(value, sets),',
  ),
  change(
    'the evaluator reads terminal fields again',
    'readDeclared.ts',
    '      reads?.reads?.shape,\n    )',
    '      undefined,\n    )',
  ),
  change(
    'retain unnormalized indexed rows',
    'termText.ts',
    'termRebuild(part, next) : part',
    'part : part',
  ),
  change('discard nested Option storage', 'termText.ts', "put(out, 'value', next)", 'return next'),
]
