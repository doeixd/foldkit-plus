/**
 * What a sender and a receiver ask of a place's Schema, broken in turn:
 * `pnpm mutate packages/metakit/test/artifact-honest.mutations.ts`.
 */
const tests = ['packages/metakit/test/artifact-honest.test.ts']
const shape = '../src/absenceShape.ts'
const schema = '../src/pathSchema.ts'

export default [
  {
    name: 'a path stops at a Suspend',
    edits: [
      {
        file: shape,
        find: '  const members = flatUnion(ast)\n  for (let at = 0, length = members.length; at < length; at++) {\n    const node',
        replace:
          '  const members = SchemaAST.isUnion(ast) ? ast.types : [ast]\n  for (let at = 0, length = members.length; at < length; at++) {\n    const node',
      },
    ],
    tests,
  },
  {
    name: 'a path opens an `Option` it has met again',
    edits: [
      {
        file: shape,
        find: 'Option.isSome(inner) && !hasPassed(passed, node)',
        replace: 'Option.isSome(inner)',
      },
    ],
    tests,
  },
  {
    name: 'a fold reads no element of a list a Suspend gives',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: 'presentMembers(list.ast.value).map',
        replace: '[list.ast.value].map',
      },
    ],
    tests,
  },
  {
    name: 'the rows of a keyed list in an `Option` have no Schema',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: '.map(Path.readerAst).filter(',
        replace: '.filter(',
      },
    ],
    tests,
  },
  {
    name: 'a field of a record read from a path forgets how the way to it is read',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: 'Path.child(record, prop.name, prop.type).node',
        replace:
          'Path.make([...record.segments, prop.name], Option.some(prop.type), record.node.bound).node',
      },
    ],
    tests,
  },
  {
    name: 'a form the Schema does not give is taken',
    edits: [
      {
        file: '../src/artifactClaims.ts',
        find: 'if (text === claimed) matchedRead.push(candidate)',
        replace: 'if (text === claimed) return candidate',
      },
    ],
    tests,
  },
]
