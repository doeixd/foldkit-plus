/**
 * Mutations for the length bound a keyed list keeps and what the prover reads of it:
 * `pnpm mutate packages/metakit/test/arr-keyed-bound.mutations.ts`
 */
const tests = ['packages/metakit/test/arr-keyed-bound.test.ts']

export default [
  {
    name: 'a reader of a keyed list no longer sees the checks of its declaration',
    edits: [
      {
        file: '../src/pathSchemaLists.ts',
        find: '  if (own === undefined) return list\n',
        replace: '  if (own === undefined || own.length > 0) return list\n',
      },
    ],
    tests,
  },
  {
    name: 'a keyed list reports no length to a length check',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: '  get length(): number {\n    return this.tree.size\n  }',
        replace: '  get length(): number {\n    return 0\n  }',
      },
    ],
    tests,
  },
  {
    name: 'the solver lets two held rows of a keyed list hold one key',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: 'solver.add(z3.Or(count.le(later), z3.Not(z3.And(...equal))))',
        replace: 'solver.add(z3.Bool.val(true))',
      },
    ],
    tests,
  },
  {
    name: 'the solver is not told the step refuses an append of a key a row holds',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '      [tr.when.node, ...keysDistinct(), ...rowsMeetTheirRules(writes, shape)],',
        replace: '      [tr.when.node, ...rowsMeetTheirRules(writes, shape)],',
      },
    ],
    tests,
  },
  {
    name: 'the count of an appended list is read as the count of the list',
    edits: [
      {
        file: '../src/prove/lowerNode.ts',
        find: 'Node.Call({ op: countOp, args: [base!] }), Node.Lit({ value: 1 })',
        replace: 'Node.Call({ op: countOp, args: [base!] }), Node.Lit({ value: 0 })',
      },
    ],
    tests,
  },
  {
    name: 'a witness holds a keyed list as an array, which the Schema refuses',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'if (info.held !== undefined && info.positions !== undefined && Array.isArray(rows)) {',
        replace:
          'if (false && info.held !== undefined && info.positions !== undefined && Array.isArray(rows)) {',
      },
    ],
    tests,
  },
  {
    name: "a keyed list's uniqueness check is read as one the prover does not understand",
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "    if (Path.isKeyedCheckId(check.annotations?.['representation']?.['id'])) return true\n",
        replace: '',
      },
    ],
    tests,
  },
]
