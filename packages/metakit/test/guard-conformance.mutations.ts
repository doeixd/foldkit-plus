/**
 * Holes in `Transition.can` and `Machine.affordances` the generated sweep
 * must find: `pnpm mutate packages/metakit/test/guard-conformance.mutations.ts`
 */
const tests = ['packages/metakit/test/guard-conformance.test.ts']

export default [
  {
    name: 'can: a refused guard is False with no witness, as a false one is',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: `Option.some(
      Node.isRefusal(value) ? value : Node.illTyped('transition guard', 'a boolean', value),
    ),`,
        replace: 'Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'can: a guard known to be anything but false holds',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: "if (value === true) return Verdict.True(Option.some(Verdict.Proved('concrete')))",
        replace:
          "if (value !== false) return Verdict.True(Option.some(Verdict.Proved('concrete')))",
      },
    ],
    tests,
  },
  {
    name: 'affordances: an undecided guard is listed available',
    edits: [
      {
        file: '../src/can.ts',
        find: '      Unknown: () => pending.push(tag),',
        replace: '      Unknown: () => available.push(tag),',
      },
    ],
    tests,
  },
  {
    name: 'can: arr.isEmpty is left Unknown even on a whole environment (day sweep ceiling)',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: '      if (known) return applyCallOp(op, judged, args)',
        replace: "      if (known && op.id !== 'arr.isEmpty') return applyCallOp(op, judged, args)",
      },
    ],
    tests,
  },
  {
    name: 'boundary: the sweep skips the collection forms, which the zero count names',
    edits: [
      {
        file: 'support/proverBoundaryCases.ts',
        find: '    absentAncestor,\n    collectionForm,\n',
        replace: '    absentAncestor,\n',
      },
    ],
    tests,
  },
  {
    name: 'can: a list known in part under an Option is the whole list',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'if (isHeldList(value)) return value.whole && listWhole(value.toArray(), ast, open, reads)',
        replace: 'if (isHeldList(value)) return listWhole(value.toArray(), ast, open, reads)',
      },
    ],
    tests,
  },
]
