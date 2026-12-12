const tests = ['packages/metakit/test/shape-fact.test.ts']
const schemaHalf = '../src/passes/shapeSchema.ts'
const shape = '../src/passes/shape.ts'

export default [
  {
    name: 'a closed end beats an open one at the same value',
    edits: [
      {
        file: schemaHalf,
        find: '        prior.value > b.value || (prior.value === b.value && prior.open) ? prior : b,',
        replace: '        prior.value > b.value ? prior : b,',
      },
    ],
    tests,
  },
  {
    name: 'every number is read as an integer',
    edits: [
      { file: schemaHalf, find: '    integer: isInteger(member),', replace: '    integer: true,' },
    ],
    tests,
  },
  {
    name: 'a greatest end alone is read as ruling out NaN',
    edits: [
      {
        file: schemaHalf,
        find: '    finite: isFiniteNumber(member) || (Option.isSome(min) && Option.isSome(max)),',
        replace: '    finite: isFiniteNumber(member) || Option.isSome(max),',
      },
    ],
    tests,
  },
  {
    name: 'an optional position is read as required',
    edits: [
      {
        file: schemaHalf,
        find: '  const required = list.elements.filter(element => !SchemaAST.isOptional(element)).length',
        replace: '  const required = list.elements.length',
      },
    ],
    tests,
  },
  {
    name: 'a few integers are said to be more than the cap',
    edits: [
      {
        file: schemaHalf,
        find: '    if (high - low + 1 > cap) return Values.OverCap()',
        replace: '    if (high - low + 1 > 0) return Values.OverCap()',
      },
    ],
    tests,
  },
  {
    name: 'every node is said to give an integer or null',
    edits: [
      {
        file: shape,
        find: '    isIntegerOrNull: memo(isAlwaysInteger),',
        replace: '    isIntegerOrNull: memo(() => true),',
      },
    ],
    tests,
  },
  {
    name: 'every path is read as exact',
    edits: [
      {
        file: '../src/passes/shapeExact.ts',
        find: '      return readOf(node.ast).integers',
        replace: '      return true',
      },
    ],
    tests,
  },
]
// `shape-guard.test.ts` reads source text from disk, which a mutation applied in memory does
// not change: it was failed by hand by adding `readNumericCheck`'s import to `abstract/fields.ts`.
