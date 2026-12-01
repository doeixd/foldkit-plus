/**
 * The profile as a readiness target (W4 step A2), broken in turn:
 * `pnpm mutate packages/metakit/test/a2-profile.mutations.ts`.
 */
const tests = ['packages/metakit/test/a2-profile.test.ts']

export default [
  {
    name: 'the profile drops one operator',
    edits: [{ file: '../src/languageReadiness.ts', find: `    'str.trim',\n`, replace: '' }],
    tests,
  },
  {
    name: 'the profile admits num.div',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: `    'num.add',\n    'num.mul',`,
        replace: `    'num.add',\n    'num.div',\n    'num.mul',`,
      },
    ],
    tests,
  },
  {
    name: 'readiness skips the profile literal check',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: `            const outside = outsideProfile(value)`,
        replace: `            const outside: string | undefined = undefined`,
      },
    ],
    tests,
  },
  {
    name: 'a literal past the safe range passes as an integer',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: 'Number.isSafeInteger(value) ? undefined',
        replace: 'Number.isInteger(value) ? undefined',
      },
    ],
    tests,
  },
  {
    name: 'a lone surrogate passes as admissible text',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: `    : LONE_SURROGATE.test(text)`,
        replace: `    : false`,
      },
    ],
    tests,
  },
  {
    name: 'readiness skips the case-label check',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: `        if (target._tag === 'profile') {\n          for (const [label] of cases) {`,
        replace: `        if (false) {\n          for (const [label] of cases) {`,
      },
    ],
    tests,
  },
  {
    name: 'a refused node kind is looked inside',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: `        detail: \`a \${node._tag} node is outside the profile\`,\n      })\n      return`,
        replace: `        detail: \`a \${node._tag} node is outside the profile\`,\n      })`,
      },
    ],
    tests,
  },
  {
    name: 'a foreign call passes the profile',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: `        profile: ({ id }) => {\n          unsupported.push({`,
        replace: `        profile: ({ id }) => {\n          if (id !== '') return\n          unsupported.push({`,
      },
    ],
    tests,
  },
]
