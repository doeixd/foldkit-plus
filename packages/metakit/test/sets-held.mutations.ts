/**
 * Mutations for declared sets (`Schema.ReadonlySet` / `Schema.HashSet`) across readers:
 * `pnpm mutate packages/metakit/test/sets-held.mutations.ts`
 */
const tests = ['packages/metakit/test/sets-held.test.ts']

export default [
  {
    name: 'readerAst does not unwrap a declared set to its element list',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: '    const set = setListOf(ast)\n    if (Option.isSome(set)) return set.value.list',
        replace:
          '    const set = setListOf(ast)\n    if (false && Option.isSome(set)) return set.value.list',
      },
    ],
    tests,
  },
  {
    name: 'setToArray returns insertion order instead of canonical ascending order',
    edits: [
      {
        file: '../src/pathStore.ts',
        find: '  return items.length > 1 ? items.sort(compareCanonical) : items',
        replace: '  return items',
      },
    ],
    tests,
  },
  {
    name: 'Path.set does not rebuild a set from an array',
    edits: [
      {
        file: '../src/path.ts',
        find: '    setFrom !== undefined && Array.isArray(value)\n      ? option\n        ? Option.some(setFrom(value))\n        : setFrom(value)\n      : stored',
        replace: '    stored',
      },
    ],
    tests,
  },
  {
    name: 'setAt does not rebuild a ReadonlySet when Transition.step writes an array',
    edits: [
      {
        file: '../src/pathStore.ts',
        find: '    if (held instanceof Set) return new Set(value)',
        replace: '    if (false && held instanceof Set) return new Set(value)',
      },
    ],
    tests,
  },
  {
    name: 'setAt does not rebuild a HashSet when Transition.step writes an array',
    edits: [
      {
        file: '../src/pathStore.ts',
        find: '    if (isHashSet(held) && hashSetFrom !== undefined) return hashSetFrom(value)',
        replace:
          '    if (false && isHashSet(held) && hashSetFrom !== undefined) return hashSetFrom(value)',
      },
    ],
    tests,
  },
  {
    name: 'setListOf keeps raw array instead of collapsing duplicates into a set',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: '    list: link.to,\n    fromArray,',
        replace:
          '    list: link.to,\n    fromArray: (items: ReadonlyArray<unknown>): unknown => items,',
      },
    ],
    tests,
  },
  {
    name: 'prove/shape does not mark declared set elements distinct',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: '        current = set.value.list\n        distinct = true',
        replace: '        current = set.value.list\n        distinct = false',
      },
    ],
    tests,
  },
  {
    name: 'prove/witness does not rebuild and decode a set witness through its Schema',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: '        Option.match(Path.setListOf(held), {',
        replace: '        Option.match(Option.none<Path.SetListInfo>(), {',
      },
    ],
    tests,
  },
  {
    name: 'sqlShapes does not unwrap declared sets inside Option via readerAst',
    edits: [
      {
        file: '../src/sqlShapes.ts',
        find: 'const presentReader = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>\n  present(ast).map(readerAst)',
        replace:
          'const presentReader = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>\n  present(ast)',
      },
    ],
    tests,
  },
]
