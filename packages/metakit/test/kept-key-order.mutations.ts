// Row 218: a kept pipeline carries its source list's Schema, and a sort orders
// the rows its clauses tie by the key order that reaches it from there.
const keyOrderFile = '../src/keptKeyOrder.ts'
const sortFile = '../src/keptSort.ts'
const pipelineFile = '../src/keptPipeline.ts'
const keyFile = '../src/key.ts'

const laws = 'packages/metakit/test/kept-laws.test.ts'
const structured = 'packages/metakit/test/kept-structured-key.test.ts'
const claims = 'packages/metakit/test/semantics-claims-kept.test.ts'
const tests = [laws, structured, claims]

export default [
  {
    name: 'the source list declaration is ignored: a Key.by key ties by its encoded text',
    edits: [
      {
        file: keyOrderFile,
        find: '  return structured === undefined ? canonicalKeyOrder : structuredKeyOrder(structured)',
        replace: '  return canonicalKeyOrder',
      },
    ],
    tests,
  },
  {
    name: 'a map forgets the source key order',
    edits: [
      {
        file: keyOrderFile,
        find: '    Map: () => input,',
        replace: '    Map: () => canonicalKeyOrder,',
      },
    ],
    tests,
  },
  {
    name: 'a filter forgets the source key order',
    edits: [
      {
        file: keyOrderFile,
        find: '    Filter: () => input,',
        replace: '    Filter: () => canonicalKeyOrder,',
      },
    ],
    tests,
  },
  {
    name: "a distinct's keys order as their text",
    edits: [
      {
        file: keyOrderFile,
        find: '    Distinct: () => distinctKeyOrder,',
        replace: '    Distinct: () => canonicalKeyOrder,',
      },
    ],
    tests,
  },
  {
    name: "a group's keys keep the source key order",
    edits: [
      {
        file: keyOrderFile,
        find: '    Group: () => canonicalKeyOrder,',
        replace: '    Group: () => input,',
      },
    ],
    tests,
  },
  {
    name: 'a sort compares the encoded key, not the key it reads',
    edits: [
      {
        file: sortFile,
        find: '  parts[orderBy.length] = keyOrder.of(key)',
        replace: '  parts[orderBy.length] = key',
      },
    ],
    tests,
  },
  {
    name: 'evaluating a pipeline does not carry the key order past an operator',
    edits: [
      {
        file: pipelineFile,
        find: '    const outcome = evaluateOperatorOver(keyOrder, op, current, outerEnv, into)\n    keyOrder = outputKeyOrder(op, keyOrder)',
        replace: '    const outcome = evaluateOperatorOver(keyOrder, op, current, outerEnv, into)',
      },
    ],
    tests,
  },
  {
    name: 'initialising a pipeline does not carry the key order past an operator',
    edits: [
      {
        file: pipelineFile,
        find: '    currentEntries = operatorHeldEntries(stageState)\n    keyOrder = outputKeyOrder(op, keyOrder)',
        replace: '    currentEntries = operatorHeldEntries(stageState)',
      },
    ],
    tests,
  },
  {
    name: 'a key text the declaration did not write decodes anyway',
    edits: [
      {
        file: keyFile,
        find: '          return Result.isSuccess(decoded) ? decoded.success : undefined',
        replace: '          return Result.isSuccess(decoded) ? decoded.success : text',
      },
    ],
    tests: [structured],
  },
]
