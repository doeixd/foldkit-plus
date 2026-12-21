/**
 * Mutations for what the prover decides of a patch of a keyed list:
 * `pnpm mutate packages/metakit/test/arr-keyed-patch.mutations.ts`
 */
const tests = ['packages/metakit/test/arr-keyed-patch.test.ts']

export default [
  {
    name: 'the checker holds a patch back as a gap of its Schema',
    edits: [
      { file: '../src/abstract/fits.ts', find: "fold === 'patch'", replace: "fold === 'none'" },
    ],
    tests,
  },
  {
    name: 'the row rules are asked of the row before the patch',
    edits: [
      {
        file: '../src/prove/patchRows.ts',
        find: 'if (value === undefined) return path',
        replace: 'if (value === undefined || value !== undefined) return path',
      },
    ],
    tests,
  },
  {
    name: 'a field the patch sets is not asked to fit that field',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: 'return writtenFits(info, value, shape)',
        replace: 'return []',
      },
    ],
    tests,
  },
  {
    name: 'a check no rule reads on a field of literals is taken as said',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '(unread.length === 0 && info.literals.length > 0',
        replace: '(info.literals.length > 0',
      },
    ],
    tests,
  },
  {
    name: 'every row is taken as patched, whatever its test',
    edits: [
      {
        file: '../src/prove/patchRows.ts',
        find: 'call(orOp, call(notOp, taken), all(goals))',
        replace: 'call(orOp, lit(false), all(goals))',
      },
    ],
    tests,
  },
  {
    name: 'the solver is not told the rows before the step meet their rules',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '      [tr.when.node, ...keysDistinct(), ...rowsMeetTheirRules(writes, shape)],',
        replace: '      [tr.when.node, ...keysDistinct()],',
      },
    ],
    tests,
  },
  {
    name: 'a list with no length bound is never held as one row',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: 'shape.perRow.has(name) ? oneRow(segments) : Option.none()',
        replace: 'Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a list read beside the patch is still held as one row',
    edits: [
      {
        file: '../src/prove/patchRows.ts',
        find: 'read.bound === undefined && Path.meets(read.segments, segments)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'the solver cannot count a patched list',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "arg.fold.id === 'patch' &&",
        replace: "arg.fold.id === 'none' &&",
      },
    ],
    tests,
  },
  {
    name: 'a patch of a list that holds a value may be null',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "fold.id !== 'patch' || !Node.RowsOver.$is('List')(over)",
        replace: "fold.id === fold.id || !Node.RowsOver.$is('List')(over)",
      },
    ],
    tests,
  },
]
