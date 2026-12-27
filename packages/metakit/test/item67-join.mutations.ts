/**
 * Mutations proving the join of a conditional's Schemas (#859) can fail:
 * each brings back object identity, or takes one branch for both.
 *
 * Run: `pnpm mutate packages/metakit/test/item67-join.mutations.ts`
 */
const tests = ['packages/metakit/test/item67-join.test.ts']

export default [
  {
    name: 'two branches join only where they are one Schema object',
    edits: [
      {
        file: '../src/schemaJoin.ts',
        find: '  return Option.some(unionAst(left.value, right.value))',
        replace: '  return left.value === right.value ? left : Option.none()',
      },
    ],
    tests,
  },
  {
    name: "the join of two branches is the left branch's Schema",
    edits: [
      {
        file: '../src/schemaJoin.ts',
        find: '    : new SchemaAST.Union([left, right], undefined, undefined, undefined, undefined, context)',
        replace: '    : left',
      },
    ],
    tests,
  },
  {
    name: 'a union of lists has no element',
    edits: [
      {
        file: '../src/listElement.ts',
        find: '  if (elements.length === 0) return Option.none()',
        replace: '  if (elements.length !== 1) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'two record Schemas join only where their fields are one Schema object',
    edits: [
      {
        file: '../src/ops/termAst.ts',
        find: '    const joined = unionAst(prop.type, other.type, omitted ? prop.type.context : undefined)\n',
        replace:
          '    const joined = unionAst(prop.type, other.type)\n    if (joined !== undefined) return Option.none()\n',
      },
    ],
    tests,
  },
  {
    name: "a joined record field loses its key's optionality",
    edits: [
      {
        file: '../src/ops/termAst.ts',
        find: '    const joined = unionAst(prop.type, other.type, omitted ? prop.type.context : undefined)',
        replace: '    const joined = unionAst(prop.type, other.type)',
      },
    ],
    tests,
  },
  {
    name: 'a known branch is taken whatever the other branch is',
    edits: [
      {
        file: '../src/schemaJoin.ts',
        find: '  if (Option.isNone(right)) return isNull(rightNode) ? left : right',
        replace: '  if (Option.isNone(right)) return left',
      },
    ],
    tests,
  },
]
