const tests = ['packages/metakit/test/fold-index.test.ts']

export default [
  {
    name: 'pin trusts the declared field alone',
    edits: [
      {
        file: '../src/compileRows.ts',
        find: "J.invoke(use(unit, 'indexedByField'), [J.name(list), J.value(pin.value.field)])",
        replace: 'J.value(true)',
      },
    ],
    tests,
  },
  {
    name: 'array assignment leaves a keyed state without an index',
    edits: [
      {
        file: '../src/compileLower.ts',
        find: '        return J.invoke(useHold(unit, printed), [',
        replace:
          "        if (printed._tag === 'Keyed') return value\n        return J.invoke(useHold(unit, printed), [",
      },
    ],
    tests,
  },
]
