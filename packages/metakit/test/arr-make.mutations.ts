/**
 * Mutations for `Arr.make` (`packages/metakit/src/ops/arrMake.ts`):
 * `pnpm mutate packages/metakit/test/arr-make.mutations.ts`. The chain's
 * depth and order are held by `for.mutations.ts`, through `For.tuple`.
 */
const tests = ['packages/metakit/test/arr-make.test.ts']

export default [
  {
    name: 'Arr.make takes any Schema',
    edits: [
      {
        file: '../src/ops/arrMake.ts',
        find: '  if (!SchemaAST.isArrays(ast)) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Arr.make takes fewer items than a tuple has positions',
    edits: [
      {
        file: '../src/ops/arrMake.ts',
        find: '  if (items.length < fixed || (',
        replace: '  if ((',
      },
    ],
    tests,
  },
  {
    name: 'Arr.make takes more items than a tuple with no rest has positions',
    edits: [
      {
        file: '../src/ops/arrMake.ts',
        find: ' || (ast.rest.length === 0 && items.length > fixed)) {',
        replace: ') {',
      },
    ],
    tests,
  },
  {
    name: 'Arr.make holds a list past the positions a term can collect',
    edits: [
      {
        file: '../src/ops/arrMake.ts',
        find: '  if (nodes.length >= DEFAULT_LIMITS.maxDepth) {',
        replace: '  if (nodes.length > DEFAULT_LIMITS.maxDepth) {',
      },
    ],
    tests,
  },
]
