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
        file: '../src/writeHoldsOf.ts',
        find: '  return agree ? Option.some(new SchemaAST.Union([left, right])) : Option.none()',
        replace: '  return Option.none()',
      },
    ],
    tests,
  },
  {
    name: "the join of two branches is the left branch's Schema",
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '  return agree ? Option.some(new SchemaAST.Union([left, right])) : Option.none()',
        replace: '  return agree ? Option.some(left) : Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a union of lists has no element',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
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
        file: '../src/ops/recSchema.ts',
        find: '    const joined = joinBranchAst(prop.type, other.type)\n    if (Option.isNone(joined)) return Option.none()',
        replace:
          '    const joined = Option.none<SchemaAST.AST>()\n    if (Option.isNone(joined)) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a known branch is taken whatever the other branch is',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: "  if (Option.isSome(left) && Node.$is('Lit')(rightNode) && rightNode.value === null) return left",
        replace: '  if (Option.isSome(left)) return left',
      },
    ],
    tests,
  },
]
