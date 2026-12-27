/** Mutations of a literal its author gave less than every field (`src/ops/writtenBeside.ts`): `pnpm mutate packages/metakit/test/literal-left-out.mutations.ts`. */
const tests = ['packages/metakit/test/literal-left-out.test.ts']
const mutation = (name: string, find: string, replace: string, file = 'ops/writtenBeside') => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  mutation(
    'a literal written to a place is given null for a field its author left out',
    'const leftOut = filledIn.get(whole) ?? []',
    'const leftOut = filledIn.get(literal) ?? []',
  ),
  mutation(
    'a record inside a list keeps the nulls it was filled with',
    'const items = whole.map(item => asGiven(item, filledIn))',
    'const items = whole.map(item => asGiven(item, new WeakMap()))',
  ),
  mutation(
    'a record inside a record keeps the nulls it was filled with',
    '[name, asGiven(value, filledIn)] as const',
    '[name, asGiven(value, new WeakMap())] as const',
  ),
  mutation(
    'an arm of a choice is given null for a field its author left out',
    '{ by: armBy, as: asGiven }',
    '{ by: armBy, as: whole => Node.Lit({ value: whole }) }',
  ),
  mutation(
    'a null the author gave is left out as one they did not',
    '      if (hasOwn(out, name)) continue',
    '      if (hasOwn(out, name) && out[name] !== null) continue',
    'literalWhole',
  ),
  mutation(
    'a proof holds a key left out to the Schema of a key held',
    'const place = placeOf(name) ?? info.ast',
    'const place = info.ast',
    'prove/transition',
  ),
  {
    name: 'a literal its author left a field out of is not known as one',
    edits: [
      {
        file: '../src/recordFields.ts',
        find: "if (node.op.id !== 'arr.append') return Option.flatMap(recordFields(node), literalRecord)",
        replace: "if (node.op.id !== 'arr.append') return Option.none()",
      },
    ],
    tests: ['packages/metakit/test/expr-core-review.test.ts'],
  },
]
