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
  ...(
    [
      [
        "a suspend's domain is not written",
        'body.domain === undefined || sameData(body.domain, ownDomain(body))',
        'body !== undefined',
      ],
      [
        "a suspend's domain is written where the body holds the same",
        'body.domain === undefined || sameData(body.domain, ownDomain(body))',
        'body.domain === undefined',
      ],
      [
        'the innermost suspend says the domain',
        'domain: domain ?? domainOf(rep.annotations) ?? undefined',
        'domain: domainOf(rep.annotations) ?? domain',
      ],
      [
        'the domain of a recursive body is not read',
        'Match.orElse(({ annotations }) => domainOf(annotations))',
        'Match.orElse(() => undefined)',
      ],
      [
        'a check on a suspend is passed over',
        'if (SchemaAST.isSuspend(ast) && checks.length > 0) {',
        'if (SchemaAST.isSuspend(ast) && checks.length < 0) {',
      ],
      [
        'a check over a Schema that encodes is written',
        'held.some(inner => SchemaAST.toType(inner) !== inner)',
        'held.some(inner => inner === undefined)',
      ],
      [
        "a group's checks are not looked in",
        'FilterGroup: group => heldBy(group.checks)',
        'FilterGroup: () => []',
      ],
      [
        "a flipped Schema's checks are not looked at",
        "('encodingChecks' in ast ? ast.encodingChecks : undefined)",
        'undefined',
      ],
      [
        'the Schemas a check holds are not looked in',
        'places.push(...held.map(inner => ({ ast: inner, where })), ...partsAt(place))',
        'places.push(...partsAt(place))',
      ],
      [
        "a declaration's parameters are not looked in",
        '  if (SchemaAST.isDeclaration(ast)) return each(ast.typeParameters, i => `${where}<${i}>`)\n',
        '',
      ],
      [
        "a template's parts are not looked in",
        '  if (SchemaAST.isTemplateLiteral(ast)) return each(ast.parts, () => where)\n',
        '',
      ],
      [
        "a union's members are not looked in",
        '  if (SchemaAST.isUnion(ast)) return each(ast.types, i => `${where}|${i}`)\n',
        '',
      ],
      [
        "a record's keys are not looked in",
        '        { ast: parameter, where: `${where}[key]` },\n',
        '',
      ],
      [
        "a record's values are not looked in",
        "        { ast: type, where: field(where, '*') },\n",
        '',
      ],
      [
        "a tuple's elements are not looked in",
        '...each(ast.elements, i => `${where}[${i}]`), ',
        '',
      ],
      ["a list's items are not looked in", ', ...each(ast.rest, () => `${where}[]`)', ''],
      [
        'what a suspend holds is not looked in',
        '  if (SchemaAST.isSuspend(ast)) return [{ ast: ast.thunk(), where }]\n',
        '',
      ],
    ] as const
  ).map(([name, find, replace]) => ({
    name,
    edits: [{ file: '../src/schemaInterface.ts', find, replace }],
    tests: ['packages/metakit/test/schema-interface.test.ts'],
  })),
]
