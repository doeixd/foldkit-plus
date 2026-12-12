/**
 * `@doeixd/metakit/syntax` guards broken in turn:
 * `pnpm mutate packages/metakit/test/syntax.mutations.ts` checks that a test
 * fails for every one.
 */
const tests = ['packages/metakit/test/syntax.test.ts']

export default [
  {
    name: 'dual ignores self position and always prepends receiver at 0',
    edits: [
      {
        file: '../src/syntaxDual.ts',
        find: `        const full = [...args.slice(0, selfPos), self, ...args.slice(selfPos)]`,
        replace: `        const full = [self, ...args]`,
      },
    ],
    tests,
  },
  {
    name: 'dualLanguage allows reserved JS property names',
    edits: [
      {
        file: '../src/syntaxDual.ts',
        find: `      if (RESERVED_PROPS.has(opName)) {
        throw new Error(`,
        replace: `      if (false && RESERVED_PROPS.has(opName)) {
        throw new Error(`,
      },
    ],
    tests,
  },
]
