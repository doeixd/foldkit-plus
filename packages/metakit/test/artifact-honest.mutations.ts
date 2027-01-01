/**
 * What a sender and a receiver ask of a place's Schema, broken in turn:
 * `pnpm mutate packages/metakit/test/artifact-honest.mutations.ts`.
 */
const tests = ['packages/metakit/test/artifact-honest.test.ts']
const shape = '../src/absenceShape.ts'
const schema = '../src/pathSchema.ts'

export default [
  {
    name: 'a read beneath a place that may hold none is proven to give a value',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'readReach(scope.narrowed, binder, segments, wideAt)\n',
        replace: "'required'\n",
      },
    ],
    tests,
  },
  {
    name: 'a field one variant lacks is read as one that may be null',
    edits: [
      {
        file: schema,
        find: 'raw = oneOfAsts(choices)',
        replace:
          'raw = oneOfAsts(choices.length < members.length ? [...choices, SchemaAST.null] : choices)',
      },
    ],
    tests,
  },
  {
    name: 'a case on a place does not say that it holds a value',
    edits: [
      {
        file: '../src/caseNarrowing.ts',
        find: '    from = prefix.length\n    start = member\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the tag of a union that may be absent is written as one that may be null',
    edits: [
      {
        file: '../src/exprMatch.ts',
        find: 'Option.some(litSchema.ast)',
        replace: 'Option.some(nullable ? Schema.NullOr(litSchema).ast : litSchema.ast)',
      },
    ],
    tests,
  },
  {
    name: 'a field two variants declare otherwise has no Schema',
    edits: [
      {
        file: schema,
        find: 'raw = oneOfAsts(choices)',
        replace:
          "if (choices.some(type => type !== choices[0])) return { kind: 'undeclared' }\n    raw = oneOfAsts(choices)",
      },
    ],
    tests,
  },
  {
    name: 'a field one variant may leave out is one that is always there',
    edits: [
      {
        file: schema,
        find: '    if (optional) context = declared.context\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a field below one two variants declare otherwise is read of each alone',
    edits: [
      {
        file: schema,
        find: 'raw = oneOfAsts(choices)',
        replace: 'raw = choices[0]!',
      },
    ],
    tests,
  },
  {
    name: 'a path stops at a Suspend',
    edits: [
      {
        file: shape,
        find: '[ast.thunk()]',
        replace: 'undefined',
      },
    ],
    tests,
  },
  {
    name: 'a path opens an `Option` it has met again',
    edits: [
      {
        file: shape,
        find: 'if (hasPassed(passed, ast)) return append(members, ast)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a fold reads no element of a list a Suspend gives',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: 'membersDroppingChecks(list.ast.value).map',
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
        find: 'nodeOf(Path.child(record, prop.name, prop.type))',
        replace:
          'nodeOf(Path.make([...Path.segmentsOf(record), prop.name], Option.some(prop.type), nodeOf(record).bound))',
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
