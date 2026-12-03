const tests = ['packages/metakit/test/t12-inspect-fn.test.ts']

export default [
  {
    name: 'Inspect.fn wraps scalar return JSON Schema in an object with "$"',
    edits: [
      {
        file: '../src/inspect.ts',
        find: '    returnsJsonSchema: Option.map(target.returnSchema, toJsonSchema),',
        replace:
          '    returnsJsonSchema: Option.map(target.returnSchema, s => ({ type: "object", properties: { $: toJsonSchema(s) }, required: ["$"], additionalProperties: false })),',
      },
    ],
    tests,
  },
  {
    name: 'Inspect.fn reports only the first field of a struct return',
    edits: [
      {
        file: '../src/inspect.ts',
        find: '    returns: Option.map(target.returnSchema, s => fieldSpecs(s)),',
        replace: '    returns: Option.map(target.returnSchema, s => fieldSpecs(s).slice(0, 1)),',
      },
    ],
    tests,
  },
  {
    name: 'Inspect.fn ignores ensures carried in composition obligations',
    edits: [
      {
        file: '../src/inspect.ts',
        find: '  const ensuresCount = target.ensuresClauses.length + obligationEnsuresCount',
        replace: '  const ensuresCount = target.ensuresClauses.length',
      },
    ],
    tests,
  },
  {
    name: 'Inspect.fn emits redundant hasWhere alongside whereCount',
    edits: [
      {
        file: '../src/inspect.ts',
        find: '    whereCount: target.whereClauses.length,',
        replace:
          '    hasWhere: target.whereClauses.length > 0,\n    whereCount: target.whereClauses.length,',
      },
    ],
    tests,
  },
]
