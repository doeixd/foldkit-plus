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
    name: 'a fingerprint leaves out what its paths read',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: '    reads: Effect.forEach(leaves.paths, path =>',
        replace: '    reads: Effect.forEach(leaves.paths.slice(0, 0), path =>',
      },
    ],
    tests,
  },
  {
    name: "an If's reads are listed in evaluation order, not text order",
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: '      leavesInTextOrder(otherwise, out)\n      leavesInTextOrder(t, out)\n',
        replace: '      leavesInTextOrder(t, out)\n      leavesInTextOrder(otherwise, out)\n',
      },
    ],
    tests,
  },
  {
    name: "a transition's hash leaves out what it reads",
    edits: [
      {
        file: '../src/transitionHash.ts',
        find: '{ when, writes, emits, ensures, reads, calls })',
        replace: '{ when, writes, emits, ensures, calls })',
      },
    ],
    tests,
  },
]
