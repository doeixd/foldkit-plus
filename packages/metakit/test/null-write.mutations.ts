/**
 * Mutations proving row 288 can fail: one meaning for a `null` written onto a
 * place whose Schema holds an absence, decided in `absenceWrite.ts` and
 * `absenceShape.absentWriteOf`, and read by `nullWrite` in both provers.
 *
 * Run: `pnpm mutate packages/metakit/test/null-write.mutations.ts`
 */
const tests = [
  'packages/metakit/test/absence-table.test.ts',
  'packages/metakit/test/prove-optional-null-write.test.ts',
  'packages/metakit/test/soundness-machine3a.test.ts',
  'packages/metakit/test/abstract-policy-review-fixes.test.ts',
  'packages/metakit/test/hold-absence.test.ts',
]

export default [
  {
    name: 'a held undefined is not kept (writing back what was read changes the state)',
    edits: [
      {
        file: '../src/placeBefore.ts',
        find: "if (held === undefined) return admits('undefined') ? 'undefined' : write",
        replace: 'if (held === undefined) return write',
      },
    ],
    tests,
  },
  {
    name: 'the key left out comes before a none',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: "  if (taken.none) return 'none'\n  if (taken.null) return 'null'\n  if (taken.omitted) return 'omit'\n",
        replace:
          "  if (taken.omitted) return 'omit'\n  if (taken.none) return 'none'\n  if (taken.null) return 'null'\n",
      },
    ],
    tests,
  },
  {
    name: 'nullWrite refuses a null where the key may be left out (the old whereAbsent)',
    edits: [
      {
        file: '../src/mayHold.ts',
        find: "if (!noValue || absentWrite === 'refused' || absentWrite === 'unsaid') return 'refused'",
        replace:
          "if (!noValue || ['refused', 'unsaid', 'omit'].includes(absentWrite)) return 'refused'",
      },
    ],
    tests,
  },
  {
    name: 'a second module decides what a null stores',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "const nullFits = (info: PathInfo): boolean => info.nullWrite === 'fits'",
        replace:
          "const nullFits = (info: PathInfo): boolean => {\n  switch (info.nullWrite) {\n    case 'omit' as never:\n      return true\n  }\n  return info.nullWrite === 'fits'\n}",
      },
    ],
    tests: ['packages/metakit/test/absence-boundary.test.ts'],
  },
  {
    name: 'the checker refutes a literal null onto an optional key',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "        if (absentWrite === 'omit') return proved('concrete')\n",
        replace: "        if (absentWrite === 'omit') return refuted()\n",
      },
    ],
    tests,
  },
  {
    name: 'a field of a record built afresh keeps the key left out over a null its Schema stores',
    edits: [
      {
        file: '../src/placeBefore.ts',
        find: "if (before === NothingStood || write === 'unsaid') return write",
        replace:
          "if (before === NothingStood || write === 'unsaid') return admits('omitted') ? 'omit' : write",
      },
    ],
    tests,
  },
]
