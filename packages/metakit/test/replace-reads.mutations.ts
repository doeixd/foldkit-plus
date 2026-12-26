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
    'a record being built answers for how a field is held',
    'replaceReads.ts',
    'if (form !== undefined && takesAsHeld(form) && storesOption(node, field))',
    'if (false)',
  ),
  change(
    'no read of a typed field is taken of a record being built',
    'replaceReads.ts',
    ' && storesOption(node, field)',
    '',
  ),
  change(
    'a field with a plan of its own is thought to store no Option',
    'logicalTerm.ts',
    ': planHoldsOption(hold.plan)',
    ': false',
  ),
  change(
    'a record is left as built by a read that converts',
    'replaceReads.ts',
    "if (read.forms.terminal === 'logical') return converted(node, inside)",
    '',
  ),
  change(
    'a place put in place of a read keeps its own forms',
    'replaceReads.ts',
    'Path: path => placed(path, read, at),',
    'Path: path => (rest.length === 0 ? path : placed(path, read, at)),',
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
    'if (written && Option',
    'if (false && Option',
  ),
  change(
    'a written field is put in as it stands',
    'policyMake.ts',
    '            held: node,\n            at: 2,\n            computed,\n            written: true,',
    '            given: node,',
  ),
  change(
    'a composition that is refused is a fault of the prover',
    'prove/migration.ts',
    'throw unsupported(why)',
    'throw new Error(why)',
  ),
]
