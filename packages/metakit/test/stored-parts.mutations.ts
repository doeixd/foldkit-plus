/** Mutations of the ways a read value is stored: `pnpm mutate packages/metakit/test/stored-parts.mutations.ts`. The refusal itself is `unsaid-absence.mutations.ts`. */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/stored-parts.test.ts'],
})

export default [
  mutation(
    'a result says only that it is no value of the Schema',
    'fnRun',
    'validation${refusedAs(gave.failure)}`',
    'validation`',
  ),
  mutation(
    'a part of a made list is opened before its place is known',
    'termValue',
    `          givenTo(
            part,
            Option.flatMap(place, ast => askPlaceReaders().itemPlace(ast, count, index)),`,
    `          givenTo(
            openedWhole(part),
            Option.flatMap(place, ast => askPlaceReaders().itemPlace(ast, count, index)),`,
  ),
  mutation(
    'an operand that is stored is opened',
    'ops/eval',
    'return takesReading(op, i) || (edit && putsRow(op)) ? value : openedWhole(value)',
    'return edit && putsRow(op) ? value : openedWhole(value)',
  ),
  mutation(
    'an operand of an edit is opened',
    'ops/eval',
    'return takesReading(op, i) || (edit && putsRow(op)) ? value : openedWhole(value)',
    'return takesReading(op, i) ? value : openedWhole(value)',
  ),
]
