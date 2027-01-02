const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/placeIntersection.ts', find, replace }],
  tests: ['packages/metakit/test/place-intersection.test.ts'],
})

export default [
  edit('pick the first of competing descendant types', 'other.raw !== witness.raw', 'false'),
  edit('choose an equivalent declaration that hides y', 'hasOwn(from.names, p.name)', 'true'),
  edit(
    'prove an intersection from one arm alone',
    'return every(from.arms, arm =>',
    'return some(from.arms, arm =>',
  ),
  edit(
    'use the parser winner for stored membership',
    'Option.some(witness.raw)',
    'Option.some(active[active.length - 1]!)',
  ),
  edit(
    'let an optional field stand in for a required one',
    '(keyOmitted(actual) && !keyOmitted(required))',
    'false',
  ),
  edit(
    'compare filters by identity without the node each filter sees',
    'actual.checks !== undefined ||\n      required.checks !== undefined ||',
    'actual.checks !== required.checks ||',
  ),
  edit(
    'treat a checked Unknown as an unconstrained value',
    '(SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)) && plain(ast)',
    'SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)',
  ),
  edit(
    'require a second declaration of the same opaque type to be a struct',
    'if (every(active, type => type === first)) return Option.some(first)',
    '',
  ),
  edit(
    'confuse an exclusive union with a union accepting any arm',
    "raw.options?.mode === 'oneOf'",
    'false',
  ),
  edit(
    'ignore a signature constraining other keys of a struct',
    'member.indexSignatures.length !== 0 ||',
    '',
  ),
  edit(
    'mistake empty struct parsing for ordinary field projection',
    'member.propertySignatures.length === 0',
    'false',
  ),
  edit('admit a conflicting primitive kind in an overlap', 'actual._tag !== required._tag ||', ''),
  edit(
    'count inherited fields as duplicate declarations',
    'hasOwn(byName, name)',
    'name in byName',
  ),
]
