const tests = ['packages/metakit/test/artifact-limits.test.ts']

export default [
  {
    name: 'encoding counts a literal once, not each value inside it',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '        size += literal?.size ?? 1',
        replace: '        size += 1',
      },
    ],
    tests,
  },
  {
    name: 'decoding counts a literal once, not each value inside it',
    edits: [
      {
        file: '../src/artifactEntry.ts',
        find: '    size += literal?.size ?? 1',
        replace: '    size += 1',
      },
    ],
    tests,
  },
  {
    name: 'a literal counts twice (K37)',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '        size += literal?.size ?? 1',
        replace: '        size += (literal?.size ?? 0) + 1',
      },
    ],
    tests,
  },
  {
    name: 'decoding counts a literal twice (K37)',
    edits: [
      {
        file: '../src/artifactEntry.ts',
        find: '    size += literal?.size ?? 1',
        replace: '    size += (literal?.size ?? 0) + 1',
      },
    ],
    tests,
  },
  {
    name: 'decoding ignores the string limit',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: '    yield* boundStrings(nodes, limits.maxStringLength)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a wire table is walked by recursion, so a deep one overflows the stack',
    edits: [
      {
        file: '../src/artifactEntry.ts',
        find: 'if (!renamed.has(next.value)) open.push(opened(next.value))',
        replace: 'if (!renamed.has(next.value)) visit(next.value)',
      },
    ],
    tests,
  },
  {
    name: 'encoding accepts calls with the wrong arity',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: 'yield* checkArity(op, args)',
        replace: '',
      },
    ],
    tests,
  },
]
