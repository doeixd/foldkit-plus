/** `pnpm mutate packages/metakit/test/emitted-is-its-read.mutations.ts`: the Schema of a record takes what a term reads, and that alone. */
const tests = ['packages/metakit/test/emitted-is-its-read.test.ts']

const each = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/logicalForm.ts', find, replace }],
  tests,
})

export default [
  each(
    'an Option is taken as an Option',
    'if (Option.isSome(inner)) return orNull(logicalFormOf(inner.value))',
    'if (Option.isSome(inner)) return ast',
  ),
  each(
    'what an Option holds is taken as it is held',
    'orNull(logicalFormOf(inner.value))',
    'orNull(inner.value)',
  ),
  each(
    'a key that may be left out holds no null',
    'SchemaAST.isOptional(ast) ? orNull(form) : form',
    'form',
  ),
  each(
    'a set is taken as a set',
    'if (Option.isSome(element)) return new SchemaAST.Arrays(false, [], [logicalFormOf(element.value)])',
    'if (Option.isSome(element)) return ast',
  ),
  each(
    'a list a path reads in place of a set is taken as the set',
    'const ast = heldAs(read)',
    'const ast = read',
  ),
  each('a class is taken as its instance', 'onSome: logicalFormOf', 'onSome: () => ast'),
  each(
    'an element of a tuple that may be left out holds a null',
    'if (!SchemaAST.isOptional(ast)) return logicalFormOf(ast)',
    'if (ast !== undefined) return logicalFormOf(ast)',
  ),
  each(
    'the rest of a record keeps the form it is held in',
    'rest?.[at] ?? field.type',
    '(void rest, field.type)',
  ),
  {
    name: 'an element of a list is emitted under the Schema of the list',
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: "(op.id === 'arr.at' || op.id === 'rec.get')",
        replace: "op.id === 'rec.get'",
      },
    ],
    tests,
  },
  {
    name: 'a field of a record is emitted under the Schema of the record',
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: "(op.id === 'arr.at' || op.id === 'rec.get')",
        replace: "op.id === 'arr.at'",
      },
    ],
    tests,
  },
]
