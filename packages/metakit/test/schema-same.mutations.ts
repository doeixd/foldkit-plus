/** `pnpm mutate packages/metakit/test/schema-same.mutations.ts` */
const tests = ['packages/metakit/test/schema-same.test.ts']

const inFile =
  (file: string) =>
  ([name, find, replace]: readonly [string, string, string]) => ({
    name,
    edits: [{ file: `../src/${file}`, find, replace }],
    tests,
  })

export default [
  inFile('ops/mayGive.ts')([
    'a related fold assumes its owner is present',
    'places.relatedGiven !== true || mayBeNull(of)',
    'places.relatedGiven !== true',
  ]),
  ...(
    [
      [
        'the Schemas a check holds are not compared',
        `    ? each(x.schemas, (schema, i) => held(schema, y.schemas[i]!))`,
        `    ? Same`,
      ],
      [
        'with no walk, the Schemas two checks hold are the same',
        `x === y ? Same :`,
        `x !== null || y !== null ? Same :`,
      ],
      [
        'no identity is compared as any other function',
        `    a.run === b.run &&
`,
        ``,
      ],
      [
        'a hook Effect makes anew parts two Schemas written alike',
        `  toCodec: undefined,
`,
        ``,
      ],
      [
        'one function is the same whatever its node says',
        ` &&
    alike()
`,
        `
`,
      ],
      [
        'annotations written after a check are not read',
        ` &&
    mine.every((check, i) => readAlike(check, theirs[i]!))`,
        ``,
      ],
      [
        'annotations of a place are not read',
        `(a.context === b.context || sameData(readable(a.context ?? {}), readable(b.context ?? {})))`,
        `true`,
      ],
      [
        'with no walk, a node over other parts reads the same',
        ` &&
      PARTS.every(part => priorAt(a.on, part) === priorAt(b.on, part))`,
        ``,
      ],
      [
        'the words of an error are read by a function given the node',
        `  message: undefined,
`,
        ``,
      ],
      [
        'a title is read by a function given the node',
        `  title: undefined,
`,
        ``,
      ],
      ['a rule is not compared', 'Node.sameTerm(ruleA, ruleB)', 'true'],
      [
        'checks are compared as they are grouped',
        `(isPlainGroup(check) ? opened(check.checks) : [check])`,
        `[check]`,
      ],
      [
        'a check that hides what a function reads is not seen',
        `    mine.slice(0, shared).every((check, i) => readAlike(check, theirs[i]!)) &&
    sameData(resolved(a), resolved(b))`,
        `    mine.slice(0, shared).every((check, i) => readAlike(check, theirs[i]!))`,
      ],
      [
        'a check that stands before the shared one is not seen',
        `    mine.slice(0, shared).every((check, i) => readAlike(check, theirs[i]!)) &&
`,
        ``,
      ],
      [
        'a narrowed Schema has other checks',
        `  const shared = Math.min(mine.length, theirs.length)
`,
        `  const shared = Math.max(mine.length, theirs.length)
  if (mine.length !== theirs.length) return false
`,
      ],
    ] as const
  ).map(inFile('checkSame.ts')),
  ...(
    [
      ['a payload is not compared', ` && sameData(a.payload, b.payload)`, ``],
      [
        'the domain of a check or a node is not compared',
        `  sameData(annotation(a, DOMAIN_ANNOTATION_KEY), annotation(b, DOMAIN_ANNOTATION_KEY))`,
        `  true || a === b`,
      ],
    ] as const
  ).map(inFile('checkIdentity.ts')),
  ...(
    [
      ['a function is asked of its own node alone', `walk(true)`, `walk(false)`],
      [
        'a function is the same over any Schema',
        `  on.read || SameValues.$is('Same')(within(a, b, [], walk(true)))`,
        `  on.read || SameValues.$is('Same')(within(a, a, [], walk(true)))`,
      ],
      [
        'an optional place is not told from a required one',
        `SchemaAST.isOptional(a) === SchemaAST.isOptional(b)`,
        `true`,
      ],
      [
        'the root is asked for its values alone',
        `  placeWithin(a, b, [], walk())`,
        `  within(a, b, [], walk())`,
      ],
      [
        'a Schema that encodes inside a check is compared by its values',
        `(SchemaAST.toType(a) === a && SchemaAST.toType(b) === b)`,
        `true`,
      ],
      [
        'the domain of a suspend is not compared',
        `    return sameData(mine.domain, theirs.domain)
`,
        `    return mine.domain !== null || theirs.domain !== null
`,
      ],
      [
        'a check on a suspend is dropped',
        `    if (mine.checked || theirs.checked) {`,
        `    if (mine.checked && !theirs.checked && at.length < 0) {`,
      ],
      [
        'a check of the encoded side is dropped',
        `  if (checksEncoding(a) || checksEncoding(b)) {`,
        `  if (checksEncoding(a) && at.length < 0) {`,
      ],
      [
        'fields are compared by their order',
        `placeWithin(type, theirs.get(name)!,`,
        `placeWithin(type, b.propertySignatures[0]!.type,`,
      ],
      ['a relation is known by its name', `  if (lone.length > 0) {`, `  if (lone.length < 0) {`],
      [
        'a suspended Schema is not opened',
        `while (SchemaAST.isSuspend(node) && !passed.has(node))`,
        `while (SchemaAST.isSuspend(node) && passed.size < 0)`,
      ],
      [
        'a node of a kind not known is the same',
        `  return isKeyword(a)
`,
        `  return isKeyword(a) || at.length >= 0
`,
      ],
      [
        "a union's mode is not compared",
        `      (a.options?.mode ?? 'anyOf') === (b.options?.mode ?? 'anyOf')
`,
        `      true
`,
      ],
      ['a set is a list of its members', ` || kind(a) !== kind(b)`, ``],
    ] as const
  ).map(inFile('schemaSame.ts')),
]
