/** Mutations of the proof of a declared record (`emittedFits`, `recordFits` in `src/prove/transition.ts`). */
const tests = ['packages/metakit/test/prove-emitted-form.test.ts']
const mutation = (name: string, find: string, replace: string, file = 'prove/transition') => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  mutation(
    'a null emitted for a key that may be left out is proved',
    'return takesExactly(place, null) ? [] : nonNullGoal(field, shape)',
    'return []',
  ),
  mutation(
    'a null emitted where the Schema takes one is refused',
    'return takesExactly(place, null) ? [] : nonNullGoal(field, shape)',
    'return nonNullGoal(field, shape)',
  ),
  mutation(
    'a list or an Option emitted is proved by what a write of it stores',
    'if (!holdsScalars(place)) {',
    'if (false) {',
  ),
  mutation(
    'an Option of a scalar emitted is proved as the scalar',
    '      !SchemaAST.isDeclaration(member),',
    '      (!SchemaAST.isDeclaration(member) || Option.isSome(Path.optionInner(member))),',
  ),
  mutation(
    'a literal emitted is proved as it would be stored',
    'if (!isStored) return [lit(takesExactly(place, field.value ?? null))]',
    '',
  ),
  mutation(
    'a value of the state emitted is taken for one kept',
    'if (!isStored) throw unsupported(',
    'if (false) throw unsupported(',
  ),
  mutation(
    'an ordinary record is proved as one stored',
    "['state'],\n            actual !== undefined,",
    "['state'],\n            true,",
    'prove/implementsEmits',
  ),
]
