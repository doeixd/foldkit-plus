/**
 * The small reader a checked step's page moves a record of scalars by, and when the compiler prints it.
 *
 * Run: `pnpm mutate packages/metakit/test/moved-fields.mutations.ts`
 */
const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/moved-fields.test.ts'],
})

export default [
  one(
    'two keys of one text pass',
    'loweredFields.ts',
    'refuseSameText(value, shape)\n      return place',
    'return place',
  ),
  one(
    'only a key beside one that is text already is asked',
    'loweredFields.ts',
    'wellFormed(beside) === wellFormed(key)',
    'beside === wellFormed(key)',
  ),
  one(
    'a key no field declares is kept',
    'loweredFields.ts',
    'declares: key => fieldAt(key) !== undefined',
    'declares: () => true',
  ),
  one(
    'a record inside is read by the place around it',
    'loweredFields.ts',
    'child: key => placeAt(guide, fieldAt(key))',
    'child: () => place',
  ),
  one('no value stays undefined', 'loweredFields.ts', ': read(value)', ': value'),
  one(
    'a page moves by fields what its step has not checked',
    'compileGiven.ts',
    'asItIs && fieldsAlone && scope.checked',
    'asItIs && fieldsAlone',
  ),
  one(
    'a page moves by fields a record of anything',
    'compileGiven.ts',
    'asItIs && fieldsAlone && scope.checked',
    'asItIs && scope.checked',
  ),
  one(
    'a page moves by fields a part no Schema says',
    'compileGiven.ts',
    "entry.fields.every(([, at]) => at !== 'any')",
    'true',
  ),
  one(
    'no page moves by fields',
    'compileGiven.ts',
    'asItIs && fieldsAlone && scope.checked',
    'false',
  ),
]
