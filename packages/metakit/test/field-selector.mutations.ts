/**
 * Mutations of field selectors (row 57):
 *   `pnpm mutate packages/metakit/test/field-selector.mutations.ts`
 */
const selector = '../src/fieldSelector.ts'
const tests = ['packages/metakit/test/field-selector.test.ts']

const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  on: ReadonlyArray<string> = tests,
) => ({ name, edits: [{ file, find, replace }], tests: on })

export default [
  mutation(
    'a path of another root with one segment passes as a field',
    selector,
    ' && part.node.bound === binder',
    '',
  ),
  mutation('a field under a field passes', selector, 'part.segments.length === 1 &&', ''),
  mutation(
    'an empty tuple passes',
    selector,
    'if (value.length === 0) throw invalid(name, extra)',
    '',
  ),
  mutation('a field named twice passes', selector, 'if (names.has(key)) {', 'if (false) {'),
  mutation(
    'one selected field is held as a list',
    selector,
    'if (!Array.isArray(value)) return field(value, binder, name, extra)',
    'if (!Array.isArray(value)) return [field(value, binder, name, extra)]',
  ),
  mutation(
    'a list write keys by id whatever it selects',
    '../src/transitionLists.ts',
    'if (options?.key === undefined) {',
    'if (true) {',
  ),
  mutation(
    'a foreign key and a parent key of different lengths pass',
    '../src/relation.ts',
    'if (fk.length !== pk.length) {',
    'if (false) {',
  ),
  mutation(
    'Machine.each keys by id whatever the list declares',
    '../src/machineEach.ts',
    '    declaredKeyOfNode(list.node),',
    "    Option.some('id'),",
  ),
  mutation(
    'Sql.toUpdate writes the key column as id',
    '../src/sql.ts',
    'SqlPiece.Column({ segments: [field] })',
    "SqlPiece.Column({ segments: ['id'] })",
  ),
]
