const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/conditional-append.test.ts'],
})

export default [
  edit(
    'reuse a shared row that the source Schema only reads in part',
    'placeReading.ts',
    "if (this.#isAsHeld() && this.#gives() === 'all') return Option.some(stored)",
    'if (this.#isAsHeld()) return Option.some(stored)',
  ),
  edit(
    'project the unchanged branch like an ordinary copy',
    'placeBefore.ts',
    'value === previous && isArray(value)',
    'false',
  ),
  edit(
    'place untouched rows again on the page',
    'loweredHold.ts',
    'if (untouchedRow(rows, prevArr, item, elementBefore)) return item',
    '',
  ),
  edit(
    'only recognize an append in the else arm',
    'listEdit.ts',
    "if (node.then._tag === 'Call')",
    'if (false)',
  ),
  edit(
    'treat a conditional append copied elsewhere as an edit',
    'listEdit.ts',
    "typeof target !== 'string' && readsTargetOf(target)(source)",
    'true',
  ),
  edit(
    'specialize the first arm as a term even when it edits storage',
    'passes/frontDefinition.ts',
    'if (at === 0) return visit(part)',
    'if (at <= 1) return visit(part)',
  ),
]
