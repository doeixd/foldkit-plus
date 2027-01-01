/** Mutations of what a term gives that is put where a read was (`replaceReads.ts`). */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: [
    'packages/metakit/test/composition-parts.test.ts',
    'packages/metakit/test/composition-sweep.test.ts',
    'packages/metakit/test/round-trip-forms.test.ts',
  ],
})

export default [
  change(
    'a record is left as built by a read that converts',
    'replaceReads.ts',
    'args: [spec, ...fields.map(inside)]',
    'args: [spec, ...fields]',
  ),
  change(
    'a place put in place of a read keeps its own forms',
    'replaceReads.ts',
    'Path: path => placed(path, read, at, computed),',
    'Path: path => (at === read.segments.length ? path : placed(path, read, at, computed)),',
  ),
  change(
    'a part of a computed term is taken whatever form the read has',
    'replaceReads.ts',
    'read.forms.positions.slice(at + 1).some(takesAsHeld)',
    'false',
  ),
  change(
    'a part of a computed term is left unconverted',
    'replaceReads.ts',
    "if (read.forms.terminal === 'logical' && !alreadyLogical(node))",
    'if (false)',
  ),
  change(
    'a written value is taken as the row holds it',
    'replaceReads.ts',
    '    raw.some(\n      (place, index)',
    '    false && raw.some(\n      (place, index)',
  ),
  change(
    'a written field is put in as it stands',
    'policyMake.ts',
    '            held: nodeOf(term),\n            at: 2,\n            computed,\n            written: Option.none(),',
    '            given: nodeOf(term),',
  ),
  change(
    'a composition that is refused is a fault of the prover',
    'prove/migration.ts',
    'throw unsupported(why)',
    'throw new Error(why)',
  ),
]
