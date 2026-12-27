const tests = ['packages/metakit/test/literal-domain.test.ts']

export default [
  {
    name: 'a symbol key passes the literal check',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: "(outside !== undefined && typeof key !== 'string')",
        replace: "(outside !== undefined && typeof key === 'number')",
      },
    ],
    tests,
  },
  {
    name: 'an accessor property is read instead of refused',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: "!hasOwn(read, 'value') ||",
        replace: '',
      },
      {
        file: '../src/literalValue.ts',
        find: 'copyOf(read!.value, walk, true)',
        replace: 'copyOf(Reflect.get(value, key), walk)',
      },
    ],
    tests,
  },
  {
    name: 'a cyclic literal is not detected',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: 'if (known === walk) refuse(',
        replace: 'if (known === null) refuse(',
      },
    ],
    tests,
  },
  {
    name: 'a shared value is refused as a cycle',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: '  copies.set(value, out)\n',
        replace: '  copies.set(value, walk)\n',
      },
    ],
    tests,
  },
]
