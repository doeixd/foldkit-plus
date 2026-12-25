const tests = ['packages/metakit/test/collection-identity.test.ts']
export default [
  {
    name: 'accept any collection annotation',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: '!collectionIdentified(ast, identity, id)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'accept an untrusted structured selector',
    edits: [
      {
        file: '../src/collectionOrigin.ts',
        find: 'identity === origin.identity && madeCollection(ast)',
        replace: 'identity === origin.identity',
      },
    ],
    tests,
  },
  {
    name: 'trust a replaced representation',
    edits: [
      {
        file: '../src/collectionOrigin.ts',
        find: 'identity === origin.identity && madeCollection(ast)',
        replace: 'madeCollection(ast)',
      },
    ],
    tests,
  },
  {
    name: 'give a raw Effect set factory identity',
    edits: [
      {
        file: '../src/collectionOrigin.ts',
        find: "id !== 'effect/schema/ReadonlySet'",
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'keyed payload changes after registration',
    edits: [
      {
        file: '../src/ops/arrKeyed.ts',
        find: 'const payload = freeze({ field: key, selector: structured?.shape ?? freeze({ field: key }) })',
        replace: 'const payload = {field:key,selector:structured?.shape ?? {field:key}}',
      },
    ],
    tests,
  },
  {
    name: 'allow an unregistered keyed declaration',
    edits: [
      {
        file: '../src/collectionOrigin.ts',
        find: 'id !== KEYED_ANNOTATION_KEY && id',
        replace: 'id',
      },
    ],
    tests,
  },
  {
    name: 'read a declaration id from its prototype or getter',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: "ownValue(identity, 'id')",
        replace: '(identity as { readonly id?: unknown } | undefined)?.id',
      },
    ],
    tests,
  },
  {
    name: 'read identity again after checking the parser',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: 'const id = walk.declarations.get(identity)',
        replace: 'const id=identity?.id',
      },
    ],
    tests,
  },
]
