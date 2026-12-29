const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/compiled-row.test.ts'],
})
export default [
  change('a compiled copy forgets its root is open', 'stateCopyRow', 'value === this.root || ', ''),
  change(
    'a compiled copy forgets its first list is open',
    'stateCopyRow',
    'value === this.#child || ',
    '',
  ),
  change(
    'a compiled copy forgets deeper ancestors',
    'stateCopyRow',
    'this.#deeper?.has(value) === true',
    'false',
  ),
  change(
    'a copied branch remains open to its siblings',
    'stateCopyRow',
    'else this.#deeper!.delete(value)',
    '',
  ),
  change(
    'a nested descent keeps the root field plan',
    'stateCopyForms',
    'copyOf(effectGuide, below, part',
    'copyOf(side, below, part',
  ),
]
