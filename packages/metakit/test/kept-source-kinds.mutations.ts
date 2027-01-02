/** `pnpm mutate packages/metakit/test/kept-source-kinds.mutations.ts` */
const tests = ['packages/metakit/test/kept-source-kinds.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'a list with no position is taken for no list',
    '../src/listElement.ts',
    'if (lists.length === 0) return Option.none()',
    'if (rows.length === 0) return Option.none()',
  ),
  mutation(
    'a keyed declaration holds no rows of its own, so the whole list Schema is the row',
    '../src/listElement.ts',
    'const list = Option.isSome(keyed) ? keyed.value.list : member\n    if',
    'const list = member\n    if',
  ),
  mutation(
    'a tuple gives its repeating element alone',
    '../src/listElement.ts',
    'i < list.elements.length; i++)\n      if',
    'i < 0; i++)\n      if',
  ),
  mutation(
    'a list read from a path forgets its declaration, and with it its key order',
    '../src/keptSourceKeys.ts',
    'keyedInfoOf(heldAs(list))?.structured',
    'keyedInfoOf(list)?.structured',
  ),
  mutation(
    'lists that order their keys apart are ordered by the first',
    '../src/keptSourceKeys.ts',
    'if (declared.some(other => other !== declared[0])) {',
    'if (declared.length === 0) {',
  ),
  mutation(
    'a pipeline is refused only where it is run',
    '../src/keptMakePipeline.ts',
    '  sourceKeys(source)\n  operators.forEach(',
    '  operators.forEach(',
  ),
]
