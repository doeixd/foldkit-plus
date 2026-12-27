/** What a term gives where a declared read was, broken in turn. `pnpm mutate packages/metakit/test/composed-fields.mutations.ts`. */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/composed-fields.test.ts'],
})

export default [
  mutation(
    'a term is put where a declared read was as it is',
    'enter',
    "if (inner === 'any' || guide[inner]!._tag === 'Scalar') return",
    'if (inner !== undefined) return',
  ),
  mutation(
    'a term known to give other fields is left as it is',
    'enter',
    'own => readTwice(own, declared).first',
    '() => true',
  ),
  mutation(
    'a list added to is thought to hold what it declares',
    'enter',
    "        case 'arr.exclude':",
    "        case 'arr.exclude':\n        case 'arr.append':",
  ),
  mutation(
    'no filtered list is known to give its fields',
    'enter',
    "fold.id === 'keep' ? list :",
    "fold.id === 'keep' ? Option.none() :",
  ),
  mutation(
    'an Option once read is opened again',
    'placeGuided',
    "guideReader(reads, 'again')",
    'guideReader(reads)',
  ),
  mutation(
    'a union told by its stored form is asked of what was read',
    'guideOnce',
    '    Tested: () => Option.none(),',
    '    Tested: Option.some<Check>,',
  ),
  mutation(
    'a literal is put where a declared read was as it is',
    'replaceReads',
    '? entered(literal, read, computed)',
    '? literal',
  ),
]
