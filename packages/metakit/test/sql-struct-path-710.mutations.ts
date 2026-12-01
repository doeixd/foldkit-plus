/**
 * #710: one mutation per fix, each reverting it.
 * `pnpm mutate packages/metakit/test/sql-struct-path-710.mutations.ts`.
 */
const tests = ['packages/metakit/test/sql-struct-path-710.test.ts']

export default [
  {
    name: 'a struct read in a row is lowered as a column',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'return Option.exists(ast, holdsStruct)\n          ? unsupported(structRead(segments))\n          : Result.succeed([SqlPiece.Column',
        replace:
          'return false\n          ? unsupported(structRead(segments))\n          : Result.succeed([SqlPiece.Column',
      },
    ],
    tests,
  },
  {
    name: 'a struct read in a related row body is lowered as a column',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'return Option.exists(ast, holdsStruct)\n            ? unsupported(structRead(segments))\n            : Result.succeed([SqlPiece.Each',
        replace:
          'return false\n            ? unsupported(structRead(segments))\n            : Result.succeed([SqlPiece.Each',
      },
    ],
    tests,
  },
  {
    name: 'a struct that may hold null is not taken as a struct',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'present(ast).some(member => SchemaAST.isObjects(member)',
        replace: '[ast].some(member => SchemaAST.isObjects(member)',
      },
    ],
    tests,
  },
]
