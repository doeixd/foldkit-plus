/** Mutations of who reads a check's bounds; `shape-guard.test.ts` kills them. Run `pnpm mutate packages/metakit/test/shape-guard.mutations.ts`. */
const tests = ['packages/metakit/test/shape-guard.test.ts']

export default [
  {
    name: 'the maker of checks decides by a bound',
    edits: [
      {
        file: '../src/schemaRebuild.ts',
        find: '    make(payload.minimum, payload.maximum, annotations),',
        replace:
          '    payload.minimum > payload.maximum ? make(0, 0) : make(payload.minimum, payload.maximum, annotations),',
      },
    ],
    tests,
  },
  {
    name: 'another module reads a bound out of a payload',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: "import { Effect, Match, Option, type Schema, SchemaAST, SchemaRepresentation } from 'effect'",
        replace:
          "const longest = (payload: any) => payload.maxLength\nimport { Effect, Match, Option, type Schema, SchemaAST, SchemaRepresentation } from 'effect'",
      },
    ],
    tests,
  },
]
