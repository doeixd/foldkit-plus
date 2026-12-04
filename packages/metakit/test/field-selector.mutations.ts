/**
 * Mutations of field selectors (row 57):
 *   `pnpm mutate packages/metakit/test/field-selector.mutations.ts`
 */
const selector = '../src/fieldSelector.ts'
const tests = ['packages/metakit/test/field-selector.test.ts']
const each = ['packages/metakit/test/eachMove.test.ts']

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
    each,
  ),
  mutation('a field under a field passes', selector, 'part.segments.length === 1 &&', ''),
  mutation('an empty tuple passes', selector, 'parts.length === 0 || ', ''),
  mutation('a field named twice passes', selector, 'new Set(names).size !== names.length', 'false'),
  mutation(
    'one selected field is held as a list',
    selector,
    'return tuple ? (names as ReadonlyArray<string>) : names[0]!',
    'return names',
  ),
  mutation(
    'a list write keys by id whatever it selects',
    '../src/transitionLists.ts',
    "  if (options?.key === undefined) {\n    return Option.getOrElse(declared, () => 'id')\n  }",
    "  if (true) {\n    return Option.getOrElse(declared, () => 'id')\n  }",
  ),
  mutation(
    'a foreign key and a parent key of different lengths pass',
    '../src/relation.ts',
    'if (fk.length !== pk.length) {',
    'if (false) {',
  ),
  mutation(
    'Machine.each keys by id whatever it selects',
    '../src/machineEach.ts',
    "const key = fieldOf(Option.some(child.stateSchema.ast), select, 'Machine.each') as K",
    "const key = 'id' as K",
  ),
  mutation(
    'Sql.toUpdate writes the key column as id',
    '../src/sql.ts',
    'SqlPiece.Column({ segments: [field] })',
    "SqlPiece.Column({ segments: ['id'] })",
  ),
]
