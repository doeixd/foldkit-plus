const tests = ['scripts/test/effectByPath.test.ts']

export default [
  {
    name: 'a package is built without it',
    edits: [
      {
        file: '../../packages/metakit/tsdown.config.ts',
        find: '  plugins: [effectByPath()],\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a name no module gives is written as a path',
    edits: [
      {
        file: '../effect-by-path.mjs',
        find: 'if (module === undefined || module !== root[name])',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'an import of the whole root is left',
    edits: [
      {
        file: '../effect-by-path.mjs',
        find: "each.type !== 'ImportSpecifier'",
        replace: "each.type === 'ImportDefaultSpecifier'",
      },
    ],
    tests,
  },
  {
    name: 'a re-export of the root is left',
    edits: [
      {
        file: '../effect-by-path.mjs',
        find: "      if (node.source?.value !== 'effect') continue",
        replace:
          "      if (node.source?.value !== 'effect' || node.type !== 'ImportDeclaration') continue",
      },
    ],
    tests,
  },
]
