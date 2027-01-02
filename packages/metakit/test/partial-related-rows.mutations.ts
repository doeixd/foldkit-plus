/**
 * Mutations proving the related-rows-in-part tests catch each half of the fix:
 *   `pnpm mutate packages/metakit/test/partial-related-rows.mutations.ts`
 */
const tests = ['packages/metakit/test/partial-related-rows.test.ts']

export default [
  {
    name: 'a fold reads a related-rows record missing rows or whole as held',
    edits: [
      {
        file: '../src/ops/rows.ts',
        find: "      if (inPart && isRecord(slot) && (slot['rows'] === undefined || slot['whole'] === undefined))",
        replace: '      if (false)',
      },
    ],
    tests,
  },
  {
    name: 'a row counts as whole whatever related rows it holds',
    edits: [
      {
        file: '../src/ops/heldWhole.ts',
        find: '    if (!isPlainSafe(value)) return classInstanceWhole(value, ast, open, reads)\n    if (!relatedWhole(value, open, reads)) return false\n',
        replace:
          '    if (!isPlainSafe(value)) return classInstanceWhole(value, ast, open, reads)\n',
      },
    ],
    tests,
  },
  {
    name: 'a related-rows record counts as whole without its whole key',
    edits: [
      {
        file: '../src/ops/heldWhole.ts',
        find: '      wholeRead.value !== true ||\n',
        replace: '',
      },
    ],
    tests,
    survives:
      'a fold over a slot that holds no `whole` is left open by the fold itself (`ops/rows.ts`, the first mutation here), and a read of the row gives it without the slot',
  },
  {
    name: 'a related-rows record counts as whole with a row held in part',
    edits: [
      {
        file: '../src/ops/heldWhole.ts',
        find: '      !isWhole(rowsRead.value, Option.none(), open, reads)',
        replace: '      false',
      },
    ],
    tests,
  },
]
