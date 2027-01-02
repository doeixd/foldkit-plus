// Text that is not well formed in a literal, as SQL binds it and as evaluation reads it.
const tests = ['packages/metakit/test/literal-surrogate-sql.test.ts']

export default [
  {
    name: 'a bound text is handed to the driver as it was written',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "typeof value === 'string' ? wellFormed(value) : value",
        replace: 'value',
      },
    ],
    tests,
    survives:
      'both drivers write text as UTF-8, whose encoder gives U+FFFD for each lone surrogate: a driver that does not is why the lowering asks first',
  },
  {
    name: 'a literal keeps its text as it was written',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: "if (typeof value === 'string') return wellFormed(value)",
        replace: "if (typeof value === 'string') return value",
      },
      {
        file: '../src/nodeTree.ts',
        find: "typeof value === 'string' ? wellFormed(value) : value",
        replace: 'value',
      },
    ],
    tests,
  },
  {
    name: 'a literal keeps a name as it was written',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: "typeof key === 'string' ? wellFormed(key) : key",
        replace: 'key',
      },
    ],
    tests,
  },
]
