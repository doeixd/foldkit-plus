const tests = ['packages/metakit/test/t6-language-derived.test.ts']

export default [
  {
    name: 'Language.implement ignores derived operation implementation',
    edits: [
      {
        file: '../src/language.ts',
        find: '        const derived = derivedImplementationOf(op)\n        if (derived !== undefined) {',
        replace: '        const derived = undefined\n        if (derived !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'Language.implement silently allows hand-written override of derived operation',
    edits: [
      {
        file: '../src/language.ts',
        find: '          if (fn !== undefined) {\n            throw new Error(',
        replace: '          if (false && fn !== undefined) {\n            throw new Error(',
      },
    ],
    tests,
  },
]
