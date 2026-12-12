/**
 * A Schema's interface and the fingerprints over it broken in turn:
 * `pnpm mutate packages/metakit/test/schema-interface.mutations.ts` checks
 * that a test fails for every one.
 */
const tests = [
  'packages/metakit/test/schema-interface.test.ts',
  'packages/metakit/test/hash.test.ts',
]

export default [
  {
    name: 'documentation is kept in the interface',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: '    domain: domainOf(rep.annotations),\n',
        replace: '    domain: domainOf(rep.annotations),\n    annotations: rep.annotations,\n',
      },
    ],
    tests,
  },
  {
    name: "the domain metadata (Money's currency) is dropped",
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: '  annotations?.[DOMAIN_ANNOTATION_KEY] as Hashable | undefined',
        replace: '  undefined',
      },
    ],
    tests,
  },
  {
    name: "a check's identity is dropped",
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: '({ id: identity.id, payload: identity.payload, schemas, domain })',
        replace: '({ payload: identity.payload, schemas, domain })',
      },
    ],
    tests,
  },
  {
    name: 'a check with no identity is swallowed',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: '      if (rule === undefined) {\n',
        replace: '      if (rule === undefined) {\n        return Effect.succeed(null)\n',
      },
    ],
    tests,
  },
  {
    name: 'a transformation is read by its encoded side',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: 'toRepresentation(SchemaAST.toType(ast))',
        replace: 'toRepresentation(ast)',
      },
    ],
    tests,
  },
  {
    name: "a path's node holds no read",
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '              const read = yield* Effect.flatMap(readers.read(path), jsonOf)',
        replace: '              const read = null',
      },
    ],
    tests,
  },
]
