/**
 * Placing a row in a loaded list, broken in turn:
 * `pnpm mutate packages/remote/test/placement.mutations.ts`.
 */
const tests = ['packages/remote/test/placement.test.ts', 'packages/remote/test/impact.test.ts']
const placement = '../src/placement.ts'
const index = '../src/index.ts'

export default [
  {
    name: 'a list that cannot be placed is placed anyway',
    edits: [
      {
        file: placement,
        find: "if (placement._tag === 'NotPlaceable') return RowPlace.Unknown({ reason: placement.reason })",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a row is compared with its own old edge',
    edits: [
      {
        file: placement,
        find: '      if (edge.key === key) {',
        replace: '      if (false && edge.key === key) {',
      },
    ],
    tests,
  },
  {
    name: 'a row is placed after the edge it sorts before',
    edits: [
      {
        file: placement,
        find: '      if (sign.value < 0) {\n        hi = mid',
        replace: '      if (sign.value > 0) {\n        hi = mid',
      },
    ],
    tests,
  },
  {
    name: 'a row before a segment is placed though rows precede it',
    edits: [
      {
        file: placement,
        find: "Match.tag('Terminal', () => before),",
        replace:
          "Match.tag('Terminal', () => before),\n          Match.tag('Cursor', () => before),",
      },
    ],
    tests,
  },
  {
    name: 'a row past a segment is placed at its end though rows follow',
    edits: [
      {
        file: placement,
        find: "Match.tag('Terminal', () => true),",
        replace: "Match.tag('Terminal', () => true),\n      Match.tag('Cursor', () => true),",
      },
    ],
    tests,
  },
  {
    name: 'a row between two edges is placed before the first one',
    edits: [{ file: placement, find: 'if (hasBefore) return before', replace: '' }],
    tests,
  },
  {
    name: 'a list reads only what its view selects, though it is placeable',
    edits: [
      {
        file: '../src/bodies.ts',
        find: "if (placement._tag !== 'Placeable') return []",
        replace: 'if (true) return []',
      },
    ],
    tests,
  },
  {
    name: 'every list reads its body’s fields, placeable or not',
    edits: [
      {
        file: '../src/bodies.ts',
        find: "if (placement._tag !== 'Placeable') return []",
        replace: 'if (false) return []',
      },
    ],
    tests,
  },
  {
    name: 'keys of different kinds are compared anyway',
    edits: [
      {
        file: '../../entity/src/rowOrder.ts',
        find: 'checkKeys(keys, terms, query)',
        replace: 'void terms',
      },
    ],
    tests,
  },
  {
    name: 'a placed row goes after the edge it belongs before',
    edits: [
      {
        file: placement,
        find: 'Before: ({ edge }) => segment.edges.findIndex(held => held.key === edge),',
        replace: 'Before: ({ edge }) => segment.edges.findIndex(held => held.key === edge) + 1,',
      },
    ],
    tests,
  },
  {
    name: 'a row placed at a segment’s end goes first',
    edits: [
      { file: placement, find: 'End: () => segment.edges.length,', replace: 'End: () => 0,' },
    ],
    tests,
  },
  {
    name: 'a row leaving is left in',
    edits: [
      {
        file: placement,
        find: 'edges: segment.edges.filter(edge => edge.key !== key),',
        replace: 'edges: segment.edges,',
      },
    ],
    tests,
  },
  {
    name: 'a row is placed only by the id its Selection stored',
    edits: [
      {
        file: placement,
        find: "field === 'id' && Option.isNone(stored) && idIsText ? id : stored",
        replace: 'stored',
      },
    ],
    tests,
  },
  {
    name: 'a row reads its id from a key of another Entity',
    edits: [
      {
        file: placement,
        find: 'const prefix = entityKeyPrefix(body.entity.name)',
        replace: "const prefix = ''",
      },
    ],
    tests,
  },
  {
    name: 'a row that began its page is placed outside it',
    edits: [
      {
        file: placement,
        find: 'edges[0]!.key === key ? boundary : (beyond(edges[0]) ?? RowPlace.Outside()),',
        replace: 'beyond(edges[0]) ?? RowPlace.Outside(),',
      },
    ],
    tests,
  },
  {
    name: 'a row that ended its page is placed past it',
    edits: [
      {
        file: placement,
        find: 'if (n > 0 && edges[n - 1]!.key === key) return boundary',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an id is always its key',
    edits: [
      {
        file: placement,
        find: "field === 'id' && Option.isNone(stored) && idIsText ? id : stored",
        replace: "field === 'id' && Option.isSome(id) ? id : stored",
      },
    ],
    tests,
  },
  {
    name: 'a number id is taken from its key as text',
    edits: [
      {
        file: placement,
        find: 'idField !== undefined && SchemaAST.isString(Schema.toEncoded(idField.schema).ast)',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'a row tied with the last loaded one is outside',
    edits: [
      {
        file: placement,
        find: 'if (unsettled !== undefined) return unsettled',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a row tied with the first loaded one is outside',
    edits: [
      {
        file: placement,
        find: '(beyond(edges[0]) ?? RowPlace.Outside())',
        replace: 'RowPlace.Outside()',
      },
    ],
    tests,
  },
  {
    name: 'every tie is one the server may tell apart',
    edits: [
      {
        file: placement,
        find: 'rounded && edge !== undefined',
        replace: 'edge !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'a date is what the server keeps',
    edits: [
      {
        file: placement,
        find: 'schema.ast.encoding !== undefined ||',
        replace: '',
      },
    ],
    tests,
  },
]
