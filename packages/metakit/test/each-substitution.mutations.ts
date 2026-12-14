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
    edits: [
      {
        file,
        find: '      (write.target.length > 1 && uncertainAncestorPrefixes(rowAst, write.target).length > 0)',
        replace: '      false',
      },
    ],
    tests,
  },
  {
    name: 'a write into a field of another variant is not refused',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: '  for (let each = 0; each < checks.length; each++) {',
        replace: '  for (let each = 0; each < 0; each++) {',
      },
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
        find: '        if (entry === undefined) {\n          values.push(read(at, Option.some(property.type)))',
        replace: '        if (true) {\n          values.push(read(at, Option.some(property.type)))',
      },
    ],
    tests,
  },
  {
    name: 'a field below the top falls back to the opaque child step',
    edits: [
      {
        file,
        find: '    if (treeHoldsOpaque(entry)) {',
        replace: '    if (true || treeHoldsOpaque(entry)) {',
      },
    ],
    tests,
  },
  {
    name: 'a union below the top keeps the variant whose field the child wrote',
    edits: [{ file, find: '        declaresTree(member, below)\n', replace: '        false\n' }],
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
]
