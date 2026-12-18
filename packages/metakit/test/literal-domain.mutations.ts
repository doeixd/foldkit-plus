const tests = ['packages/metakit/test/literal-domain.test.ts']

export default [
  {
    name: 'a symbol key passes the literal check',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: "typeof key === 'symbol' ? undefined : Object.getOwnPropertyDescriptor(value, key)!",
        replace: 'Object.getOwnPropertyDescriptor(value, key)!',
      },
    ],
    tests,
  },
  {
    name: 'an accessor property is read instead of refused',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: "descriptor !== undefined && 'value' in descriptor",
        replace: 'descriptor !== undefined',
      },
      {
        file: '../src/ops/core.ts',
        find: '? outsideDomain(descriptor.value, inside)',
        replace: '? outsideDomain((value as Record<string, unknown>)[key as string], inside)',
      },
    ],
    tests,
  },
  {
    name: 'a cyclic literal is not detected',
    edits: [
      { file: '../src/ops/core.ts', find: 'if (ancestors.has(value)) {', replace: 'if (false) {' },
    ],
    tests,
  },
  {
    name: 'a shared value is refused as a cycle',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: 'const inside = new Set(ancestors).add(value)',
        replace: 'const inside = (ancestors as Set<object>).add(value)',
      },
    ],
    tests,
  },
]
