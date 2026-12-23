/**
 * What `related-rows-identity.test.ts` holds: a relation is its symbol here and
 * its digest on the wire, and a row that holds rows no fold can mean is refused.
 * `pnpm mutate packages/metakit/test/related-rows-identity.mutations.ts`
 */
const tests = ['packages/metakit/test/related-rows-identity.test.ts']

export default [
  {
    name: 'numbering a caller symbol as a literal key makes it a relation slot',
    edits: [
      {
        file: '../src/foldMade.ts',
        find: 'symbols[key] ??= { id: ++nextSymbol, name: undefined }',
        replace: 'symbols[key] ??= { id: ++nextSymbol, name: key.description }',
      },
    ],
    tests,
  },
  {
    name: 'a forged receiver relation passes as a definition',
    edits: [
      {
        file: '../src/artifactRelations.ts',
        find: "isAuthentic('relation', value) &&",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the relation picker reads the receiver option again after taking it',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'const pickRelation = relationPicker(relations)',
        replace: 'const pickRelation = relationPicker(options.relations ?? [])',
      },
    ],
    tests,
  },
  {
    name: 'a journal exposes a record key in a relation diagnostic',
    edits: [
      {
        file: '../src/historyRelated.ts',
        find: 'at: shownPath(ast, at)',
        replace: 'at: at.map(String)',
      },
    ],
    tests,
  },
  {
    name: 'rows under the name of a relation read as none',
    edits: [
      {
        file: '../src/foldMade.ts',
        find: '  if (Object.hasOwn(row, relatedSegment(name))) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'rows of another relation of one name read as none',
    edits: [
      {
        file: '../src/foldMade.ts',
        find: 'symbols[key]?.name === name',
        replace: 'symbols[key]?.name !== name',
      },
    ],
    tests,
  },
  {
    name: 'any symbol that spells the name is taken for rows',
    edits: [
      {
        file: '../src/foldMade.ts',
        find: 'symbols[key]?.name === name',
        replace: 'key.description === name',
      },
    ],
    tests,
  },
  {
    name: 'a partly known row is refused for rows a completion may give',
    edits: [
      {
        file: '../src/ops/rows.ts',
        find: 'inPart ? Option.none() : misplacedRows(unwrapped, relation)',
        replace: 'misplacedRows(unwrapped, relation)',
      },
    ],
    tests,
  },
  {
    name: 'a law takes a row with misplaced rows for one a fold answers',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: 'return Option.isNone(misplacedRows(row, relation))',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'a relation is known by its name in the key of a term',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: '"rel#${identityOf(relation)}"',
        replace: '"rel#${relation.name}"',
      },
    ],
    tests,
  },
  {
    name: 'rows told in part under a symbol are taken for whole',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: "    if (typeof key !== 'symbol') continue",
        replace: "    if (typeof key !== 'string') continue",
      },
    ],
    tests,
  },
  {
    name: 'a decode takes the relation of the name',
    edits: [
      {
        file: '../src/artifactRelations.ts',
        find: '      const chosen = table.get(id)',
        replace:
          '      const chosen = table.get(id) ?? given.find(relation => relation.name === name)',
      },
    ],
    tests,
  },
  {
    name: 'a digest is not checked for its form',
    edits: [
      {
        file: '../src/artifactRelations.ts',
        find: '    if (!DIGEST.test(id)) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a name that is not the relation of the digest is let by',
    edits: [
      {
        file: '../src/artifactRelations.ts',
        find: '      return chosen.name === name',
        replace: '      return chosen.name !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'of a relation declared twice the last is taken',
    edits: [
      {
        file: '../src/artifactRelations.ts',
        find: "                : 'two',",
        replace: '                : relation,',
      },
    ],
    tests,
  },
  {
    name: 'one relation given twice is taken for two',
    edits: [
      {
        file: '../src/artifactRelations.ts',
        find: "known === undefined || (known !== 'two' && known.slot === relation.slot)",
        replace: 'known === undefined',
      },
    ],
    tests,
  },
  {
    name: 'the digest is not held to the limit of a string',
    edits: [
      {
        file: '../src/artifactEntry.ts',
        find: 'Related: ({ relation, id }) => [relation, id] }),',
        replace: 'Related: ({ relation }) => [relation] }),',
      },
    ],
    tests,
  },
  {
    name: 'a read with no Schema refuses a row that holds related rows',
    edits: [
      {
        file: '../src/logicalDomain.ts',
        find: '(list || !isRelationSlot(key))',
        replace: '(list || key !== undefined)',
      },
    ],
    tests,
  },
  {
    name: 'a relation with no digest is written by its name',
    edits: [
      {
        file: '../src/relationHash.ts',
        find: '    : Effect.fail(\n        new Unhashable({',
        replace:
          "    : relation.name === 'lines' ? Effect.succeed(relation.name as RelationId) : Effect.fail(\n        new Unhashable({",
      },
    ],
    tests,
  },
  {
    name: 'a term over a relation with no digest cannot be prepared',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: "      Effect.catchTag('Unhashable', () =>",
        replace:
          "      Effect.catchIf(error => error._tag === 'Unhashable' && error.reason !== 'unidentified', () =>",
      },
    ],
    tests,
  },
  {
    name: 'SQL finds the table of a relation by its name',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: '  const entry = table.get(slot)\n',
        replace:
          '  const entry = table.get(slot) ?? Array.from(table).find(([given]) => given.description === name)?.[1]\n',
      },
    ],
    tests,
  },
  {
    name: 'SQL takes one table for each name of a relation',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: '    if (entries.has(relation.slot)) {',
        replace:
          '    if (entries.has(relation.slot) || Array.from(entries.keys()).some(slot => slot.description === relation.name)) {',
      },
    ],
    tests,
  },
  {
    name: 'a journal says of related rows only that the state does not match',
    edits: [
      {
        file: '../src/journalHead.ts',
        find: 'if (Option.isSome(rows.success)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a refine rule that folds related rows is hashed by name',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '  relation: ({ name }) =>\n    Effect.fail(',
        replace:
          '  relation: ({ name }) => name !== undefined ? Effect.succeed(name) :\n    Effect.fail(',
      },
    ],
    tests,
  },
]
