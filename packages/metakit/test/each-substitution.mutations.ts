/**
 * Mutations of `Machine.each` as substitution: a write below the row's top
 * is the record there with the write made, refused where the child's own
 * step refuses it, and an emitted field is read on the addressed row.
 *   `pnpm mutate packages/metakit/test/each-substitution.mutations.ts`
 */
const tests = ['packages/metakit/test/each-substitution.test.ts']
const file = '../src/machineEachSubstitute.ts'

export default [
  {
    name: 'a write below a field that holds null is not refused',
    edits: [{ file, find: '    if (absenceOf(ast).mayBeAbsent) {', replace: '    if (false) {' }],
    tests,
  },
  {
    name: 'a write into a field of another variant is not refused',
    edits: [
      { file, find: '    for (const check of checks) {', replace: '    for (const check of []) {' },
    ],
    tests,
    survives:
      "The only typed write into one variant's field is a phase transition's, whose own guard refuses the other variant first; a typed path through a variant kills it.",
  },
  {
    name: 'a record built below the top keeps the field the child wrote as it was',
    edits: [
      {
        file,
        find: '          entry === undefined\n            ? read(at, Option.some(property.type))',
        replace: '          true\n            ? read(at, Option.some(property.type))',
      },
    ],
    tests,
  },
  {
    name: 'a field below the top falls back to the opaque child step',
    edits: [
      {
        file,
        find: '    if (treeHoldsOpaque(entry)) return [field, stepped(field)]',
        replace: '    return [field, stepped(field)]',
      },
    ],
    tests,
  },
  {
    name: 'a union below the top keeps the variant whose field the child wrote',
    edits: [{ file, find: '        declares(member)\n', replace: '        false\n' }],
    tests,
  },
  {
    name: 'an emitted field is read on the first row',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'return rowsOver(findFold, listNode, { where: matchesKey,',
        replace: 'return rowsOver(findFold, listNode, { where: Node.Lit({ value: true }),',
      },
    ],
    tests,
  },
  {
    name: 'an input that already names the key is taken',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '        if (Object.hasOwn(struct.fields, key)) {',
        replace: '        if (false) {',
      },
    ],
    tests,
  },
]
