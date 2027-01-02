const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/nested-text.test.ts'],
})
export default [
  change(
    'canonicalize a set before reading its keys',
    'logicalWalk.ts',
    'canonicalizeSet(members, refuse,',
    'canonicalizeSet(items, refuse,',
  ),
  change(
    'leave record keys in their stored spelling',
    'termText.ts',
    "const name = data && typeof key === 'string' ? wellFormed(key) : key",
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
    'loweredPlaced.ts',
    '    shape: reads?.shape,\n    guide,',
    '    guide,',
  ),
  change(
    'the compiled expression reads what no Schema describes again',
    'loweredCopy.ts',
    'term: (value, sets) => readTerm(value, sets, state.reads?.shape),',
    'term: (value, sets) => readTerm(value, sets),',
  ),
  change(
    'the evaluator reads terminal fields again',
    'pathRead.ts',
    'enterAtEnd(as.ast.value, value, readShape(value, reads))',
    'enterAtEnd(as.ast.value, value)',
  ),
  change(
    'retain unnormalized indexed rows',
    'termText.ts',
    'termRebuild(part, next) : part',
    'part : part',
  ),
  {
    ...change(
      'discard nested Option storage',
      'loweredOption.ts',
      "  put(out, 'value', held)\n",
      '',
    ),
    tests: ['packages/metakit/test/undeclared-parts.test.ts'],
  },
  {
    ...change(
      'pass an Option no Schema declares on without reading what it holds',
      'logicalWalk.ts',
      "if (option.read === 'none') return undeclared ? value : null",
      "if (undeclared) return value\n      if (option.read === 'none') return null",
    ),
    tests: ['packages/metakit/test/undeclared-parts.test.ts'],
  },
]
