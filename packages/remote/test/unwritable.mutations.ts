/**
 * What a client does with an input its field does not accept, broken in turn:
 * `pnpm mutate packages/remote/test/unwritable.mutations.ts`.
 */
const tests = ['packages/remote/test/unwritable.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
const can = '../src/canOf.ts'

export default [
  edit(
    'an input whose id does not fit is not decided',
    can,
    "if (Result.isFailure(named)) return invalid('input', named.failure.message, [named.failure.field])",
    "if (Result.isFailure(named)) return Can.undecided(['the id'])",
  ),
  edit(
    'a value that does not fit is not refused',
    can,
    '    return own(input, key) === undefined\n',
    '    return true\n',
  ),
  edit(
    'a key not given refuses',
    can,
    '    return own(input, key) === undefined\n',
    '    return false\n',
  ),
  edit(
    'a write that does not fit throws where it is predicted',
    '../src/mutation.ts',
    '  if (Result.isFailure(bind)) return []\n  const bound = bind.success',
    '  const bound = Result.getOrThrow(bind)',
  ),
]
