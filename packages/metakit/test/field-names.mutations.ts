/**
 * `pnpm mutate packages/metakit/test/field-names.mutations.ts`: a door that
 * does not ask what names a Schema declares, or a walk that leaves a part out.
 */
const tests = ['packages/metakit/test/field-names.test.ts']
const file = '../src/fieldNames.ts'

export default [
  {
    name: 'a definition takes a Schema whose field no read gives back',
    edits: [
      {
        file: '../src/schemaFreeze.ts',
        find: '  readableNames(SchemaAST.toType(ast), true)\n',
        replace: '',
      },
      { file: '../src/pathReadOf.ts', find: '  readableNames(ast)\n', replace: '' },
    ],
    tests,
  },
  {
    name: 'a path goes through a suspended part unasked',
    edits: [
      {
        file: '../src/pathReadOf.ts',
        find: 'setInfoOf(readableNames(present[at]!))',
        replace: 'setInfoOf(present[at]!)',
      },
    ],
    tests,
  },
  {
    name: 'a record is made of a Schema whose field no read gives back',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: 'readableNames(schema.ast)',
        replace: 'schema.ast',
      },
    ],
    tests,
  },
  {
    name: 'a suspended part is not opened where a definition takes the Schema',
    edits: [{ file, find: 'if (opens) add(part.thunk(), place)', replace: '' }],
    tests,
  },
  {
    name: 'what a declaration holds is not asked',
    edits: [{ file, find: 'addAll(part.typeParameters, place)', replace: '{}' }],
    tests,
  },
  {
    name: 'the type of a dictionary value is not asked',
    edits: [{ file, find: 'each < part.indexSignatures.length', replace: 'each < 0' }],
    tests,
  },
  {
    name: 'a Schema refused once is taken the second time',
    edits: [{ file, find: 'known.delete(asked[at]!)', replace: '{}' }],
    tests,
  },
]
