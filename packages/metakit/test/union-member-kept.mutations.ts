/** `pnpm mutate packages/metakit/test/union-member-kept.mutations.ts` */
const union = 'packages/metakit/test/union-member-kept.test.ts'
const review = 'packages/metakit/test/switch-review.test.ts'
const held = '../src/termValue.ts'
const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file, find, replace }], tests })

export default [
  mutation(
    'a value that moves is stored as it was read',
    held,
    'const stands = Option.getOrUndefined(Option.flatMap(place, ast => value.forPlace(ast, closed)))',
    'const stands = undefined',
    [union, review],
  ),
  mutation(
    'a write is given a value that only passes through as a term reads it',
    held,
    '  if (!isReading(value)) return value\n',
    '  return openedWhole(value)\n',
    [union, review],
  ),
  mutation(
    'what one alternative already holds is stored as another',
    '../src/storeChoice.ts',
    '!any && admits(value)',
    'false',
    [union],
  ),
]
