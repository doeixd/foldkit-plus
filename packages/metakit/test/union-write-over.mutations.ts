/**
 * What a write takes from what stood at a place of two alternatives, broken in turn:
 * `pnpm mutate packages/metakit/test/union-write-over.mutations.ts`
 */
const tests = ['packages/metakit/test/union-write-over.test.ts']

export default [
  {
    name: 'an alternative is held against what stood as another',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'choice.takes[at]?.(valueBefore(before)) === true ? before : NothingStood',
        replace: 'before',
      },
    ],
    tests,
  },
  {
    name: 'a literal is not quoted in the text of a read',
    edits: [
      {
        file: '../src/readText.ts',
        find: '? asJson(ast.literal)',
        replace: '? `string:${ast.literal}`',
      },
    ],
    tests,
  },
  {
    name: 'the parts of a record are numbered as they are declared',
    edits: [
      {
        file: '../src/readText.ts',
        find: `const inOrder = sort(concat(named, []), (a, b) =>
        a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
      )`,
        replace: 'const inOrder = concat(named, [])',
      },
    ],
    tests,
  },
]
