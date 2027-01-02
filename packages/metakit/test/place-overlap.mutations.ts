/** A field read as its own declaration says where that is not shown to be enough, and refused where it is. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/place-overlap.test.ts'],
})

export default [
  change(
    'a field is enough beside any record',
    'pathSchema.ts',
    'every(declared, other => entails(own.type, other.type))',
    'own !== undefined',
  ),
  change(
    'a field is never enough by itself',
    'pathSchema.ts',
    'every(declared, other => entails(own.type, other.type))',
    'false',
  ),
  change(
    'a signature speaks for a field',
    'pathSchema.ts',
    'takesNoMore(field) ? field : undefined',
    'find(declared, takesNoMore)',
  ),
  change(
    'only a field speaks for a key',
    'pathSchema.ts',
    'field === undefined ? find(declared, takesNoMore)',
    'field === undefined ? undefined',
  ),
  change(
    'declarations that disagree give the first',
    'pathSchema.ts',
    'enough?.type)',
    'declared[0]!.type)',
  ),
  change(
    'the first of two signatures that is enough hides the fields of the other',
    'pathSchema.ts',
    'field !== undefined && enough === field',
    'enough !== undefined',
  ),
  change(
    'a check of the caller is asked which keys it takes',
    'indexSignatures.ts',
    'onlyEffectChecks(parameter.checks) &&',
    '',
  ),
  change(
    'a number in a key is left to the caller',
    'indexSignatures.ts',
    'SchemaAST.isNumber(parameter) ||',
    '',
  ),
  change(
    'the checks of the other declaration are not compared',
    'placeEntails.ts',
    'if (!holdsKnown(from, to)) return false',
    '',
  ),
  change('a literal is not asked the checks', 'placeEntails.ts', 'typeAdmits(to)(literal)', 'true'),
  change(
    'one member of a union speaks for all',
    'placeEntails.ts',
    'every(from.types, member => entails(member, to))',
    'some(from.types, member => entails(member, to))',
  ),
  change(
    'any number is JSON',
    'placeEntails.ts',
    'if (SchemaAST.isNumber(ast)) return isFinite(ast)',
    'if (SchemaAST.isNumber(ast)) return true',
  ),
  change(
    'a field that may be left out is enough for a required one',
    'placeEntails.ts',
    '(!keyOmitted(from) || keyOmitted(to)) && entails(from, to)',
    'entails(from, to)',
  ),
  change(
    'a struct is enough for a record of any key',
    'placeEntails.ts',
    'some(from.indexSignatures, own => isPlainStringIndex(own) && entails(own.type, need.type))',
    'true',
  ),
  change(
    'a list is compared by its rest alone',
    'placeEntails.ts',
    'every(from.elements, (element, at) => placeEntails(element, to.elements[at]!)) &&',
    '',
  ),
  change(
    'a Date is a value of unknown shape',
    'optionAmbiguity.ts',
    ' && !refusesPlain(member)',
    '',
  ),
]
