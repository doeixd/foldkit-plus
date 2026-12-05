const tests = ['packages/metakit/test/literal-domain.test.ts']

export default [
  {
    name: 'a symbol key passes the literal check',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: "if (typeof key === 'symbol') return true",
        replace: 'if (typeof key === "symbol") return false',
      },
    ],
    tests,
  },
  {
    name: 'an accessor property is read instead of refused',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: "return !('value' in descriptor) || outsideDomain(descriptor.value, inside)",
        replace: 'return outsideDomain((value as Record<string, unknown>)[key], inside)',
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
