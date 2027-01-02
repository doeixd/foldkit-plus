/** Mutations of what puts a key, or a written field, in place of a read. */
const change = (name: string, file: string, find: string, replace: string, test: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})

export default [
  change(
    'every read of a key gives its value',
    'keyRead.ts',
    "end === 'storage' || end === 'option' ||",
    'positions.length > 0 ||',
    'key-read',
  ),
  change(
    'a declaration is never known to hold no Option',
    'keyRead.ts',
    'SchemaAST.isDeclaration(member)',
    'SchemaAST.isObjects(member)',
    'key-read',
  ),
  change(
    'the name of a declaration is believed',
    'keyRead.ts',
    "takes(member, Option.none()) === 'refused' &&\n        takes(member, Option.some(null)) === 'refused'",
    'true',
    'key-read',
  ),
  change(
    'an Option is judged by what it holds',
    'keyRead.ts',
    "formOf(ast) !== 'option' &&\n  ",
    '',
    'key-read',
  ),
  change(
    'a key that is not text, a number or a boolean gives no value',
    'keyRead.ts',
    'Option.exists(ast, holdsNoOption)\n}',
    "Option.exists(ast, key => formOf(key) === 'exact')\n}",
    'key-read',
  ),
  change(
    'a pin takes any read of the key',
    'keyedPin.ts',
    'givesKey(node.forms, node.ast)',
    'true',
    'key-read',
  ),
  change(
    'a region takes the key in place of any read',
    'keyedRegion.ts',
    'if (!givesKey(read.forms, ast)) return Option.none()',
    '',
    'key-read',
  ),
  change(
    "a region's equality goes in place of any read of the field",
    'keyEqualities.ts',
    'return alike ? Option.some({ given: found.equals }) : Option.none()',
    'return Option.some({ given: found.equals })',
    'key-read',
  ),
  change(
    'no equality of a region is put in the other',
    'keyEqualities.ts',
    'return alike ? Option.some({ given: found.equals }) : Option.none()',
    'return Option.none()',
    'footprint-region',
  ),
]
