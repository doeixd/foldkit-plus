/**
 * A union's tag written alone (#715): a write that changes the variant
 * refuses in every reader, one that keeps it goes. One mutation per part of
 * the fix, each reverting or bending it.
 * `pnpm mutate packages/metakit/test/union-tag-write-715.mutations.ts`.
 */
const test = 'packages/metakit/test/union-tag-write-715.test.ts'

export default [
  {
    name: 'a target naming a union’s tag is not told apart',
    edits: [
      {
        file: '../src/variantWrite.ts',
        find: '      tagWrite = Option.some({ at, tag: field })\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'Transition.run takes a tag write that changes the variant',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: 'if (Option.isSome(held) && !matchesTag(held.value, value)) {',
        replace: 'if (false) {',
      },
    ],
    tests: [test],
  },
  {
    name: 'Transition.run refuses a tag write that keeps the variant',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: 'if (Option.isSome(held) && !matchesTag(held.value, value)) {',
        replace: 'if (Option.isSome(held)) {',
      },
    ],
    tests: [test],
  },
  {
    name: 'a tag write’s footprint leaves out the tag it compares with',
    edits: [
      {
        file: '../src/variantWrite.ts',
        find: '[...checks, ...Option.toArray(tagWrite)].map(',
        replace: '[...checks].map(',
      },
    ],
    tests: [test],
  },
  {
    name: 'the prover does not assume the tag written is the tag held',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '      guardNullable(atSegs, call(isOp, tagOf(atSegs, tag), write.value)),',
        replace: '      lit(true),',
      },
    ],
    tests: [test],
  },
  {
    name: 'the prover assumes no tag write ever goes',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '      guardNullable(atSegs, call(isOp, tagOf(atSegs, tag), write.value)),',
        replace: '      lit(false),',
      },
    ],
    tests: [test],
  },
  {
    name: 'SQL writes the tag on every row',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: 'q`NOT COALESCE(${columnPiece([...at, tag])}',
        replace: 'q`FALSE AND COALESCE(${columnPiece([...at, tag])}',
      },
    ],
    tests: [test],
  },
  {
    name: 'SQL refuses where the tag column holds the tag written',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '${sqliteCollation(dialect, isText)} = (${exactValue(dialect, value)}), ${sqlBool(dialect, false)})`',
        replace:
          '${sqliteCollation(dialect, isText)} <> (${exactValue(dialect, value)}), ${sqlBool(dialect, false)})`',
      },
    ],
    tests: [test],
  },
]
